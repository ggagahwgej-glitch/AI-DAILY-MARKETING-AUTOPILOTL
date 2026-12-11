import path from 'path';
import { readDB, updateDB, log, VIDEO_DIR } from '@/lib/store';
import { buildBlueprint } from '@/lib/video/blueprint';
import { assembleVideo } from '@/lib/video/assemble';
import { executeWithFallback } from '@/lib/providers/manager';
import { googleVeo, pixverse, kling, vidu, type VideoGenOutput } from '@/lib/providers/video';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 600;

export async function GET() {
  const db = await readDB();
  return ok({ blueprints: db.blueprints });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    action: 'blueprint' | 'generate' | 'assemble';
    promotionId: string;
    style?: 'cinematic' | 'minimal' | 'lifestyle' | 'reel' | 'slideshow';
    durationSec?: number;
  };
  const db = await readDB();
  const rec = db.promotions.find((p) => p.id === body.promotionId);
  if (!rec) return fail('Promotion not found — select a product first');
  const product = db.products.find((p) => p.id === rec.productId);
  if (!product) return fail('Product missing from catalogue');

  const style = body.style ?? db.settings.video.style;
  const duration = Math.min(30, Math.max(15, body.durationSec ?? db.settings.video.durationSec));

  // ── 1. Blueprint ───────────────────────────────────────────────────────────
  if (body.action === 'blueprint') {
    const bp = buildBlueprint(product, db.website, style, duration);
    await updateDB((d) => {
      d.blueprints[rec.id] = bp;
      const r = d.promotions.find((p) => p.id === rec.id);
      if (r) {
        r.content.videoScriptGenerated = true;
        if (r.status === 'approved') r.status = 'generated';
      }
      return undefined;
    });
    await log('video', `Video blueprint created: ${bp.scenes.length} scenes, ${bp.totalDurationSec}s (${style})`, 'success');
    return ok({ message: `Blueprint ready: ${bp.scenes.length} scenes over ${bp.totalDurationSec}s.`, blueprint: bp });
  }

  const blueprint = db.blueprints[rec.id] ?? buildBlueprint(product, db.website, style, duration);

  // ── 2. Generative video via provider chain ─────────────────────────────────
  if (body.action === 'generate') {
    const result = await executeWithFallback<VideoGenOutput & { provider: string }>('video', [
      { info: googleVeo.info, run: async () => ({ ...(await googleVeo.run(blueprint, product, db.settings.video)), provider: 'Google Veo' }) },
      { info: pixverse.info, run: async () => ({ ...(await pixverse.run(blueprint, product, db.settings.video)), provider: 'PixVerse' }) },
      { info: kling.info, run: async () => ({ ...(await kling.run(blueprint, product, db.settings.video)), provider: 'Kling AI' }) },
      { info: vidu.info, run: async () => ({ ...(await vidu.run(blueprint, product, db.settings.video)), provider: 'Vidu' }) },
    ]);

    if (result.ok && result.value?.videoUrl) {
      await updateDB((d) => {
        const r = d.promotions.find((p) => p.id === rec.id);
        if (r) {
          r.content.videoGenerated = true;
          r.content.videoFile = result.value!.videoUrl ?? null;
          r.content.videoProvider = result.value!.provider;
        }
        return undefined;
      });
      await log('video', `Video generated via ${result.value.provider}`, 'success');
      return ok({ message: `Video generated with ${result.value.provider}.`, videoUrl: result.value.videoUrl, provider: result.value.provider, attempts: result.attempts });
    }

    return ok({
      message: 'No generative video provider succeeded — use the FFmpeg slideshow fallback (guaranteed) or open a provider website for manual generation.',
      attempts: result.attempts,
      manualFallback: result.manualFallback,
      fallbackAvailable: 'slideshow',
    });
  }

  // ── 3. FFmpeg assembly (always-available fallback + final composition) ─────
  if (body.action === 'assemble') {
    if (product.images.length === 0) {
      return fail('This product has no images on your website. The slideshow needs at least one REAL product image.');
    }
    const outDir = `${rec.selectionDate}-${rec.productId}`;
    try {
      const res = await assembleVideo(product, blueprint, db.website, {
        outDir,
        voiceoverRelPath: rec.content.voiceoverFile,
        musicRelPath: db.settings.video.musicFile,
        subtitles: db.settings.video.subtitles,
      });
      await updateDB((d) => {
        const r = d.promotions.find((p) => p.id === rec.id);
        if (r) {
          r.content.finalVideoAssembled = true;
          r.content.finalVideoFile = res.relPath;
          r.content.videoGenerated = true;
          if (!r.content.videoProvider) r.content.videoProvider = 'FFmpeg Animated Slideshow';
          if (r.status === 'approved') r.status = 'generated';
        }
        return undefined;
      });
      await log('video', `Final video assembled: ${res.relPath} (${res.durationSec}s, ${(res.sizeBytes / 1e6).toFixed(1)} MB)`, 'success');
      return ok({
        message: `Video assembled: ${res.durationSec}s, ${(res.sizeBytes / 1e6).toFixed(1)} MB.`,
        video: { relPath: res.relPath, durationSec: res.durationSec, sizeBytes: res.sizeBytes },
        log: res.log,
      });
    } catch (err) {
      await log('video', `Assembly failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      return fail(err instanceof Error ? err.message : String(err), 500);
    }
  }

  return fail('Unknown action');
}
