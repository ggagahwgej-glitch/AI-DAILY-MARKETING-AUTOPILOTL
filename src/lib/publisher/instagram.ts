/**
 * Instagram auto-publish — Meta Graph API (Content Publishing).
 *
 * The daily pack video goes out automatically to every connected Instagram
 * professional account, in the placements the owner chose: REEL, STORY and/or
 * FEED POST. Accounts come from TWO sources — the IG_ACCOUNTS env var and the
 * dashboard "Connect Instagram" form (tokens encrypted at rest, exchanged for
 * long-lived tokens and auto-refreshed — see igAuth.ts). Never any plaintext
 * token in the database or in chat.
 *
 * Music note: Instagram's licensed music library cannot be attached through
 * the API (Meta's own limit). The owner's track (e.g. "Skins") is embedded in
 * the video's audio itself — see designatedTrack() in music/freeToUse.
 *
 * Idempotent per (date, account, placement): a placement already published
 * today is never published twice. Containers still processing are finished on
 * the next run. Never throws — every failure becomes a logged record.
 */

import crypto from 'crypto';
import { readDB, updateDB, log } from '../store';
import { AUDIO_SIG } from '../dailyPack';
import { storageSignedUrl, sharedStorageEnabled } from '../storage';
import {
  hostFor,
  igFetch,
  exchangeToken,
  tokenForAccount,
  encryptSecretAsync,
  publicAccount,
  type StoredIgAccount,
} from './igAuth';
import type { DailyPack, IgPublishRecord, InstagramSettings } from '../types';

export type { StoredIgAccount } from './igAuth';

export interface IgAccount {
  name: string;
  userId: string;
  token: string;
  host: 'instagram' | 'facebook';
  storedId?: string;
}

export type IgPlacement = 'reel' | 'story' | 'post';

const PLACEMENT_MEDIA: Record<IgPlacement, string> = { reel: 'REELS', story: 'STORIES', post: 'VIDEO' };

/**
 * All usable accounts: dashboard-connected (decrypted on demand, refreshed
 * when close to expiry) plus any from the IG_ACCOUNTS env var.
 */
export async function igAccounts(): Promise<IgAccount[]> {
  const out: IgAccount[] = [];

  // 1) Dashboard-connected accounts (tokens encrypted in the db).
  try {
    const db = await readDB();
    for (const acct of db.instagramAccounts ?? []) {
      const token = await tokenForAccount(acct);
      if (token) out.push({ name: acct.name, userId: acct.username || acct.id, token, host: acct.host, storedId: acct.id });
    }
  } catch {
    /* fall through to env */
  }

  // 2) Env-configured accounts (advanced setups / CI).
  try {
    const raw = process.env.IG_ACCOUNTS;
    if (raw) {
      const arr = JSON.parse(raw) as unknown;
      if (Array.isArray(arr)) {
        for (const a of arr) {
          const rec = a as { name?: string; userId?: string; token?: string };
          if (rec && typeof rec.userId === 'string' && typeof rec.token === 'string') {
            out.push({ name: rec.name || rec.userId, userId: rec.userId, token: rec.token, host: hostFor(rec.token) });
          }
        }
      }
    }
  } catch {
    /* malformed env — ignored */
  }
  if (out.length === 0 && process.env.IG_USER_ID && process.env.IG_ACCESS_TOKEN) {
    out.push({
      name: process.env.IG_ACCOUNT_NAME || 'Instagram',
      userId: process.env.IG_USER_ID,
      token: process.env.IG_ACCESS_TOKEN,
      host: hostFor(process.env.IG_ACCESS_TOKEN),
    });
  }
  return out;
}

