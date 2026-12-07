// The player's notebook: the evidence graph (observations and testimony → corroborated facts →
// established conclusions), the people on Juniper Way, and the case so far.
import type { Game } from '../game.ts';
import { h, clear, btn } from './dom.ts';

const MEMORY_OWNER: Record<string, string> = {
  marisol: 'C01', mari: 'C01', theo: 'C02', celeste: 'C03', dom: 'C04', june: 'C05', simon: 'C06', nadia: 'C07',
  graham: 'C08', imogen: 'C09', mateo: 'C10', lena: 'C11', arthur: 'C12',
};

export function relWord(v: number): string {
  return v <= -2 ? 'Hostile' : v === -1 ? 'Wary' : v === 0 ? 'Neutral' : v === 1 ? 'Friendly' : v === 2 ? 'Trusts you' : 'Close';
}

export async function openNotebook(g: Game): Promise<void> {
  await g.modal((root, close) => {
    const tabs = ['Evidence', 'People', 'Case'];
    let tab = 0;
    const bar = h('div', { class: 'tabs', role: 'tablist' });
    const pane = h('div', { class: 'body', role: 'tabpanel', style: 'max-height:640px;overflow:auto;padding-right:8px' });
    const render = () => {
      clear(bar); clear(pane);
      tabs.forEach((t, i) => bar.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(i === tab), onclick: () => { tab = i; render(); } }, t)));
      if (tab === 0) evidenceTab(g, pane);
      if (tab === 1) peopleTab(g, pane);
      if (tab === 2) caseTab(g, pane);
    };
    root.addEventListener('tab', (e) => { tab = (tab + (e as CustomEvent).detail + tabs.length) % tabs.length; render(); (bar.children[tab] as HTMLElement).focus(); });
    root.append(h('h2', { text: 'Notebook' }), bar, pane, h('div', { class: 'footer row' }, btn('Close', close, { class: 'btn primary', 'data-autofocus': true })));
    render();
  }, true, true);
}

function evidenceTab(g: Game, pane: HTMLElement): void {
  const S = g.state; const ev = g.n.data.evidence;
  const held = ev.evidence.filter((e) => S.evidence.includes(e.id));
  if (!held.length) { pane.append(h('p', { text: 'Nothing yet. Things you see are observations; things people tell you are testimony. When two independent facts agree, they become corroborated, and corroborated facts can establish a conclusion.' })); return; }
  const grid = h('div', { class: 'nb-evidence' });
  const lines = h('canvas', { 'aria-hidden': 'true' }) as HTMLCanvasElement;
  const colF = h('div', { class: 'nb-col' }, h('h3', { text: `Facts (${held.length})` }));
  const colC = h('div', { class: 'nb-col' }, h('h3', { text: 'Corroborated' }));
  const colK = h('div', { class: 'nb-col' }, h('h3', { text: 'Established' }));
  const rm = g.profile.replayMemory;
  for (const e of held) {
    colF.append(h('div', { class: 'card ev', 'data-node': e.id, tabindex: '0' },
      e.art ? h('img', { src: `assets/obj/${e.art}.webp`, alt: '' }) : h('span'),
      h('div', {}, h('span', { class: 'tag ' + (e.kind === 'observation' ? 'obs' : 'test'), text: e.kind }), ' ',
        h('b', { text: e.title }), h('p', { text: e.text }),
        h('div', { class: 'who', text: e.source.startsWith('C') ? `Source: ${g.charName(e.source)}` : `Source: ${e.source}` }),
        rm.enabled && rm.notes['ev:' + e.id] && (g.profile.endingsSeen.length > 0) ? h('div', { class: 'who', text: 'You have found this in an earlier playthrough.' }) : null)));
  }
  for (const c of ev.corroborations) {
    const have = c.facts.filter((f) => S.evidence.includes(f));
    if (!have.length) continue;
    const done = have.length === c.facts.length;
    colC.append(h('div', { class: 'card' + (done ? '' : ' ev missing'), 'data-node': c.id, 'data-from': have.join(' '), tabindex: '0' },
      h('span', { class: 'tag cor', text: done ? 'corroborated' : `needs ${c.facts.length - have.length} more` }), h('p', { text: done ? c.statement : 'Something here should be confirmed by a second, independent source.' })));
  }
  for (const k of ev.conclusions) {
    const have = k.requires.filter((f) => S.evidence.includes(f));
    if (!have.length) continue;
    const done = have.length === k.requires.length;
    colK.append(h('div', { class: 'card' + (done ? '' : ' ev missing'), 'data-node': k.id, 'data-from': have.join(' '), tabindex: '0' },
      h('span', { class: 'tag con', text: done ? 'established' : `${have.length}/${k.requires.length} facts` }), h('p', { text: done ? k.title : 'An open question.' })));
  }
  grid.append(lines, colF, colC, colK);
  pane.append(grid);
  // connectors from facts to what they support (drawn on a canvas; no vector assets)
  requestAnimationFrame(() => {
    const r0 = grid.getBoundingClientRect();
    const scale = r0.width / grid.offsetWidth || 1;
    lines.width = grid.offsetWidth; lines.height = grid.offsetHeight;
    lines.style.width = grid.offsetWidth + 'px'; lines.style.height = grid.offsetHeight + 'px';
    const ctx = lines.getContext('2d')!;
    ctx.strokeStyle = 'rgba(201,162,90,0.35)'; ctx.lineWidth = 2;
    const pos = (el: Element, side: 'l' | 'r') => { const r = el.getBoundingClientRect(); return [((side === 'r' ? r.right : r.left) - r0.left) / scale, (r.top + r.height / 2 - r0.top) / scale] as const; };
    for (const el of grid.querySelectorAll('[data-from]')) {
      for (const f of (el.getAttribute('data-from') ?? '').split(' ')) {
        const src = grid.querySelector(`[data-node="${f}"]`); if (!src) continue;
        const [x0, y0] = pos(src, 'r'); const [x1, y1] = pos(el, 'l');
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.bezierCurveTo(x0 + 40, y0, x1 - 40, y1, x1, y1); ctx.stroke();
      }
    }
  });
}

