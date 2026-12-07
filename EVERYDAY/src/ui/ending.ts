// Ending sequence: a composed tableau (location, grade, props, residents), the ending title,
// the epilogue, what became of people, and a credits treatment specific to the ending.
import type { Game } from '../game.ts';
import type { EndingDef } from '../narrative/types.ts';
import { h, clear, sleep } from './dom.ts';

export async function playEnding(g: Game, e: EndingDef, gallery: boolean): Promise<void> {
  const L = g.L.ending; clear(L); L.hidden = false;
  g.L.title.hidden = true; g.L.screen.hidden = true;
  const t = e.tableau;
  await g.stage.setScene(t.loc, t.time, t.weather);
  for (const p of t.props) g.stage.setProp(p, true);
  for (const [who, anchor, expr] of t.cast) if (!g.state.dead.includes(who) || gallery) await g.stage.enter(who, anchor, 'appear', expr);
  g.stage.light = 'on';
  g.audio.music(`ending:${e.id}`, e.music);
  g.audio.ambience(t.loc === 'street' ? `street_${t.time}${t.weather === 'storm' ? '_storm' : t.weather === 'rain' ? '_rain' : ''}` : `house_${t.time}`);
  g.stage.fadeTarget = 0;

  L.append(h('div', { class: 'caption', text: t.caption }),
    h('div', { class: 'title', role: 'heading', 'aria-level': '1' }, h('div', { class: 'n', text: `Ending ${e.number} of 15 · ${e.type}` }), h('div', { class: 't', text: e.title })));
  await sleep(g.settings.reducedMotion ? 600 : 2600);
  clear(L);

  if (t.inspect) await g.inspect(t.inspect);
  for (const raw of e.epilogue) {
    const m = /^(narr|think|voice\s+(\w+)):\s*(.*)$/.exec(raw);
    const kind = m?.[1]?.startsWith('voice') ? 'voice' : (m?.[1] ?? 'narr');
    const who = m?.[2];
    await g.showLine(kind, m?.[3] ?? raw, who ? g.charName(who) : '');
  }
  for (const o of e.outcomes) {
    if (o.cond) {
      const [k, id] = o.cond.split(':');
      const dead = g.state.dead.includes(id!) || (id === 'C06' && g.state.vars.simonAlive === 'false') || (id === 'C05' && g.state.vars.juneAlive === 'false');
      if (!gallery && ((k === 'alive' && dead) || (k === 'dead' && !dead))) continue;
      if (gallery && k === 'dead') continue;
    }
    await g.showLine('narr', o.text, '');
  }
  await credits(g, e);
  L.hidden = true; clear(L);
  g.L.dialogue.hidden = true;
  if (!gallery) g.quitToTitle();
}

async function credits(g: Game, e: EndingDef): Promise<void> {
  const L = g.L.ending;
  const box = h('div', { class: `credits tone-${e.credits.tone}`, role: 'region', 'aria-label': 'Credits' });
  const roll = h('div', { class: 'roll' });
  const sec = (title: string, ...lines: string[]) => { roll.append(h('h3', { text: title })); for (const l of lines) roll.append(h('p', { text: l })); };
  if (e.credits.style === 'memorial' || e.credits.style === 'names_dim') {
    sec('In memory', 'Ruth Ellery', 'Nadia Kessler', ...(g.state.dead.includes('C06') ? ['Simon Achterberg'] : []), ...(g.state.dead.includes('C05') ? ['June Penhallow'] : []));
  }
  sec('EVERYDAY', e.title);
  sec('Juniper Way', ...g.n.data.characters.characters.map((c) => `${c.name} — ${c.home}`));
  sec('A game by', 'Berry Vibes Studio');
  sec('Music and sound', 'Synthesised by the game, live, every time');
  sec('Thank you for playing');
  box.append(roll); L.append(box);
  const skip = h('button', { type: 'button', class: 'btn small', style: 'position:absolute;right:24px;bottom:20px', text: 'Skip credits' });
  box.append(skip);
  skip.focus();
  await new Promise<void>((resolve) => {
    let pop: () => void = () => {};
    const done = () => { pop(); resolve(); };
    skip.onclick = done;
    pop = g.input.push((a) => { if (a === 'confirm' || a === 'back') done(); return true; });
    const dur = g.settings.reducedMotion ? 0 : 26000;
    if (!dur) { roll.style.top = '80px'; setTimeout(done, 6000); return; }
    const start = performance.now();
    const h0 = 941, total = roll.offsetHeight + h0;
    const step = (now: number) => {
      const p = (now - start) / dur;
      roll.style.transform = `translateY(${-p * total}px)`;
      if (p < 1 && roll.isConnected) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  });
  box.remove();
}
