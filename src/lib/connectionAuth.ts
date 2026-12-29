import crypto from 'crypto';
import type { NextRequest } from 'next/server';
import { getSecrets, invalidateSecretCache, setSecrets } from './secretStore';

export const CONNECTION_SESSION_COOKIE = 'connections_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Existing owner header/cookie OR the website-issued HttpOnly session. */
export async function hasConnectionAccess(req: NextRequest): Promise<boolean> {
  const expectedOwner = process.env.OWNER_PANEL_KEY ?? '';
  if (expectedOwner.length >= 16) {
    const header = req.headers.get('x-owner-key') ?? '';
    const cookie = req.cookies.get('owner_key')?.value ?? '';
    if ((header && safeEqual(header, expectedOwner)) || (cookie && safeEqual(cookie, expectedOwner))) return true;
  }
  const token = req.cookies.get(CONNECTION_SESSION_COOKIE)?.value;
  if (!token) return false;
  try {
    // A session must be visible immediately on another lambda, not hidden by
    // the normal 20-second secrets cache.
    invalidateSecretCache();
    const secrets = await getSecrets();
    const expiry = Number(secrets.CONNECTIONS_SESSION_EXPIRY ?? '0');
    return expiry > Date.now() && safeEqual(hashToken(token), secrets.CONNECTIONS_SESSION_HASH ?? '');
  } catch {
    return false;
  }
}

/**
 * Authorize a request. The first website save may bootstrap an owner session
 * only with a valid service key for the SAME Supabase project as the existing
 * shared registry. This prevents anyone from claiming setup with their own
 * unrelated Supabase project.
 */
export async function checkConnectionAccess(
  req: NextRequest,
  values: Record<string, string>,
  allowBootstrap: boolean,
): Promise<{ allowed: boolean; bootstrap?: boolean; error?: string }> {
  if (await hasConnectionAccess(req)) return { allowed: true };
  if (!allowBootstrap) return { allowed: false, error: 'Owner access required. Save once with your Supabase URL and service-role/secret key.' };
  const suppliedUrl = values.SUPABASE_URL?.trim();
  const suppliedKey = values.SUPABASE_SERVICE_ROLE_KEY?.trim() || values.SUPABASE_SECRET_KEY?.trim();
  if (!suppliedUrl || !suppliedKey) {
    return { allowed: false, error: 'First owner setup needs Supabase URL and service-role/secret key in the form.' };
  }
  const registryUrl = process.env.SUPABASE_URL?.trim();
  if (!registryUrl) return { allowed: false, error: 'The shared Supabase registry is not connected; first owner setup is unavailable.' };
  try {
    if (new URL(suppliedUrl).origin !== new URL(registryUrl).origin) {
      return { allowed: false, error: 'First owner setup must use the same Supabase project as the shared registry.' };
    }
    const res = await fetch(`${registryUrl.replace(/\/+$/, '')}/storage/v1/bucket`, {
      headers: { Authorization: `Bearer ${suppliedKey}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return { allowed: false, error: 'Supabase rejected the owner service key. Check the URL and key.' };
  } catch {
    return { allowed: false, error: 'Could not validate the Supabase owner credentials.' };
  }
  return { allowed: true, bootstrap: true };
}

/** Create a random session; only its SHA-256 hash is persisted. */
export async function createConnectionSessionCookie(): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  await setSecrets({
    CONNECTIONS_SESSION_HASH: hashToken(token),
    CONNECTIONS_SESSION_EXPIRY: String(expiresAt),
  });
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${CONNECTION_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`;
}
