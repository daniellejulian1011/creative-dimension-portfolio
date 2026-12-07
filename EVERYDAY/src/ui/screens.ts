// Title (homepage) and the menu screens reachable from it, plus the in-game pause menu.
import type { Game } from '../game.ts';
import { h, clear, btn, focusFirst } from './dom.ts';
import { ACTIONS, ACTION_LABELS, BUTTON_NAMES, DEFAULT_BINDINGS, keyName, moveFocus, type Action } from '../input/input.ts';
import { SLOTS, type Slot, type SaveRecord } from '../save/save.ts';
import { DEFAULT_SETTINGS } from '../settings.ts';
import { playEnding } from './ending.ts';

// Plank centres measured on the title artwork (stage coordinates); the buttons are real HTML
// buttons laid over the empty planks, so the page stays static and fully accessible.
const PLANKS: [string, number, number][] = [
  ['New Game', 336, 380], ['Continue', 402, 290], ['Seasons', 460, 280], ['Episodes', 517, 300],
  ['Endings', 575, 280], ['Settings', 632, 290], ['Credits', 688, 270], ['Exit', 745, 240],
];

export async function showTitle(g: Game): Promise<void> {
  const t = g.L.title; clear(t); t.hidden = false; t.dataset.busy = '0';
  g.L.screen.hidden = true;
  g.audio.music('menu');
  g.audio.ambience(null);
  t.style.backgroundImage = 'url("assets/ui/title.webp")';
  const latest = await g.saves.latest();
  const anyEpisode = g.profile.episodesReached.length > 0;
  const actions: Record<string, () => void> = {
    'New Game': () => void newGame(g),
    Continue: () => { if (latest) { t.hidden = true; void g.loadRecord(latest); } },
    Seasons: () => void seasonsScreen(g),
    Episodes: () => void episodesScreen(g),
    Endings: () => void endingsScreen(g),
    Settings: () => void settingsScreen(g),
    Credits: () => void creditsScreen(g),
    Exit: () => void exitScreen(g),
  };
  const ul = h('ul', { class: 'menu', role: 'menu', 'aria-label': 'Main menu' });
  for (const [label, y, w] of PLANKS) {
    const disabled = (label === 'Continue' && !latest) || ((label === 'Seasons' || label === 'Episodes') && !anyEpisode);
    const b = h('button', {
      type: 'button', role: 'menuitem', style: `width:${w}px`, 'aria-disabled': disabled ? 'true' : undefined,
      'aria-describedby': disabled ? 'title-hint' : undefined,
      onclick: () => {
        g.audio.unlock();
        if (disabled || t.dataset.busy === '1') return;
        t.dataset.busy = '1';                 // one action at a time; showTitle() re-arms the menu
        (document.activeElement as HTMLElement | null)?.blur();
        g.audio.sfx('click'); actions[label]!();
      },
    }, label);
    ul.append(h('li', { role: 'none', style: `left:837px;top:${y}px` }, b));
  }
  t.append(h('h1', { class: 'sr-only', text: 'Everyday' }), ul,
    h('div', { class: 'hint', id: 'title-hint', text: latest ? `Last saved: ${latest.payload.episodeTitle}, ${new Date(latest.savedAt).toLocaleString()}` : 'No saved game yet. Seasons and Episodes unlock as you play.' }),
    h('div', { class: 'studio', text: 'Berry Vibes Studio' }));
  const pop = g.input.push((a) => {
    if (t.hidden) return false;
    if (a === 'up' || a === 'down' || a === 'left' || a === 'right') { moveFocus(ul, a); return true; }
    if (a === 'confirm') { (document.activeElement as HTMLElement | null)?.click(); return true; }
    return true;
  });
  (t as any)._pop?.(); (t as any)._pop = pop;
  focusFirst(ul);
}

