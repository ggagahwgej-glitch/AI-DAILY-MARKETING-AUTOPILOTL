import fs from 'fs/promises';
import fsSync from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import type { Database, LogEntry } from './types';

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
export const POSTER_DIR = path.join(DATA_DIR, 'posters');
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
    website: {
      url: '',
      ctaUrl: '',
      name: '',
      autoDetectName: true,
      scanFrequency: 'daily',
      categoryFilters: [],
      selectionPreferences: {
        preferCategories: [],
        avoidCategories: [],
        minImages: 1,
        preferComplete: true,
      },
      maxPagesPerScan: 40,
      lastScan: null,
      totalProducts: 0,
      robotsRespected: true,
    },
    products: [],
    promotions: [],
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

async function ensureDirs() {
  for (const d of [DATA_DIR, CACHE_DIR, POSTER_DIR, VIDEO_DIR, AUDIO_DIR, EXPORT_DIR]) {
    await fs.mkdir(d, { recursive: true });
  }
}

/** Read the full database (fresh from disk). */
export async function readDB(): Promise<Database> {
  await ensureDirs();
  try {
    const raw = await fs.readFile(DB_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<Database>;
    return { ...defaultDB(), ...parsed, settings: { ...defaultDB().settings, ...(parsed.settings ?? {}) } };
  } catch {
    return defaultDB();
  }
}

/** Serialized read-modify-write to avoid lost updates. */
export async function updateDB<T>(fn: (db: Database) => Promise<T> | T): Promise<T> {
  const run = writeChain.then(async () => {
    await ensureDirs();
    let db: Database;
    try {
      const raw = await fs.readFile(DB_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<Database>;
      db = { ...defaultDB(), ...parsed, settings: { ...defaultDB().settings, ...(parsed.settings ?? {}) } };
    } catch {
      db = defaultDB();
    }
    const result = await fn(db);
    await fs.writeFile(DB_PATH, JSON.stringify(db, null, 2), 'utf-8');
    return result;
  });
  writeChain = run.catch(() => undefined);
  return run;
}

export async function log(scope: string, message: string, level: LogEntry['level'] = 'info') {
  await updateDB((db) => {
    db.logs.push({ ts: new Date().toISOString(), level, scope, message });
    if (db.logs.length > 400) db.logs = db.logs.slice(-400);
  });
}

// ── Secrets (server-side only; never returned in full to the client) ─────────

export async function getSecrets(): Promise<Record<string, string>> {
  try {
    const raw = await fs.readFile(SECRETS_PATH, 'utf-8');
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

export async function setSecret(key: string, value: string) {
  await ensureDirs();
  const secrets = await getSecrets();
  if (value.trim() === '') delete secrets[key];
  else secrets[key] = value.trim();
  await fs.writeFile(SECRETS_PATH, JSON.stringify(secrets, null, 2), { encoding: 'utf-8', mode: 0o600 });
  await fs.chmod(SECRETS_PATH, 0o600).catch(() => undefined);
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
  await updateDB((db) => {
    const u = db.usage[providerId] ?? { daily: {}, monthly: {} };
    u.daily[todayStr()] = (u.daily[todayStr()] ?? 0) + 1;
    u.monthly[monthStr()] = (u.monthly[monthStr()] ?? 0) + 1;
    db.usage[providerId] = u;
    return undefined;
  });
}

/** Record a brain/agent decision in the persistent decision log. */
export async function recordDecision(d: Omit<import('./types').BrainDecision, 'id' | 'ts'>): Promise<void> {
  await updateDB((db) => {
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
