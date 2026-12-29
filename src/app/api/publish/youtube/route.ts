import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/api';
import {
  ytAuthReady,
  ytAuthUrl,
  checkYtConnection,
  disconnectYtChannel,
  publishDailyPackToYoutube,
  withdrawPublished,
  deleteYoutubeVideos,
} from '@/lib/publisher/youtube';
import { readDB } from '@/lib/store';
import { saveRuntimeValues, validateRuntimeValues } from '@/lib/runtimeConfig';
import { hasConnectionAccess } from '@/lib/connectionAuth';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GET  /api/publish/youtube — connection state + channels + publish log.
 * GET  /api/publish/youtube?preview=1 — the catchy caption that would publish.
 * GET  /api/publish/youtube?withdraw=1 — UNDO: delete published videos and
 *      switch auto-publish OFF (owner said publish nahi karna tha).
 * POST /api/publish/youtube — one of:
 *   { action: 'connect' }   → { url } the Google sign-in URL for this site
 * Google client credentials are saved server-side from Settings → Connections.
 *   { action: 'disconnect', id }
 *   { action: 'check' }     verify every channel's token
 *   { action: 'publish-now' }
 */
export async function GET(req: NextRequest) {
  try {
    if (!(await hasConnectionAccess(req))) return fail('Owner access required.', 401);
    const db = await readDB();

    if (new URL(req.url).searchParams.get('withdraw') === '1') {
      const w = await withdrawPublished();
      return ok({ ...w, settings: { enabled: false } });
    }

    // ?deleteIds=id1,id2 — owner-approved targeted removal of specific videos
    // (Task-19 cleanup). Deletes NOTHING else.
    const delIds = new URL(req.url).searchParams.get('deleteIds');
    if (delIds) {
      const ids = delIds.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 10);
      if (!ids.length) return fail('deleteIds is empty');
      const w = await deleteYoutubeVideos(ids);
      return ok(w);
    }

    // ?preview=1 — the caption that WOULD be published (catchy AI copy), for
    // the dashboard + verification. Never uploads anything.
    if (new URL(req.url).searchParams.get('preview') === '1') {
      const { generatePackMeta } = await import('@/lib/publisher/captions');
      const pack = (db.packs ?? []).filter((p) => p.status === 'ready' && p.videoRelPath).sort((a, b) => b.date.localeCompare(a.date))[0];
      if (!pack) return fail('no ready pack to preview');
      const prices = new Map<string, string>();
      for (const p of db.products) {
        if (p.price?.value) prices.set(p.id, p.price.value);
      }
      const siteUrl = db.website.ctaUrl || db.website.url || 'https://machiavelli-in.vercel.app/';
      const meta = await generatePackMeta(pack, prices, siteUrl);
      return ok({ date: pack.date, meta });
    }

    const today = new Date().toISOString().slice(0, 10);
    return ok({
      configured: (db.youtubeAccounts ?? []).length > 0,
      credentialsSaved: await ytAuthReady(),
      settings: { enabled: db.settings.youtube?.enabled === true },
      accounts: (db.youtubeAccounts ?? []).map((a) => {
        const { encRefreshToken: _enc, ...rest } = a;
        return rest;
      }),
      log: (db.youtubeLog ?? []).slice(0, 30),
      todayLog: (db.youtubeLog ?? []).filter((r) => r.date === today),
    });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!(await hasConnectionAccess(req))) return fail('Owner access required.', 401);
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      id?: string;
      clientId?: string;
      clientSecret?: string;
      redirectOrigin?: string;
    };
    const action = body.action ?? 'publish-now';

    if (action === 'save-auth') {
      const clientId = body.clientId?.trim() ?? '';
      const clientSecret = body.clientSecret?.trim() ?? '';
      if (!clientId || !clientSecret) return fail('YouTube Client ID and Client Secret are required.', 400);
      const values = validateRuntimeValues({
        YOUTUBE_CLIENT_ID: clientId,
        YOUTUBE_CLIENT_SECRET: clientSecret,
        ...(body.redirectOrigin?.trim() ? { YT_REDIRECT_ORIGIN: body.redirectOrigin.trim() } : {}),
      });
      await saveRuntimeValues(values);
      return ok({ credentialsSaved: true, message: 'YouTube credentials saved on the server. They will not be shown again.' });
    }

    if (action === 'connect') {
      const r = await ytAuthUrl(req.nextUrl.origin);
      return r.ok ? ok({ url: r.url, message: 'Open the Google sign-in URL to connect your channel.' }) : fail(r.error, 400);
    }

    if (action === 'disconnect') {
      if (!body.id) return fail('id required', 400);
      await disconnectYtChannel(body.id);
      return ok({ disconnected: true, message: 'Channel disconnected.' });
    }

    if (action === 'check') {
      const connections = await checkYtConnection();
      return ok({ connections, message: connections.length ? `${connections.filter((c) => c.ok).length}/${connections.length} channel(s) OK` : 'No channels connected yet.' });
    }

    if (action === 'publish-now') {
      const out = await publishDailyPackToYoutube({ force: true });
      return ok({ ...out, message: out.skipped ?? `${out.results.filter((r) => r.status === 'ok').length}/${out.results.length} upload(s) OK` });
    }

    return fail('unknown action', 400);
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