async function newGame(g: Game): Promise<void> {
  const latest = await g.saves.latest();
  if (latest) {
    const ok = await confirmScreen(g, 'Start a new game?', 'Your autosave will be replaced when the new game saves. Manual save slots are kept.', 'Start new game');
    if (!ok) return void showTitle(g);
  }
  g.L.title.hidden = true;
  await g.newGame();
}

/** A full-screen panel with a title, a body and a footer of buttons. Resolves on Back. */
function panel(g: Game, title: string, build: (body: HTMLElement, footer: HTMLElement, close: () => void) => void): Promise<void> {
  const s = g.L.screen; clear(s); s.hidden = false; s.className = 'layer screen';
  g.L.title.hidden = true;
  const body = h('div', { class: 'body' });
  const footer = h('div', { class: 'footer' });
  s.append(h('h1', { text: title }), body, footer);
  return new Promise((resolve) => {
    let pop: () => void = () => {};
    const close = () => { pop(); s.hidden = true; clear(s); resolve(); };
    build(body, footer, close);
    footer.append(btn('Back', close, { class: 'btn', title: 'Back (Esc / Circle)' }));
    pop = g.input.push((a) => {
      if (a === 'back') { close(); return true; }
      if (a === 'up' || a === 'down' || a === 'left' || a === 'right') {
        const t = document.activeElement as HTMLInputElement | null;
        if (t?.type === 'range' && (a === 'left' || a === 'right')) { t.stepUp(a === 'right' ? 1 : -1); t.dispatchEvent(new Event('input', { bubbles: true })); return true; }
        if (t?.tagName === 'SELECT' && (a === 'left' || a === 'right')) { const sel = t as unknown as HTMLSelectElement; sel.selectedIndex = Math.max(0, Math.min(sel.options.length - 1, sel.selectedIndex + (a === 'right' ? 1 : -1))); sel.dispatchEvent(new Event('change', { bubbles: true })); return true; }
        moveFocus(s, a); return true;
      }
      if (a === 'confirm') { (document.activeElement as HTMLElement | null)?.click(); return true; }
      if (a === 'tabPrev' || a === 'tabNext') { s.dispatchEvent(new CustomEvent('tab', { detail: a === 'tabNext' ? 1 : -1 })); return true; }
      return true;
    });
    focusFirst(body);
  });
}

function confirmScreen(g: Game, title: string, text: string, yes: string): Promise<boolean> {
  let ok = false;
  return panel(g, title, (body, footer, close) => {
    body.append(h('p', { text }));
    footer.append(btn(yes, () => { ok = true; close(); }, { class: 'btn primary', 'data-autofocus': true }));
  }).then(() => ok);
}

// ---------------------------------------------------------------------------------- seasons
const SEASONS = ['Ordinary Days', 'Behind Closed Doors', 'No Longer Familiar', 'What Remains'];

async function seasonsScreen(g: Game): Promise<void> {
  let start: string | null = null;
  await panel(g, 'Seasons', (body, _f, close) => {
    const grid = h('div', { class: 'grid cols-2' });
    SEASONS.forEach((name, i) => {
      const eps = g.n.episodes.filter((e) => e.season === i + 1);
      const reached = eps.filter((e) => g.profile.episodesReached.includes(e.id));
      const card = h('div', { class: 'card' + (reached.length ? '' : ' locked') },
        h('h3', { text: `Season ${['I', 'II', 'III', 'IV'][i]} — ${name}` }),
        h('p', { text: eps.map((e) => `${e.number}. ${e.title}`).join(' · ') }),
        h('p', { class: 'meta', text: reached.length ? `${reached.length} of 6 episodes reached` : 'Locked — reach this season in a playthrough to replay it.' }));
      if (reached.length) card.append(h('div', { class: 'row', style: 'margin-top:10px' }, btn(`Play from Episode ${reached[0]!.number}`, () => { start = reached[0]!.id; close(); }, { class: 'btn small' })));
      grid.append(card);
    });
    body.append(h('p', { text: 'Replaying a season starts from the state you had when you first reached it in your latest playthrough.' }), grid);
  });
  if (start) { g.L.title.hidden = true; await g.startEpisode(start); } else void showTitle(g);
}

