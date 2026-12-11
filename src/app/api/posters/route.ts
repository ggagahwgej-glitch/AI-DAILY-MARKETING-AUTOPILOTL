import { readDB, updateDB, log } from '@/lib/store';
import { renderPosterSet, POSTER_FORMATS } from '@/lib/posters/renderer';
import { POSTER_STYLES } from '@/lib/posters/styles';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

export async function GET() {
  return ok({ styles: POSTER_STYLES.map((s) => ({ id: s.id, name: s.name, description: s.description })), formats: POSTER_FORMATS });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    promotionId: string;
    styleId?: string;
    formats?: string[];
  };
  const db = await readDB();
  const rec = db.promotions.find((p) => p.id === body.promotionId);
  if (!rec) return fail('Promotion not found — select a product first');
  const product = db.products.find((p) => p.id === rec.productId);
  if (!product) return fail('Product missing from catalogue');
  if (product.images.length === 0) {
    return fail('This product has no images on your website. Posters use the REAL product image only — add images to the listing first.');
  }

  const styleId = body.styleId ?? db.settings.defaultPosterStyle;
  const outDir = `${rec.selectionDate}-${rec.productId}`;

  try {
    const posters = await renderPosterSet(product, db.website, { styleId, outDir, formats: body.formats });
    await updateDB((d) => {
      const r = d.promotions.find((p) => p.id === rec.id);
      if (r) {
        r.content.posterGenerated = true;
        r.content.posterFiles = posters.map((p) => p.relPath);
        if (r.status === 'approved') r.status = 'generated';
      }
      return undefined;
    });
    await log('posters', `${posters.length} poster(s) rendered (${styleId}) for "${product.name}"`, 'success');
    return ok({
      message: `${posters.length} poster(s) rendered with the ${styleId} style.`,
      posters: posters.map((p) => ({ format: p.format, style: p.style, relPath: p.relPath, width: p.width, height: p.height })),
    });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), 500);
  }
}
