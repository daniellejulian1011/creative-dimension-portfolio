import { DEFAULT_BINDINGS, type Bindings } from './input/input.ts';

export interface GameSettings {
  textScale: number;          // 0.85 – 1.5
  textSpeed: number;          // characters per second; 0 = instant
  autoDelay: number;          // seconds after a line finishes in auto mode
  boxOpacity: number;         // dialogue box background alpha
  skipUnseen: boolean;
  master: number; music: number; ambience: number; sfx: number;
  jumpscares: boolean; jumpscareVolume: number;
  reducedMotion: boolean; reducedFlicker: boolean;
  contentNotes: boolean;
  quality: 'low' | 'medium' | 'high';
  deadZone: number; vibration: boolean;
  bindings: Bindings;
}

export const DEFAULT_SETTINGS: GameSettings = {
  textScale: 1, textSpeed: 45, autoDelay: 1.6, boxOpacity: 0.88, skipUnseen: false,
  master: 0.8, music: 0.6, ambience: 0.7, sfx: 0.8,
  jumpscares: true, jumpscareVolume: 0.6,
  reducedMotion: false, reducedFlicker: false,
  contentNotes: true,
  quality: 'high',
  deadZone: 0.35, vibration: true,
  bindings: structuredClone(DEFAULT_BINDINGS),
};
