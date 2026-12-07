// Story puzzles. Every puzzle has progressive hints; after repeated mistakes the player is offered
// an assist that solves the current step, so nobody is ever stuck. A puzzle cannot be failed: it
// gates information, not progress.
import type { Game } from '../game.ts';
import type { ContradictionPuzzle, DeductionPuzzle, DetailPuzzle, InterpretPuzzle, MatchPuzzle, PuzzleDef, SequencePuzzle } from '../narrative/types.ts';
import { h, clear, btn, focusFirst } from './dom.ts';

interface Ctx {
  g: Game; root: HTMLElement; work: HTMLElement; feedback: HTMLElement;
  mistakes: number; solve: () => void; wrong: (msg: string) => void; ok: (msg: string) => void;
}

export async function runPuzzle(g: Game, pz: PuzzleDef): Promise<void> {
  g.audio.sfx('page');
  await g.modal((root, close) => {
    let hintIx = 0;
    const hintBox = h('p', { class: 'pz-hint', style: 'font-size:18px;color:var(--gold)' });
    const feedback = h('div', { class: 'pz-feedback', role: 'status' });
    const work = h('div', { class: 'pz-work' });
    const assist = btn('Show me', () => { c.solve(); }, { class: 'btn small', hidden: true });
    const hintBtn = btn('Hint (H)', () => showHint(), { class: 'btn small' });
    const showHint = () => {
      if (hintIx < pz.hints.length) { hintBox.textContent = `Hint ${hintIx + 1}/${pz.hints.length}: ${pz.hints[hintIx]}`; hintIx++; }
      if (hintIx >= pz.hints.length) { hintBtn.setAttribute('disabled', ''); assist.hidden = false; }
    };
    root.addEventListener('hint', showHint);
    root.append(h('h2', { text: pz.title }), h('p', { text: pz.prompt }), work, feedback, hintBox,
      h('div', { class: 'footer row' }, hintBtn, assist));
    let finished = false;
    const c: Ctx = {
      g, root, work, feedback, mistakes: 0,
      solve: () => {},
      wrong: (msg) => { c.mistakes++; feedback.className = 'pz-feedback bad'; feedback.textContent = msg; g.audio.sfx('click'); if (c.mistakes >= 3) assist.hidden = false; },
      ok: (msg) => { feedback.className = 'pz-feedback ok'; feedback.textContent = msg; },
    };
    const finish = () => {
      if (finished) return; finished = true;
      g.audio.sfx('notify');
      clear(work);
      work.append(h('p', { text: 'Solved.' }));
      hintBtn.remove(); assist.remove();
      const cont = btn('Continue', close, { class: 'btn primary', 'data-autofocus': true });
      root.querySelector('.footer')!.append(cont);
      cont.focus();
    };
    switch (pz.type) {
      case 'match': match(c, pz, finish); break;
      case 'contradiction': contradiction(c, pz, finish); break;
      case 'detail': detail(c, pz, finish); break;
      case 'sequence': sequence(c, pz, finish); break;
      case 'interpret': interpret(c, pz, finish); break;
      case 'deduction': deduction(c, pz, finish); break;
    }
  }, false, true);
}

function targetName(g: Game, t: string): string { return t === 'YOU' ? 'You' : t === 'RUTH' ? 'Ruth' : g.charName(t); }

function match(c: Ctx, pz: MatchPuzzle, finish: () => void): void {
  const picks: Record<string, string | null> = Object.fromEntries(pz.items.map((i) => [i.id, null]));
  const grid = h('div', { class: 'grid', style: 'gap:16px' });
  const render = () => {
    clear(grid);
    for (const it of pz.items) {
      const row = h('div', { class: 'pz-item card' }, h('h3', { text: it.label }));
      const tg = h('div', { class: 'pz-targets', role: 'radiogroup', 'aria-label': it.label });
      for (const t of pz.targets) tg.append(btn(targetName(c.g, t), () => { picks[it.id] = t; render(); (grid.querySelector(`[data-id="${it.id}:${t}"]`) as HTMLElement)?.focus(); },
        { class: 'btn small', role: 'radio', 'aria-checked': String(picks[it.id] === t), 'aria-pressed': String(picks[it.id] === t), 'data-id': `${it.id}:${t}` }));
      row.append(tg); grid.append(row);
    }
  };
  const check = () => {
    const wrong = pz.items.filter((i) => picks[i.id] !== i.answer);
    if (pz.items.some((i) => !picks[i.id])) return c.wrong('Match every item first.');
    if (wrong.length) return c.wrong(`${pz.items.length - wrong.length} of ${pz.items.length} are right.`);
    finish();
  };
  c.solve = () => { for (const i of pz.items) picks[i.id] = i.answer; render(); c.ok('Here is how they match.'); check(); };
  render();
  c.work.append(grid, h('div', { class: 'row', style: 'margin-top:12px' }, btn('Check', check, { class: 'btn primary' })));
}

