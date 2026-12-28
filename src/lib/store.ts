import fs from 'fs/promises';
import fsSync from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import type { Database, LogEntry } from './types';
import { SEED_WEBSITE, SEED_PRODUCTS } from './seed';
import { sharedStorageEnabled, storageGet, storagePut } from './storage';

// ─────────────────────────────────────────────────────────────────────────────
// Persistent JSON store (server-side only).
// Swappable adapter pattern: replace writeDB/readDB with Supabase/Postgres
// later without touching route handlers or domain logic.
// On read-only filesystems (serverless) we fall back to a tmp dir and mark
// the app as running in Ephemeral Mode — never silently pretending durability.
// ─────────────────────────────────────────────────────────────────────────────

function resolveDataRoot(): string {
  for (const candidate of [path.join(process.cwd(), 'data'), path.join(os.tmpdir(), 'ai-marketing-data')]) {
    try {
      fsSync.mkdirSync(candidate, { recursive: true });
      const probe = path.join(candidate, '.write-probe');
      fsSync.writeFileSync(probe, 'ok');
      fsSync.unlinkSync(probe);
      return candidate;
    } catch {
      /* try next candidate */
    }
  }
  return path.join(os.tmpdir(), 'ai-marketing-data');
}

export const DATA_DIR = resolveDataRoot();
/** True when persistence is not durable (e.g. Vercel serverless /tmp). */
export const EPHEMERAL_MODE = !DATA_DIR.startsWith(process.cwd());
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const VIDEO_DIR = path.join(DATA_DIR, 'videos');
export const AUDIO_DIR = path.join(DATA_DIR, 'audio');
export const EXPORT_DIR = path.join(DATA_DIR, 'exports');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const SECRETS_PATH = path.join(DATA_DIR, 'secrets.json');

export function emptyContent(): Database['promotions'][number]['content'] {
  return {
    posterGenerated: false,
    posterFiles: [],
    captionsGenerated: false,
    videoScriptGenerated: false,
    videoGenerated: false,
    videoFile: null,
    videoProvider: null,
    voiceoverGenerated: false,
    voiceoverFile: null,
    voiceProvider: null,
    finalVideoAssembled: false,
    finalVideoFile: null,
    downloaded: false,
  };
}

function defaultDB(): Database {
  return {
    // DIRECT CONNECTION: fresh boot is pre-connected to the owner's website
    // (machiavelli-in.vercel.app) with its real 35-product catalogue seeded
    // verbatim. Scans/manual edits merge over this and always win; a
    // persisted DB is never overwritten by this seed.
    website: structuredClone(SEED_WEBSITE),
    products: structuredClone(SEED_PRODUCTS),
    promotions: [],
    packs: [],
    providers: {},
    settings: {
      noRepeatDays: 30,
      automation: {
        websiteScan: true,
        productSelection: true,
        autoCaption: true,
        autoPoster: true,
        autoVideoBlueprint: true,
        autoContent: false,
      },
      automationSecret: crypto.randomBytes(16).toString('hex'),
      video: {
        style: 'slideshow',
        durationSec: 20,
        subtitles: true,
        backgroundMusic: false,
        musicFile: null,
        sourceMode: 'mixed',
      },
      voice: {
        language: 'en',
        voiceStyle: 'professional',
        voiceId: null,
        provider: null,
      },
      defaultPosterStyle: 'modern',
      platforms: ['instagram', 'facebook', 'youtube-shorts', 'pinterest', 'x'],
      captionTone: 'confident, warm, concise',
      lastAutomationRun: null,
      strictFreeMode: true,
      watermarkPolicy: 'avoid-watermarked',
      brain: {
        modelOrder: ['gemini-2.0-flash', 'groq-llama-3.3-70b', 'cerebras-llama-3.3-70b', 'openrouter-llama-free', 'hf-llama-free'],
        autoSwitch: true,
        maxRetriesPerStep: 2,
        enabled: true,
      },
      instagram: {
        enabled: true,
        placements: { reel: true, story: true, post: true },
        audioName: 'Skins — KREZUS, Surreal_dvd',
      },
      youtube: {
        enabled: true,
      },
    },
    checklist: {
      promotionId: null,
      date: '',
      items: {},
    },
    analytics: { ga4PropertyId: '', gscSiteUrl: '' },
    campaigns: [],
    shortLinks: [],
    events: [],
    logs: [],
    secrets: {},
    captions: {},
    blueprints: {},
    briefs: {},
    qcReports: {},
    brainLog: [],
    memory: { conceptsUsed: [], hooksUsed: [], stylesUsed: [], providersUsed: [], learnings: [] },
    usage: {},
  };
}

