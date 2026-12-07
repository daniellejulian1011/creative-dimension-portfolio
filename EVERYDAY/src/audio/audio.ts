// All sound in EVERYDAY is synthesised at runtime with the Web Audio API: no recorded or
// third-party audio is shipped. Music is a small generative sequencer (scales, chord loops,
// named motifs); ambiences are filtered noise and simple voices; effects are one-shot patches.

type Mode = 'major' | 'minor' | 'dorian' | 'mixolydian' | 'phrygian' | 'lydian' | 'locrian';
const MODES: Record<Mode, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], locrian: [0, 1, 3, 5, 6, 8, 10],
};
const KEYS: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, Eb: 3, E: 4, F: 5, 'F#': 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };

export interface MusicSpec { key: string; mode: string; tempo: number; motif: string; voice: string; [k: string]: unknown }

// Scale-degree motifs (0 = tonic; null = rest). Each is a recognisable four-bar idea.
const MOTIFS: Record<string, (number | null)[]> = {
  street: [0, 2, 4, null, 4, 5, 4, 2, 0, null, 1, 2, 0, null, null, null],
  nadia: [4, null, 3, 2, 3, null, 4, null, 2, null, 1, 0, 1, null, null, null],
  ruth: [0, 4, null, 3, 2, null, 1, null, 0, 2, null, 4, 5, null, 4, null],
  ledger: [0, null, 0, 1, 2, null, 2, 3, 4, null, 3, 2, 1, null, null, null],
  drone: [0, null, null, null, null, null, null, null, -1, null, null, null, null, null, null, null],
  tension: [0, 1, null, 0, null, 6, null, null, 0, 1, null, 2, null, 1, null, null],
};

export const MUSIC_CUES: Record<string, MusicSpec> = {
  juniper_theme: { key: 'D', mode: 'major', tempo: 76, motif: 'street', voice: 'piano_soft' },
  investigation: { key: 'A', mode: 'dorian', tempo: 68, motif: 'ledger', voice: 'piano_dry' },
  grief: { key: 'A', mode: 'minor', tempo: 56, motif: 'nadia', voice: 'strings_low' },
  unease: { key: 'E', mode: 'phrygian', tempo: 60, motif: 'tension', voice: 'strings_low' },
  dread: { key: 'C#', mode: 'locrian', tempo: 48, motif: 'drone', voice: 'noise_wind' },
  ruth_theme: { key: 'F', mode: 'major', tempo: 70, motif: 'ruth', voice: 'piano_far' },
  nadia_piano: { key: 'G', mode: 'minor', tempo: 64, motif: 'nadia', voice: 'piano_bright' },
  last_night: { key: 'F#', mode: 'locrian', tempo: 92, motif: 'tension', voice: 'strings_low' },
  menu: { key: 'D', mode: 'minor', tempo: 58, motif: 'ruth', voice: 'music_box', detune: true },
};

export interface Volumes { master: number; music: number; ambience: number; sfx: number; jumpscare: number }

export class AudioEngine {
  ctx: AudioContext | null = null;
  private buses: Record<string, GainNode> = {};
  private musicTimer: number | null = null;
  private musicNodes: AudioNode[] = [];
  private ambNodes: AudioScheduledSourceNode[] = [];
  private ambTimers: number[] = [];
  currentMusic: string | null = null;
  currentAmbience: string | null = null;
  vol: Volumes = { master: 0.8, music: 0.6, ambience: 0.7, sfx: 0.8, jumpscare: 0.6 };
  jumpscares = true;
  private noiseBuf: AudioBuffer | null = null;

