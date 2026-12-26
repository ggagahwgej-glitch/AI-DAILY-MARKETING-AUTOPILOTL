/**
 * YouTube auto-publish — YouTube Data API v3 (OAuth 2.0).
 *
 * The daily pack video goes out automatically as a YouTube Short (30s, 9:16 →
 * Shorts feed + channel + search, the three surfaces the owner cares about).
 * The whole connection flow lives in the dashboard form: Google Cloud client
 * id/secret are pasted once (stored AES-256-GCM encrypted, see igAuth), each
 * channel connects through one "Sign in with Google" click (offline refresh
 * token, auto-renewed on every publish). Idempotent per (date, channel) —
 * never publishes the same pack twice. Never throws; failures become records.
 *
 * Why YouTube replaced Instagram here: Meta's account verification would not
 * complete (their known pain). Google's OAuth has no business verification and
 * no app review for publishing to your own channel.
 */

import crypto from 'crypto';
import { readDB, updateDB, log } from '../store';
import { AUDIO_SIG } from '../dailyPack';
import { storagePublicUrl, sharedStorageEnabled } from '../storage';
import { encryptSecret, decryptSecret } from './igAuth';
import { generatePackMeta } from './captions';
import type { DailyPack, YtPublishRecord, YtStoredAccount } from '../types';

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const UPLOAD_ENDPOINT = 'https://www.googleapis.com/upload/youtube/v3/videos';
const API = 'https://www.googleapis.com/youtube/v3';
// upload = put the video; readonly = channel info; `youtube` (full) = also
// lets the OWNER undo (delete/unlist/retitle) what this system published —
// needed for the review-first workflow and the withdraw action.
const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube',
].join(' ');

export async function saveYtCredentials(clientId: string, clientSecret: string): Promise<boolean> {
  const encId = encryptSecret(clientId.trim());
  const encSecret = encryptSecret(clientSecret.trim());
  if (!encId || !encSecret) return false;
  await updateDB((db) => {
    db.youtubeAuth = { encClientId: encId, encClientSecret: encSecret, at: new Date().toISOString() };
    return undefined;
  });
  return true;
}