let writeChain: Promise<unknown> = Promise.resolve();

// ── Fast in-memory cache ─────────────────────────────────────────────────────
// The old implementation re-read and pretty-printed the WHOLE JSON file on
// every readDB / updateDB / log() call — the cause of the app "crawling".
// Now: one cached copy in memory, compact single-line writes, and telemetry
// (logs / usage / decisions) coalesced into debounced flushes.
let dbCache: Database | null = null;
let dbLoad: Promise<Database> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

let dirsReady: Promise<void> | null = null;
async function ensureDirs() {
  if (!dirsReady) {
    dirsReady = (async () => {
      for (const d of [DATA_DIR, CACHE_DIR, VIDEO_DIR, AUDIO_DIR, EXPORT_DIR]) {
        await fs.mkdir(d, { recursive: true });
      }
    })();
  }
  return dirsReady;
}

/** Compact atomic-ish write; re-creates the data dir if it vanished (ephemeral storage resets). */
async function writeDBFile(db: Database, opts: { upload?: boolean } = {}) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const raw = JSON.stringify(db);
  await fs.writeFile(DB_PATH, raw); // compact write
  // Shared storage gets content writes ONLY (updateDB). Seeds and telemetry
  // flushes must never upload: a cold instance would clobber the real db with
  // its empty/stale snapshot.
  if (sharedStorageEnabled && opts.upload !== false) {
    try {
      await storagePut('data/db.json', Buffer.from(raw));
    } catch (err) {
      console.warn('[storage] db.json upload failed:', (err as Error).message);
      // On serverless the local file is only a per-instance cache. If the
      // shared write fails, do not let callers believe a content update (for
      // example READY + videoRelPath) was persisted across instances.
      if (EPHEMERAL_MODE) {
        throw new Error(`Shared database update failed: ${(err as Error).message}`, { cause: err });
      }
    }
  }
}

/** Merge a parsed db file over the defaults — nested for settings so newly added fields (e.g. video.sourceMode) always get defaults on old databases. */
function mergeDB(parsed: Partial<Database>): Database {
  const base = defaultDB();
  const s = (parsed.settings ?? {}) as Partial<Database['settings']>;
  return {
    ...base,
    ...parsed,
    settings: {
      ...base.settings,
      ...s,
      automation: { ...base.settings.automation, ...(s.automation ?? {}) },
      video: { ...base.settings.video, ...(s.video ?? {}) },
      voice: { ...base.settings.voice, ...(s.voice ?? {}) },
      brain: { ...base.settings.brain, ...(s.brain ?? {}) },
      // Keep the automation secret stable across calls (defaultDB() generates a
      // fresh random one each time — it must never win over a persisted value).
      automationSecret: s.automationSecret || base.settings.automationSecret,
    },
    providers: parsed.providers ?? {},
    packs: Array.isArray(parsed.packs) ? parsed.packs : [],
  };
}

async function loadDBFromDisk(): Promise<Database> {
  // 1) Shared storage is the source of truth when configured — any instance
  //    sees the same products/packs/progress no matter which lambda it lands on.
  let storageEmpty = false;
  if (sharedStorageEnabled) {
    try {
      const buf = await storageGet('data/db.json');
      if (buf) {
        try {
          await fs.mkdir(DATA_DIR, { recursive: true });
          await fs.writeFile(DB_PATH, buf); // local cache for fast FS reads
        } catch {
          /* read-only fs — ephemeral mode */
        }
        return mergeDB(JSON.parse(buf.toString('utf-8')) as Partial<Database>);
      }
      storageEmpty = true; // reachable and empty — safe to seed below
    } catch (err) {
      console.warn('[storage] db.json fetch failed:', (err as Error).message);
      // A cold lambda must never read a stale /tmp database after a shared
      // read failure and then upload it back over the live pack state.
      if (EPHEMERAL_MODE) {
        throw new Error(`Shared database read failed: ${(err as Error).message}`, { cause: err });
      }
    }
  }

  // 2) Local disk is a cache only in serverless shared-storage mode. If the
  //    shared object is genuinely absent, start from defaults rather than
  //    resurrecting an old per-instance db.json.
  if (!sharedStorageEnabled || !EPHEMERAL_MODE || !storageEmpty) {
    try {
      const raw = await fs.readFile(DB_PATH, 'utf-8');
      return mergeDB(JSON.parse(raw) as Partial<Database>);
    } catch {
      /* fall through to a fresh local database */
    }
  }

  const fresh = defaultDB();
  // Persist ONCE to LOCAL disk only. Never upload a pristine seed to shared
  // storage: the first real content write (updateDB) creates the shared db,
  // and a seeded upload from a cold instance would clobber the live one.
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(DB_PATH, JSON.stringify(fresh));
  } catch {
    /* read-only fs — ephemeral mode */
  }
  return fresh;
}

