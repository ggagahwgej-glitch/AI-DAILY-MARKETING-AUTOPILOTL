/**
 * Shared object storage (Supabase Storage) — the cross-instance source of truth
 * for db.json and generated artifacts.
 *
 * Configuration is resolved at request time from the server-side runtime secret
 * store (Settings → Connections), with environment variables as fallback. This
 * avoids capturing credentials at module load and lets the owner paste values
 * in the website without a redeploy.
 *
 * Contract:
 *   - storageGet  → Buffer on hit, null on 404, THROWS on network failure
 *   - storagePut  → upsert; throws on failure
 *   - No configuration → every call is a no-op and the app uses local FS mode.
 */

import { getSecrets } from './secretStore';
import { supabaseAuthHeaders } from './supabaseAuth';

export interface SupabaseStorageConfig {
  url: string;
  key: string;
  bucket: string;
}

const TIMEOUT_MS = 30_000;
const DEFAULT_BUCKET = 'autopilot';

function normaliseUrl(raw: string): string {
  const value = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Supabase URL is invalid. Open Settings → Connections and paste the full https://…supabase.co URL.');
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) {
    throw new Error('Supabase URL must use HTTPS (localhost HTTP is allowed only for development).');
  }
  if (parsed.username || parsed.password) throw new Error('Supabase URL must not contain embedded credentials.');
  return value;
}

export function normaliseBucketName(raw: string): string {
  const value = raw.trim();
  if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(value) || value.includes('..')) {
    throw new Error('Bucket name must be 2–64 lowercase letters, numbers, dots, underscores or hyphens.');
  }
  return value;
}

/** Resolve runtime Supabase settings without ever returning them to a client. */
export async function getStorageConfig(overrides: Record<string, string> = {}): Promise<SupabaseStorageConfig | null> {
  const stored = await getSecrets();
  const urlValue = overrides.SUPABASE_URL?.trim() || stored.SUPABASE_URL?.trim() || process.env.SUPABASE_URL?.trim() || '';
  const keyValue =
    overrides.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    overrides.SUPABASE_SECRET_KEY?.trim() ||
    stored.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    stored.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    '';
  const bucketValue = overrides.SUPABASE_BUCKET?.trim() || stored.SUPABASE_BUCKET?.trim() || process.env.SUPABASE_BUCKET?.trim() || DEFAULT_BUCKET;
  if (!urlValue && !keyValue) return null;
  if (!urlValue || !keyValue) {
    throw new Error('Supabase needs both URL and a service-role/secret key. Save both in Settings → Connections.');
  }
  return { url: normaliseUrl(urlValue), key: keyValue, bucket: normaliseBucketName(bucketValue) };
}

export async function sharedStorageEnabled(): Promise<boolean> {
  return Boolean(await getStorageConfig());
}

function auth(config: SupabaseStorageConfig, extra: Record<string, string> = {}): Record<string, string> {
  return { ...supabaseAuthHeaders(config.key), ...extra };
}

/** Normalise a key like 'data/db.json' (forward slashes, no leading slash). */
function key(k: string): string {
  return k.replace(/\\/g, '/').replace(/^\/+/, '');
}

function objectPath(k: string): string {
  return key(k).split('/').map(encodeURIComponent).join('/');
}

function bucketPath(config: SupabaseStorageConfig): string {
  return encodeURIComponent(config.bucket);
}