function statementText(c: Ctx, s: ContradictionPuzzle['statements'][number]): string {
  if (s.text) return s.text;
  const ev = c.g.n.data.evidence.evidence.find((e) => e.id === s.evidence);
  return ev ? `${ev.title} — ${ev.text}` : s.id;
}

function contradiction(c: Ctx, pz: ContradictionPuzzle, finish: () => void): void {
  const found: string[][] = [];
  let sel: string[] = [];
  const agree = pz.mode === 'agree';
  const grid = h('div', { class: 'pz-statements' });
  const render = () => {
    clear(grid);
    for (const s of pz.statements) {
      const solved = found.some((p) => p.includes(s.id));
      grid.append(btn(statementText(c, s), () => {
        if (solved) return;
        sel = sel.includes(s.id) ? sel.filter((x) => x !== s.id) : [...sel, s.id].slice(-2);
        render(); (grid.querySelector(`[data-id="${s.id}"]`) as HTMLElement)?.focus();
        if (sel.length === 2) test();
      }, { class: 'btn' + (solved ? ' solved' : ''), 'aria-pressed': String(sel.includes(s.id)), 'data-id': s.id }));
    }
  };
  const isPair = (a: string, b: string) => pz.pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const test = () => {
    const [a, b] = sel as [string, string];
    sel = [];
    if (isPair(a, b) && !found.some((p) => p.includes(a))) {
      found.push([a, b]);
      c.ok(agree ? 'Those two explain each other.' : `Those can’t both be true. (${found.length}/${pz.rounds})`);
      if (found.length >= pz.rounds) finish();
    } else c.wrong(agree ? 'Those two don’t explain each other.' : 'Both of those could be true at once.');
    render();
  };
  c.solve = () => { const next = pz.pairs.find(([a]) => !found.some((p) => p.includes(a))); if (next) { sel = [...next]; test(); } };
  c.work.append(h('p', { style: 'font-size:18px', text: agree ? 'Select two records that fit together.' : `Select two statements that contradict each other. Pairs to find: ${pz.rounds}.` }), grid);
  render();
}

function detail(c: Ctx, pz: DetailPuzzle, finish: () => void): void {
  const found = new Set<string>();
  const wrap = h('div', { class: 'pz-image' });
  const img = h('img', { src: `assets/obj/${pz.image.ref}.webp`, alt: pz.title + '. ' + pz.spots.map((s) => s.label).join('; ') });
  wrap.append(img);
  const list = h('div', { class: 'row', role: 'group', 'aria-label': 'Things to find' });
  const status = () => { clear(list); for (const s of pz.spots) list.append(h('span', { class: 'tag' + (found.has(s.id) ? ' good' : ''), text: (found.has(s.id) ? '✓ ' : '○ ') + s.label })); };
  img.onload = () => {
    const scale = pz.image.scale ?? Math.min(1000 / img.naturalWidth, 560 / img.naturalHeight, 4);
    const W = img.naturalWidth * scale, H = img.naturalHeight * scale;
    img.style.width = W + 'px'; img.style.height = H + 'px';
    if (pz.image.note) wrap.append(h('div', { class: 'note', style: `left:${pz.image.note.x * scale}px;top:${pz.image.note.y * scale}px;font-size:${pz.image.note.size * scale}px;max-width:${W * 0.8}px`, text: pz.image.note.text }));
    const mark = (s: DetailPuzzle['spots'][number]) => {
      const [x0, y0, x1, y1] = s.rect;
      wrap.append(h('div', { class: 'found', style: `left:${x0 * scale - 6}px;top:${y0 * scale - 6}px;width:${(x1 - x0) * scale + 12}px;height:${(y1 - y0) * scale + 12}px` }));
    };
    // Clicking anywhere else counts as a miss; each target is also a real button for keyboard/pad users.
    img.addEventListener('click', () => c.wrong('Nothing important there.'));
    for (const s of pz.spots) {
      const [x0, y0, x1, y1] = s.rect;
      const pad = 10;
      wrap.append(h('button', { type: 'button', class: 'hit', 'aria-label': `Look at: ${s.label}`, style: `left:${x0 * scale - pad}px;top:${y0 * scale - pad}px;width:${(x1 - x0) * scale + pad * 2}px;height:${(y1 - y0) * scale + pad * 2}px`, onclick: () => {
        if (found.has(s.id)) return;
        found.add(s.id); mark(s); status(); c.ok(s.label + '.');
        if (found.size === pz.spots.length) finish();
      } }));
    }
    c.solve = () => { const s = pz.spots.find((x) => !found.has(x.id)); if (s) (wrap.querySelector(`[aria-label="Look at: ${s.label}"]`) as HTMLElement).click(); };
  };
  status();
  c.work.append(wrap, list, h('p', { style: 'font-size:16px', text: 'Mouse/touch: click on the picture. Keyboard/controller: move between the marked areas and confirm.' }));
}

