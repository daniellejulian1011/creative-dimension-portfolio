// Builds dist/ (the playable game): verifies the compiled narrative is current, bundles the
// TypeScript with esbuild into one classic script (so the game also runs from file://), copies
// the WebP assets and writes index.html. Fails if any PNG or SVG would ship.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, dirname, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const CONTENT = join(ROOT, 'content');

/** Must match ContentDb.SourceHash in narrative-tools (C#). */
export async function sourceHash(contentRoot = CONTENT) {
  const files = [];
  for (const [dir, ext] of [['episodes', '.evd'], ['data', '.json']]) {
    for (const f of await readdir(join(contentRoot, dir))) if (f.endsWith(ext)) files.push(`${dir}/${f}`);
  }
  files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const h = createHash('sha256');
  for (const rel of files) {
    const text = (await readFile(join(contentRoot, rel), 'utf8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
    h.update(rel + '\n' + text + '\n', 'utf8');
  }
  return h.digest('hex');
}

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p))); else out.push(p);
  }
  return out;
}

async function main() {
  const narrativePath = join(CONTENT, 'compiled', 'narrative.json');
  const narrative = JSON.parse(await readFile(narrativePath, 'utf8'));
  const hash = await sourceHash();
  if (narrative.sourceHash !== hash) {
    console.error(`content/compiled/narrative.json is stale (compiled ${narrative.sourceHash.slice(0, 12)}, sources ${hash.slice(0, 12)}).\nRun: npm run narrative`);
    process.exit(1);
  }
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });

  const info = { version: pkg.version, sourceHash: hash.slice(0, 16), built: new Date().toISOString().slice(0, 10), partial: !!narrative.partial };
  const res = await build({
    entryPoints: [join(ROOT, 'src', 'main.ts')], bundle: true, format: 'iife', platform: 'browser', target: ['chrome110', 'firefox115', 'safari16'],
    minify: true, sourcemap: false, outfile: join(DIST, 'everyday.js'), loader: { '.json': 'json' }, legalComments: 'none',
    define: { BUILD_INFO: JSON.stringify(info) }, metafile: true, logLevel: 'warning',
  });
  await cp(join(ROOT, 'src', 'styles.css'), join(DIST, 'styles.css'));
  await cp(join(ROOT, 'build-work', 'assets'), join(DIST, 'assets'), { recursive: true });

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="description" content="EVERYDAY — a first-person psychological horror visual novel set on an ordinary suburban street. By Berry Vibes Studio.">
<title>EVERYDAY</title>
<link rel="stylesheet" href="styles.css">
</head>
<body>
<div id="viewport"><p id="noscript-msg" style="font:20px Georgia,serif;color:#efe3cf;padding:40px">Loading EVERYDAY…</p></div>
<noscript><p style="font:20px Georgia,serif;color:#efe3cf;padding:40px">EVERYDAY needs JavaScript to run.</p></noscript>
<script src="everyday.js"></script>
</body>
</html>
`;
  await writeFile(join(DIST, 'index.html'), html);

  const files = await walk(DIST);
  const banned = files.filter((f) => ['.png', '.svg', '.jpg', '.jpeg', '.gif'].includes(extname(f).toLowerCase()));
  if (banned.length) { console.error('Non-WebP images in dist:', banned.map((f) => relative(DIST, f))); process.exit(1); }
  let bytes = 0; for (const f of files) bytes += (await stat(f)).size;
  const js = (await stat(join(DIST, 'everyday.js'))).size;
  console.log(`dist: ${files.length} files, ${(bytes / 1048576).toFixed(2)} MiB (everyday.js ${(js / 1024).toFixed(0)} KiB)${info.partial ? '  [PARTIAL NARRATIVE — not for release]' : ''}`);
  void res;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