async function episodesScreen(g: Game): Promise<void> {
  let start: string | null = null;
  await panel(g, 'Episodes', (body, _f, close) => {
    const grid = h('div', { class: 'grid cols-3' });
    for (const e of g.n.episodes) {
      const ok = g.profile.episodesReached.includes(e.id);
      grid.append(h('div', { class: 'card' + (ok ? '' : ' locked') },
        h('h3', { text: `${e.number}. ${ok ? e.title : '— — —'}` }),
        h('p', { class: 'meta', text: ok ? `${e.day}. ${e.summary}` : `Season ${e.season}. Locked until you reach it.` }),
        ok ? h('div', { class: 'row', style: 'margin-top:10px' }, btn('Replay episode', () => { start = e.id; close(); }, { class: 'btn small', 'aria-label': `Replay episode ${e.number}, ${e.title}` })) : null));
    }
    body.append(grid);
  });
  if (start) { g.L.title.hidden = true; await g.startEpisode(start); } else void showTitle(g);
}

// ---------------------------------------------------------------------------------- endings
async function endingsScreen(g: Game): Promise<void> {
  let view: string | null = null;
  await panel(g, 'Endings', (body, _f, close) => {
    const seen = g.profile.endingsSeen;
    body.append(h('p', { text: `${seen.length} of 15 endings found. Five are good, five neutral, five bad. Every one is reachable; the validator proves it on each build.` }));
    const grid = h('div', { class: 'grid cols-5' });
    for (const e of [...g.n.data.endings.endings].sort((a, b) => a.number - b.number)) {
      const got = seen.includes(e.id);
      grid.append(h('div', { class: 'card' + (got ? '' : ' locked') },
        h('span', { class: 'tag ' + e.type, text: e.type }),
        h('h3', { style: 'margin-top:8px', text: got ? e.title : '???' }),
        h('p', { text: got ? e.teaser : 'Not found yet.' }),
        got ? h('div', { style: 'margin-top:10px' }, btn('View', () => { view = e.id; close(); }, { class: 'btn small', 'aria-label': `View ending: ${e.title}` })) : null));
    }
    body.append(grid);
  });
  if (view) {
    const def = g.n.data.endings.endings.find((e) => e.id === view)!;
    await playEnding(g, def, true);
  }
  void showTitle(g);
}

