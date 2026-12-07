import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ambientLine, dayType, onStreet, whereabouts } from '../../src/world/neighbourhood.ts';
import { emptyState } from '../../src/narrative/state.ts';
import { narrative } from './helpers.ts';

const D = narrative.data;

test('day names map to day types', () => {
  assert.equal(dayType(D, 'Saturday 26 September'), D.schedules.dayTypes['Saturday'] ?? 'weekday');
  assert.equal(dayType(D, 'Tuesday 15 September'), D.schedules.dayTypes['Tuesday'] ?? 'weekday');
});

test('every resident is placed somewhere, deterministically', () => {
  const s = emptyState();
  const a = whereabouts(D, s, 'Monday 14 September', 'morning');
  const b = whereabouts(D, s, 'Monday 14 September', 'morning');
  assert.deepEqual(a, b);
  assert.equal(a.length, D.characters.characters.length);
});

test('the dead are nowhere and the departed are away', () => {
  const s = emptyState();
  s.dead.push('C07');
  s.departed.push('C10');
  const w = whereabouts(D, s, 'Saturday 3 October', 'afternoon');
  assert.ok(!w.some((p) => p.who === 'C07'));
  assert.equal(w.find((p) => p.who === 'C10')?.place, 'away');
});

test('the street never shows two residents on one spot, and respects the limit', () => {
  const s = emptyState();
  for (const day of ['Monday 14 September', 'Saturday 26 September', 'Sunday 4 October'])
    for (const phase of ['morning', 'afternoon', 'evening', 'night'] as const) {
      const st = onStreet(D, s, day, phase, 3);
      assert.ok(st.length <= 3);
      assert.equal(new Set(st.map((p) => p.anchor)).size, st.length);
    }
});

test('an ambient line is not repeated once heard', () => {
  const s = emptyState();
  const who = Object.keys(D.ambient.characters).find((c) => (D.ambient.characters[c] ?? []).some((l) => l.from <= 2 && l.to >= 2 && !l.mem && !l.phases))!;
  assert.ok(who, 'no ambient line available for the test');
  const first = ambientLine(D, s, who, 2, 'morning');
  assert.ok(first);
  s.heard.push(first!.key);
  const second = ambientLine(D, s, who, 2, 'morning');
  assert.notEqual(second?.key, first!.key);
});
