import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { recordVisit, visitorSnapshot } from '@/lib/monitor';
import { readDB } from '@/lib/store';
import { ok, fail } from '@/lib/api';

export const dynamic = 'force-dynamic';

const COOKIE = 'mch_vid';
const OWNER_COOKIE = 'mch_own';

function clientKey(req: NextRequest): string {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'no-ip';
  const ua = req.headers.get('user-agent') ?? 'no-ua';
  return `d-${crypto.createHash('sha256').update(`${ip}|${ua}`).digest('hex').slice(0, 16)}`;
}

/**
 * GET /api/visit — dashboard visit ping (called on page load).
 *
 * UNIQUE people, not page views: the same visitor returning any number of
 * times counts as ONE unique (cookie identity; when the browser drops cookies
 * the ip+user-agent hash keeps one device = one person). Repeat visits are
 * tracked separately as `totalVisits`, every visit logged with its timestamp.
 *
 * Owner exclusion: `?owner=1` marks this device as the owner's own — its
 * visits are never counted (`?owner=0` undoes). This stops "mera wala hi
 * count karta hai".
 */
export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;

    // Owner toggle — set/clear the exclusion cookie, never record.
    if (sp.get('owner') === '1' || sp.get('owner') === '0') {
      const isOwner = sp.get('owner') === '1';
      const res = NextResponse.json({ ok: true, ownerExcluded: isOwner });
      res.cookies.set(OWNER_COOKIE, isOwner ? '1' : '', {
        maxAge: isOwner ? 60 * 60 * 24 * 365 * 2 : 0,
        path: '/',
        sameSite: 'lax',
        httpOnly: true,
      });
      return res;
    }

    if (req.cookies.get(OWNER_COOKIE)?.value === '1') {
      const snap = visitorSnapshot((await readDB()).visitors);
      return ok({ skipped: true, ownerExcluded: true, unique: snap.unique, totalVisits: snap.totalVisits, lastAt: snap.lastAt, recent: snap.recent });
    }

    // Identity: sticky cookie, else a device fingerprint the cookie will ALSO
    // carry — so the first hit and every later hit resolve to the same person.
    const existing = req.cookies.get(COOKIE)?.value;
    const vid = existing && /^[a-z0-9-]{4,64}$/i.test(existing) ? existing : clientKey(req);

    const stats = await recordVisit(vid, sp.get('p') ?? '/');
    const snap = visitorSnapshot((await readDB()).visitors);

    const res = NextResponse.json({ ok: true, unique: stats.unique, totalVisits: stats.totalVisits, lastAt: stats.lastAt, recent: snap.recent });
    if (!existing) {
      res.cookies.set(COOKIE, vid, {
        maxAge: 60 * 60 * 24 * 365 * 2,
        path: '/',
        sameSite: 'lax',
        httpOnly: true,
      });
    }
    return res;
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
