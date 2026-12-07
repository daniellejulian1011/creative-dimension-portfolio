import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Runner } from '../../src/narrative/runner.ts';
import { Rules, emptyState, type GameStateData } from '../../src/narrative/state.ts';
import { ALL_ENDINGS, endingInputs, evaluateEnding } from '../../src/narrative/endings.ts';
import { HeadlessPresenter, narrative, rng, type Pick } from './helpers.ts';

const R = new Rules(narrative.data);

test('the compiled narrative is complete', () => {
  assert.equal(narrative.partial, false, 'narrative.json was compiled with --partial');
  assert.equal(narrative.episodes.length, 24);
  assert.deepEqual(narrative.episodes.map((e) => e.number), Array.from({ length: 24 }, (_, i) => i + 1));
});

async function playthrough(pick: Pick): Promise<{ ending: string; state: GameStateData; lines: number; choices: number; episodes: number }> {
  const state = emptyState();
  let lines = 0, choices = 0, episodes = 0;
  for (const ep of narrative.episodes) {
    const p = new HeadlessPresenter(pick);
    const result = await new Runner(ep, state, R, p).run();
    lines += p.lines; choices += p.choices; episodes++;
    if (result === 'ending') {
      assert.equal(p.endings, 1);
      return { ending: evaluateEnding(endingInputs(state, R)), state, lines, choices, episodes };
    }
    assert.equal(result, 'end', `${ep.id} did not end cleanly`);
  }
  throw new Error('the final episode did not reach an ending');
}

test('first-option playthrough runs all 24 episodes to an ending', async () => {
  const r = await playthrough((o) => o[0]!.index);
  assert.ok((ALL_ENDINGS as readonly string[]).includes(r.ending));
  assert.ok(r.lines > 1000, `only ${r.lines} lines shown`);
});

test('forty seeded random playthroughs all finish, with several different endings', async () => {
  const seen = new Map<string, number>();
  for (let seed = 1; seed <= 40; seed++) {
    const rand = rng(seed);
    const r = await playthrough((o) => o[Math.floor(rand() * o.length)]!.index);
    seen.set(r.ending, (seen.get(r.ending) ?? 0) + 1);
  }
  assert.ok(seen.size >= 4, `only reached ${[...seen.keys()].join(', ')}`);
});

test('leaving Juniper Way in episode 19 stops the story at the ending', async () => {
  const state = emptyState();
  for (const ep of narrative.episodes.slice(0, 18)) {
    const res = await new Runner(ep, state, R, new HeadlessPresenter((o) => o[0]!.index)).run();
    assert.equal(res, 'end');
  }
  const e19 = narrative.episodes[18]!;
  const p = new HeadlessPresenter((o) => (o.find((x) => x.label.startsWith('Take it. Go.')) ?? o[0]!).index);
  const res = await new Runner(e19, state, R, p).run();
  assert.equal(res, 'ending');
  assert.equal(evaluateEnding(endingInputs(state, R)), 'forwarding_address');
});

test('a choice never offers an option whose condition is false', async () => {
  const state = emptyState();
  const ep = narrative.episodes[0]!;
  let checked = 0;
  const p = new HeadlessPresenter((o) => {
    for (const x of o) {
      const opt = Object.values(ep.nodes).flatMap((n) => n.ops).find((op) => op.op === 'choice' && op.options?.[x.index]?.label === x.label)?.options?.[x.index];
      if (opt) { assert.ok(R.test(state, opt.cond)); checked++; }
    }
    return o[0]!.index;
  });
  await new Runner(ep, state, R, p).run();
  assert.ok(checked > 0);
});