export async function instagramConfigured(): Promise<boolean> {
  return (await sharedStorageEnabled()) && (process.env.IG_ACCOUNTS || process.env.IG_USER_ID || process.env.IG_ACCESS_TOKEN) !== undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Validate a token and identify the account (username + type). Never exposes the token. */
export async function checkIgConnection(account: IgAccount): Promise<{ ok: boolean; username?: string; accountType?: string; error?: string; userId?: string }> {
  try {
    const j = (await igFetch(account.host, `me?fields=id,username,account_type&access_token=${encodeURIComponent(account.token)}`)) as {
      id?: string;
      username?: string;
      account_type?: string;
      error?: { message?: string };
    };
    if (!j.id) return { ok: false, error: j.error?.message ?? 'not authorized' };
    return { ok: true, username: j.username, accountType: j.account_type, userId: j.id };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

async function containerStatus(containerId: string, account: IgAccount): Promise<string> {
  const j = (await igFetch(account.host, `${containerId}?fields=status_code&access_token=${encodeURIComponent(account.token)}`)) as { status_code?: string };
  return j.status_code ?? 'UNKNOWN';
}

/**
 * Publish one video to one placement on one account.
 * create container → poll until FINISHED → media_publish.
 * Returns the published media id, or a pending container that finishes later.
 */
export async function publishIgVideo(opts: {
  account: IgAccount;
  placement: IgPlacement;
  videoUrl: string;
  caption?: string;
  audioName?: string;
  pendingContainerId?: string;
}): Promise<{ mediaId?: string; containerId?: string; processing?: boolean }> {
  const { account, placement, videoUrl } = opts;
  const caption = opts.caption;
  let containerId = opts.pendingContainerId ?? null;

  if (!containerId) {
    const params = new URLSearchParams({
      media_type: PLACEMENT_MEDIA[placement],
      video_url: videoUrl,
      access_token: account.token,
    });
    if (caption && placement !== 'story') params.set('caption', caption);
    if (placement === 'reel') {
      params.set('share_to_feed', 'true');
      if (opts.audioName) params.set('audio_name', opts.audioName);
    }
    const j = (await igFetch(account.host, `${account.userId}/media`, { method: 'POST', body: params })) as {
      id?: string;
      error?: { message?: string };
    };
    if (!j.id) throw new Error(j.error?.message ?? 'container creation failed');
    containerId = j.id;
  }

  // Poll for processing (Meta: videos are asynchronous). Bounded so one slow
  // item never eats the whole run — a pending container finishes next run.
  for (let i = 0; i < 8; i++) {
    const st = await containerStatus(containerId, account);
    if (st === 'FINISHED') break;
    if (st === 'ERROR' || st === 'EXPIRED') throw new Error(`media processing ${st}`);
    if (i === 7) return { containerId, processing: true };
    await sleep(5000);
  }

  const j = (await igFetch(account.host, `${account.userId}/media_publish`, {
    method: 'POST',
    body: new URLSearchParams({ creation_id: containerId, access_token: account.token }),
  })) as { id?: string; error?: { message?: string } };
  if (!j.id) throw new Error(j.error?.message ?? 'publish failed');
  return { mediaId: j.id, containerId };
}

// ── Dashboard connect / disconnect ─────────────────────────────────────────

/** Exchange a pasted token for a long-lived one, verify it, store it encrypted. */
export async function connectIgAccount(token: string, name: string): Promise<{ ok: boolean; account?: Omit<StoredIgAccount, 'encToken'>; error?: string; note?: string }> {
  const clean = token.trim();
  if (!clean) return { ok: false, error: 'token required' };
  const exchanged = await exchangeToken(clean);
  const probe: IgAccount = { name: name || 'Instagram', userId: 'me', token: exchanged.token, host: hostFor(clean) };
  const me = await checkIgConnection(probe);
  if (!me.ok) return { ok: false, error: me.error ?? 'token rejected by Instagram' };
  const enc = await encryptSecretAsync(exchanged.token);
  if (!enc) return { ok: false, error: 'encryption key missing (set SUPABASE_SERVICE_ROLE_KEY or IG_TOKENS_KEY)' };
  const rec: StoredIgAccount = {
    id: crypto.randomUUID(),
    name: name?.trim() || me.username || 'Instagram',
    host: hostFor(clean),
    encToken: enc,
    expiresAt: exchanged.expiresAt,
    username: me.username,
    accountType: me.accountType,
    status: 'ok',
    at: new Date().toISOString(),
  };
  await updateDB((db) => {
    db.instagramAccounts = [rec, ...(db.instagramAccounts ?? []).filter((a) => a.username !== rec.username)];
    return undefined;
  });
  return { ok: true, account: publicAccount(rec), note: exchanged.note };
}

export async function disconnectIgAccount(id: string): Promise<void> {
  await updateDB((db) => {
    db.instagramAccounts = (db.instagramAccounts ?? []).filter((a) => a.id !== id);
    return undefined;
  });
}

/** Short, honest caption for the reel/feed post (stories take no caption). */
export function composeIgCaption(pack: DailyPack, prices: Map<string, string>, siteUrl: string): string {
  const lines: string[] = ['Aaj ke 5 picks — Machiavelli se 🛍️', ''];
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
  lines.push('#machiavelli #shopping #findyours #shoponline #trending');
  return lines.join('\n').slice(0, 2200);
}

function enabledPlacements(settings: InstagramSettings | undefined): IgPlacement[] {
  if (!settings || !settings.enabled) return [];
  const out: IgPlacement[] = [];
  if (settings.placements?.reel) out.push('reel');
  if (settings.placements?.story) out.push('story');
  if (settings.placements?.post) out.push('post');
  return out;
}

/**
 * Publish today's pack video to Instagram — every connected account × enabled
 * placement, exactly once per day (idempotent). Safe to call from any trigger:
 * cron, pack build, dashboard ping, or the "publish now" button.
 */
export async function publishDailyPack(opts: { force?: boolean } = {}): Promise<{ skipped?: string; results: IgPublishRecord[] }> {
  const db = await readDB();
  // Pre-existing databases have no instagram block — treat "missing" as
  // enabled with all placements (still a no-op until accounts are configured).
  const settings = db.settings.instagram ?? { enabled: true, placements: { reel: true, story: true, post: true }, audioName: 'Skins — KREZUS, Surreal_dvd' };
  const placements = enabledPlacements(settings);
  if (placements.length === 0) return { skipped: 'instagram publishing disabled', results: [] };

  const accounts = await igAccounts();
  if (accounts.length === 0) return { skipped: 'no IG accounts connected yet', results: [] };
  if (!(await sharedStorageEnabled())) return { skipped: 'shared storage not connected — save Supabase in Settings → Connections', results: [] };

  const pack = db.packs.find((p) => p.date === new Date().toISOString().slice(0, 10)) ?? db.packs.find((p) => p.status === 'ready');
  if (!pack || pack.status !== 'ready' || !pack.videoRelPath) return { skipped: "today's pack is not ready yet", results: [] };
  if ((pack.audioSig ?? '') !== AUDIO_SIG) {
    return { skipped: 'video predates the no-music audio policy — it is being rebuilt', results: [] };
  }

  const videoUrl = await storageSignedUrl(pack.videoRelPath);
  if (!videoUrl) return { skipped: 'no public video URL', results: [] };

  // Meta must be able to fetch the video — check before burning publish quota.
  try {
    const head = await fetch(videoUrl, { method: 'HEAD', cache: 'no-store' });
    if (!head.ok) return { skipped: `video not reachable at ${videoUrl} (${head.status})`, results: [] };
  } catch {
    return { skipped: 'video URL unreachable', results: [] };
  }

  const prices = new Map<string, string>();
  for (const p of db.products) {
    if (p.price?.value) prices.set(p.id, p.price.value);
  }
  const siteUrl = db.website.ctaUrl || db.website.url || 'https://machiavelli-in.vercel.app/';
  const caption = composeIgCaption(pack, prices, siteUrl);
  const audioName = settings?.audioName?.trim() || undefined;

  const results: IgPublishRecord[] = [];
  const done = new Set((db.instagramLog ?? []).filter((r) => r.date === pack.date && r.status === 'ok').map((r) => `${r.account}|${r.placement}`));

  for (const account of accounts) {
    // The API needs the numeric IG user id — 'me' works on both hosts too, but
    // a real id keeps container creation deterministic.
    if (account.userId === 'me' || !/^\d+$/.test(account.userId)) {
      const me = await checkIgConnection(account);
      if (me.userId) account.userId = me.userId;
    }
    for (const placement of placements) {
      const key = `${account.name}|${placement}`;
      if (!opts.force && done.has(key)) continue;

      // Finish a container left processing by an earlier run, if any.
      const pending = (db.instagramLog ?? []).find(
        (r) => r.date === pack.date && r.account === account.name && r.placement === placement && r.status === 'processing' && r.containerId,
      );

      const rec: IgPublishRecord = {
        date: pack.date,
        account: account.name,
        placement,
        status: 'error',
        at: new Date().toISOString(),
      };
      try {
        const out = await publishIgVideo({
          account,
          placement,
          videoUrl,
          caption,
          audioName,
          pendingContainerId: pending?.containerId,
        });
        if (out.processing && out.containerId) {
          rec.status = 'processing';
          rec.containerId = out.containerId;
        } else {
          rec.status = 'ok';
          rec.mediaId = out.mediaId;
          rec.containerId = out.containerId;
        }
      } catch (err) {
        rec.error = (err as Error).message;
      }
      results.push(rec);
      await updateDB((d) => {
        d.instagramLog = [rec, ...(d.instagramLog ?? [])].slice(0, 120);
        return undefined;
      });
      await log('publish', `Instagram ${placement} → ${account.name}: ${rec.status}${rec.error ? ` (${rec.error})` : ''}`, rec.status === 'ok' ? 'success' : rec.status === 'processing' ? 'info' : 'warn').catch(() => undefined);
    }
  }

  return { results };
}
