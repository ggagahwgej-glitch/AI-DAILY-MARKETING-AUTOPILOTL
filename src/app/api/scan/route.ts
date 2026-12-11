import { readDB } from '@/lib/store';
import { scanWebsite, addProductByUrl } from '@/lib/scanner';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { action?: string; url?: string };
  const db = await readDB();

  if (body.action === 'add-product' && body.url) {
    const res = await addProductByUrl(body.url);
    return res.ok ? ok({ message: res.message, product: res.product }) : fail(res.message);
  }

  if (!db.website.url) return fail('Configure your website URL first (Website Connection page).');

  try {
    const result = await scanWebsite(db.website);
    return ok({
      message: result.message,
      scan: {
        at: result.at,
        status: result.status,
        productsFound: result.productsFound,
        newProducts: result.newProducts,
        updatedProducts: result.updatedProducts,
        pagesScanned: result.pagesScanned,
        methods: result.methods,
        errors: result.errors,
      },
    });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), 500);
  }
}