async function ytCredentials(): Promise<{ clientId: string; clientSecret: string } | null> {
  // Accept the common env var spellings (the owner saved YOUTUBE_CLIENT_ID /
  // YOUTUBE_CLIENT_SECRET as team-shared Vercel variables).
  const envId = process.env.YT_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
  const envSecret = process.env.YT_CLIENT_SECRET || process.env.YOUTUBE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;
  if (envId && envSecret) return { clientId: envId, clientSecret: envSecret };
  const db = await readDB();
  const auth = db.youtubeAuth;
  if (!auth) return null;
  const clientId = decryptSecret(auth.encClientId);
  const clientSecret = decryptSecret(auth.encClientSecret);
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export async function ytAuthReady(): Promise<boolean> {
  return Boolean(await ytCredentials());
}

/** Build the Google sign-in URL (state stored server-side; redirect_uri = this site). */
export async function ytAuthUrl(origin: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const creds = await ytCredentials();
  if (!creds) return { ok: false, error: 'Save the Google Client ID/Secret first (box ①).' };
  const state = crypto.randomBytes(16).toString('hex');
  // Always use the CANONICAL production domain for the OAuth redirect: the
  // generated Vercel alias hosts change with every deploy and would break the
  // Google-registered redirect URI mid-flow. YT_REDIRECT_ORIGIN overrides.
  const canonical = process.env.YT_REDIRECT_ORIGIN ?? 'https://ai-daily-marketing-autopilot.vercel.app';
  const redirectUri = `${canonical}/api/publish/youtube/callback`;
  await updateDB((db) => {
    const a = db.youtubeAuth ?? { encClientId: '', encClientSecret: '', at: new Date().toISOString() };
    a.pendingState = state;
    a.pendingStateAt = new Date().toISOString();
    (a as { pendingRedirect?: string }).pendingRedirect = redirectUri;
    db.youtubeAuth = a;
    return undefined;
  });
  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return { ok: true, url: `${AUTH_ENDPOINT}?${params}` };
}

/** Exchange the OAuth code → store the channel's refresh token (encrypted). */
export async function handleYtCallback(code: string, state: string): Promise<{ ok: boolean; error?: string; name?: string }> {
  const creds = await ytCredentials();
  if (!creds) return { ok: false, error: 'credentials missing' };
  const db = await readDB();
  const auth = db.youtubeAuth;
  if (!auth?.pendingState || auth.pendingState !== state) return { ok: false, error: 'state mismatch — try Connect again' };
  const redirectUri = (auth as { pendingRedirect?: string }).pendingRedirect ?? `${process.env.YT_REDIRECT_ORIGIN ?? ''}/api/publish/youtube/callback`;

  const tokenRes = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
    cache: 'no-store',
  });
  const tok = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; error?: string; error_description?: string };
  if (!tok.access_token) return { ok: false, error: tok.error_description ?? tok.error ?? 'token exchange failed' };

  const chRes = await fetch(`${API}/channels?part=snippet,statistics&mine=true`, { headers: { Authorization: `Bearer ${tok.access_token}` }, cache: 'no-store' });
  const ch = (await chRes.json()) as { items?: { id: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string } }[] };
  const item = ch.items?.[0];
  if (!item?.id) return { ok: false, error: 'no YouTube channel found on this Google account' };

  // Google only returns refresh_token on the FIRST consent — if the channel is
  // being re-connected, the caller should revoke access first (rare).
  const refreshToken = tok.refresh_token;
  const enc = refreshToken ? encryptSecret(refreshToken) : null;
  if (!enc) return { ok: false, error: 'no refresh token returned — remove the app at myaccount.google.com/connections and Connect again' };

  const rec: YtStoredAccount = {
    id: crypto.randomUUID(),
    name: (item.snippet?.title ?? 'YouTube channel').trim(),
    channelId: item.id,
    encRefreshToken: enc,
    subscriberCount: item.statistics?.subscriberCount,
    at: new Date().toISOString(),
  };
  await updateDB((d) => {
    d.youtubeAccounts = [rec, ...(d.youtubeAccounts ?? []).filter((a) => a.channelId !== rec.channelId)];
    if (d.youtubeAuth) d.youtubeAuth.pendingState = undefined;
    return undefined;
  });
  return { ok: true, name: rec.name };
}

/** Fresh access token for a channel (offline refresh token, renewed just-in-time). */
async function accessTokenFor(acct: YtStoredAccount): Promise<string | null> {
  const creds = await ytCredentials();
  const refreshToken = decryptSecret(acct.encRefreshToken);
  if (!creds || !refreshToken) return null;
  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    cache: 'no-store',
  });
  const j = (await res.json()) as { access_token?: string };
  return j.access_token ?? null;
}