// ---------------------------------------------------------------------------------- settings
export async function settingsScreen(g: Game, fromGame = false): Promise<void> {
  await panel(g, 'Settings', (body, _footer) => {
    const S = g.settings;
    const tabs = ['Display & text', 'Audio', 'Accessibility', 'Controls', 'Data'];
    let tab = 0;
    const tabBar = h('div', { class: 'tabs', role: 'tablist' });
    const pane = h('div', { role: 'tabpanel' });
    const apply = () => { g.saveSettings(); };
    const range = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string, note?: string) => {
      const out = h('output', { text: fmt(get()) });
      const id = 'r' + Math.random().toString(36).slice(2);
      const inp = h('input', { type: 'range', id, min, max, step, value: get(), oninput: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); set(v); out.textContent = fmt(v); apply(); } });
      return h('div', { class: 'setting' }, h('label', { for: id, text: label }), inp, out, note ? h('div', { class: 'note', text: note }) : null);
    };
    const toggle = (label: string, get: () => boolean, set: (v: boolean) => void, note?: string, disabled = false) => {
      const b = h('button', { type: 'button', class: 'btn small', role: 'switch', 'aria-checked': String(get()), disabled, onclick: () => { set(!get()); b.setAttribute('aria-checked', String(get())); b.textContent = get() ? 'On' : 'Off'; apply(); } }, get() ? 'On' : 'Off');
      return h('div', { class: 'setting' }, h('span', { text: label }), h('span'), b, note ? h('div', { class: 'note', text: note }) : null);
    };
    const select = (label: string, opts: [string, string][], get: () => string, set: (v: string) => void) => {
      const id = 's' + Math.random().toString(36).slice(2);
      const sel = h('select', { id, onchange: (e: Event) => { set((e.target as HTMLSelectElement).value); apply(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: v === get() }, l)));
      return h('div', { class: 'setting' }, h('label', { for: id, text: label }), sel, h('span'));
    };
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    const render = () => {
      clear(tabBar); clear(pane);
      tabs.forEach((t, i) => tabBar.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(i === tab), onclick: () => { tab = i; render(); } }, t)));
      if (tab === 0) pane.append(
        range('Text size', 0.85, 1.5, 0.05, () => S.textScale, (v) => { S.textScale = v; }, pct),
        range('Text speed', 0, 120, 5, () => S.textSpeed, (v) => { S.textSpeed = v; }, (v) => v === 0 ? 'Instant' : `${v} chars/s`),
        range('Auto-advance delay', 0.5, 5, 0.1, () => S.autoDelay, (v) => { S.autoDelay = v; }, (v) => `${v.toFixed(1)} s`),
        range('Dialogue box opacity', 0.5, 1, 0.02, () => S.boxOpacity, (v) => { S.boxOpacity = v; }, pct),
        toggle('Fast-forward unread text', () => S.skipUnseen, (v) => { S.skipUnseen = v; }, 'When off, holding fast-forward only skips lines you have already read.'),
        select('Graphics quality', [['low', 'Low (55% resolution, fewer rain particles)'], ['medium', 'Medium (80% resolution)'], ['high', 'High (full resolution)']], () => S.quality, (v) => { S.quality = v as typeof S.quality; g.stage.setQuality(S.quality); }));
      if (tab === 1) pane.append(
        range('Master volume', 0, 1, 0.05, () => S.master, (v) => { S.master = v; }, pct),
        range('Music', 0, 1, 0.05, () => S.music, (v) => { S.music = v; }, pct),
        range('Ambience', 0, 1, 0.05, () => S.ambience, (v) => { S.ambience = v; }, pct),
        range('Sound effects', 0, 1, 0.05, () => S.sfx, (v) => { S.sfx = v; }, pct),
        h('p', { style: 'font-size:17px', text: 'All music and sound is synthesised live by the game. Nothing is streamed or downloaded.' }));
      if (tab === 2) pane.append(
        toggle('Jump scares', () => S.jumpscares, (v) => { S.jumpscares = v; }, 'Off replaces every jump scare with a quiet cue and no screen shake.'),
        range('Jump scare volume', 0, 1, 0.05, () => S.jumpscareVolume, (v) => { S.jumpscareVolume = v; }, pct),
        toggle('Reduce motion', () => S.reducedMotion, (v) => { S.reducedMotion = v; }, 'Shorter fades, no camera shake or zoom, gentler idle motion, characters arrive without walking.'),
        toggle('Reduce flashing', () => S.reducedFlicker, (v) => { S.reducedFlicker = v; }, 'Softens lightning and flickering lights.'),
        toggle('Content notes before episodes', () => S.contentNotes, (v) => { S.contentNotes = v; }));
      if (tab === 3) controlsPane(g, pane, render);
      if (tab === 4) dataPane(g, pane);
      g.applySettings?.();
    };
    _footer.prepend(btn('Restore defaults', () => { const b = S.bindings; Object.assign(S, structuredClone(DEFAULT_SETTINGS)); if (tab !== 3) S.bindings = b; apply(); render(); }, { class: 'btn' }));
    g.L.screen.addEventListener('tab', (e) => { tab = (tab + (e as CustomEvent).detail + tabs.length) % tabs.length; render(); (tabBar.children[tab] as HTMLElement).focus(); });
    body.append(tabBar, pane);
    render();
  });
  if (!fromGame) void showTitle(g);
}

