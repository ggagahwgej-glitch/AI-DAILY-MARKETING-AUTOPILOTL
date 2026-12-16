import { NextRequest } from 'next/server';
import { after } from 'next/server';
import { ok, fail } from '@/lib/api';
import {
  igAccounts,
  instagramConfigured,
  checkIgConnection,
  publishDailyPack,
} from '@/lib/publisher/instagram';
import { readDB } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GET  /api/publish/instagram — connection status, account list (no tokens),
 *      today's publish log and what is still needed to go live.
 * POST /api/publish/instagram { action: 'publish-now' | 'check' }.
 */
export async function GET() {
  try {
    const db = await readDB();
    const accounts = igAccounts().map((a) => ({ name: a.name, userId: a.userId }));
    const today = new Date().toISOString().slice(0, 10);
    return ok({
      configured: instagramConfigured(),
      accounts,
      settings: db.settings.instagram ?? { enabled: true, placements: { reel: true, story: true, post: true }, audioName: '' },
      log: (db.instagramLog ?? []).slice(0, 30),
      todayLog: (db.instagramLog ?? []).filter((r) => r.date === today),
    });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { action?: string };
    const action = body.action ?? 'publish-now';

    if (action === 'check') {
      const results = [];
      for (const a of igAccounts()) {
        const r = await checkIgConnection(a);
        results.push({ name: a.name, userId: a.userId, ...r });
      }
      return ok({ connections: results });
    }

    if (action === 'publish-now') {
      const out = await publishDailyPack({ force: true });
      return ok({ ...out });
    }

    return fail('unknown action', 400);
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
