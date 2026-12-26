import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api';
import {
  igAccounts,
  checkIgConnection,
  publishDailyPack,
  connectIgAccount,
  disconnectIgAccount,
} from '@/lib/publisher/instagram';
import { saveAppCredentials, appCredentials, publicAccount } from '@/lib/publisher/igAuth';
import { readDB } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GET  /api/publish/instagram — connection state, connected accounts (never
 *      tokens), today's publish log, and whether app credentials are saved.
 * POST /api/publish/instagram — one of:
 *   { action: 'save-auth', appId, appSecret }   save Meta app credentials
 *   { action: 'connect', token, name }          connect an IG account
 *   { action: 'disconnect', id }                remove a connected account
 *   { action: 'check' }                         verify every account's token
 *   { action: 'publish-now' }                   publish today's video now
 */
export async function GET() {
  try {
    const db = await readDB();
    const accounts = (db.instagramAccounts ?? []).map(publicAccount);
    const hasCreds = Boolean(await appCredentials());
    const today = new Date().toISOString().slice(0, 10);
    return ok({
      configured: accounts.length > 0 || Boolean(process.env.IG_ACCOUNTS),
      appCredentialsSaved: hasCreds || Boolean(process.env.IG_APP_ID && process.env.IG_APP_SECRET),
      accounts,
      settings: db.settings.instagram ?? { enabled: true, placements: { reel: true, story: true, post: true }, audioName: 'Skins — KREZUS, Surreal_dvd' },
      log: (db.instagramLog ?? []).slice(0, 30),
      todayLog: (db.instagramLog ?? []).filter((r) => r.date === today),
    });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      token?: string;
      name?: string;
      id?: string;
      appId?: string;
      appSecret?: string;
    };
    const action = body.action ?? 'publish-now';

    if (action === 'save-auth') {
      if (!body.appId?.trim() || !body.appSecret?.trim()) return fail('appId and appSecret required', 400);
      const saved = await saveAppCredentials(body.appId, body.appSecret);
      return saved ? ok({ saved: true, message: 'App credentials saved (encrypted) — tokens now auto-refresh every 60 days.' }) : fail('could not encrypt — set SUPABASE_SERVICE_ROLE_KEY or IG_TOKENS_KEY', 500);
    }

    if (action === 'connect') {
      if (!body.token?.trim()) return fail('token required', 400);
      const r = await connectIgAccount(body.token, body.name ?? '');
      return r.ok
        ? ok({ account: r.account, message: `@${r.account?.username ?? r.account?.name} connected${r.note ? ` — ${r.note}` : ''}` })
        : fail(r.error ?? 'connect failed', 400);
    }

    if (action === 'disconnect') {
      if (!body.id) return fail('id required', 400);
      await disconnectIgAccount(body.id);
      return ok({ disconnected: true, message: 'Account disconnected.' });
    }

    if (action === 'check') {
      const results = [];
      for (const a of await igAccounts()) {
        const r = await checkIgConnection(a);
        results.push({ name: a.name, userId: a.userId, host: a.host, ...r });
      }
      return ok({ connections: results, message: results.length ? `${results.filter((r) => r.ok).length}/${results.length} account(s) OK` : 'No accounts connected yet.' });
    }

    if (action === 'publish-now') {
      const out = await publishDailyPack({ force: true });
      return ok({ ...out, message: out.skipped ?? `${out.results.filter((r) => r.status === 'ok').length}/${out.results.length} publish(es) OK` });
    }

    return fail('unknown action', 400);
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
