// Save system: versioned records, forward migration, checksum-based corruption detection,
// IndexedDB storage with a localStorage fallback, and JSON export/import.
// Nothing here reads anything about the player's machine beyond its own records.
import type { GameStateData } from '../narrative/state.ts';
import type { Position } from '../narrative/runner.ts';

export const SAVE_VERSION = 3;
export const SLOTS = ['auto', 'quick', 'slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6'] as const;
export type Slot = (typeof SLOTS)[number];

export interface SceneSnapshot {
  loc: string | null; time: string; weather: string;
  cast: { who: string; anchor: string; expr: string; pose: string; x?: number }[];
  props: string[]; music: string | null; ambience: string | null; light: string | null;
}

export interface SavePayload {
  position: Position;
  state: GameStateData;
  scene: SceneSnapshot;
  playSeconds: number;
  episodeTitle: string;
  playerName: string;
}

export interface SaveRecord {
  kind: 'everyday-save';
  version: number;
  slot: string;
  savedAt: string;
  checksum: string;
  payload: SavePayload;
}

/** Profile = progress across playthroughs (endings seen, episodes reached, optional replay memory). */
export interface Profile {
  kind: 'everyday-profile';
  version: number;
  endingsSeen: string[];
  episodesReached: string[];
  replayMemory: { enabled: boolean; notes: Record<string, string> };
  checksum?: string;
}

export function emptyProfile(): Profile {
  return { kind: 'everyday-profile', version: SAVE_VERSION, endingsSeen: [], episodesReached: [], replayMemory: { enabled: true, notes: {} } };
}

// ---------------------------------------------------------------------------------------------
// Checksum: FNV-1a (two independent 32-bit lanes) over a canonical JSON encoding. This detects
// truncation and accidental edits; it is not tamper-proofing.
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
}

export function checksum(v: unknown): string {
  const s = canonical(v);
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ (c + i), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------------------------
// Migrations. Each takes a record of version n and returns version n+1.
type Migration = (r: any) => any;
export const MIGRATIONS: Record<number, Migration> = {
  // v1 (prototype): flags were a separate map and evidence was an object of booleans.
  1: (r) => {
    const p = r.payload;
    const vars: Record<string, string> = { ...(p.state.vars ?? {}) };
    for (const [k, v] of Object.entries(p.state.flags ?? {})) vars['flag.' + k] = v ? 'true' : 'false';
    const evidence = Array.isArray(p.state.evidence) ? p.state.evidence : Object.keys(p.state.evidence ?? {}).filter((k) => p.state.evidence[k]);
    return { ...r, version: 2, payload: { ...p, state: { vars, evidence, dead: p.state.dead ?? [], memory: p.state.memory ?? {}, heard: [] } } };
  },
  // v2: no departures list and no player name.
  2: (r) => ({ ...r, version: 3, payload: { ...r.payload, playerName: r.payload.playerName ?? '', state: { ...r.payload.state, departed: r.payload.state.departed ?? [] } } }),
};

export type LoadResult =
  | { ok: true; record: SaveRecord; migratedFrom?: number }
  | { ok: false; reason: 'empty' | 'corrupt' | 'checksum' | 'future-version' | 'invalid'; detail?: string };

export function seal(slot: string, payload: SavePayload, now = new Date()): SaveRecord {
  return { kind: 'everyday-save', version: SAVE_VERSION, slot, savedAt: now.toISOString(), checksum: checksum(payload), payload };
}

/** Validates, verifies and migrates a raw record (string or object) into the current version. */
export function open(raw: unknown): LoadResult {
  if (raw === undefined || raw === null) return { ok: false, reason: 'empty' };
  let r: any = raw;
  if (typeof raw === 'string') {
    try { r = JSON.parse(raw); } catch (e) { return { ok: false, reason: 'corrupt', detail: String(e) }; }
  }
  if (!r || r.kind !== 'everyday-save' || typeof r.version !== 'number' || !r.payload) return { ok: false, reason: 'invalid' };
  if (r.version > SAVE_VERSION) return { ok: false, reason: 'future-version', detail: `saved by a newer build (v${r.version})` };
  if (checksum(r.payload) !== r.checksum) return { ok: false, reason: 'checksum', detail: 'the save file has been damaged or edited' };
  const from = r.version;
  while (r.version < SAVE_VERSION) {
    const m = MIGRATIONS[r.version];
    if (!m) return { ok: false, reason: 'invalid', detail: `no migration from v${r.version}` };
    r = m(r);
    r.checksum = checksum(r.payload);
  }
  const p = r.payload as SavePayload;
  if (!p.position?.episode || !p.position.node || !Array.isArray(p.state?.evidence)) return { ok: false, reason: 'invalid', detail: 'missing fields' };
  return from < SAVE_VERSION ? { ok: true, record: r, migratedFrom: from } : { ok: true, record: r };
}

// ---------------------------------------------------------------------------------------------
// Storage backends.
export interface KV {
  readonly name: string;
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
}

export class MemoryKV implements KV {
  readonly name = 'memory';
  readonly map = new Map<string, string>();
  async get(k: string) { return this.map.get(k); }
  async set(k: string, v: string) { this.map.set(k, v); }
  async del(k: string) { this.map.delete(k); }
}

class LocalKV implements KV {
  readonly name = 'localStorage';
  async get(k: string) { return localStorage.getItem('everyday:' + k) ?? undefined; }
  async set(k: string, v: string) { localStorage.setItem('everyday:' + k, v); }
  async del(k: string) { localStorage.removeItem('everyday:' + k); }
}

class IdbKV implements KV {
  readonly name = 'IndexedDB';
  private db: IDBDatabase;
  constructor(db: IDBDatabase) { this.db = db; }
  static open(): Promise<IdbKV> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('everyday', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(new IdbKV(req.result));
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('blocked'));
    });
  }
  private tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    return new Promise((resolve, reject) => {
      const r = f(this.db.transaction('kv', mode).objectStore('kv'));
      r.onsuccess = () => resolve(r.result as T);
      r.onerror = () => reject(r.error);
    });
  }
  get(k: string) { return this.tx<string | undefined>('readonly', (s) => s.get(k)); }
  async set(k: string, v: string) { await this.tx('readwrite', (s) => s.put(v, k)); }
  async del(k: string) { await this.tx('readwrite', (s) => s.delete(k)); }
}

