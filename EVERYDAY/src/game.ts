// Game orchestration: owns the state, runs episodes through the Runner, and presents every
// instruction (stage, dialogue, choices, examine hotspots, roaming, puzzles, saves).
import type { EpisodeDef, Narrative, Op, Phase, Weather } from './narrative/types.ts';
import { Rules, emptyState, type GameStateData } from './narrative/state.ts';
import { Runner, type Position, type Presenter } from './narrative/runner.ts';
import { endingInputs, evaluateEnding } from './narrative/endings.ts';
import { Stage, STAGE_W, STAGE_H } from './render/stage.ts';
import { AudioEngine } from './audio/audio.ts';
import { Input, moveFocus, type Action } from './input/input.ts';
import { SaveManager, type Profile, type SavePayload, type SaveRecord, type SceneSnapshot, type Slot } from './save/save.ts';
import { ambientLine, onStreet, overheard, streetMood, whereabouts } from './world/neighbourhood.ts';
import type { GameSettings } from './settings.ts';
import { h, clear, btn, sleep, focusFirst, announce } from './ui/dom.ts';
import { runPuzzle } from './ui/puzzles.ts';
import { openNotebook } from './ui/notebook.ts';
import { playEnding } from './ui/ending.ts';
import { CONTENT_NOTES } from './ui/warnings.ts';

export interface Layers {
  stage: HTMLElement; title: HTMLElement; screen: HTMLElement; hud: HTMLElement; dialogue: HTMLElement; choices: HTMLElement;
  examine: HTMLElement; card: HTMLElement; modal: HTMLElement; ending: HTMLElement;
}

interface LogEntry { who: string; text: string; kind: string }

export class Game implements Presenter {
  readonly n: Narrative;
  readonly rules: Rules;
  readonly stage: Stage;
  readonly audio: AudioEngine;
  readonly input: Input;
  readonly saves: SaveManager;
  readonly L: Layers;
  settings: GameSettings;
  profile: Profile;
  state: GameStateData = emptyState();
  runner: Runner | null = null;
  episode: EpisodeDef | null = null;
  playerName = '';
  playSeconds = 0;
  auto = false;
  log: LogEntry[] = [];
  seen = new Set<string>();
  private lastSafe: { pos: Position; state: GameStateData; scene: SceneSnapshot } | null = null;
  private music: string | null = null;
  private ambience: string | null = null;
  private advance: (() => void) | null = null;
  private busy = false;
  onExitToTitle: () => void = () => {};
  saveSettings: () => void = () => {};
  applySettings?: () => void;
  private cancels = new Set<() => void>();

  /** Registers an in-flight prompt so a load or quit can abort it (pops its input, rejects its promise). */
  private track(cancel: () => void): () => void {
    this.cancels.add(cancel);
    return () => this.cancels.delete(cancel);
  }
  private cancelAll(): void { const c = [...this.cancels]; this.cancels.clear(); for (const f of c) f(); }

  constructor(n: Narrative, stage: Stage, audio: AudioEngine, input: Input, saves: SaveManager, layers: Layers, settings: GameSettings, profile: Profile) {
    this.n = n; this.rules = new Rules(n.data); this.stage = stage; this.audio = audio; this.input = input; this.saves = saves;
    this.L = layers; this.settings = settings; this.profile = profile;
  }

  get playing(): boolean { return this.runner !== null; }
  episodeById(id: string): EpisodeDef { return this.n.episodes.find((e) => e.id === id)!; }
  charName(id: string): string {
    const c = this.n.data.characters.characters.find((x) => x.id === id) ?? this.n.data.characters.offscreen.find((x) => x.id === id);
    return c ? c.short : id === 'YOU' ? 'You' : id;
  }

  // ------------------------------------------------------------------------------ flow
  async newGame(): Promise<void> {
    this.state = emptyState();
    this.playerName = ''; this.playSeconds = 0; this.log = [];
    await this.playFrom(this.n.episodes[0]!, { node: 'start', op: 0 }, true);
  }

  async startEpisode(id: string): Promise<void> {
    const saved = (this.profile as any).episodeStates?.[id] as GameStateData | undefined;
    this.state = saved ? structuredClone(saved) : emptyState();
    this.log = [];
    await this.playFrom(this.episodeById(id), { node: 'start', op: 0 }, true);
  }

  async loadRecord(rec: SaveRecord): Promise<void> {
    this.runner?.stop(); this.runner = null; this.cancelAll();
    const p = rec.payload;
    this.state = structuredClone(p.state);
    this.playerName = p.playerName; this.playSeconds = p.playSeconds; this.log = [];
    const ep = this.episodeById(p.position.episode);
    await this.restoreScene(p.scene);
    await this.playFrom(ep, { node: p.position.node, op: p.position.op }, false);
  }

