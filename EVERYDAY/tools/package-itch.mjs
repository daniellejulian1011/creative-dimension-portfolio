// Packages dist/ as an itch.io HTML5 upload: release/everyday-<version>-web.zip, with index.html
// at the root of the archive. Refuses to package a stale or partial narrative, an unbuilt dist,
// or any non-WebP image. Uses only Node's standard library (zlib) to write the ZIP.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { deflateRawSync, crc32 as zlibCrc32 } from 'node:zlib';
import { dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceHash } from './build.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const OUT = join(ROOT, 'release');

function fail(msg) { console.error('package-itch: ' + msg); process.exit(1); }

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p))); else out.push(p);
  }
  return out;
}

// CRC-32 (zlib.crc32 exists from Node 22.2; keep a table fallback for older 22.x).
const TABLE = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) {
  if (typeof zlibCrc32 === 'function') return zlibCrc32(buf) >>> 0;
  let c = 0xffffffff;
  for (const b of buf) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Minimal ZIP writer (deflate or store per file, no ZIP64 — the game is far below 4 GiB). */
export function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  const DOS_TIME = 0, DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // fixed timestamp: reproducible archives
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const deflated = deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length; // WebP/Ogg are already compressed: store them
    const body = useDeflate ? deflated : data;
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(useDeflate ? 8 : 0, 8);
    h.writeUInt16LE(DOS_TIME, 10); h.writeUInt16LE(DOS_DATE, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nameBuf.length, 26); h.writeUInt16LE(0, 28);
    locals.push(h, nameBuf, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(useDeflate ? 8 : 0, 10);
    c.writeUInt16LE(DOS_TIME, 12); c.writeUInt16LE(DOS_DATE, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += h.length + nameBuf.length + body.length;
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

async function main() {
  const narrative = JSON.parse(await readFile(join(ROOT, 'content', 'compiled', 'narrative.json'), 'utf8'));
  if (narrative.partial) fail('the compiled narrative is partial (compiled with --partial). Run: npm run narrative');
  if (narrative.sourceHash !== (await sourceHash())) fail('content/compiled/narrative.json is stale. Run: npm run narrative');
  try { await stat(join(DIST, 'index.html')); } catch { fail('dist/index.html not found. Run: npm run build'); }
  const js = await readFile(join(DIST, 'everyday.js'), 'utf8');
  if (!js.includes(narrative.sourceHash.slice(0, 16))) fail('dist/ was built from different content. Run: npm run build');

  const files = (await walk(DIST)).sort();
  const banned = files.filter((f) => ['.png', '.svg', '.jpg', '.jpeg', '.gif', '.bmp'].includes(extname(f).toLowerCase()));
  if (banned.length) fail('non-WebP images in dist: ' + banned.map((f) => relative(DIST, f)).join(', '));
  if (files.length > 1000) fail(`itch.io allows at most 1000 files in an HTML upload; dist has ${files.length}`);

  const entries = [];
  let total = 0;
  for (const f of files) {
    const data = await readFile(f);
    total += data.length;
    entries.push({ name: relative(DIST, f).split(sep).join('/'), data });
  }
  if (total > 500 * 1024 * 1024) fail('itch.io allows at most 500 MB extracted');

  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  await mkdir(OUT, { recursive: true });
  const name = `everyday-${pkg.version}-web.zip`;
  const archive = zip(entries);
  await writeFile(join(OUT, name), archive);
  const sha = createHash('sha256').update(archive).digest('hex');
  await writeFile(join(OUT, name + '.sha256'), `${sha}  ${name}\n`);
  console.log(`release/${name}: ${entries.length} files, ${(total / 1048576).toFixed(2)} MiB extracted, ${(archive.length / 1048576).toFixed(2)} MiB zipped`);
  console.log(`sha256 ${sha}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => fail(String(e?.stack ?? e)));