function sequence(c: Ctx, pz: SequencePuzzle, finish: () => void): void {
  // deterministic shuffle so the starting order is never already correct
  const order = [...pz.items].sort((a, b) => (a.id.length * 7 + a.label.length) % 5 - (b.id.length * 7 + b.label.length) % 5);
  if (order.every((x, i) => x.id === [...pz.items].sort((p, q) => p.time.localeCompare(q.time))[i]!.id)) order.reverse();
  const list = h('ol', { class: 'pz-seq', style: 'padding-left:28px;margin:0' });
  const render = (focusId?: string, dir?: string) => {
    clear(list);
    order.forEach((it, i) => list.append(h('li', {}, h('div', { class: 'row', style: 'display:grid;grid-template-columns:1fr auto auto;gap:8px' },
      h('span', { style: 'font-size:21px', text: it.label }),
      btn('Earlier', () => { if (i > 0) { [order[i - 1], order[i]] = [order[i]!, order[i - 1]!]; render(it.id, 'up'); } }, { class: 'btn small', disabled: i === 0, 'data-id': it.id + ':up', 'aria-label': `Move earlier: ${it.label}` }),
      btn('Later', () => { if (i < order.length - 1) { [order[i + 1], order[i]] = [order[i]!, order[i + 1]!]; render(it.id, 'down'); } }, { class: 'btn small', disabled: i === order.length - 1, 'data-id': it.id + ':down', 'aria-label': `Move later: ${it.label}` })))));
    if (focusId) (list.querySelector(`[data-id="${focusId}:${dir}"]:not([disabled])`) as HTMLElement ?? list.querySelector(`[data-id^="${focusId}:"]:not([disabled])`) as HTMLElement)?.focus();
  };
  const correct = () => [...pz.items].sort((a, b) => a.time.localeCompare(b.time));
  const check = () => {
    const right = correct();
    const n = order.filter((x, i) => x.id === right[i]!.id).length;
    if (n === order.length) { c.ok(order.map((x) => `${x.time} — ${x.label}`).join(' · ')); finish(); }
    else c.wrong(`${n} of ${order.length} are in the right place.`);
  };
  c.solve = () => { const right = correct(); order.splice(0, order.length, ...right); render(); check(); };
  render();
  c.work.append(list, h('div', { class: 'row', style: 'margin-top:12px' }, btn('Check order', check, { class: 'btn primary' })));
}

function interpret(c: Ctx, pz: InterpretPuzzle, finish: () => void): void {
  let q = 0;
  const box = h('div');
  const render = () => {
    clear(box);
    const cur = pz.questions[q]!;
    box.append(h('p', { style: 'font-size:22px;font-style:italic', text: `Question ${q + 1} of ${pz.questions.length}: ${cur.prompt}` }));
    const opts = h('div', { class: 'grid' });
    cur.options.forEach((o, i) => opts.append(btn(o, () => {
      if (i === cur.answer) { c.ok('Yes.'); q++; if (q >= pz.questions.length) finish(); else { render(); focusFirst(box); } }
      else c.wrong('Read it again. Think about who Ruth was and what she did for work.');
    }, { class: 'btn' })));
    box.append(opts);
  };
  c.solve = () => { const cur = pz.questions[q]!; (box.querySelectorAll('.grid button')[cur.answer] as HTMLElement).click(); };
  render();
  c.work.append(box);
}

function deduction(c: Ctx, pz: DeductionPuzzle, finish: () => void): void {
  // Builds the case from what the player actually holds. Claims without full support are marked
  // unsupported; that is a valid outcome and is reflected by caseStrength in the endings.
  const S = c.g.state;
  const ev = c.g.n.data.evidence;
  const box = h('div', { class: 'grid', style: 'gap:10px' });
  let supported = 0;
  for (const claim of pz.claims) {
    const con = ev.conclusions.find((x) => x.id === claim.conclusion)!;
    const have = con.requires.filter((r) => S.evidence.includes(r));
    const ok = have.length === con.requires.length;
    if (ok) supported++;
    box.append(h('div', { class: 'card' },
      h('span', { class: 'tag ' + (ok ? 'con' : ''), text: ok ? 'Established' : `Unsupported (${have.length}/${con.requires.length})` }),
      h('h3', { style: 'margin-top:6px', text: con.title }),
      h('p', { text: con.requires.map((r) => { const e = ev.evidence.find((x) => x.id === r)!; return (S.evidence.includes(r) ? '✓ ' : '✗ ') + e.title; }).join(' · ') })));
  }
  c.work.append(h('p', { text: `Your case: ${supported} of ${pz.claims.length} claims established. You can only use what you actually found.` }), box,
    h('div', { class: 'row', style: 'margin-top:12px' }, btn('This is my case', finish, { class: 'btn primary', 'data-autofocus': true })));
  c.solve = finish;
}