  private async restoreScene(s: SceneSnapshot): Promise<void> {
    if (!s.loc) return;
    await this.stage.setScene(s.loc, s.time as Phase, s.weather as Weather);
    for (const c of s.cast) { await this.stage.enter(c.who, c.anchor, 'appear', c.expr); this.stage.setPose(c.who, c.pose); }
    for (const p of s.props) this.stage.setProp(p, true);
    this.stage.light = (s.light as Stage['light']) ?? 'on';
    this.music = s.music; this.ambience = s.ambience;
    this.audio.music(s.music); this.audio.ambience(s.ambience);
    this.updateWhere();
  }

  private async playFrom(ep: EpisodeDef, at: { node: string; op: number }, fresh: boolean): Promise<void> {
    this.episode = ep;
    this.showGameLayers();
    if (fresh) {
      await this.contentNotes(ep);
      this.stage.light = 'on';
      this.recordEpisodeStart(ep);
      await this.autosave({ episode: ep.id, node: 'start', op: 0 });
    }
    const runner = new Runner(ep, this.state, this.rules, this, at);
    this.runner = runner;
    let result: 'end' | 'ending' | 'stopped';
    try { result = await runner.run(); }
    catch (e) { if (this.runner !== runner || e instanceof Cancelled) return; console.error(e); this.fatal(String(e)); return; }
    if (this.runner !== runner) return; // replaced by a load or quit
    if (result === 'end') await this.episodeComplete(ep);
    else if (result === 'ending') { this.runner = null; this.quitToTitle(); }
  }

  private recordEpisodeStart(ep: EpisodeDef): void {
    const p = this.profile as Profile & { episodeStates?: Record<string, GameStateData> };
    if (!p.episodesReached.includes(ep.id)) p.episodesReached.push(ep.id);
    p.episodeStates = { ...(p.episodeStates ?? {}), [ep.id]: structuredClone(this.state) };
    void this.saves.saveProfile(p);
  }

  private async episodeComplete(ep: EpisodeDef): Promise<void> {
    const next = this.n.episodes.find((e) => e.number === ep.number + 1);
    this.runner = null;
    if (!next) { this.quitToTitle(); return; }
    await this.autosave({ episode: next.id, node: 'start', op: 0 }, true);
    const choice = await this.modalChoice(`End of Episode ${ep.number}`, `“${ep.title}” is complete. Your progress has been saved.`, [
      { label: `Continue to Episode ${next.number}: ${next.title}`, value: 'next', primary: true },
      { label: 'Return to the title screen', value: 'title' },
    ]);
    if (choice === 'next') await this.playFrom(next, { node: 'start', op: 0 }, true);
    else this.quitToTitle();
  }

  quitToTitle(): void {
    this.runner?.stop(); this.runner = null;
    this.cancelAll();
    this.advance = null;
    this.hideGameLayers();
    this.audio.ambience(null);
    this.onExitToTitle();
  }

  private fatal(msg: string): void {
    void this.modalChoice('Something went wrong', `The episode script stopped unexpectedly (${msg}). Your last autosave is intact.`, [{ label: 'Return to title', value: 'x', primary: true }])
      .then(() => this.quitToTitle());
  }

  showGameLayers(): void {
    this.L.title.hidden = true; this.L.screen.hidden = true; this.L.ending.hidden = true;
    this.L.hud.hidden = false;
    this.renderHud();
  }
  hideGameLayers(): void {
    for (const l of [this.L.hud, this.L.dialogue, this.L.choices, this.L.examine, this.L.card, this.L.modal]) { l.hidden = true; clear(l); }
  }

  // ------------------------------------------------------------------------------ HUD
  renderHud(): void {
    const hud = this.L.hud; clear(hud);
    hud.append(
      h('div', { class: 'where', id: 'where' }),
      h('div', { class: 'tools', role: 'toolbar', 'aria-label': 'Game menu' },
        btn('Notebook', () => void this.openNotebook(), { title: 'Notebook (N / Triangle)' }),
        btn('Log', () => void this.openLog(), { title: 'Dialogue history (L / Square)' }),
        btn('Auto', () => this.toggleAuto(), { id: 'autoBtn', 'aria-pressed': String(this.auto), title: 'Auto-advance (O / R2)' }),
        btn('Menu', () => void this.pause(), { title: 'Pause menu (P / Options)' })),
      h('div', { id: 'toasts', 'aria-live': 'polite' }),
      h('div', { id: 'saveicon' }));
    this.updateWhere();
  }