function peopleTab(g: Game, pane: HTMLElement): void {
  const S = g.state;
  const grid = h('div', { class: 'grid cols-2' });
  const mems = Object.entries(S.memory);
  for (const c of g.n.data.characters.characters) {
    const dead = S.dead.includes(c.id);
    const rel = Number(g.rules.get(S, 'rel.' + c.id));
    const mine = mems.filter(([k]) => MEMORY_OWNER[k.split('_')[0]!] === c.id).map(([, t]) => t);
    grid.append(h('div', { class: 'card person' + (dead ? ' dead' : ''), tabindex: '0' },
      h('img', { src: `assets/portrait/${c.id}.webp`, alt: '' }),
      h('div', {}, h('h3', { text: `${c.name}${dead ? ' (deceased)' : ''}` }),
        h('p', { class: 'meta', text: `${c.age} · ${c.occupation} · ${c.home}` }),
        h('div', { class: 'meter', text: relWord(rel) }),
        ...mine.map((m) => h('p', { text: '• ' + m })))));
  }
  pane.append(grid);
}

function caseTab(g: Game, pane: HTMLElement): void {
  const S = g.state; const R = g.rules;
  const cs = R.caseStrength(S);
  pane.append(h('p', { text: `Established conclusions: ${cs} of 7. Corroborated facts: ${R.corroborations(S).length} of ${g.n.data.evidence.corroborations.length}. Neighbours who trust you: ${R.allies(S)}.` }));
  const list = h('div', { class: 'grid', style: 'gap:10px' });
  for (const k of g.n.data.evidence.conclusions) {
    const have = k.requires.filter((r) => S.evidence.includes(r));
    const ok = have.length === k.requires.length;
    list.append(h('div', { class: 'card' + (have.length ? '' : ' locked') },
      h('span', { class: 'tag ' + (ok ? 'con' : ''), text: ok ? 'Established' : have.length ? 'Incomplete' : 'Unknown' }),
      h('h3', { style: 'margin-top:6px', text: have.length ? k.title : 'An open question' }),
      have.length ? h('p', { text: `${have.length} of ${k.requires.length} supporting facts found.` }) : null));
  }
  pane.append(list);
}
