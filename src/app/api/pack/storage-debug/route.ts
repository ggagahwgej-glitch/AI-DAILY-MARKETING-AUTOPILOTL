import { sharedStorageEnabled, storageGet, storagePut } from '@/lib/storage';

export const dynamic = 'force-dynamic';

/** GET /api/pack/storage-debug — one-shot diagnostic for the shared storage layer. */
export async function GET() {
  const out: Record<string, unknown> = {
    enabled: sharedStorageEnabled,
    url: process.env.SUPABASE_URL ?? null,
    keySet: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    keyPrefix: (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').slice(0, 12),
    bucket: process.env.SUPABASE_BUCKET ?? 'autopilot',
  };
  try {
    const buf = await storageGet('data/db.json');
    out.get = buf ? `ok ${buf.length}B` : 'null (404/400)';
    if (buf) {
      const s = buf.toString('utf-8');
      out.dbHead = s.slice(0, 160);
      try {
        const j = JSON.parse(s) as { packs?: unknown[] };
        out.packs = Array.isArray(j.packs) ? j.packs.length : 'no-packs-field';
      } catch {
        out.packs = 'db-json-parse-failed';
      }
    }
  } catch (e) {
    out.get = `ERROR: ${(e as Error).message}`;
  }
  try {
    await storagePut('data/ping.txt', Buffer.from(`ping ${new Date().toISOString()}`));
    out.put = 'ok';
  } catch (e) {
    out.put = `ERROR: ${(e as Error).message}`;
  }
  return Response.json(out);
}
