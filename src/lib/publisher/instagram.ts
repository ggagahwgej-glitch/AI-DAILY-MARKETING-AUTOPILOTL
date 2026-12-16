/**
 * Instagram auto-publish — Meta Graph API (Content Publishing).
 *
 * The daily pack video goes out automatically to every configured Instagram
 * professional account, in the placements the owner chose: REEL, STORY and/or
 * FEED POST. Accounts + long-lived access tokens live in the IG_ACCOUNTS env
 * var (JSON) — never in the database, never in chat.
 *
 * Music note: Instagram's licensed music library cannot be attached through
 * the API (Meta's own limit). The "Skins" track (or any track) is embedded in
 * the video's audio itself — upload it once in the Voice Studio music slot and
 * every published video carries it. For Reels the embedded audio can be NAMED
 * via `audioName`.
 *
 * Idempotent per (date, account, placement): a placement already published
 * today is never published twice. Containers still processing are finished on
 * the next run. Never throws — every failure becomes a logged record.
 */

import { readDB, updateDB, log } from '../store';
import { storagePublicUrl, sharedStorageEnabled } from '../storage';
import type { DailyPack, IgPublishRecord, InstagramSettings } from '../types';

const GRAPH = 'https://graph.facebook.com/v26.0';

export interface IgAccount {
  name: string;
  userId: string;
  token: string;
}

export type IgPlacement = 'reel' | 'story' | 'post';

const PLACEMENT_MEDIA: Record<IgPlacement, string> = { reel: 'REELS', story: 'STORIES', post: 'VIDEO' };

/** Accounts from env: IG_ACCOUNTS='[{"name":"VANTERA","userId":"…","token":"…"}]' */
export function igAccounts(): IgAccount[] {
  const out: IgAccount[] = [];
  try {
    const raw = process.env.IG_ACCOUNTS;
    if (raw) {
      const arr = JSON.parse(raw) as unknown;
      if (Array.isArray(arr)) {
        for (const a of arr) {
          const rec = a as Partial<IgAccount>;
          if (rec && typeof rec.userId === 'string' && typeof rec.token === 'string') {
            out.push({ name: rec.name || rec.userId, userId: rec.userId, token: rec.token });
          }
        }
      }
    }
  } catch {
    /* malformed env — treated as unconfigured */
  }
  // Single-account fallback.
  if (out.length === 0 && process.env.IG_USER_ID && process.env.IG_ACCESS_TOKEN) {
    out.push({ name: process.env.IG_ACCOUNT_NAME || 'Instagram', userId: process.env.IG_USER_ID, token: process.env.IG_ACCESS_TOKEN });
  }
  return out;
}

export function instagramConfigured(): boolean {
  return sharedStorageEnabled && igAccounts().length > 0;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Validate a token and identify the account (username + type). Never exposes the token. */
export async function checkIgConnection(account: IgAccount): Promise<{ ok: boolean; username?: string; accountType?: string; error?: string }> {
  try {
    const res = await fetch(`${GRAPH}/${account.userId}?fields=id,username,account_type&access_token=${encodeURIComponent(account.token)}`, { cache: 'no-store' });
    const j = (await res.json()) as { id?: string; username?: string; account_type?: string; error?: { message?: string } };
    if (!j.id) return { ok: false, error: j.error?.message ?? 'not authorized' };
    return { ok: true, username: j.username, accountType: j.account_type };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

async function containerStatus(containerId: string, token: string): Promise<string> {
  const res = await fetch(`${GRAPH}/${containerId}?fields=status_code&access_token=${encodeURIComponent(token)}`, { cache: 'no-store' });
  const j = (await res.json()) as { status_code?: string };
  return j.status_code ?? 'UNKNOWN';
}

/**
 * Publish one video to one placement on one account.
 * create container → poll until FINISHED → media_publish.
 * Returns the published media id, or 'processing:<containerId>' when the
 * container needs more time (finished on a later run).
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
    const res = await fetch(`${GRAPH}/${account.userId}/media`, { method: 'POST', body: params });
    const j = (await res.json()) as { id?: string; error?: { message?: string } };
    if (!j.id) throw new Error(j.error?.message ?? 'container creation failed');
    containerId = j.id;
  }

  // Poll for processing (Meta: videos are asynchronous). Bounded so one slow
  // item never eats the whole run — a pending container finishes next run.
  for (let i = 0; i < 8; i++) {
    const st = await containerStatus(containerId, account.token);
    if (st === 'FINISHED') break;
    if (st === 'ERROR' || st === 'EXPIRED') throw new Error(`media processing ${st}`);
    if (i === 7) return { containerId, processing: true };
    await sleep(5000);
  }

  const pub = await fetch(`${GRAPH}/${account.userId}/media_publish`, {
    method: 'POST',
    body: new URLSearchParams({ creation_id: containerId, access_token: account.token }),
  });
  const j = (await pub.json()) as { id?: string; error?: { message?: string } };
  if (!j.id) throw new Error(j.error?.message ?? 'publish failed');
  return { mediaId: j.id, containerId };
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
 * Publish today's pack video to Instagram — every configured account ×
 * enabled placement, exactly once per day (idempotent). Safe to call from any
 * trigger: cron, pack build, dashboard ping, or the "publish now" button.
 */
export async function publishDailyPack(opts: { force?: boolean } = {}): Promise<{ skipped?: string; results: IgPublishRecord[] }> {
  const db = await readDB();
  // Pre-existing databases have no instagram block — treat "missing" as
  // enabled with all placements (still a no-op until accounts are configured).
  const settings = db.settings.instagram ?? { enabled: true, placements: { reel: true, story: true, post: true }, audioName: 'Skins — KREZUS, Surreal_dvd' };
  const placements = enabledPlacements(settings);
  if (placements.length === 0) return { skipped: 'instagram publishing disabled', results: [] };

  const accounts = igAccounts();
  if (accounts.length === 0) return { skipped: 'no IG accounts configured (set IG_ACCOUNTS on Vercel)', results: [] };
  if (!sharedStorageEnabled) return { skipped: 'shared storage not connected — the video needs a public URL', results: [] };

  const pack = db.packs.find((p) => p.date === new Date().toISOString().slice(0, 10)) ?? db.packs.find((p) => p.status === 'ready');
  if (!pack || pack.status !== 'ready' || !pack.videoRelPath) return { skipped: "today's pack is not ready yet", results: [] };

  const videoUrl = storagePublicUrl(pack.videoRelPath);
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