  private updateWhere(): void {
    const el = document.getElementById('where'); if (!el || !this.episode) return;
    const loc = this.stage.loc ? this.stage.loc.name : '';
    el.textContent = `${this.episode.day} · ${cap(this.stage.time)}${loc ? ' · ' + loc : ''}`;
  }

  toast(title: string, body: string): void {
    const box = document.getElementById('toasts'); if (!box) return;
    const t = h('div', { class: 'toast' }, h('b', { text: title }), body);
    box.append(t);
    setTimeout(() => t.remove(), 4200);
  }

  toggleAuto(): void {
    this.auto = !this.auto;
    document.getElementById('autoBtn')?.setAttribute('aria-pressed', String(this.auto));
    if (this.auto && this.advanceReady) this.advance?.();
  }
  private advanceReady = false;

  /** Global in-game actions (lowest handler while playing). */
  handleGlobal(a: Action): boolean {
    if (!this.playing || this.busy) return false;
    switch (a) {
      case 'menu': void this.pause(); return true;
      case 'notebook': void this.openNotebook(); return true;
      case 'log': void this.openLog(); return true;
      case 'auto': this.toggleAuto(); return true;
      case 'quicksave': void this.quickSave(); return true;
    }
    return false;
  }

  // ------------------------------------------------------------------------------ Presenter
  async scene(loc: string, time: Phase, weather: Weather): Promise<void> {
    this.stage.fadeTarget = 1;
    await sleep(this.settings.reducedMotion ? 60 : 380);
    await this.stage.setScene(loc, time, weather);
    this.ambienceExplicit = false; // a script's explicit 'ambience' line lasts until the next scene
    this.audio.ambience(this.ambienceFor(loc, time, weather));
    this.updateWhere();
    this.stage.fadeTarget = 0;
    await sleep(this.settings.reducedMotion ? 60 : 300);
  }

  private ambienceFor(loc: string, time: Phase, weather: Weather): string {
    if (this.ambience && this.ambienceExplicit) return this.ambience;
    const w = weather === 'storm' ? '_storm' : weather === 'rain' ? '_rain' : '';
    const id = (loc === 'street' ? 'street_' : 'house_') + time + w;
    this.ambience = id;
    return id;
  }
  private ambienceExplicit = false;

  async line(kind: 'say' | 'narr' | 'think' | 'you' | 'voice', text: string, who?: string, expr?: string, pose?: string): Promise<void> {
    this.markSafe();
    text = text.replaceAll('{name}', this.playerName || 'neighbour');
    if (kind === 'say' && who) { if (expr) this.stage.setExpr(who, expr.split(',')[0]!.trim()); if (pose) this.stage.setPose(who, pose); }
    const key = `${this.runner?.ep.id}:${this.runner?.node}:${(this.runner?.op ?? 1) - 1}`;
    const seenBefore = this.seen.has(key);
    this.seen.add(key);
    const name = kind === 'say' || kind === 'voice' ? this.charName(who!) : kind === 'you' ? (this.playerName || 'You') : '';
    this.log.push({ who: name, text, kind });
    if (this.log.length > 300) this.log.shift();
    await this.showLine(kind, text, name, kind === 'say' ? who : undefined, seenBefore);
  }

