/**
 * Server-only shared secrets store.
 *
 * This module deliberately does not import store.ts or storage.ts. Both of
 * those modules need secrets while bootstrapping Supabase, so importing them
 * here would create a recursive read/write loop.
 *
 * The registry is the existing private Supabase `data/secrets.json` object.
 * Environment variables remain the bootstrap credentials for that registry;
 * values saved from the dashboard are stored-first overrides for runtime use.
 * No secret is ever returned by a client-facing API.
 */

import fs from 'fs/promises';
import fsSync from 'fs';
import os from 'os';
import path from 'path';
import { supabaseAuthHeaders } from './supabaseAuth';

const REGISTRY_OBJECT = 'data/secrets.json';
const TIMEOUT_MS = 30_000;
const CACHE_TTL_MS = 20_000;

let cache: { at: number; data: Record<string, string> } | null = null;
let localSecretsPath: string | null = null;
let writeChain: Promise<void> = Promise.resolve();

function bootstrap(): { url: string; key: string; bucket: string } {
  return {
    url: (process.env.SUPABASE_URL ?? '').replace(/\/+$/, ''),
    key: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '',
    bucket: process.env.SUPABASE_REGISTRY_BUCKET || process.env.SUPABASE_BUCKET || 'autopilot',
  };
}

export function hasSharedSecretsStore(): boolean {
  const { url, key } = bootstrap();
  return Boolean(url && key);
}

export type SharedSecretsStoreHealth = {
  reachable: boolean;
  status: number | null;
  error: 'not_configured' | 'timeout' | 'network' | 'http' | null;
};

/**
 * Read-only bootstrap credential check. Only the HTTP status or a broad error
 * category is returned; response bodies, URLs, and credentials stay private.
 */
