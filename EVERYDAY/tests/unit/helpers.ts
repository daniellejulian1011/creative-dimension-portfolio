// Shared test helpers: the compiled narrative, a headless presenter, and a seeded RNG.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Narrative, Op } from '../../src/narrative/types.ts';
import type { Position, Presenter } from '../../src/narrative/runner.ts';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const narrative = JSON.parse(readFileSync(join(ROOT, 'content', 'compiled', 'narrative.json'), 'utf8')) as Narrative;

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Pick = (options: { label: string; index: number }[]) => number;

/** A presenter with no screen: records what happened and answers choices through `pick`. */
export class HeadlessPresenter implements Presenter {
  lines = 0;
  choices = 0;
  evidenceSeen: string[] = [];
  endings = 0;
  puzzles: string[] = [];
  checkpoints: Position[] = [];
  private readonly pick: Pick;
  constructor(pick: Pick) { this.pick = pick; }
  async scene(): Promise<void> {}
  async line(): Promise<void> { this.lines++; }
  async choice(_p: string | undefined, options: { label: string; index: number }[]): Promise<number> {
    this.choices++;
    return this.pick(options);
  }
  async examine(_p: string | undefined, spots: { spot: string; label: string; leave: boolean; index: number; seen: boolean }[]): Promise<number> {
    // look at everything once, then leave (the way a thorough player would)
    const unseen = spots.find((s) => !s.leave && !s.seen);
    return (unseen ?? spots.find((s) => s.leave) ?? spots[0]!).index;
  }
  async stageOp(_op: Op): Promise<void> {}
  sound(): void {}
  async card(): Promise<void> {}
  async wait(): Promise<void> {}
  async inspect(): Promise<void> {}
  async evidence(id: string): Promise<void> { this.evidenceSeen.push(id); }
  memory(): void {}
  async puzzle(id: string): Promise<void> { this.puzzles.push(id); }
  async roam(): Promise<void> {}
  async namePrompt(): Promise<void> {}
  async checkpoint(pos: Position): Promise<void> { this.checkpoints.push(pos); }
  hideUi(): void {}
  async ending(): Promise<void> { this.endings++; }
}