function controlsPane(g: Game, pane: HTMLElement, rerender: () => void): void {
  const S = g.settings;
  const info = g.input.padInfo();
  pane.append(h('div', { class: 'card', style: 'margin:12px 0' },
    h('h3', { text: info.connected ? `Controller connected: ${info.id}` : 'No controller detected' }),
    h('p', { text: info.connected
      ? `${info.standard ? 'Standard button layout recognised.' : 'Non-standard layout: buttons may need remapping below.'} ${info.dualSense ? 'Recognised as a DualSense (PS5) controller.' : ''} Rumble: ${info.vibration ? 'available in this browser.' : 'not available in this browser for this controller.'}`
      : 'Connect a PS5 DualSense (USB or Bluetooth) or another controller and press any button. Supported in current Chrome, Edge and Firefox.' }),
    h('p', { text: 'Not available to web games: DualSense adaptive triggers, advanced haptics, light bar, touchpad gestures, speaker and motion sensors. The game does not use them.' })));
  pane.append(h('div', { class: 'setting' }, h('span', { text: 'Stick dead zone' }),
    h('input', { type: 'range', min: 0.1, max: 0.7, step: 0.05, value: S.deadZone, 'aria-label': 'Stick dead zone', oninput: (e: Event) => { S.deadZone = Number((e.target as HTMLInputElement).value); g.input.deadZone = S.deadZone; g.saveSettings(); } }),
    h('span', { text: '' })));
  const vib = h('button', { type: 'button', class: 'btn small', role: 'switch', 'aria-checked': String(S.vibration), disabled: !info.vibration, onclick: () => { S.vibration = !S.vibration; g.input.vibrationEnabled = S.vibration; g.saveSettings(); rerender(); } }, info.vibration ? (S.vibration ? 'On' : 'Off') : 'Unavailable');
  pane.append(h('div', { class: 'setting' }, h('span', { text: 'Controller vibration' }), h('span'), vib));
  const table = h('div', { class: 'grid', style: 'grid-template-columns: 300px 1fr 1fr; margin-top:12px; align-items:center' },
    h('b', { text: 'Action' }), h('b', { text: 'Keyboard' }), h('b', { text: 'Controller' }));
  for (const a of ACTIONS) {
    const keyBtn = btn(S.bindings.keys[a].map(keyName).join(' / ') || '—', () => {
      keyBtn.textContent = 'Press a key…';
      g.input.captureNext((code) => { if (typeof code === 'string' && code !== 'Escape') S.bindings.keys[a] = [code]; g.saveSettings(); rerender(); });
    }, { class: 'btn small', 'aria-label': `Keyboard key for ${ACTION_LABELS[a]}` });
    const padBtn = btn((S.bindings.buttons[a] ?? []).map((b) => BUTTON_NAMES[b] ?? `Button ${b}`).join(' / ') || '—', () => {
      padBtn.textContent = 'Press a button…';
      g.input.captureNext((code) => { if (typeof code === 'number') S.bindings.buttons[a] = [code]; g.saveSettings(); rerender(); });
    }, { class: 'btn small', 'aria-label': `Controller button for ${ACTION_LABELS[a]}` });
    table.append(h('span', { text: ACTION_LABELS[a as Action] }), keyBtn, padBtn);
  }
  pane.append(table, h('div', { class: 'row', style: 'margin-top:12px' }, btn('Reset controls to default', () => { S.bindings = structuredClone(DEFAULT_BINDINGS); g.input.bindings = S.bindings; g.saveSettings(); rerender(); }, { class: 'btn small' })));
}