export async function sharedSecretsStoreHealth(timeoutMs = TIMEOUT_MS): Promise<SharedSecretsStoreHealth> {
  const { url, key } = bootstrap();
  if (!url || !key) return { reachable: false, status: null, error: 'not_configured' };
  try {
    const res = await fetch(`${url}/storage/v1/bucket`, {
      headers: supabaseAuthHeaders(key),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { reachable: res.ok, status: res.status, error: res.ok ? null : 'http' };
  } catch (error) {
    const timeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return { reachable: false, status: null, error: timeout ? 'timeout' : 'network' };
  }
}

export async function sharedSecretsStoreReachable(timeoutMs = TIMEOUT_MS): Promise<boolean> {
  return (await sharedSecretsStoreHealth(timeoutMs)).reachable;
}

function localPath(): string {
  if (localSecretsPath) return localSecretsPath;
  for (const candidate of [path.join(process.cwd(), 'data'), path.join(os.tmpdir(), 'ai-marketing-data')]) {
    try {
      fsSync.mkdirSync(candidate, { recursive: true });
      const probe = path.join(candidate, '.secrets-write-probe');
      fsSync.writeFileSync(probe, 'ok');
      fsSync.unlinkSync(probe);
      localSecretsPath = path.join(candidate, 'secrets.json');
      return localSecretsPath;
    } catch {
      // Try the next writable location.
    }
  }
  localSecretsPath = path.join(os.tmpdir(), 'ai-marketing-data', 'secrets.json');
  return localSecretsPath;
}

function parseSecrets(raw: string): Record<string, string> {
  const value = JSON.parse(raw) as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') out[key] = item;
  }
  return out;
}

async function readSharedRaw(): Promise<string | null> {
  const { url, key, bucket } = bootstrap();
  if (!url || !key) return null;
  const bust = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const res = await fetch(`${url}/storage/v1/object/${encodeURIComponent(bucket)}/${REGISTRY_OBJECT}?cb=${bust}`, {
    headers: supabaseAuthHeaders(key),
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Shared secrets read failed (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer()).toString('utf-8');
}

async function readLocalRaw(): Promise<string | null> {
  try {
    return await fs.readFile(localPath(), 'utf-8');
  } catch {
    return null;
  }
}

async function writeLocal(data: Record<string, string>): Promise<void> {
  const file = localPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data), { encoding: 'utf-8', mode: 0o600 });
  await fs.chmod(file, 0o600).catch(() => undefined);
}

async function writeShared(raw: string): Promise<void> {
  const { url, key, bucket } = bootstrap();
  if (!url || !key) return;
  const res = await fetch(`${url}/storage/v1/object/${encodeURIComponent(bucket)}/${REGISTRY_OBJECT}`, {
    method: 'POST',
    headers: {
      ...supabaseAuthHeaders(key),
      'Content-Type': 'application/octet-stream',
      'x-upsert': 'true',
    },
    body: new Uint8Array(Buffer.from(raw)),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Shared secrets write failed (HTTP ${res.status})`);
}

async function readFresh(): Promise<Record<string, string>> {
  let raw: string | null = null;
  // When shared mode is configured, do not silently use a stale local mirror
  // after a network/auth failure: that could make a cold lambda write an old
  // database or miss newly saved runtime credentials.
  if (hasSharedSecretsStore()) raw = await readSharedRaw();
  if (raw === null) raw = await readLocalRaw();
  if (raw === null) return cache?.data ?? {};
  try {
    return parseSecrets(raw);
  } catch {
    return cache?.data ?? {};
  }
}

/** Read shared secrets with a short cache; values are server-side only. */
export async function getSecrets(): Promise<Record<string, string>> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return { ...cache.data };
  const data = await readFresh();
  cache = { at: Date.now(), data };
  return { ...data };
}

/**
 * Merge and persist several values in one write. Empty values delete a key;
 * the runtime-config API uses an explicit clear list for destructive changes.
 */
export async function setSecrets(updates: Record<string, string>): Promise<void> {
  const run = writeChain.then(async () => {
    const current = await readFresh();
    const next: Record<string, string> = { ...current };
    for (const [key, rawValue] of Object.entries(updates)) {
      const value = rawValue.trim();
      if (!value) delete next[key];
      else next[key] = value;
    }
    const raw = JSON.stringify(next);
    // If bootstrap Supabase is configured, a failed shared write must be
    // reported instead of pretending that a serverless-local write is durable.
    await writeShared(raw);
    await writeLocal(next).catch(() => undefined);
    cache = { at: Date.now(), data: next };
  });
  writeChain = run.catch(() => undefined);
  return run;
}

export async function setSecret(key: string, value: string): Promise<void> {
  await setSecrets({ [key]: value });
}

/**
 * Provider behaviour: a value pasted in Settings wins over a stale environment
 * fallback. If the registry is temporarily unreachable, an existing environment
 * key remains usable instead of breaking every provider.
 */
export async function resolveSecret(envName: string): Promise<string | null> {
  const fromEnv = process.env[envName]?.trim();
  try {
    const fromStore = (await getSecrets())[envName]?.trim();
    if (fromStore) return fromStore;
  } catch {
    return fromEnv || null;
  }
  return fromEnv || null;
}

/** Runtime configuration behaviour: dashboard value first, environment second. */
export async function resolveRuntimeSecret(envName: string): Promise<string | null> {
  const fromStore = (await getSecrets())[envName]?.trim();
  if (fromStore) return fromStore;
  return process.env[envName]?.trim() || null;
}

/** Resolve aliases with stored values taking priority as a group. */
export async function resolveRuntimeSecretAliases(names: string[]): Promise<string | null> {
  const stored = await getSecrets();
  for (const name of names) {
    const value = stored[name]?.trim();
    if (value) return value;
  }
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return null;
}

export function maskKey(key: string | undefined | null): string | null {
  if (!key) return null;
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 3)}••••••${key.slice(-4)}`;
}

/** Test/development hook; does not expose any value. */
export function invalidateSecretCache(): void {
  cache = null;
}