export async function storageGet(relKey: string): Promise<Buffer | null> {
  const config = await getStorageConfig();
  if (!config) return null;
  const k = key(relKey);
  // Cache-bust every read: Supabase's CDN can otherwise serve a stale object.
  const bust = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const res = await fetch(`${config.url}/storage/v1/object/${bucketPath(config)}/${objectPath(k)}?cb=${bust}`, {
    headers: auth(config),
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`storage get ${k}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function storagePut(relKey: string, buf: Buffer): Promise<void> {
  const config = await getStorageConfig();
  if (!config) return;
  const k = key(relKey);
  const res = await fetch(`${config.url}/storage/v1/object/${bucketPath(config)}/${objectPath(k)}`, {
    method: 'POST',
    headers: auth(config, {
      'Content-Type': 'application/octet-stream',
      'x-upsert': 'true',
    }),
    body: new Uint8Array(buf),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    // Do not include response bodies in logs: they can echo request metadata.
    throw new Error(`storage put ${k}: HTTP ${res.status}`);
  }
}

async function deleteWithConfig(config: SupabaseStorageConfig, relKey: string): Promise<void> {
  const k = key(relKey);
  const res = await fetch(`${config.url}/storage/v1/object/${bucketPath(config)}/${objectPath(k)}`, {
    method: 'DELETE',
    headers: auth(config),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok && res.status !== 404) throw new Error(`storage delete ${k}: HTTP ${res.status}`);
}

export async function storageDelete(relKey: string): Promise<void> {
  const config = await getStorageConfig();
  if (!config) return;
  await deleteWithConfig(config, relKey);
}

/**
 * Short-lived download URL for publishers. Signed URLs work with a private
 * bucket, so publishing never requires changing the bucket to public.
 */
export async function storageSignedUrl(relKey: string, expiresIn = 3600): Promise<string | null> {
  const config = await getStorageConfig();
  if (!config) return null;
  const k = key(relKey);
  const full = k.startsWith('data/') ? k : `data/${k}`;
  const res = await fetch(`${config.url}/storage/v1/object/sign/${bucketPath(config)}/${objectPath(full)}`, {
    method: 'POST',
    headers: auth(config, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ expiresIn: Math.max(60, Math.min(expiresIn, 86400)) }),
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`storage sign ${full}: HTTP ${res.status}`);
  const body = (await res.json()) as { signedURL?: string; signedUrl?: string };
  const signed = body.signedURL ?? body.signedUrl;
  if (!signed) throw new Error(`storage sign ${full}: no signed URL returned`);
  return signed.startsWith('http') ? signed : `${config.url}${signed.startsWith('/') ? '' : '/'}${signed}`;
}

/** Public URL retained for callers that explicitly need a public object. */
export async function storagePublicUrl(relKey: string): Promise<string | null> {
  const config = await getStorageConfig();
  if (!config) return null;
  const k = key(relKey);
  const full = k.startsWith('data/') ? k : `data/${k}`;
  return `${config.url}/storage/v1/object/public/${bucketPath(config)}/${objectPath(full)}`;
}

type ListEntry = { name: string; created_at?: string; id?: string };

async function listPrefix(config: SupabaseStorageConfig, prefix: string): Promise<ListEntry[]> {
  const out: ListEntry[] = [];
  let offset = 0;
  for (;;) {
    const res = await fetch(`${config.url}/storage/v1/object/list/${bucketPath(config)}`, {
      method: 'POST',
      headers: auth(config, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefix: key(prefix), limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`storage list ${prefix}: HTTP ${res.status}`);
    const page = (await res.json()) as ListEntry[];
    out.push(...page);
    if (page.length < 100) break;
    offset += 100;
    if (offset > 5000) break; // hard safety cap
  }
  return out;
}

/**
 * Delete generated artifacts older than `days`, recursively under artifact
 * folders. `db.json` / `secrets.json` / `models/*` are never touched.
 */
export async function pruneStorage(days = 2): Promise<number> {
  const config = await getStorageConfig();
  if (!config) return 0;
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const roots = [
    { path: 'data/audio', purgeAll: false },
    { path: 'data/videos', purgeAll: false },
    { path: 'data/scenes', purgeAll: false },
    { path: 'data/posters', purgeAll: true },
    { path: 'data/pdfs', purgeAll: true },
    { path: 'data/exports', purgeAll: true },
  ];
  let deleted = 0;
  for (const root of roots) {
    try {
      const entries = await listPrefix(config, `${root.path}/`);
      const files = entries.filter((e) => e.name && !e.name.endsWith('/'));
      const folders = entries.filter((e) => e.name && e.name.endsWith('/'));
      for (const folder of folders) {
        try {
          const nested = await listPrefix(config, `${root.path}/${folder.name}`);
          files.push(
            ...nested
              .filter((e) => e.name && !e.name.endsWith('/'))
              .map((e) => ({ ...e, name: `${folder.name}${e.name}` })),
          );
        } catch {
          // One folder failing must not stop the rest.
        }
      }
      for (const f of files) {
        const ts = f.created_at ? Date.parse(f.created_at) : NaN;
        if (root.purgeAll || (Number.isFinite(ts) && ts < cutoff)) {
          try {
            await deleteWithConfig(config, `${root.path}/${f.name}`);
            deleted++;
          } catch {
            // Best-effort cleanup.
          }
        }
      }
    } catch {
      // Best-effort cleanup.
    }
  }
  return deleted;
}