async function getDB(): Promise<Database> {
  // Shared-storage mode reads through every time: instance-local caching goes
  // stale as soon as another instance writes the pack state.
  if (sharedStorageEnabled) {
    dbCache = await loadDBFromDisk();
    return dbCache;
  }
  if (dbCache) return dbCache;
  if (!dbLoad) {
    dbLoad = loadDBFromDisk()
      .then((db) => {
        dbCache = db;
        dbLoad = null;
        return db;
      })
      .catch((err) => {
        dbLoad = null;
        throw err;
      });
  }
  return dbLoad;
}

/** Write the current cache to disk (serialized behind pending mutations). */
function persistNow(): Promise<void> {
  const run = writeChain.then(async () => {
    if (!dbCache) return;
    await ensureDirs();
    // Telemetry flush = LOCAL ONLY. Blindly uploading a possibly-stale cached
    // snapshot would clobber shared state written by another instance.
    await writeDBFile(dbCache, { upload: false });
  });
  writeChain = run.catch(() => undefined);
  return run;
}

/** Coalesce bursts of telemetry writes into one disk write (~250ms window). */
function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void persistNow();
  }, 250);
}

/** Read the full database (served from the in-memory cache). */
export async function readDB(): Promise<Database> {
  await ensureDirs();
  const db = await getDB();
  return structuredClone(db);
}

/** Serialized read-modify-write to avoid lost updates. */
export async function updateDB<T>(fn: (db: Database) => Promise<T> | T): Promise<T> {
  const run = writeChain.then(async () => {
    await ensureDirs();
    const db = structuredClone(await getDB());
    const result = await fn(db);
    dbCache = db;
    await writeDBFile(db);
    return result;
  });
  writeChain = run.catch(() => undefined);
  return run;
}

// ── Artifact file access (local FS first, shared storage as the fallback) ────

/**
 * Read a generated artifact by DATA_DIR-relative path ('audio/x.mp3').
 * Local disk first (warm instance), then shared storage (download + cache
 * locally). Returns null when the file exists nowhere.
 */
export async function readDataFile(rel: string): Promise<Buffer | null> {
  const abs = path.join(DATA_DIR, rel);
  try {
    return await fs.readFile(abs);
  } catch {
    /* fall through to shared storage */
  }
  if (!sharedStorageEnabled) return null;
  try {
    const buf = await storageGet(`data/${rel.replace(/\\/g, '/')}`);
    if (buf) {
      try {
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, buf);
      } catch {
        /* read-only fs — serve from memory */
      }
    }
    return buf;
  } catch (err) {
    console.warn('[storage] artifact fetch failed:', rel, (err as Error).message);
    return null;
  }
}

/**
 * Upload a locally generated artifact to shared storage.
 *
 * Scene checkpoints are best-effort, but final voice/video uploads use
 * `{ required: true }`: on an ephemeral serverless filesystem an upload
 * failure must fail the generation instead of silently losing the deliverable.
 */
export async function persistDataFile(rel: string, opts: { required?: boolean } = {}): Promise<void> {
  if (!sharedStorageEnabled) {
    if (opts.required && EPHEMERAL_MODE) {
      throw new Error('Shared storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel, then redeploy.');
    }
    return;
  }
  const abs = path.join(DATA_DIR, rel);
  try {
    const buf = await fs.readFile(abs);
    await storagePut(`data/${rel.replace(/\\/g, '/')}`, buf);
  } catch (err) {
    const message = `Artifact upload failed for ${rel}: ${(err as Error).message}`;
    if (opts.required) throw new Error(message, { cause: err });
    console.warn('[storage] artifact upload failed:', rel, (err as Error).message);
  }
}

/**
 * Telemetry-grade mutation (logs, usage counters, decision log, provider
 * status ticks). Applies immediately to the in-memory cache and coalesces the
 * disk write into a debounced flush — safe to lose the last ~250ms of pure
 * telemetry on a hard crash, never content.
 */
