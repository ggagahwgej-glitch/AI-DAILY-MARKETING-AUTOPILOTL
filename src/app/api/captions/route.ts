import { readDB, updateDB, log } from '@/lib/store';
import { generateCaptions, composeCaptions, adaptToPlatform } from '@/lib/captions/generator';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET() {
  const db = await readDB();
  return ok({ captions: db.captions });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    promotionId: string;
    regenerate?: boolean;
    edit?: { style: string; caption: string };
    platforms?: string[];
  };
  const db = await readDB();
  const rec = db.promotions.find((p) => p.id === body.promotionId);
  if (!rec) return fail('Promotion not found — select a product first');
  const product = db.products.find((p) => p.id === rec.productId);
  if (!product) return fail('Product missing from catalogue');

  // Inline edit
  if (body.edit) {
    await updateDB((d) => {
      const list = d.captions[rec.id] ?? [];
      const idx = list.findIndex((c) => c.style === body.edit!.style);
      if (idx >= 0) list[idx].caption = body.edit!.caption;
      d.captions[rec.id] = list;
      return undefined;
    });
    return ok({ message: 'Caption saved.' });
  }

  try {
    const result = await generateCaptions(product, db.website, db.settings.captionTone);
    const platformSet = body.platforms ?? db.settings.platforms;
    const adapted = result.variants.map((v) => ({
      variant: v,
      platforms: platformSet.map((pf) => adaptToPlatform(v, pf, db.website)),
    }));

    await updateDB((d) => {
      d.captions[rec.id] = result.variants;
      const r = d.promotions.find((p) => p.id === rec.id);
      if (r) {
        r.content.captionsGenerated = true;
        if (r.status === 'approved') r.status = 'generated';
      }
      return undefined;
    });
    await log('captions', `Captions generated for "${product.name}" via ${result.provider}`, 'success');

    return ok({
      message: `Captions generated (${result.provider}).`,
      provider: result.provider,
      attempts: result.attempts,
      variants: result.variants,
      adapted,
    });
  } catch (err) {
    // Absolute fallback — the deterministic composer always works
    const variants = composeCaptions(product, db.website);
    await updateDB((d) => {
      d.captions[rec.id] = variants;
      return undefined;
    });
    return ok({
      message: `LLM providers unavailable (${err instanceof Error ? err.message : String(err)}) — used the built-in composer.`,
      provider: 'Local Template Composer (offline)',
      attempts: [{ provider: 'Local Template Composer', ok: true, message: 'Offline fallback used' }],
      variants,
      adapted: variants.map((v) => ({
        variant: v,
        platforms: (body.platforms ?? db.settings.platforms).map((pf) => adaptToPlatform(v, pf, db.website)),
      })),
    });
  }
}