  /** Shows one line in the dialogue box with typewriter reveal and lip sync; resolves when advanced. */
  async showLine(kind: string, text: string, name: string, speaker?: string, seenBefore = true): Promise<void> {
    const layer = this.L.dialogue; clear(layer); layer.hidden = false;
    const textEl = h('div', { class: 'text ' + kind, 'aria-live': 'off' });
    const box = h('div', { class: 'box' + (speaker ? ' has-portrait' : ''), role: 'button', tabindex: '0', 'aria-label': `${name ? name + ': ' : ''}${text}. Press to continue.`, 'data-done': 'false' },
      speaker ? h('img', { class: 'portrait', src: `assets/portrait/${speaker}.webp`, alt: '' }) : null,
      name ? h('div', { class: 'name', text: name }) : null,
      textEl, h('div', { class: 'more', text: '▼ continue' }));
    layer.append(box);
    announce(`${name ? name + ': ' : ''}${text}`);
    const inScene = speaker && this.stage.actors.has(speaker);
    if (inScene) this.stage.speak(speaker!, text);

    let done = false; let skipReveal = false;
    const finishReveal = () => { skipReveal = true; };
    let resolveAdv!: () => void;
    const advanced = new Promise<void>((r) => { resolveAdv = r; });
    let rejectAdv!: (e: unknown) => void;
    const advanced2 = new Promise<void>((_r, j) => { rejectAdv = j; });
    const onAdvance = () => { if (!done) finishReveal(); else resolveAdv(); };
    box.addEventListener('click', onAdvance);
    const pop = this.input.push((a) => {
      if (a === 'confirm') { onAdvance(); return true; }
      return this.handleGlobal(a) ? true : a === 'back' ? true : false;
    });
    box.focus({ preventScroll: true });
    let cancelled = false;
    const untrack = this.track(() => { cancelled = true; pop(); rejectAdv(new Cancelled()); });

    // typewriter
    const speed = this.settings.textSpeed;
    const skipping = () => this.input.isHeld('skip') && (seenBefore || this.settings.skipUnseen);
    if (speed <= 0) textEl.textContent = text;
    else {
      let shown = 0; let acc = 0; let last = performance.now();
      await new Promise<void>((res) => {
        const step = (now: number) => {
          const dt = (now - last) / 1000; last = now;
          if (skipReveal || skipping() || cancelled) { textEl.textContent = text; res(); return; }
          acc += dt * speed;
          const n = Math.min(text.length, Math.floor(acc));
          if (n > shown) {
            const ch = text[n - 1]!;
            if (inScene) this.stage.mouthFor(speaker!, ch);
            shown = n; textEl.textContent = text.slice(0, n);
            if (/[.!?—]/.test(ch)) acc -= speed * 0.12;   // natural pauses at punctuation
          }
          if (shown >= text.length) { res(); return; }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    }
    if (inScene) this.stage.stopSpeaking();
    done = true; box.dataset.done = 'true';
    this.advanceReady = true;
    this.advance = resolveAdv;
    const autoTimer = this.auto || skipping()
      ? setTimeout(() => resolveAdv(), skipping() ? 40 : (this.settings.autoDelay * 1000 + text.length * 18))
      : null;
    // holding skip keeps going even if it was pressed after the reveal
    const skipPoll = setInterval(() => { if (skipping()) resolveAdv(); }, 60);
    try { await Promise.race([advanced, advanced2]); }
    finally { clearInterval(skipPoll); if (autoTimer) clearTimeout(autoTimer); untrack(); }
    this.advanceReady = false; this.advance = null;
    pop();
    box.removeEventListener('click', onAdvance);
    layer.hidden = true;
    this.audio.sfx('click');
  }

  async choice(prompt: string | undefined, options: { label: string; index: number }[]): Promise<number> {
    this.markSafe();
    const layer = this.L.choices; clear(layer); layer.hidden = false;
    if (prompt) layer.append(h('div', { class: 'prompt', text: prompt }));
    const pick = await new Promise<number>((resolve, reject) => {
      let pop: () => void = () => {};
      const numKey = (e: KeyboardEvent) => { const k = Number(e.key); if (k >= 1 && k <= options.length) { e.preventDefault(); done(options[k - 1]!.index); } };
      const done = (v: number) => { untrack(); pop(); removeEventListener('keydown', numKey); resolve(v); };
      const untrack = this.track(() => { pop(); removeEventListener('keydown', numKey); reject(new Cancelled()); });
      options.forEach((o, i) => layer.append(btn('', () => done(o.index), { 'data-k': i })));
      layer.querySelectorAll('button').forEach((b, i) => { b.append(h('span', { class: 'num', 'aria-hidden': 'true', text: String(i + 1) }), options[i]!.label); });
      pop = this.input.push((a) => {
        if (a === 'up' || a === 'down' || a === 'left' || a === 'right') { moveFocus(layer, a); return true; }
        if (a === 'confirm') { (document.activeElement as HTMLElement | null)?.click(); return true; }
        this.handleGlobal(a);
        return true;
      });
      addEventListener('keydown', numKey);
      focusFirst(layer);
    });
    const label = options.find((o) => o.index === pick)?.label ?? '';
    this.log.push({ who: 'You chose', text: label, kind: 'choice' });
    clear(layer); layer.hidden = true;
    this.audio.sfx('click');
    return pick;
  }

  async examine(prompt: string | undefined, spots: { spot: string; label: string; leave: boolean; index: number; seen: boolean }[]): Promise<number> {
    this.markSafe();
    const loc = this.stage.loc!;
    const layer = this.L.examine; clear(layer); layer.hidden = false;
    const pick = await new Promise<number>((resolve, reject) => {
      let pop: () => void = () => {};
      const untrack = this.track(() => { pop(); reject(new Cancelled()); });
      const done = (i: number) => { untrack(); pop(); resolve(i); };
      for (const s of spots) {
        const r = loc.hotspots[s.spot];
        if (!r) continue;
        layer.append(h('button', {
          type: 'button', class: 'spot' + (s.seen ? ' seen' : ''), 'aria-label': s.label + (s.seen ? ' (looked at)' : ''),
          style: `left:${r[0]}px;top:${r[1]}px;width:${r[2] - r[0]}px;height:${r[3] - r[1]}px`, onclick: () => done(s.index),
        }, h('span', { class: 'chip', text: s.label })));
      }
      const list = h('div', { class: 'list', role: 'group', 'aria-label': prompt ?? 'Look around' });
      if (prompt) list.append(h('div', { class: 'prompt', text: prompt }));
      for (const s of spots) list.append(btn(s.label + (s.seen && !s.leave ? ' ✓' : ''), () => done(s.index), { class: 'btn small' + (s.leave ? ' leave' : '') }));
      layer.append(list);
      pop = this.input.push((a) => {
        if (a === 'up' || a === 'down' || a === 'left' || a === 'right') { moveFocus(list, a); return true; }
        if (a === 'confirm') { (document.activeElement as HTMLElement | null)?.click(); return true; }
        return this.handleGlobal(a) ? true : true;
      });
      focusFirst(list, 'button');
    });
    clear(layer); layer.hidden = true;
    this.audio.sfx('click');
    return pick;
  }

  async stageOp(op: Op): Promise<void> {
    const s = this.stage;
    switch (op.op) {
      case 'enter': await s.enter(op.who!, op.anchor!, op.style!, op.expr ?? 'neutral'); break;
      case 'exit': await s.exit(op.who!, op.style!); break;
      case 'move': await s.move(op.who!, op.anchor!); break;
      case 'pose': s.setPose(op.who!, op.state!); break;
      case 'face': s.setExpr(op.who!, op.expr!); break;
      case 'look': s.setLook(op.who!, op.target!); break;
      case 'prop': s.setProp(op.id!, op.on !== false); break;
      case 'light':
        if (op.mode === 'lightning') s.flashLightning();
        else { s.light = op.mode as Stage['light']; if (op.mode === 'off') { this.audio.sfx('power_out'); this.input.rumble(0.6, 0.3, 300); } }
        break;
      case 'camera':
        if (op.mode === 'shake') { s.cameraShake(Number(op.arg ?? 1)); this.input.rumble(0.8, 0.4, 250); }
        else if (op.mode === 'zoom') s.cameraZoom(Number(op.arg ?? 1.08));
        else s.cameraZoom(1);
        break;
      case 'phone':
        if (op.state === 'ring') { this.audio.sfx('phone_ring'); this.input.rumble(0.2, 0.5, 600); }
        break;
      case 'time': s.setTime(op.phase!); this.audio.ambience(this.ambienceFor(s.loc!.id, op.phase!, s.weather)); this.updateWhere(); break;
      case 'kill': case 'depart': s.remove(op.who!); break;
      case 'return': break;
    }
  }

  sound(op: Op): void {
    switch (op.op) {
      case 'music': this.music = op.id === 'off' ? null : op.id!; this.audio.music(this.music); break;
      case 'ambience': this.ambienceExplicit = op.id !== 'auto'; this.ambience = op.id === 'off' ? null : op.id!; this.audio.ambience(this.ambience); break;
      case 'sfx': this.audio.sfx(op.id!); break;
      case 'jumpscare':
        this.audio.jumpscare();
        if (this.settings.jumpscares) { this.stage.cameraShake(1.2); this.input.rumble(1, 1, 400); }
        break;
    }
  }

  async card(text: string, sub?: string): Promise<void> {
    const l = this.L.card; clear(l); l.hidden = false;
    l.append(h('div', {}, h('div', { class: 't', text }), sub ? h('div', { class: 's', text: sub }) : null));
    announce(sub ? `${text}. ${sub}` : text);
    const skip = new Promise<void>((r) => { const pop = this.input.push((a) => { if (a === 'confirm' || a === 'back') { pop(); r(); } return true; }); l.onclick = () => { pop(); r(); }; setTimeout(() => { pop(); r(); }, 2300); });
    await skip;
    l.hidden = true; clear(l);
  }

  async wait(seconds: number): Promise<void> { if (!this.input.isHeld('skip')) await sleep(seconds * 1000); }

  async inspect(ref: string, caption?: string): Promise<void> {
    const ev = this.n.data.evidence.evidence.find((e) => e.id === ref);
    const art = ev ? ev.art : ref;
    const title = ev ? ev.title : caption ?? '';
    await this.modal((root, close) => {
      root.append(h('h2', { text: title || 'Look closer' }));
      if (art) root.append(h('img', { class: 'inspect-art', src: `assets/obj/${art}.webp`, alt: ev?.text ?? caption ?? title }));
      if (caption || ev) root.append(h('p', { text: caption ?? ev!.text }));
      root.append(h('div', { class: 'footer row' }, btn('Done', close, { class: 'btn primary', 'data-autofocus': true })));
    });
  }

  async evidence(id: string): Promise<void> {
    const ev = this.n.data.evidence.evidence.find((e) => e.id === id);
    if (!ev) return;
    this.audio.sfx('evidence');
    this.input.rumble(0.1, 0.35, 120);
    this.toast(`New ${ev.kind}`, ev.title);
    // newly completed corroborations / conclusions are announced too
    for (const c of this.n.data.evidence.corroborations) if (c.facts.includes(id) && c.facts.every((f) => this.state.evidence.includes(f))) this.toast('Corroborated', c.statement);
    for (const c of this.n.data.evidence.conclusions) if (c.requires.includes(id) && c.requires.every((f) => this.state.evidence.includes(f))) this.toast('Established', c.title);
    const rm = this.profile.replayMemory;
    if (rm.enabled) rm.notes['ev:' + id] = '1';
  }

  memory(key: string, _text: string): void { void key; }

  async puzzle(id: string): Promise<void> {
    const pz = this.n.data.puzzles.puzzles.find((p) => p.id === id)!;
    this.L.dialogue.hidden = true;
    await runPuzzle(this, pz);
  }

  async roam(phase: Phase): Promise<void> {
    const s = this.stage;
    const ep = this.episode!;
    if (s.loc?.id !== 'street' || s.time !== phase) await this.scene('street', phase, s.loc?.id === 'street' ? s.weather : 'clear');
    const people = onStreet(this.n.data, this.state, ep.day, phase);
    const where = whereabouts(this.n.data, this.state, ep.day, phase);
    const available = where.filter((p) => p.place === 'street' || p.place === 'home').map((p) => p.who);
    const conv = overheard(this.n.data, this.state, available, ep.number, phase);
    const shown = new Set(people.map((p) => p.who));
    for (const p of people) await s.enter(p.who, p.anchor!, 'appear');
    if (conv) {
      const free = Object.keys(s.loc!.anchors).filter((a) => !['porch_door', 'far', 'across'].includes(a) && !people.some((p) => p.anchor === a));
      for (const c of conv.conv.cast) if (!shown.has(c) && free.length) { await s.enter(c, free.shift()!, 'appear'); shown.add(c); }
    }
    const mood = streetMood(this.n.data, ep.number);
    if (mood) await this.showLine('narr', mood, '');
    let convDone = !conv;
    for (;;) {
      const options: { label: string; act: () => Promise<void> }[] = [];
      for (const who of shown) {
        const amb = ambientLine(this.n.data, this.state, who, ep.number, phase);
        options.push({
          label: `Talk to ${this.charName(who)}${amb ? '' : ' (nothing new)'}`,
          act: async () => {
            if (amb) {
              this.state.heard.push(amb.key);
              if (amb.line.expr) s.setExpr(who, amb.line.expr);
              if (amb.line.pose) s.setPose(who, amb.line.pose);
              s.setLook(who, 'player');
              this.log.push({ who: this.charName(who), text: amb.line.text, kind: 'say' });
              await this.showLine('say', amb.line.text, this.charName(who), who);
            } else await this.showLine('narr', `${this.charName(who)} gives you a nod. There's nothing more to say right now.`, '');
          },
        });
      }
      if (!convDone && conv) options.push({
        label: `Listen: ${conv.conv.cast.map((c) => this.charName(c)).join(' and ')}`,
        act: async () => {
          convDone = true; this.state.heard.push(conv.key);
          for (const [w, t] of conv.conv.lines) { this.log.push({ who: this.charName(w), text: t, kind: 'say' }); await this.showLine('say', t, this.charName(w), w); }
        },
      });
      const leave = { label: 'Move on', act: async () => {} };
      options.push(leave);
      const pick = await this.roamMenu(options.map((o) => o.label), people.length + (conv ? conv.conv.cast.length : 0) === 0);
      if (pick === options.length - 1) break;
      await options[pick]!.act();
    }
    for (const who of shown) s.remove(who);
  }

  private roamMenu(labels: string[], empty: boolean): Promise<number> {
    const layer = this.L.examine; clear(layer); layer.hidden = false;
    return new Promise<number>((resolve, reject) => {
      let pop: () => void = () => {};
      const untrack = this.track(() => { pop(); reject(new Cancelled()); });
      const done = (i: number) => { untrack(); pop(); clear(layer); layer.hidden = true; resolve(i); };
      // clickable residents on the street
      labels.forEach((l, i) => {
        const m = /^Talk to (\w+)/.exec(l);
        if (!m) return;
        const id = this.n.data.characters.characters.find((c) => c.short === m[1])?.id;
        const box = id ? this.stage.actorBox(id) : null;
        if (box) layer.append(h('button', { type: 'button', class: 'spot', 'aria-label': l, style: `left:${box[0]}px;top:${box[1]}px;width:${box[2] - box[0]}px;height:${box[3] - box[1]}px`, onclick: () => done(i) }, h('span', { class: 'chip', text: l })));
      });
      const list = h('div', { class: 'list', role: 'group', 'aria-label': 'Juniper Way' },
        h('div', { class: 'prompt', text: empty ? 'Nobody is around right now.' : 'Juniper Way. Who do you stop for?' }));
      labels.forEach((l, i) => list.append(btn(l, () => done(i), { class: 'btn small' + (i === labels.length - 1 ? ' leave' : '') })));
      layer.append(list);
      pop = this.input.push((a) => {
        if (a === 'up' || a === 'down' || a === 'left' || a === 'right') { moveFocus(list, a); return true; }
        if (a === 'confirm') { (document.activeElement as HTMLElement | null)?.click(); return true; }
        return this.handleGlobal(a) ? true : true;
      });
      focusFirst(list, 'button');
    });
  }

  async namePrompt(): Promise<void> {
    await this.modal((root, close) => {
      const inp = h('input', { type: 'text', maxlength: '20', 'aria-label': 'Your first name', value: this.playerName, autocomplete: 'off', 'data-autofocus': true });
      const ok = () => { this.playerName = (inp as HTMLInputElement).value.trim().slice(0, 20); close(); };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
      root.append(h('h2', { text: 'What do your neighbours call you?' }),
        h('p', { text: 'Optional. Your name is only used in a few lines and is stored with your save on this device. Leave it empty to stay anonymous.' }),
        inp, h('div', { class: 'footer row' }, btn('Continue', ok, { class: 'btn primary' })));
    }, false);
  }

  async checkpoint(pos: Position): Promise<void> { await this.autosave(pos); }

  hideUi(): void { this.L.dialogue.hidden = true; this.L.hud.hidden = true; }

  async ending(): Promise<void> {
    const id = evaluateEnding(endingInputs(this.state, this.rules));
    if (!this.profile.endingsSeen.includes(id)) this.profile.endingsSeen.push(id);
    await this.saves.saveProfile(this.profile);
    const def = this.n.data.endings.endings.find((e) => e.id === id)!;
    this.hideGameLayers();
    await playEnding(this, def, false);
  }

  // ------------------------------------------------------------------------------ saving
  private markSafe(): void {
    if (!this.runner) return;
    this.lastSafe = { pos: { episode: this.runner.ep.id, node: this.runner.node, op: this.runner.op - 1 }, state: structuredClone(this.state), scene: this.snapshot() };
  }

  snapshot(): SceneSnapshot {
    const s = this.stage;
    return { loc: s.loc?.id ?? null, time: s.time, weather: s.weather, cast: s.snapshotCast(), props: [...s.props], music: this.music, ambience: this.ambience, light: s.light };
  }

  private payload(pos: Position, state: GameStateData, scene: SceneSnapshot): SavePayload {
    return { position: pos, state, scene, playSeconds: Math.round(this.playSeconds), episodeTitle: this.episodeById(pos.episode).title, playerName: this.playerName };
  }

  async autosave(pos: Position, atEpisodeStart = false): Promise<void> {
    const scene = atEpisodeStart ? { loc: null, time: 'morning', weather: 'clear', cast: [], props: [], music: null, ambience: null, light: 'on' } : this.snapshot();
    try {
      await this.saves.write('auto', this.payload(pos, structuredClone(this.state), scene));
      const icon = document.getElementById('saveicon');
      if (icon) { icon.textContent = 'Saved'; setTimeout(() => { icon.textContent = ''; }, 1600); }
      await this.saves.kv.set('seen', JSON.stringify([...this.seen]));
    } catch (e) { this.toast('Save failed', String(e)); }
  }

  async saveTo(slot: Slot): Promise<boolean> {
    const s = this.lastSafe;
    if (!s) return false;
    try { await this.saves.write(slot, this.payload(s.pos, s.state, s.scene)); return true; } catch (e) { this.toast('Save failed', String(e)); return false; }
  }

  async quickSave(): Promise<void> { if (await this.saveTo('quick')) this.toast('Quick save', 'Saved to the quick slot.'); }

  // ------------------------------------------------------------------------------ menus in game
  async pause(): Promise<void> {
    if (this.busy) return;
    const { openPause } = await import('./ui/screens.ts');
    this.busy = true;
    try { await openPause(this); } finally { this.busy = false; }
  }

  async openNotebook(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try { await openNotebook(this); } finally { this.busy = false; }
  }

  async openLog(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.modal((root, close) => {
        root.append(h('h2', { text: 'Dialogue history' }));
        const list = h('div', { class: 'body', style: 'max-height:640px;overflow:auto', tabindex: '0', 'aria-label': 'Dialogue history' });
        for (const e of this.log.slice(-150)) list.append(h('p', { style: e.kind === 'think' ? 'font-style:italic' : '' }, e.who ? h('b', { text: e.who + ': ' }) : '', e.text));
        root.append(list, h('div', { class: 'footer row' }, btn('Close', close, { class: 'btn primary', 'data-autofocus': true })));
        setTimeout(() => { list.scrollTop = list.scrollHeight; }, 0);
      });
    } finally { this.busy = false; }
  }

  /** Generic modal; resolves when `close` is called (or Back is pressed if closable). */
  modal(build: (root: HTMLElement, close: () => void) => void, closable = true, wide = false): Promise<void> {
    const back = h('div', { class: 'layer modal-back', role: 'dialog', 'aria-modal': 'true' });
    const root = h('div', { class: 'modal', style: wide ? 'max-width:1500px' : '' });
    back.append(root);
    this.L.modal.hidden = false;
    this.L.modal.append(back);
    const prevFocus = document.activeElement as HTMLElement | null;
    return new Promise<void>((resolve) => {
      let pop: () => void = () => {};
      const close = () => { pop(); back.remove(); if (!this.L.modal.childElementCount) this.L.modal.hidden = true; prevFocus?.focus?.({ preventScroll: true }); resolve(); };
      build(root, close);
      const label = root.querySelector('h2')?.textContent; if (label) back.setAttribute('aria-label', label);
      pop = this.input.push((a) => {
        if (a === 'back' && closable) { close(); return true; }
        if (a === 'up' || a === 'down' || a === 'left' || a === 'right') {
          const t = document.activeElement as HTMLElement | null;
          if (t && t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'range' && (a === 'left' || a === 'right')) { (t as HTMLInputElement).stepUp(a === 'right' ? 1 : -1); t.dispatchEvent(new Event('input', { bubbles: true })); return true; }
          moveFocus(root, a); return true;
        }
        if (a === 'confirm') { (document.activeElement as HTMLElement | null)?.click(); return true; }
        if (a === 'tabPrev' || a === 'tabNext') { root.dispatchEvent(new CustomEvent('tab', { detail: a === 'tabNext' ? 1 : -1 })); return true; }
        if (a === 'hint') { root.dispatchEvent(new CustomEvent('hint')); return true; }
        return true;
      });
      focusFirst(root);
    });
  }

  async modalChoice<T extends string>(title: string, text: string, options: { label: string; value: T; primary?: boolean }[]): Promise<T> {
    let result = options[options.length - 1]!.value;
    await this.modal((root, close) => {
      root.append(h('h2', { text: title }), h('p', { text }));
      const row = h('div', { class: 'grid' });
      options.forEach((o, i) => row.append(btn(o.label, () => { result = o.value; close(); }, { class: 'btn' + (o.primary ? ' primary' : ''), ...(i === 0 ? { 'data-autofocus': true } : {}) })));
      root.append(row);
    }, false);
    return result;
  }

  private async contentNotes(ep: EpisodeDef): Promise<void> {
    const notes = CONTENT_NOTES[ep.id] ?? [];
    if (!this.settings.contentNotes || notes.length === 0) return;
    await this.modal((root, close) => {
      root.append(h('h2', { text: `Episode ${ep.number}: ${ep.title}` }), h('p', { text: 'Content notes for this episode:' }),
        h('ul', { style: 'font-size:21px;line-height:1.6;color:var(--paper-2);margin:0' }, ...notes.map((n) => h('li', { text: n }))),
        h('p', { style: 'font-size:17px', text: 'You can turn these notes off, soften jump scares or reduce flashing in Settings.' }),
        h('div', { class: 'footer row' }, btn('Begin', close, { class: 'btn primary', 'data-autofocus': true })));
    }, false);
  }

  tick(dt: number): void { if (this.playing) this.playSeconds += dt; }
}

export class Cancelled extends Error { constructor() { super('cancelled'); } }

function cap(s: string): string { return s.charAt(0).toUpperCase() + s.slice(1); }
export { STAGE_W, STAGE_H };