export async function openStorage(): Promise<KV> {
  try { if (typeof indexedDB !== 'undefined') return await IdbKV.open(); } catch { /* fall through */ }
  try { localStorage.setItem('everyday:probe', '1'); localStorage.removeItem('everyday:probe'); return new LocalKV(); } catch { /* fall through */ }
  return new MemoryKV();
}

// ---------------------------------------------------------------------------------------------
export class SaveManager {
  readonly kv: KV;
  constructor(kv: KV) { this.kv = kv; }

  async write(slot: Slot, payload: SavePayload): Promise<SaveRecord> {
    const rec = seal(slot, payload);
    const json = JSON.stringify(rec);
    // keep the previous record as a backup so a damaged write never destroys the only copy
    const prev = await this.kv.get('save:' + slot);
    if (prev) await this.kv.set('backup:' + slot, prev);
    await this.kv.set('save:' + slot, json);
    const check = open(await this.kv.get('save:' + slot));
    if (!check.ok) throw new Error('save verification failed: ' + check.reason);
    return rec;
  }

  async read(slot: Slot): Promise<LoadResult & { fromBackup?: boolean }> {
    const r = open(await this.kv.get('save:' + slot));
    if (r.ok || r.reason === 'empty') return r;
    const b = open(await this.kv.get('backup:' + slot));
    return b.ok ? { ...b, fromBackup: true } : r;
  }

  async list(): Promise<{ slot: Slot; result: LoadResult }[]> {
    return Promise.all(SLOTS.map(async (slot) => ({ slot, result: await this.read(slot) })));
  }

  async latest(): Promise<SaveRecord | null> {
    let best: SaveRecord | null = null;
    for (const { result } of await this.list()) if (result.ok && (!best || result.record.savedAt > best.savedAt)) best = result.record;
    return best;
  }

  async remove(slot: Slot): Promise<void> { await this.kv.del('save:' + slot); await this.kv.del('backup:' + slot); }

  exportText(rec: SaveRecord): string { return JSON.stringify(rec, null, 1); }

  /** Imports an exported save into a slot after full verification. */
  async importText(text: string, slot: Slot): Promise<LoadResult> {
    const r = open(text);
    if (!r.ok) return r;
    await this.write(slot, r.record.payload);
    return r;
  }

  async profile(): Promise<Profile> {
    const raw = await this.kv.get('profile');
    if (!raw) return emptyProfile();
    try {
      const p = JSON.parse(raw) as Profile;
      const { checksum: c, ...rest } = p;
      if (c !== checksum(rest)) return emptyProfile();
      return { ...emptyProfile(), ...rest };
    } catch { return emptyProfile(); }
  }

  async saveProfile(p: Profile): Promise<void> {
    const { checksum: _c, ...rest } = p;
    await this.kv.set('profile', JSON.stringify({ ...rest, checksum: checksum(rest) }));
  }

  async getSettings<T>(defaults: T): Promise<T> {
    try { const raw = await this.kv.get('settings'); return raw ? { ...defaults, ...JSON.parse(raw) } : defaults; } catch { return defaults; }
  }
  async setSettings<T>(s: T): Promise<void> { await this.kv.set('settings', JSON.stringify(s)); }
}