export async function updateDBTelemetry<T>(fn: (db: Database) => Promise<T> | T): Promise<T> {
  const run = writeChain.then(async () => {
    await ensureDirs();
    const db = structuredClone(await getDB());
    const result = await fn(db);
    dbCache = db;
    scheduleFlush();
    return result;
  });
  writeChain = run.catch(() => undefined);
  return run;
}

/** Flush pending telemetry writes immediately (e.g. before tests / shutdown). */
export async function flushStore(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await persistNow();
}

export async function log(scope: string, message: string, level: LogEntry['level'] = 'info') {
  await updateDBTelemetry((db) => {
    db.logs.push({ ts: new Date().toISOString(), level, scope, message });
    if (db.logs.length > 400) db.logs = db.logs.slice(-400);
  });
}

// ── Secrets (server-side only; never returned in full to the client) ─────────

// Secrets live in SHARED storage (our Supabase) so every lambda sees keys
// saved from the Providers dashboard — a plain local file on Vercel's per-
// instance /tmp never reaches the other lambdas ("key configured" showed in
// the UI while the voice engine could not see it). The local file is only a
// write-through mirror. Short TTL cache keeps the check cheap.

let secretsCache: { at: number; data: Record<string, string> } | null = null;
const SECRETS_REL = 'secrets.json';

async function readSecretsFresh(): Promise<Record<string, string>> {
  if (sharedStorageEnabled) {
    try {
      const buf = await storageGet(`data/${SECRETS_REL}`);
      if (buf) {
        const data = JSON.parse(buf.toString('utf-8')) as Record<string, string>;
        secretsCache = { at: Date.now(), data };
        return data;
      }
    } catch {
      /* fall back to the local mirror */
    }
  }
  try {
    const data = JSON.parse(await fs.readFile(SECRETS_PATH, 'utf-8')) as Record<string, string>;
    secretsCache = { at: Date.now(), data };
    return data;
  } catch {
    return secretsCache?.data ?? {};
  }
}

export async function getSecrets(): Promise<Record<string, string>> {
  if (secretsCache && Date.now() - secretsCache.at < 20_000) return secretsCache.data;
  return readSecretsFresh();
}

export async function setSecret(key: string, value: string) {
  await ensureDirs();
  const secrets = await readSecretsFresh(); // always merge on the shared truth
  if (value.trim() === '') delete secrets[key];
  else secrets[key] = value.trim();
  const raw = JSON.stringify(secrets);
  try {
    await fs.writeFile(SECRETS_PATH, raw, { encoding: 'utf-8', mode: 0o600 });
    await fs.chmod(SECRETS_PATH, 0o600).catch(() => undefined);
  } catch {
    /* read-only fs — shared storage is the source of truth */
  }
  if (sharedStorageEnabled) {
    await storagePut(`data/${SECRETS_REL}`, Buffer.from(raw)); // blocking — durable
  }
  secretsCache = { at: Date.now(), data: secrets };
}

export function maskKey(key: string | undefined | null): string | null {
  if (!key) return null;
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 3)}••••••${key.slice(-4)}`;
}

/** Resolve a secret: process.env first, then the local secrets file. */
export async function resolveSecret(envName: string): Promise<string | null> {
  const fromEnv = process.env[envName];
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  const secrets = await getSecrets();
  return secrets[envName]?.trim() || null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

export function hashId(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex').slice(0, 12);
}

export function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function monthStr(): string {
  return new Date().toISOString().slice(0, 7);
}

/** Record one generation call against a provider (for the AI Resource Manager). */
export async function recordUsage(providerId: string): Promise<void> {
  await updateDBTelemetry((db) => {
    const u = db.usage[providerId] ?? { daily: {}, monthly: {} };
    u.daily[todayStr()] = (u.daily[todayStr()] ?? 0) + 1;
    u.monthly[monthStr()] = (u.monthly[monthStr()] ?? 0) + 1;
    db.usage[providerId] = u;
    return undefined;
  });
}

/** Record a brain/agent decision in the persistent decision log. */
export async function recordDecision(d: Omit<import('./types').BrainDecision, 'id' | 'ts'>): Promise<void> {
  await updateDBTelemetry((db) => {
    db.brainLog.push({ ...d, id: hashId(`${d.agent}:${Date.now()}:${Math.random()}`), ts: new Date().toISOString() });
    if (db.brainLog.length > 300) db.brainLog = db.brainLog.slice(-300);
    return undefined;
  });
}

export async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDataDirs() {
  await ensureDirs();
}
