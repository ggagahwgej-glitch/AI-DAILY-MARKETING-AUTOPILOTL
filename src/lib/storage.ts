/**
 * Shared object storage (Supabase Storage) — the cross-instance source of truth
 * for db.json and generated artifacts (video/posters/audio/pdf/scene clips).
 *
 * Why: Vercel lambda instances each have their own ephemeral filesystem. A
 * deploy or instance recycle wipes it, and probes/downloads that land on a
 * different instance see nothing. With this layer, any instance can read the
 * pack and serve its files.
 *
 * Contract:
 *   - storageGet  → Buffer on hit, null on 404, THROWS on network failure
 *                   (callers can then fall back to local disk without
 *                   clobbering shared state).
 *   - storagePut  → upsert; throws on failure (callers warn + continue local).
 *   - No env vars → sharedStorageEnabled = false and every call is a no-op:
 *                   the app behaves exactly like the classic FS mode.
 */

const SUPABASE_URL = (process.env.SUPABASE_URL ?? '').replace(/\/+$/, '');
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
const BUCKET = process.env.SUPABASE_BUCKET || 'autopilot';

export const sharedStorageEnabled = Boolean(SUPABASE_URL && SERVICE_KEY);

const TIMEOUT_MS = 30_000;

function auth(extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${SERVICE_KEY}`, ...extra };
}

/** Normalise a key like 'data/db.json' (forward slashes, no leading slash). */
function key(k: string): string {
  return k.replace(/\\/g, '/').replace(/^\/+/, '');
}

export async function storageGet(relKey: string): Promise<Buffer | null> {
  if (!sharedStorageEnabled) return null;
  const k = key(relKey);
  // Cache-bust every read: the Supabase CDN caches GETs, and a stale
  // read-after-write here has already wiped pack state once (a "fresh" RMW
  // read served an old db.json and re-wrote it without the new fields).
  const bust = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${k}?cb=${bust}`, {
    headers: auth(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`storage get ${k}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function storagePut(relKey: string, buf: Buffer): Promise<void> {
  if (!sharedStorageEnabled) return;
  const k = key(relKey);
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${k}`, {
    method: 'POST',
    headers: auth({
      'Content-Type': 'application/octet-stream',
      'x-upsert': 'true',
    }),
    body: new Uint8Array(buf),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`storage put ${k}: HTTP ${res.status} ${detail.slice(0, 200)}`);
  }
}

export async function storageDelete(relKey: string): Promise<void> {
  if (!sharedStorageEnabled) return;
  const k = key(relKey);
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${k}`, {
    method: 'DELETE',
    headers: auth(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok && res.status !== 404) throw new Error(`storage delete ${k}: HTTP ${res.status}`);
}

/** Public CDN URL for an object (bucket is public read). */
export function storagePublicUrl(relKey: string): string | null {
  if (!sharedStorageEnabled) return null;
  // Artifacts are stored under the `data/` prefix (see readDataFile/
  // persistDataFile) — the public URL must use the SAME key or the file 400s.
  const k = key(relKey);
  const full = k.startsWith('data/') ? k : `data/${k}`;
  return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${full}`;
}

type ListEntry = { name: string; created_at?: string; id?: string };

async function listPrefix(prefix: string): Promise<ListEntry[]> {
  const out: ListEntry[] = [];
  let offset = 0;
  for (;;) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: auth({ 'Content-Type': 'application/json' }),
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
 * Delete generated artifacts older than `days`, recursively under the artifact
 * folders. Dead legacy folders (`data/posters`, `data/exports`) are cleared
 * completely regardless of age. `db.json` / `secrets.json` / `models/piper`
 * are never touched. Best-effort: failures are swallowed.
 */
export async function pruneStorage(days = 2): Promise<number> {
  if (!sharedStorageEnabled) return 0;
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
      // Include nested dirs: listPrefix returns folder entries (name ends in '/').
      const entries = await listPrefix(`${root.path}/`);
      const files = entries.filter((e) => e.name && !e.name.endsWith('/'));
      const folders = entries.filter((e) => e.name && e.name.endsWith('/'));
      for (const folder of folders) {
        try {
          const nested = await listPrefix(`${root.path}/${folder.name}`);
          files.push(
            ...nested
              .filter((e) => e.name && !e.name.endsWith('/'))
              .map((e) => ({ ...e, name: `${folder.name}${e.name}` })),
          );
        } catch {
          /* one folder failing must not stop the rest */
        }
      }
      for (const f of files) {
        const ts = f.created_at ? Date.parse(f.created_at) : NaN;
        if (root.purgeAll || (Number.isFinite(ts) && ts < cutoff)) {
          try {
            await storageDelete(`${root.path}/${f.name}`);
            deleted++;
          } catch {
            /* best-effort */
          }
        }
      }
    } catch {
      /* best-effort */
    }
  }
  return deleted;
}
