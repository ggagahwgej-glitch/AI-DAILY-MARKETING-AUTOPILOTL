import { NextResponse, type NextRequest } from 'next/server';

/**
 * Stealth lockdown middleware — DEFAULT DENY (404).
 *
 * All pages, API routes, and automation engines STAY inside the website (and
 * all runtime data/keys stay safely in Supabase). In the UI, only Daily Pack
 * (`/pack`) is shown — the sidebar and all other links are removed.
 *
 * Server-side, every hidden page (/settings, /providers, /website, /scanner,
 * /daily, /video, /voice, /publishing, /analytics) and every admin/debug API
 * returns a plain 404 Not Found to normal visitors and hackers.
 *
 * Optional owner-only override: if the owner privately sets `OWNER_PANEL_KEY`
 * (16+ random chars) in Vercel Environment Variables, requests carrying a
 * matching `x-owner-key` header (or `owner_key` HttpOnly cookie) can still
 * reach the hidden pages/APIs inside the website. When unset or shorter than
 * 16 chars, hidden routes always return 404 (fail closed).
 *
 * `/connections` is a deliberate public shell exception. Its API performs
 * independent owner/session authorization and never returns secret values.
 */

const EXACT_ALLOWED = new Set([
  '/',
  '/pack',
  // Public shell only; /api/runtime-config performs its own owner/session
  // authorization before returning status or accepting values.
  '/connections',
  '/api/runtime-config',
  // YouTube route performs the same owner/session check in its handler.
  '/api/publish/youtube',
  '/api/pack',
  '/api/pack/file',
  '/api/monitor',
  '/api/cron/daily',
  // OAuth callback is public by necessity; handleYtCallback verifies a
  // random server-side state value before exchanging the code.
  '/api/publish/youtube/callback',
  '/api/webhooks/machiavelli',
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
]);

const PREFIX_ALLOWED = [
  '/_next/',
  '/r/',
  '/ai/',
];

const OWNER_COOKIE = 'owner_key';

function isAllowedPath(rawPath: string): boolean {
  const lower = rawPath.toLowerCase();
  const normalized = lower.length > 1 ? lower.replace(/\/+$/, '') : lower;
  if (EXACT_ALLOWED.has(normalized)) return true;
  if (PREFIX_ALLOWED.some((prefix) => normalized.startsWith(prefix))) return true;
  return false;
}

/** Edge-safe constant-time string comparison. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isOwnerAuthorized(req: NextRequest): boolean {
  const expected = process.env.OWNER_PANEL_KEY ?? '';
  if (expected.length < 16) return false; // fail closed when unset/weak
  const headerKey = req.headers.get('x-owner-key') ?? '';
  const cookieKey = req.cookies.get(OWNER_COOKIE)?.value ?? '';
  return (Boolean(headerKey) && safeEqual(headerKey, expected)) ||
    (Boolean(cookieKey) && safeEqual(cookieKey, expected));
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (!isAllowedPath(pathname) && !isOwnerAuthorized(req)) {
    const isApi = pathname.toLowerCase().startsWith('/api');
    const res = isApi
      ? NextResponse.json({ ok: false, error: 'Not Found' }, { status: 404 })
      : new NextResponse('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    res.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }

  const res = NextResponse.next();
  res.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return res;
}

export const config = {
  matcher: ['/:path*'],
};
