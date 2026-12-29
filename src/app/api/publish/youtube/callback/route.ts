import { NextRequest, NextResponse } from 'next/server';
import { handleYtCallback } from '@/lib/publisher/youtube';

export const dynamic = 'force-dynamic';

/**
 * GET /api/publish/youtube/callback — Google redirects here after sign-in.
 * Exchanges the code for the channel's refresh token (stored encrypted) and
 * sends the user back to the dashboard.
 */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const settings = `${req.nextUrl.origin}/connections`;
  if (!code || !state) return NextResponse.redirect(`${settings}?yt=error`);
  const r = await handleYtCallback(code, state);
  return NextResponse.redirect(`${settings}?yt=${r.ok ? 'connected' : 'error'}`);
}