function dataPane(g: Game, pane: HTMLElement): void {
  const rm = g.profile.replayMemory;
  const status = h('p', { role: 'status' });
  const rmBtn = h('button', { type: 'button', class: 'btn small', role: 'switch', 'aria-checked': String(rm.enabled), onclick: async () => { rm.enabled = !rm.enabled; rmBtn.textContent = rm.enabled ? 'On' : 'Off'; rmBtn.setAttribute('aria-checked', String(rm.enabled)); await g.saves.saveProfile(g.profile); } }, rm.enabled ? 'On' : 'Off');
  pane.append(
    h('div', { class: 'setting' }, h('span', { text: 'Replay memory' }), h('span'), rmBtn,
      h('div', { class: 'note', text: 'Remembers, across playthroughs, which evidence you have found before and marks it in the notebook. Stored only in this browser. It never reads anything else on your device.' })),
    h('div', { class: 'row', style: 'margin:10px 0' },
      btn('Reset replay memory', async () => { rm.notes = {}; await g.saves.saveProfile(g.profile); status.textContent = 'Replay memory cleared.'; }, { class: 'btn small' }),
      btn('Reset endings and episode progress', async () => { g.profile.endingsSeen = []; g.profile.episodesReached = []; (g.profile as any).episodeStates = {}; await g.saves.saveProfile(g.profile); status.textContent = 'Progress reset. Save slots were kept.'; }, { class: 'btn small' })),
    h('p', { text: `Saves are stored with ${g.saves.kv.name} in this browser. Export a save to keep a copy or move it to another browser.` }),
    status);
  const slots = h('div', { class: 'grid cols-2' });
  void g.saves.list().then((list) => {
    for (const { slot, result } of list) {
      const card = h('div', { class: 'card' }, h('h3', { text: slotName(slot) }));
      if (result.ok) {
        card.append(h('p', { text: `${result.record.payload.episodeTitle} — ${new Date(result.record.savedAt).toLocaleString()}` }),
          h('div', { class: 'row' }, btn('Export', () => download(`everyday-${slot}.json`, g.saves.exportText(result.record)), { class: 'btn small' })));
      } else card.append(h('p', { text: result.reason === 'empty' ? 'Empty' : `Unreadable (${result.reason}).` }));
      card.append(h('div', { class: 'row', style: 'margin-top:8px' }, btn('Import into this slot', () => importInto(g, slot as Slot, status), { class: 'btn small' })));
      slots.append(card);
    }
  });
  pane.append(slots);
}

function slotName(s: string): string { return s === 'auto' ? 'Autosave' : s === 'quick' ? 'Quick save' : 'Slot ' + s.slice(4); }

