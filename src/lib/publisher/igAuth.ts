/**
 * Instagram/Facebook token handling for the auto-publisher.
 *
 * The WHOLE Meta setup lives in the dashboard form (Settings → Instagram):
 * the app id/secret and each account's token are pasted once, ENCRYPTED
 * (AES-256-GCM) before they touch the database (the db sits in private
 * storage — plaintext secrets must never reach it), exchanged for long-lived
 * tokens where possible, and refreshed automatically before they expire.
 *
 * The encryption key is derived from the saved runtime Supabase service key
 * (or a dedicated IG_TOKENS_KEY), with environment variables as fallback.
 */

import crypto from 'crypto';
import { readDB, updateDB } from '../store';
import { resolveRuntimeSecretAliases } from '../secretStore';
import type { IgStoredAccount } from '../types';

export type IgHost = 'instagram' | 'facebook';
export type StoredIgAccount = IgStoredAccount;

function encKey(): Buffer | null {
  const secret = process.env.IG_TOKENS_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  return crypto.createHash('sha256').update(`ig-tokens-v1:${secret}`).digest();
}

function encryptWithKey(plain: string, key: Buffer | null): string | null {
  if (!key || !plain) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64')}.${tag.toString('base64')}.${ct.toString('base64')}`;
}

function decryptWithKey(enc: string, key: Buffer | null): string | null {
  if (!key || !enc.startsWith('v1.')) return null;
  try {
    const [, ivB, tagB, ctB] = enc.split('.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(ctB, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function encryptSecret(plain: string): string | null {
  return encryptWithKey(plain, encKey());
}

export function decryptSecret(enc: string): string | null {
  return decryptWithKey(enc, encKey());
}

async function runtimeEncKey(): Promise<Buffer | null> {
  const secret = await resolveRuntimeSecretAliases(['IG_TOKENS_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY']);
  return secret ? crypto.createHash('sha256').update(`ig-tokens-v1:${secret}`).digest() : null;
}

/** Async variants used by publishers whose key can come from Settings. */
export async function encryptSecretAsync(plain: string): Promise<string | null> {
  return encryptWithKey(plain, await runtimeEncKey());
}

/** Try the legacy environment key first, then the saved runtime key. */
export async function decryptSecretAsync(enc: string): Promise<string | null> {
  const legacy = decryptSecret(enc);
  if (legacy) return legacy;
  return decryptWithKey(enc, await runtimeEncKey());
}

/** IG user tokens start with IGQV/IGA — everything else is a Facebook token. */
export function hostFor(token: string): IgHost {
  return token.startsWith('IGQV') || token.startsWith('IGA') ? 'instagram' : 'facebook';
}

export function apiBase(host: IgHost): string {
  return host === 'instagram' ? 'https://graph.instagram.com' : 'https://graph.facebook.com';
}

/**
 * One Graph call that works for BOTH hosts: versioned first (required by the
 * Facebook host), unversioned fallback (the Instagram host's auth endpoints).
 */
export async function igFetch(host: IgHost, pathAndQuery: string, init?: RequestInit): Promise<unknown> {
  const versioned = `${apiBase(host)}/v26.0/${pathAndQuery}`;
  let res = await fetch(versioned, { cache: 'no-store', ...init });
  if (!res.ok && host === 'instagram') {
    res = await fetch(`${apiBase(host)}/${pathAndQuery}`, { cache: 'no-store', ...init });
  }
  return res.json();
}

// ── App credentials (dashboard-pasted, encrypted at rest) ──────────────────

export async function saveAppCredentials(appId: string, appSecret: string): Promise<boolean> {
  const encId = await encryptSecretAsync(appId.trim());
  const encSecret = await encryptSecretAsync(appSecret.trim());
  if (!encId || !encSecret) return false;
  await updateDB((db) => {
    db.publisherAuth = { encAppId: encId, encAppSecret: encSecret, at: new Date().toISOString() };
    return undefined;
  });
  return true;
}

export async function appCredentials(): Promise<{ appId: string; appSecret: string } | null> {
  const runtimeId = await resolveRuntimeSecretAliases(['IG_APP_ID']);
  const runtimeSecret = await resolveRuntimeSecretAliases(['IG_APP_SECRET']);
  if (runtimeId && runtimeSecret) return { appId: runtimeId, appSecret: runtimeSecret };
  const db = await readDB();
  const auth = db.publisherAuth;
  if (!auth) return null;
  const appId = await decryptSecretAsync(auth.encAppId);
  const appSecret = await decryptSecretAsync(auth.encAppSecret);
  return appId && appSecret ? { appId, appSecret } : null;
}

// ── Token exchange + refresh (the 1-hour-token trap) ────────────────────────

export interface TokenResult {
  token: string;
  expiresAt: number | null;
  durable: boolean;
  note?: string;
}

/** Short-lived → long-lived (60 days). Without app creds the token is used as-is. */
export async function exchangeToken(shortToken: string): Promise<TokenResult> {
  const host = hostFor(shortToken);
  const creds = await appCredentials();
  if (!creds) {
    return { token: shortToken, expiresAt: Date.now() + 60 * 60 * 1000, durable: false, note: 'App ID/Secret not set — token may expire within the hour; save them in Settings for 60-day auto-refresh tokens.' };
  }
  try {
    const q =
      host === 'instagram'
        ? `access_token?grant_type=ig_exchange_token&client_id=${encodeURIComponent(creds.appId)}&client_secret=${encodeURIComponent(creds.appSecret)}&access_token=${encodeURIComponent(shortToken)}`
        : `oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(creds.appId)}&client_secret=${encodeURIComponent(creds.appSecret)}&fb_exchange_token=${encodeURIComponent(shortToken)}`;
    const j = (await igFetch(host, q)) as { access_token?: string; expires_in?: number; error?: { message?: string } };
    if (!j.access_token) return { token: shortToken, expiresAt: Date.now() + 60 * 60 * 1000, durable: false, note: j.error?.message ?? 'exchange failed — using the token as-is' };
    return {
      token: j.access_token,
      expiresAt: j.expires_in ? Date.now() + j.expires_in * 1000 : Date.now() + 60 * 24 * 3600 * 1000,
      durable: true,
    };
  } catch (err) {
    return { token: shortToken, expiresAt: Date.now() + 60 * 60 * 1000, durable: false, note: (err as Error).message };
  }
}

/** Refresh a long-lived token before it dies (IG: no secret needed; FB: re-exchange). */
export async function refreshStoredToken(acct: StoredIgAccount, token: string): Promise<TokenResult | null> {
  const creds = await appCredentials();
  try {
    if (acct.host === 'instagram') {
      const j = (await igFetch('instagram', `refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`)) as { access_token?: string; expires_in?: number };
      if (!j.access_token) return null;
      return { token: j.access_token, expiresAt: Date.now() + (j.expires_in ?? 60 * 24 * 3600) * 1000, durable: true };
    }
    if (!creds) return null;
    const j = (await igFetch('facebook', `oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(creds.appId)}&client_secret=${encodeURIComponent(creds.appSecret)}&fb_exchange_token=${encodeURIComponent(token)}`)) as { access_token?: string; expires_in?: number };
    if (!j.access_token) return null;
    return { token: j.access_token, expiresAt: Date.now() + (j.expires_in ?? 60 * 24 * 3600) * 1000, durable: true };
  } catch {
    return null;
  }
}

/** Decrypt a stored account's token, refreshing it if it expires within 7 days. */
export async function tokenForAccount(acct: StoredIgAccount): Promise<string | null> {
  let token = await decryptSecretAsync(acct.encToken);
  if (!token) return null;
  const needsRefresh = acct.expiresAt !== null && Date.now() > acct.expiresAt - 7 * 24 * 3600 * 1000;
  if (needsRefresh) {
    const fresh = await refreshStoredToken(acct, token);
    if (fresh) {
      const enc = await encryptSecretAsync(fresh.token);
      if (enc) {
        await updateDB((db) => {
          const rec = (db.instagramAccounts ?? []).find((a) => a.id === acct.id);
          if (rec) {
            rec.encToken = enc;
            rec.expiresAt = fresh.expiresAt;
          }
          return undefined;
        });
      }
      token = fresh.token;
    }
  }
  return token;
}

/** Public-safe view of a stored account (never includes the token). */
export function publicAccount(a: StoredIgAccount): Omit<StoredIgAccount, 'encToken'> {
  const { encToken: _enc, ...rest } = a;
  return rest;
}
