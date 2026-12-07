import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rules, emptyState, truthy } from '../../src/narrative/state.ts';
import type { Expr } from '../../src/narrative/types.ts';
import { narrative } from './helpers.ts';

const R = new Rules(narrative.data);
const v = (name: string): Expr => ({ t: 'var', name });
const n = (x: number): Expr => ({ t: 'num', v: x });

test('variables start at their declared initial values', () => {
  const s = emptyState();
  assert.equal(R.get(s, 'community'), '0');
  assert.equal(R.get(s, 'accused'), 'none');
  assert.equal(R.get(s, 'simonAlive'), 'true');
  assert.equal(R.get(s, 'rel.C05'), '0');
  assert.equal(R.get(s, 'flag.neverSet'), 'false');
});

test('integer variables and relationships are clamped', () => {
  const s = emptyState();
  for (let i = 0; i < 10; i++) R.assign(s, 'community', '+=', '1');
  assert.equal(R.get(s, 'community'), '6');
  R.assign(s, 'community', '-=', '20');
  assert.equal(R.get(s, 'community'), '0');
  R.assign(s, 'rel.C02', '+=', '9');
  assert.equal(R.get(s, 'rel.C02'), '3');
  R.assign(s, 'rel.C02', '-=', '9');
  assert.equal(R.get(s, 'rel.C02'), '-3');
});

test('enum comparison, negation and boolean operators', () => {
  const s = emptyState();
  R.apply(s, [{ target: 'accused', op: '=', value: v('C01') }]);
  assert.ok(R.test(s, { t: 'cmp', op: '==', a: v('accused'), b: v('C01') }));
  assert.ok(!R.test(s, { t: 'cmp', op: '==', a: v('accused'), b: v('none') }));
  assert.ok(R.test(s, { t: 'not', a: v('flag.x') }));
  assert.ok(R.test(s, { t: 'bin', op: '||', a: v('flag.x'), b: { t: 'cmp', op: '>=', a: v('community'), b: n(0) } }));
  assert.ok(!R.test(s, { t: 'bin', op: '&&', a: v('flag.x'), b: { t: 'bool', v: true } }));
});

test('numeric comparison does not fall back to string order', () => {
  const s = emptyState();
  R.assign(s, 'community', '=', '4');
  assert.ok(R.test(s, { t: 'cmp', op: '>=', a: v('community'), b: n(4) }));
  assert.ok(!R.test(s, { t: 'cmp', op: '>=', a: v('community'), b: n(10) }));
});

test('evidence functions, conclusions and case strength', () => {
  const s = emptyState();
  assert.equal(R.caseStrength(s), 0);
  s.evidence.push('ev_911_voice');
  assert.ok(R.test(s, { t: 'fn', name: 'has', args: ['ev_911_voice'] }));
  assert.ok(!R.test(s, { t: 'fn', name: 'concl', args: ['dc_woman_known'] }));
  s.evidence.push('ev_dispatch_log');
  assert.ok(R.test(s, { t: 'fn', name: 'concl', args: ['dc_woman_known'] }));
  assert.ok(R.test(s, { t: 'fn', name: 'corroborated', args: ['co_call'] }));
  assert.equal(R.caseStrength(s), 1);
  assert.equal(R.get(s, 'caseStrength'), '1');
});

test('allies count living neighbours with trust of two or more, never Marisol', () => {
  const s = emptyState();
  R.assign(s, 'rel.C01', '=', '3');
  R.assign(s, 'rel.C05', '=', '2');
  R.assign(s, 'rel.C06', '=', '2');
  assert.equal(R.allies(s), 2);
  s.dead.push('C06');
  assert.equal(R.allies(s), 1);
  assert.ok(!R.test(s, { t: 'fn', name: 'alive', args: ['C06'] }));
});

test('truthiness matches the simulator', () => {
  for (const f of ['false', '0', 'none', '']) assert.equal(truthy(f), false);
  for (const t of ['true', '1', 'C01', 'arrested']) assert.equal(truthy(t), true);
});
