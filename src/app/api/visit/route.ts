import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { recordVisit, visitorSnapshot } from '@/lib/monitor';
import { readDB } from '@/lib/store';
import { ok, fail } from '@/lib/api';

export const dynamic = 'force-dynamic';

const COOKIE = 'mch_vid';

/**
 * GET /api/visit — dashboard visit ping (called on page load).
 *
 * UNIQUE people, not page views: a first-party cookie uuid identifies a
 * visitor, and the same visitor returning any number of times counts as ONE
 * unique. Repeat visits are tracked separately as `totalVisits`, and every
 * visit is logged with its timestamp ("kab aaye").
 */
export async function GET(req: NextRequest) {
  try {
    const existing = req.cookies.get(COOKIE)?.value;
    const vid = existing && /^[a-f0-9-]{8,64}$/i.test(existing) ? existing : crypto.randomUUID();

    const stats = await recordVisit(vid, req.nextUrl.searchParams.get('p') ?? '/');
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