function download(name: string, text: string): void {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function importInto(g: Game, slot: Slot, status: HTMLElement): void {
  const inp = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none' }) as HTMLInputElement;
  inp.onchange = async () => {
    const f = inp.files?.[0]; if (!f) return;
    const r = await g.saves.importText(await f.text(), slot);
    status.textContent = r.ok ? `Imported into ${slotName(slot)}${r.migratedFrom ? ` (upgraded from save version ${r.migratedFrom})` : ''}.` : `Import refused: ${r.reason}${r.detail ? ' — ' + r.detail : ''}.`;
    inp.remove();
  };
  document.body.append(inp); inp.click();
}

// ---------------------------------------------------------------------------------- credits / exit
async function creditsScreen(g: Game): Promise<void> {
  await panel(g, 'Credits', (body) => {
    const sec = (t: string, ...lines: string[]) => h('div', { class: 'card', style: 'margin-bottom:12px' }, h('h3', { text: t }), ...lines.map((l) => h('p', { text: l })));
    body.append(
      sec('EVERYDAY', 'A Berry Vibes Studio game.'),
      sec('Story, design, programming', 'Berry Vibes Studio.'),
      sec('Artwork', 'Character, location, prop and title artwork supplied by Berry Vibes Studio. Character cutouts, rig landmarks, the title clean plate and June’s sketch were prepared from that artwork for this game (see docs/ASSET_INVENTORY.md).'),
      sec('Music and sound', 'Synthesised live in the browser by the game’s own audio engine. No third-party recordings.'),
      sec('Type', 'Your system’s serif and sans-serif fonts. No web fonts are downloaded.'),
      sec('Tools', 'TypeScript and esbuild (Apache-2.0 / MIT) build the game. sharp (Apache-2.0) converts images to WebP. The narrative compiler is written in C# on .NET 8 (MIT). Character cutouts were segmented with the anime-seg ISNet model (Apache-2.0) as a development tool; it is not shipped.'),
      sec('Thank you', 'To everyone who still waves at their neighbours.'));
  });
  void showTitle(g);
}

async function exitScreen(g: Game): Promise<void> {
  const leave = await confirmScreen(g, 'Exit EVERYDAY?', 'Your progress is saved automatically at checkpoints. In a browser, the game cannot close the tab for you unless the tab was opened by a script.', 'Exit');
  if (!leave) return void showTitle(g);
  g.audio.music(null); g.audio.ambience(null);
  try { window.close(); } catch { /* not allowed */ }
  // If the browser refused to close the tab, show a safe resting state instead of a broken page.
  await panel(g, 'You can close this tab now', (body, footer, close) => {
    body.append(h('p', { text: 'The game has stopped. Nothing is running in the background and your saves are kept in this browser.' }));
    footer.append(btn('Return to the title screen', close, { class: 'btn primary', 'data-autofocus': true }));
  });
  void showTitle(g);
}

// ---------------------------------------------------------------------------------- in game
export async function openPause(g: Game): Promise<void> {
  let action = 'resume' as 'resume' | 'settings' | 'title' | 'save' | 'load';
  await g.modal((root, close) => {
    root.append(h('h2', { text: 'Paused' }), h('p', { text: `${g.episode ? `Episode ${g.episode.number}: ${g.episode.title}` : ''}` }));
    const grid = h('div', { class: 'grid' });
    const add = (l: string, a: typeof action, primary = false) => grid.append(btn(l, () => { action = a; close(); }, { class: 'btn' + (primary ? ' primary' : ''), ...(primary ? { 'data-autofocus': true } : {}) }));
    add('Resume', 'resume', true); add('Save game', 'save'); add('Load game', 'load'); add('Settings', 'settings'); add('Quit to title', 'title');
    root.append(grid);
  });
  if (action === 'settings') { await settingsScreen(g, true); g.L.screen.hidden = true; }
  if (action === 'save') await slotsModal(g, 'save');
  if (action === 'load') await slotsModal(g, 'load');
  if (action === 'title') {
    const sure = await g.modalChoice('Quit to the title screen?', 'Progress since your last checkpoint will be lost unless you save first.', [
      { label: 'Save to the quick slot and quit', value: 'save', primary: true }, { label: 'Quit without saving', value: 'quit' }, { label: 'Cancel', value: 'cancel' }]);
    if (sure === 'save') { await g.saveTo('quick'); g.quitToTitle(); }
    if (sure === 'quit') g.quitToTitle();
  }
}

async function slotsModal(g: Game, mode: 'save' | 'load'): Promise<void> {
  let chosen: SaveRecord | null = null;
  const list = await g.saves.list();
  await g.modal((root, close) => {
    root.append(h('h2', { text: mode === 'save' ? 'Save game' : 'Load game' }));
    const grid = h('div', { class: 'grid cols-2' });
    for (const { slot, result } of list) {
      if (mode === 'save' && (slot === 'auto')) continue;
      const label = result.ok ? `${slotName(slot)} — ${result.record.payload.episodeTitle}, ${new Date(result.record.savedAt).toLocaleString()}` : `${slotName(slot)} — ${result.reason === 'empty' ? 'empty' : 'unreadable'}`;
      grid.append(btn(label, async () => {
        if (mode === 'save') { const ok = await g.saveTo(slot as Slot); g.toast(ok ? 'Saved' : 'Not saved', ok ? slotName(slot) : 'Nothing to save yet.'); close(); }
        else if (result.ok) { chosen = result.record; close(); }
      }, { class: 'btn', disabled: mode === 'load' && !result.ok }));
    }
    root.append(grid, h('div', { class: 'footer row' }, btn('Cancel', close, { class: 'btn' })));
  });
  if (chosen) { g.runner?.stop(); g.runner = null; await g.loadRecord(chosen); }
}

export { SLOTS };
