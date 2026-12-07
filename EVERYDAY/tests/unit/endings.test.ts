import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_ENDINGS, evaluateEnding, type EndingInputs } from '../../src/narrative/endings.ts';
import { ROOT, narrative } from './helpers.ts';

const fixture = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'ending-cases.json'), 'utf8')) as {
  cases: { name: string; expect: string; inputs: EndingInputs }[];
};

for (const c of fixture.cases) {
  test(`ending fixture: ${c.name}`, () => {
    assert.equal(evaluateEnding(c.inputs), c.expect);
  });
}

test('fixture exercises all fifteen endings', () => {
  const seen = new Set(fixture.cases.map((c) => c.expect));
  assert.equal(ALL_ENDINGS.length, 15);
  for (const e of ALL_ENDINGS) assert.ok(seen.has(e), `no fixture case for ${e}`);
});

test('ending data and evaluator agree on ids', () => {
  const ids = narrative.data.endings.endings.map((e) => e.id).sort();
  assert.deepEqual(ids, [...ALL_ENDINGS].sort());
  const types = new Map<string, number>();
  for (const e of narrative.data.endings.endings) types.set(e.type, (types.get(e.type) ?? 0) + 1);
  assert.deepEqual(Object.fromEntries(types), { good: 5, neutral: 5, bad: 5 });
});