export async function checkYtConnection(): Promise<{ name: string; channelId: string; subscribers?: string; ok: boolean; error?: string }[]> {
  const db = await readDB();
  const out = [];
  for (const acct of db.youtubeAccounts ?? []) {
    const token = await accessTokenFor(acct);
    if (!token) {
      out.push({ name: acct.name, channelId: acct.channelId, ok: false, error: 'token refresh failed — reconnect' });
      continue;
    }
    try {
      const res = await fetch(`${API}/channels?part=snippet,statistics&mine=true`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const j = (await res.json()) as { items?: { snippet?: { title?: string }; statistics?: { subscriberCount?: string } }[]; error?: { message?: string } };
      const item = j.items?.[0];
      out.push(
        item
          ? { name: item.snippet?.title ?? acct.name, channelId: acct.channelId, subscribers: item.statistics?.subscriberCount, ok: true }
          : { name: acct.name, channelId: acct.channelId, ok: false, error: j.error?.message ?? 'not authorized' },
      );
    } catch (err) {
      out.push({ name: acct.name, channelId: acct.channelId, ok: false, error: (err as Error).message });
    }
  }
  return out;
}

export async function disconnectYtChannel(id: string): Promise<void> {
  await updateDB((db) => {
    db.youtubeAccounts = (db.youtubeAccounts ?? []).filter((a) => a.id !== id);
    return undefined;
  });
}

// ── Metadata builders (pure, testable) ─────────────────────────────────────

export function ytTitle(pack: DailyPack): string {
  // Fallback template — the AI copywriter (generatePackMeta) is the primary.
  const names = pack.items.slice(0, 5).map((i) => i.productName.split(',')[0]);
  let title = `TODAY'S 3 FINDS 🔥 ${names[0]} · ${names[1]}  — Wait For #3! #Shorts`;
  if (title.length > 100) title = `TODAY'S 3 FINDS 🔥 ${names[0]} + ${names[1]} Steals You Need Today #Shorts`.slice(0, 100);
  return title;
}

export function ytDescription(pack: DailyPack, prices: Map<string, string>, siteUrl: string): string {
  const lines: string[] = ["Aaj ke 5 picks — Machiavelli se 🛍️ (Today's 5 Finds)", ''];
  let i = 1;
  for (const item of pack.items.slice(0, 5)) {
    const price = prices.get(item.productId);
    lines.push(`${i}. ${item.productName}${price ? ` — ${price}` : ''}`);
    i++;
  }
  lines.push('');
  lines.push('★ har pick verified real buyer reviews (4★+) se curated');
  lines.push(`Explore → ${siteUrl}`);
  lines.push('');
  lines.push('#shorts #shopping #findyours #shoponline #trending');
  return lines.join('\n').slice(0, 4800);
}

// ── The daily publish ──────────────────────────────────────────────────────

/** Resumable upload of the pack video as a public Short. Returns the video id. */
async function uploadVideo(accessToken: string, videoBytes: Buffer, meta: { title: string; description: string; tags: string[] }): Promise<string> {
  const initRes = await fetch(`${UPLOAD_ENDPOINT}?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': 'video/mp4',
      'X-Upload-Content-Length': String(videoBytes.byteLength),
    },
    body: JSON.stringify({
      snippet: { title: meta.title, description: meta.description, tags: meta.tags, categoryId: '26' },
      status: { privacyStatus: 'public', selfDeclaredMadeForKids: false },
    }),
    cache: 'no-store',
  });
  const location = initRes.headers.get('Location');
  if (!location) {
    const j = (await initRes.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(j.error?.message ?? `upload init failed (${initRes.status})`);
  }
  const upRes = await fetch(location, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(videoBytes.byteLength) },
    body: new Uint8Array(videoBytes),
    cache: 'no-store',
  });
  const done = (await upRes.json()) as { id?: string; error?: { message?: string } };
  if (!done.id) throw new Error(done.error?.message ?? `upload failed (${upRes.status})`);
  return done.id;
}

/**
 * Publish the daily pack videos to every connected YouTube channel — once per
 * (day, channel), idempotent. TRIGGERED automatically after the daily pack
 * builds (cron + monitor), and from the dashboard's "publish now" button.
 *
 * BACKFILL: not just today — every ready pack from the last 7 days that has
 * not shipped yet goes out (oldest first). A day whose publish was blocked
 * (e.g. the channel was connected later) is never lost.
 */
export async function publishDailyPackToYoutube(opts: { force?: boolean } = {}): Promise<{ skipped?: string; results: YtPublishRecord[] }> {
  // Review hold: a 'ready' render (especially an estimated acoustic handoff)
  // is NOT the owner's approval. The force button and saved auto-publish toggle
  // must not bypass this hold. Only lift it after the owner watches the exact
  // corrected video and explicitly asks to upload it.
  const ownerUploadHold: boolean = true;
  if (ownerUploadHold) {
    return { skipped: 'Owner review required: watch and approve the corrected video, then explicitly request YouTube upload.', results: [] };
  }
  const db = await readDB();
  // OWNER SWITCH — publishing is strictly opt-in: until the owner turns the
  // toggle ON in Settings, nothing ever ships (they review the videos first).
  if (db.settings.youtube?.enabled !== true && !opts.force) {
    return { skipped: 'auto-publish is OFF (Settings → YouTube toggle) — nothing will publish until you enable it', results: [] };
  }
  const accounts = db.youtubeAccounts ?? [];
  if (accounts.length === 0) return { skipped: 'no YouTube channel connected yet', results: [] };
  if (!sharedStorageEnabled) return { skipped: 'shared storage not connected — the video needs a public URL', results: [] };

  // Ready videos awaiting publish: last 7 days, current audio policy only
  // (a stale-sig video must never ship), oldest first.
  const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
  const pendingPacks = db.packs
    .filter((p) => p.status === 'ready' && p.videoRelPath && (p.audioSig ?? '') === AUDIO_SIG && Date.parse(`${p.date}T00:00:00Z`) >= cutoff)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (pendingPacks.length === 0) return { skipped: 'no ready video waiting to publish', results: [] };

  const prices = new Map<string, string>();
  for (const p of db.products) {
    if (p.price?.value) prices.set(p.id, p.price.value);
  }
  const siteUrl = db.website.ctaUrl || db.website.url || 'https://machiavelli-in.vercel.app/';

  const results: YtPublishRecord[] = [];
  const done = new Set((db.youtubeLog ?? []).filter((r) => r.status === 'ok').map((r) => `${r.date}|${r.channel}`));

  for (const pack of pendingPacks) {
    // AI-written catchy metadata (owner: captions must not be bare product
    // names) — falls back to punchy templates when no AI key is available.
    let meta: { title: string; description: string; tags: string[] };
    try {
      const gen = await generatePackMeta(pack, prices, siteUrl);
      meta = { title: gen.title, description: gen.description, tags: gen.tags };
    } catch {
      meta = {
        title: ytTitle(pack),
        description: ytDescription(pack, prices, siteUrl),
        tags: ['shorts', 'shopping', 'findyours', 'shoponline', 'machiavelli', 'trending', 'daily finds'],
      };
    }

    // Download this pack's video at most once (shared across accounts).
    let videoBytes: Buffer | null = null;

    for (const account of accounts) {
      if (!opts.force && done.has(`${pack.date}|${account.name}`)) continue;

      const rec: YtPublishRecord = { date: pack.date, channel: account.name, status: 'error', at: new Date().toISOString() };
      try {
        const videoUrl = storagePublicUrl(pack.videoRelPath!);
        if (!videoUrl) throw new Error('no public video URL');
        if (!videoBytes) {
          const res = await fetch(videoUrl, { cache: 'no-store' });
          if (!res.ok) throw new Error(`video not reachable (${res.status})`);
          videoBytes = Buffer.from(await res.arrayBuffer());
        }
        const token = await accessTokenFor(account);
        if (!token) throw new Error('token refresh failed — reconnect this channel');
        const videoId = await uploadVideo(token, videoBytes, meta);
        rec.status = 'ok';
        rec.videoId = videoId;
        done.add(`${pack.date}|${account.name}`);
      } catch (err) {
        rec.error = (err as Error).message;
      }
      results.push(rec);
      await updateDB((d) => {
        d.youtubeLog = [rec, ...(d.youtubeLog ?? [])].slice(0, 120);
        return undefined;
      });
      await log('publish', `YouTube Short ${pack.date} → ${account.name}: ${rec.status}${rec.videoId ? ` (${rec.videoId})` : ''}${rec.error ? ` (${rec.error})` : ''}`, rec.status === 'ok' ? 'success' : 'warn').catch(() => undefined);
    }
  }

  return { results };
}

/**
 * UNDO: delete every video this system published (owner said "publish nahi
 * karna tha"). Attempts the API delete first (videos.delete accepts the
 * youtube.upload scope for the owner's own uploads); anything the API
 * refuses is reported back so the owner can remove it in YouTube Studio.
 * Also flips the auto-publish toggle OFF as part of the withdraw.
 */
export async function withdrawPublished(): Promise<{ deleted: string[]; failed: { id: string; error: string }[]; message: string }> {
  const db = await readDB();
  const deleted: string[] = [];
  const failed: { id: string; error: string }[] = [];
  const okRecords = (db.youtubeLog ?? []).filter((r) => r.status === 'ok' && r.videoId);
  const accountByName = new Map((db.youtubeAccounts ?? []).map((a) => [a.name, a]));

  for (const rec of okRecords) {
    const account = accountByName.get(rec.channel) ?? (db.youtubeAccounts ?? [])[0];
    if (!account) {
      failed.push({ id: rec.videoId!, error: 'no connected account with a token' });
      continue;
    }
    try {
      const token = await accessTokenFor(account);
      if (!token) throw new Error('token refresh failed');
      const res = await fetch(`${API}/videos?id=${encodeURIComponent(rec.videoId!)}&access_token=${encodeURIComponent(token)}`, { method: 'DELETE', cache: 'no-store' });
      if (res.status === 204 || res.ok) {
        deleted.push(rec.videoId!);
      } else {
        const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        failed.push({ id: rec.videoId!, error: j.error?.message ?? `delete failed (${res.status})` });
      }
    } catch (err) {
      failed.push({ id: rec.videoId!, error: (err as Error).message });
    }
    await updateDB((d) => {
      const rec2 = (d.youtubeLog ?? []).find((r) => r.videoId === rec.videoId && r.status === 'ok');
      if (rec2 && deleted.includes(rec.videoId!)) rec2.status = 'withdrawn';
      return undefined;
    });
  }

  await updateDB((d) => {
    d.settings.youtube = { enabled: false };
    return undefined;
  });

  return {
    deleted,
    failed,
    message: `${deleted.length} video(s) deleted; ${failed.length} need manual removal (YouTube Studio → Content)`,
  };
}

/**
 * Targeted delete: remove EXACTLY the given video ids (owner-approved cleanup
 * of the two old Task-19 uploads). Uses the connected channel's token; videos
 * the API refuses are reported back for manual removal in YouTube Studio.
 */
export async function deleteYoutubeVideos(
  ids: string[],
): Promise<{ deleted: string[]; failed: { id: string; error: string }[]; message: string }> {
  const db = await readDB();
  const deleted: string[] = [];
  const failed: { id: string; error: string }[] = [];
  const account = (db.youtubeAccounts ?? [])[0];
  if (!account) return { deleted, failed, message: 'no connected YouTube account with a token' };

  for (const id of ids) {
    try {
      const token = await accessTokenFor(account);
      if (!token) throw new Error('token refresh failed');
      const res = await fetch(`${API}/videos?id=${encodeURIComponent(id)}&access_token=${encodeURIComponent(token)}`, {
        method: 'DELETE',
        cache: 'no-store',
      });
      if (res.status === 204 || res.ok) {
        deleted.push(id);
      } else {
        const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        failed.push({ id, error: j.error?.message ?? `delete failed (${res.status})` });
      }
    } catch (err) {
      failed.push({ id, error: (err as Error).message });
    }
    await updateDB((d) => {
      const rec = (d.youtubeLog ?? []).find((r) => r.videoId === id && r.status === 'ok');
      if (rec && deleted.includes(id)) rec.status = 'withdrawn';
      return undefined;
    });
  }

  await log('publish', `YouTube targeted delete: ${deleted.join(', ') || 'none'}${failed.length ? ` · failed: ${failed.map((f) => f.id).join(', ')}` : ''}`, failed.length ? 'warn' : 'success').catch(() => undefined);
  return {
    deleted,
    failed,
    message: `${deleted.length}/${ids.length} video(s) deleted${failed.length ? `; ${failed.length} need manual removal (YouTube Studio → Content)` : ''}`,
  };
}
