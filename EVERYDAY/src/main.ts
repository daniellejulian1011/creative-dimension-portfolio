// Entry point. Builds the stage, loads settings and saves, and shows the static title screen.
import narrativeJson from '../content/compiled/narrative.json';
import rigJson from '../assets-src/characters/rig-landmarks.json';
import type { Narrative } from './narrative/types.ts';
import type { RigLandmarks } from './render/rig.ts';
import { Stage, Images, STAGE_W, STAGE_H } from './render/stage.ts';
import { AudioEngine } from './audio/audio.ts';
import { Input } from './input/input.ts';
import { SaveManager, openStorage } from './save/save.ts';
import { Game, type Layers } from './game.ts';
import { DEFAULT_SETTINGS, type GameSettings } from './settings.ts';
import { showTitle } from './ui/screens.ts';
import { h } from './ui/dom.ts';

declare const BUILD_INFO: { version: string; sourceHash: string; built: string };

async function main(): Promise<void> {
  const narrative = narrativeJson as unknown as Narrative;
  const viewport = document.getElementById('viewport')!;
  const stageEl = h('div', { id: 'stage' });
  const canvas = h('canvas', { id: 'scene', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  const layer = (id: string, extra: Record<string, string> = {}) => h('div', { id, class: 'layer', hidden: true, ...extra });
  const L: Layers = {
    stage: stageEl,
    examine: layer('examine'), dialogue: layer('dialogue'), choices: layer('choices', { role: 'group', 'aria-label': 'Choices' }),
    hud: layer('hud'), card: layer('card', { 'aria-live': 'polite' }), ending: layer('ending'),
    title: layer('title', { role: 'main', 'aria-label': 'Everyday — title screen' }), screen: layer('screen'), modal: layer('modal'),
  };
  stageEl.append(canvas, L.examine, L.hud, L.dialogue, L.choices, L.card, L.ending, L.title, L.screen, L.modal, h('div', { id: 'live', class: 'sr-only', 'aria-live': 'polite' }));
  viewport.append(stageEl);
  document.getElementById('noscript-msg')?.remove();

  const fit = () => {
    const s = Math.min(innerWidth / STAGE_W, innerHeight / STAGE_H);
    stageEl.style.transform = `translate(${(innerWidth - STAGE_W * s) / 2}px, ${(innerHeight - STAGE_H * s) / 2}px) scale(${s})`;
  };
  addEventListener('resize', fit); fit();

  const kv = await openStorage();
  const saves = new SaveManager(kv);
  const settings: GameSettings = await saves.getSettings(structuredClone(DEFAULT_SETTINGS));
  const profile = await saves.profile();
  const input = new Input(settings.bindings);
  const audio = new AudioEngine();
  const images = new Images('');
  const stage = new Stage(canvas, narrative.data, images, rigJson as unknown as Record<string, RigLandmarks>);
  const game = new Game(narrative, stage, audio, input, saves, L, settings, profile);
  try { game.seen = new Set(JSON.parse((await kv.get('seen')) ?? '[]')); } catch { /* fresh */ }

  const apply = () => {
    const S = game.settings;
    const root = document.documentElement.style;
    root.setProperty('--text-scale', String(S.textScale));
    root.setProperty('--box-alpha', String(S.boxOpacity));
    document.documentElement.classList.toggle('reduce-motion', S.reducedMotion);
    Object.assign(audio.vol, { master: S.master, music: S.music, ambience: S.ambience, sfx: S.sfx, jumpscare: S.jumpscareVolume });
    audio.jumpscares = S.jumpscares; audio.applyVolumes();
    stage.settings.reducedMotion = S.reducedMotion; stage.settings.reducedFlicker = S.reducedFlicker;
    if (stage.settings.quality !== S.quality) stage.setQuality(S.quality);
    input.bindings = S.bindings; input.deadZone = S.deadZone; input.vibrationEnabled = S.vibration;
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches && !(await kv.get('settings'))) settings.reducedMotion = true;
  game.applySettings = apply;
  game.saveSettings = () => { apply(); void saves.setSettings(game.settings); };
  game.onExitToTitle = () => void showTitle(game);
  apply();

  // Audio can only start after a user gesture.
  const unlock = () => { audio.unlock(); removeEventListener('pointerdown', unlock, true); removeEventListener('keydown', unlock, true); };
  addEventListener('pointerdown', unlock, true); addEventListener('keydown', unlock, true);
  // Global in-game shortcuts sit at the bottom of the input stack.
  input.push((a) => game.handleGlobal(a));

  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    input.poll(dt);
    if (game.playing || !L.ending.hidden) { stage.update(dt); stage.draw(); }
    game.tick(dt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  (globalThis as any).__everyday = { game, build: typeof BUILD_INFO !== 'undefined' ? BUILD_INFO : null };
  await showTitle(game);
  document.documentElement.dataset.ready = '1';
}

main().catch((e) => {
  console.error(e);
  const v = document.getElementById('viewport');
  if (v) v.textContent = 'EVERYDAY could not start: ' + String(e);
});
