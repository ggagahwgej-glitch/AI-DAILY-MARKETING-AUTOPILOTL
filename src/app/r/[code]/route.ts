import { trackClick } from '@/lib/analytics';

export const dynamic = 'force-dynamic';

// Campaign short-link redirect: /r/:code → target URL, counting the click.
export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const referer = req.headers.get('referer');
  const ua = req.headers.get('user-agent');
  const target = await trackClick(code, referer, ua);
  if (!target) return new Response('Unknown link', { status: 404 });
  return Response.redirect(target, 302);
}