  /** Must be called from a user gesture (browsers block audio until then). */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
    if (!AC) return;
    const ctx: AudioContext = new AC();
    this.ctx = ctx;
    const master = ctx.createGain(); master.connect(ctx.destination);
    // gentle limiter so stacked layers never clip
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -10; comp.ratio.value = 6; comp.connect(master);
    this.buses.master = master;
    for (const b of ['music', 'ambience', 'sfx', 'jumpscare']) { const g = ctx.createGain(); g.connect(comp); this.buses[b] = g; }
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < len; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; d[i] = seed / 0x3fffffff - 1; }
    this.applyVolumes();
    if (this.currentMusic) { const m = this.currentMusic; this.currentMusic = null; this.music(m); }
    if (this.currentAmbience) { const a = this.currentAmbience; this.currentAmbience = null; this.ambience(a); }
  }

  applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.buses.master!.gain.setTargetAtTime(this.vol.master, t, 0.05);
    this.buses.music!.gain.setTargetAtTime(this.vol.music * 0.5, t, 0.1);
    this.buses.ambience!.gain.setTargetAtTime(this.vol.ambience * 0.45, t, 0.1);
    this.buses.sfx!.gain.setTargetAtTime(this.vol.sfx * 0.7, t, 0.05);
    this.buses.jumpscare!.gain.setTargetAtTime(this.vol.jumpscare * 0.7, t, 0.05);
  }

  // ---------------------------------------------------------------------------- music
  music(id: string | null, spec?: MusicSpec): void {
    if (id === this.currentMusic && !spec) return;
    this.stopMusic();
    this.currentMusic = id && id !== 'off' ? id : null;
    const s = spec ?? (id ? MUSIC_CUES[id] : undefined);
    if (!this.ctx || !s || !this.currentMusic) return;
    this.playSpec(s);
  }

  private stopMusic(): void {
    if (this.musicTimer !== null) clearInterval(this.musicTimer);
    this.musicTimer = null;
    if (this.ctx) for (const n of this.musicNodes) { try { (n as GainNode).gain?.setTargetAtTime(0, this.ctx.currentTime, 0.4); } catch { /* ignore */ } }
    const old = this.musicNodes; this.musicNodes = [];
    setTimeout(() => old.forEach((n) => { try { n.disconnect(); } catch { /* ignore */ } }), 2500);
  }

  private playSpec(s: MusicSpec): void {
    const ctx = this.ctx!;
    const out = ctx.createGain(); out.gain.value = 0; out.connect(this.buses.music!);
    out.gain.setTargetAtTime(1, ctx.currentTime, 1.2);
    this.musicNodes.push(out);
    const scale = MODES[(s.mode as Mode) in MODES ? (s.mode as Mode) : 'minor'];
    const root = 50 + (KEYS[s.key] ?? 2); // around D3
    const motif = MOTIFS[s.motif] ?? MOTIFS.street!;
    const beat = 60 / s.tempo;
    const step = beat / 2;
    const prog = s.mode === 'major' || s.mode === 'lydian' || s.mode === 'mixolydian' ? [0, 5, 3, 4] : [0, 5, 3, 6];
    const detune = s.detune ? 18 : 0;
    let i = 0;
    let next = ctx.currentTime + 0.2;
    const note = (deg: number, oct: number) => root + oct * 12 + scale[((deg % 7) + 7) % 7]! + 12 * Math.floor(deg / 7);
    const tick = () => {
      if (!this.ctx) return;
      while (next < ctx.currentTime + 0.6) {
        const bar = Math.floor(i / 8) % prog.length;
        const chordRoot = prog[bar]!;
        if (i % 8 === 0) {
          // pad chord: root, third, fifth
          for (const d of [0, 2, 4]) this.voice(s.voice.startsWith('strings') || s.voice === 'noise_wind' ? 'pad' : 'pad_soft', midi(note(chordRoot + d, -1)), next, beat * 4.2, 0.08, out, detune);
        }
        const m = motif[i % motif.length];
        if (m !== null && m !== undefined && !(s.unresolved && i % 64 > 56)) {
          this.voice(s.voice, midi(note(m, 1)), next, step * 1.8, 0.16, out, detune);
        }
        if (s.coda === 'birdsong' && i % 16 === 7) this.chirp(next, out);
        next += step; i++;
        if (s.cutoff && i > 96) { this.stopMusic(); return; }
      }
    };
    tick();
    this.musicTimer = setInterval(tick, 120) as unknown as number;
  }

  private voice(kind: string, freq: number, t: number, dur: number, amp: number, out: AudioNode, detune = 0): void {
    const ctx = this.ctx!;
    const g = ctx.createGain(); g.connect(out);
    const o = ctx.createOscillator();
    const f = ctx.createBiquadFilter(); f.type = 'lowpass';
    o.connect(f); f.connect(g);
    o.frequency.value = freq; o.detune.value = detune ? (Math.sin(t * 1.7) * detune) : 0;
    switch (kind) {
      case 'piano_soft': case 'piano_far': case 'piano_bright': case 'piano_dry': {
        o.type = 'triangle';
        f.frequency.value = kind === 'piano_bright' ? 4200 : kind === 'piano_far' ? 1300 : kind === 'piano_dry' ? 2600 : 2000;
        const a = kind === 'piano_far' ? amp * 0.7 : amp;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0008, t + (kind === 'piano_dry' ? dur * 0.9 : dur * 2.4));
        // second partial for body
        const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = freq * 2; const g2 = ctx.createGain();
        g2.gain.setValueAtTime(a * 0.25, t); g2.gain.exponentialRampToValueAtTime(0.0005, t + dur);
        o2.connect(g2); g2.connect(out); o2.start(t); o2.stop(t + dur * 2.5);
        break;
      }
      case 'music_box': {
        o.type = 'sine'; f.frequency.value = 6000; o.frequency.value = freq * 2;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp * 0.8, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0005, t + dur * 2);
        break;
      }
      case 'guitar_pluck': {
        o.type = 'sawtooth'; f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(400, t + 0.4);
        g.gain.setValueAtTime(amp * 0.6, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur * 1.6);
        break;
      }
      case 'radio_tinny': {
        o.type = 'square'; f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 2;
        g.gain.setValueAtTime(amp * 0.35, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
        break;
      }
      case 'strings_low': case 'noise_wind': case 'pad': case 'pad_soft': default: {
        o.type = kind === 'pad_soft' ? 'sine' : 'sawtooth'; f.frequency.value = kind === 'pad_soft' ? 900 : 700;
        const a = kind === 'pad_soft' ? amp * 0.8 : amp * 0.5;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + dur * 0.3); g.gain.linearRampToValueAtTime(0, t + dur);
        break;
      }
    }
    o.start(t); o.stop(t + dur * 2.6);
  }

  private chirp(t: number, out: AudioNode): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(3200, t); o.frequency.exponentialRampToValueAtTime(4400, t + 0.06);
    o.frequency.exponentialRampToValueAtTime(3000, t + 0.12);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.03, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.14);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.15);
  }

  // ---------------------------------------------------------------------------- ambience
  ambience(id: string | null): void {
    if (id === this.currentAmbience) return;
    this.currentAmbience = id && id !== 'off' ? id : null;
    for (const n of this.ambNodes) { try { n.stop(this.ctx ? this.ctx.currentTime + 1 : 0); } catch { /* ignore */ } }
    for (const t of this.ambTimers) clearInterval(t);
    this.ambNodes = []; this.ambTimers = [];
    if (!this.ctx || !this.currentAmbience) return;
    const a = this.currentAmbience;
    const out = this.buses.ambience!;
    const night = a.includes('night') || a.includes('evening');
    const outdoor = a.startsWith('street');
    if (a.includes('storm') || a.includes('rain')) { this.noiseBed(out, 'lowpass', a.includes('storm') ? 1800 : 2600, a.includes('storm') ? 0.5 : 0.32); if (a.includes('storm')) this.thunderLoop(); }
    else this.noiseBed(out, 'lowpass', outdoor ? 500 : 220, outdoor ? 0.18 : 0.06); // wind / room tone
    if (a.startsWith('house')) this.hum(out, 58, 0.012);
    if (outdoor && !night) this.ambTimers.push(setInterval(() => { if (Math.random() < 0.5 && this.ctx) this.chirp(this.ctx.currentTime + Math.random() * 0.5, out); }, 900) as unknown as number);
    if (night && !a.includes('storm')) this.ambTimers.push(setInterval(() => { if (this.ctx) this.cricket(out); }, 700) as unknown as number);
  }

  private noiseBed(out: AudioNode, type: BiquadFilterType, freq: number, amp: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.value = 0; g.gain.setTargetAtTime(amp, ctx.currentTime, 1.5);
    // slow gusts
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = amp * 0.4;
    lfo.connect(lg); lg.connect(g.gain); lfo.start();
    src.connect(f); f.connect(g); g.connect(out); src.start();
    this.ambNodes.push(src, lfo);
  }

  private hum(out: AudioNode, freq: number, amp: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(); o.frequency.value = freq; const g = ctx.createGain(); g.gain.value = amp;
    o.connect(g); g.connect(out); o.start(); this.ambNodes.push(o);
  }

  private cricket(out: AudioNode): void {
    const ctx = this.ctx!; const t = ctx.currentTime + Math.random() * 0.3;
    for (let k = 0; k < 3; k++) {
      const o = ctx.createOscillator(); const g = ctx.createGain(); o.frequency.value = 4700 + Math.random() * 200;
      g.gain.setValueAtTime(0, t + k * 0.06); g.gain.linearRampToValueAtTime(0.012, t + k * 0.06 + 0.01); g.gain.linearRampToValueAtTime(0, t + k * 0.06 + 0.04);
      o.connect(g); g.connect(out); o.start(t + k * 0.06); o.stop(t + k * 0.06 + 0.05);
    }
  }

  private thunderLoop(): void {
    this.ambTimers.push(setInterval(() => { if (Math.random() < 0.18) this.sfx('thunder'); }, 4000) as unknown as number);
  }

  // ---------------------------------------------------------------------------- effects
  sfx(id: string, jumpscare = false): void {
    if (!this.ctx) return;
    const ctx = this.ctx; const t = ctx.currentTime;
    const out = jumpscare ? this.buses.jumpscare! : this.buses.sfx!;
    const env = (g: GainNode, a: number, att: number, dec: number) => { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + att); g.gain.exponentialRampToValueAtTime(0.0005, t + att + dec); };
    const noise = (freq: number, type: BiquadFilterType, a: number, att: number, dec: number, q = 1) => {
      const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); env(g, a, att, dec); s.connect(f); f.connect(g); g.connect(out); s.start(t); s.stop(t + att + dec + 0.1);
    };
    const tone = (freq: number, type: OscillatorType, a: number, att: number, dec: number, at = 0) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(a, t + at + att); g.gain.exponentialRampToValueAtTime(0.0005, t + at + att + dec);
      o.connect(g); g.connect(out); o.start(t + at); o.stop(t + at + att + dec + 0.05);
    };
    switch (id) {
      case 'notify': tone(880, 'sine', 0.15, 0.01, 0.4); tone(1320, 'sine', 0.1, 0.01, 0.5, 0.09); break;
      case 'evidence': tone(523, 'triangle', 0.18, 0.01, 0.6); tone(784, 'triangle', 0.14, 0.01, 0.7, 0.12); break;
      case 'page': noise(2500, 'bandpass', 0.25, 0.01, 0.18, 0.8); break;
      case 'click': tone(1800, 'square', 0.04, 0.001, 0.03); break;
      case 'door_knock': for (let k = 0; k < 3; k++) { const o = ctx.createOscillator(); o.frequency.value = 110; const g = ctx.createGain(); g.gain.setValueAtTime(0.5, t + k * 0.22); g.gain.exponentialRampToValueAtTime(0.001, t + k * 0.22 + 0.12); o.connect(g); g.connect(out); o.start(t + k * 0.22); o.stop(t + k * 0.22 + 0.15); } break;
      case 'doorbell': tone(659, 'sine', 0.25, 0.01, 0.9); tone(523, 'sine', 0.25, 0.01, 1.2, 0.45); break;
      case 'phone_ring': for (let k = 0; k < 8; k++) tone(k % 2 ? 480 : 440, 'square', 0.05, 0.005, 0.09, k * 0.1); break;
      case 'door': noise(300, 'lowpass', 0.4, 0.01, 0.35); tone(70, 'sine', 0.3, 0.005, 0.25); break;
      case 'footsteps': for (let k = 0; k < 4; k++) { const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700; const g = ctx.createGain(); g.gain.setValueAtTime(0.25, t + k * 0.45); g.gain.exponentialRampToValueAtTime(0.001, t + k * 0.45 + 0.09); s.connect(f); f.connect(g); g.connect(out); s.start(t + k * 0.45); s.stop(t + k * 0.45 + 0.1); } break;
      case 'glass': noise(6000, 'highpass', 0.35, 0.002, 0.5); for (let k = 0; k < 6; k++) tone(2500 + Math.random() * 3000, 'sine', 0.05, 0.001, 0.25, Math.random() * 0.3); break;
      case 'thunder': noise(140, 'lowpass', 0.9, 0.08, 3.5); break;
      case 'pan_sizzle': noise(5000, 'highpass', 0.12, 0.2, 2.5); break;
      case 'power_out': tone(120, 'sawtooth', 0.2, 0.005, 0.6); noise(400, 'lowpass', 0.2, 0.01, 0.4); break;
      case 'heartbeat': for (let k = 0; k < 4; k++) { tone(55, 'sine', 0.5, 0.01, 0.15, k * 0.8); tone(50, 'sine', 0.35, 0.01, 0.15, k * 0.8 + 0.22); } break;
      case 'sting': tone(146.8, 'sawtooth', 0.35, 0.01, 1.6); tone(155.6, 'sawtooth', 0.3, 0.01, 1.6); noise(3000, 'bandpass', 0.3, 0.005, 1.2, 0.5); break;
      case 'soft_sting': tone(146.8, 'sine', 0.2, 0.3, 1.6); tone(155.6, 'sine', 0.15, 0.3, 1.6); break;
      default: tone(440, 'sine', 0.05, 0.01, 0.1);
    }
  }

  /** Jump scare: loud only if the player allows jump scares; otherwise a soft cue at normal volume. */
  jumpscare(): void {
    if (this.jumpscares) this.sfx('sting', true);
    else this.sfx('soft_sting');
  }
}

function midi(n: number): number { return 440 * Math.pow(2, (n - 69) / 12); }
