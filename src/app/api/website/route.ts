import { updateDB, readDB, log } from '@/lib/store';
import { normalizeUrl } from '@/lib/scanner/fetcher';
import { fail, ok } from '@/lib/api';
import type { WebsiteConfig } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  const db = await readDB();
  return ok({ website: db.website });
}

export async function PUT(req: Request) {
  try {
    const body = (await req.json()) as Partial<WebsiteConfig>;
    if (body.url !== undefined && body.url !== '') {
      try {
        body.url = normalizeUrl(body.url);
        new URL(body.url);
      } catch {
        return fail('Invalid website URL');
      }
    }
    if (body.ctaUrl) {
      try {
        body.ctaUrl = normalizeUrl(body.ctaUrl);
      } catch {
        return fail('Invalid CTA URL');
      }
    }
    await updateDB((db) => {
      Object.assign(db.website, body);
      if (body.url) db.website.totalProducts = db.products.length;
      return undefined;
    });
    await log('website', `Website configuration updated${body.url ? ` → ${body.url}` : ''}`, 'success');
    return ok({ message: 'Website configuration saved.' });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), 500);
  }
}
