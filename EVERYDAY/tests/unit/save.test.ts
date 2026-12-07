import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryKV, SAVE_VERSION, SaveManager, checksum, canonical, emptyProfile, open, seal, type SavePayload } from '../../src/save/save.ts';
import { emptyState } from '../../src/narrative/state.ts';

function payload(): SavePayload {
  const state = emptyState();
  state.vars['community'] = '3';
  state.evidence.push('ev_glass_outside');
  return {
    position: { episode: 'E05', node: 'start', op: 4 }, state,
    scene: { loc: 'street', time: 'morning', weather: 'clear', cast: [], props: [], music: null, ambience: null, light: 'on' },
    playSeconds: 1234, episodeTitle: 'After the News', playerName: 'Sam',
  };
}

test('canonical encoding ignores key order', () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 3, c: 4 }] }), canonical({ a: [2, { c: 4, d: 3 }], b: 1 }));
  assert.equal(checksum({ b: 1, a: 2 }), checksum({ a: 2, b: 1 }));
  assert.notEqual(checksum({ a: 1 }), checksum({ a: 2 }));
});

test('a sealed save opens unchanged', () => {
  const rec = seal('slot1', payload());
  const r = open(JSON.stringify(rec));
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.record.version, SAVE_VERSION);
    assert.deepEqual(r.record.payload, payload());
    assert.equal(r.migratedFrom, undefined);
  }
});

test('an edited save is rejected by its checksum', () => {
  const rec = seal('slot1', payload());
  rec.payload.state.vars['community'] = '6';
  const r = open(JSON.stringify(rec));
  assert.deepEqual(r.ok ? 'ok' : r.reason, 'checksum');
});

test('truncated, foreign and future saves are rejected with a reason', () => {
  const text = JSON.stringify(seal('slot1', payload()));
  const t = open(text.slice(0, text.length / 2));
  assert.equal(t.ok ? 'ok' : t.reason, 'corrupt');
  const f = open(JSON.stringify({ kind: 'something-else', version: 1, payload: {} }));
  assert.equal(f.ok ? 'ok' : f.reason, 'invalid');
  const future = seal('slot1', payload());
  future.version = SAVE_VERSION + 1;
  const fu = open(JSON.stringify(future));
  assert.equal(fu.ok ? 'ok' : fu.reason, 'future-version');
  const e = open(undefined);
  assert.equal(e.ok ? 'ok' : e.reason, 'empty');
});

test('a version-1 save migrates to the current version', () => {
  const v1payload = {
    position: { episode: 'E03', node: 'mail', op: 2 },
    state: { vars: { community: '1' }, flags: { ruthNote: true, nope: false }, evidence: { ev_mari_cut: true, ev_dom_glass: false } },
    scene: payload().scene, playSeconds: 10, episodeTitle: 'Familiar Faces',
  };
  const v1 = { kind: 'everyday-save', version: 1, slot: 'slot2', savedAt: '2026-01-01T00:00:00.000Z', checksum: checksum(v1payload), payload: v1payload };
  const r = open(JSON.stringify(v1));
  assert.ok(r.ok, JSON.stringify(r));
  if (!r.ok) return;
  assert.equal(r.migratedFrom, 1);
  assert.equal(r.record.version, SAVE_VERSION);
  const s = r.record.payload.state;
  assert.equal(s.vars['flag.ruthNote'], 'true');
  assert.equal(s.vars['flag.nope'], 'false');
  assert.deepEqual(s.evidence, ['ev_mari_cut']);
  assert.deepEqual(s.departed, []);
  assert.equal(r.record.payload.playerName, '');
  assert.equal(r.record.checksum, checksum(r.record.payload));
});

test('the save manager falls back to the backup when the latest write is damaged', async () => {
  const kv = new MemoryKV();
  const m = new SaveManager(kv);
  const first = payload();
  await m.write('slot1', first);
  const second = payload(); second.position.node = 'later';
  await m.write('slot1', second);
  // damage the current record
  kv.map.set('save:slot1', kv.map.get('save:slot1')!.replace('"later"', '"tampered"'));
  const r = await m.read('slot1');
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.fromBackup, true); assert.equal(r.record.payload.position.node, 'start'); }
});

test('export and import round-trip, and import refuses damaged text', async () => {
  const m = new SaveManager(new MemoryKV());
  const rec = await m.write('slot3', payload());
  const text = m.exportText(rec);
  const r = await m.importText(text, 'slot4');
  assert.ok(r.ok);
  const back = await m.read('slot4');
  assert.ok(back.ok && back.record.payload.position.episode === 'E05');
  const bad = await m.importText(text.replace('E05', 'E06'), 'slot5');
  assert.equal(bad.ok ? 'ok' : bad.reason, 'checksum');
  const none = await m.read('slot5');
  assert.equal(none.ok ? 'ok' : none.reason, 'empty');
});

test('latest() picks the newest valid save', async () => {
  const kv = new MemoryKV();
  const m = new SaveManager(kv);
  await m.write('slot1', payload());
  await new Promise((r) => setTimeout(r, 5));
  const p2 = payload(); p2.position.episode = 'E09';
  await m.write('quick', p2);
  assert.equal((await m.latest())?.payload.position.episode, 'E09');
  await m.remove('quick');
  assert.equal((await m.latest())?.payload.position.episode, 'E05');
});

test('profile: replay memory is optional and resettable, and a damaged profile resets safely', async () => {
  const kv = new MemoryKV();
  const m = new SaveManager(kv);
  const p = emptyProfile();
  p.endingsSeen.push('daylight');
  p.replayMemory.notes['named_marisol'] = 'You named Marisol.';
  await m.saveProfile(p);
  assert.deepEqual((await m.profile()).endingsSeen, ['daylight']);
  // the player turns replay memory off and clears it
  const q = await m.profile();
  q.replayMemory = { enabled: false, notes: {} };
  await m.saveProfile(q);
  const r = await m.profile();
  assert.equal(r.replayMemory.enabled, false);
  assert.deepEqual(r.replayMemory.notes, {});
  kv.map.set('profile', kv.map.get('profile')!.replace('daylight', 'together'));
  assert.deepEqual((await m.profile()).endingsSeen, []);
});
