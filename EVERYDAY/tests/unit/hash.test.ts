import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, narrative } from './helpers.ts';

test('the JavaScript source hash matches the hash the C# compiler stamped into narrative.json', async () => {
  const { sourceHash } = await import(join(ROOT, 'tools', 'build.mjs'));
  assert.equal(await sourceHash(join(ROOT, 'content')), narrative.sourceHash, 'narrative.json is stale or the hash implementations differ');
});
