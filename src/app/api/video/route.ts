import path from 'path';
import { readDB, updateDB, log, VIDEO_DIR, DATA_DIR } from '@/lib/store';
import { buildBlueprint } from '@/lib/video/blueprint';
import { assembleVideo } from '@/lib/video/assemble';
import { promptFor } from '@/lib/providers/video';
import { ensurePromotion } from '@/lib/promotion';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET() {
  const db = await readDB();
  return ok({ blueprints: db.blueprints });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    action: 'blueprint' | 'generate' | 'assemble';
    promotionId: string;
    productId?: string;
    productName?: string;
    style?: 'cinematic' | 'minimal' | 'lifestyle' | 'reel' | 'slideshow';
    durationSec?: number;
  };
  const resolved = await ensurePromotion(body);
  if ('error' in resolved) return fail(resolved.error);
  const { rec, db, product } = resolved;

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

  // ── 2. Generative video APIs ───────────────────────────────────────────────
  // REMOVED from this build: every generative video API (Veo, PixVerse, Kling,
  // Vidu, Runway) is credit/paid based. The local FFmpeg engine is the free,
  // permanent video path. The scene prompt is returned for the manual route
  // (paste into any free tool of your choice, then upload via Publishing).
  if (body.action === 'generate') {
    return ok({
      message:
        'Generative video APIs were removed from this build (all paid) — use the built-in FFmpeg engine (action "assemble") for the free, watermark-free video. The scene prompt is included for manual generation with any free tool.',
      removedProviders: ['Google Veo', 'PixVerse', 'Kling', 'Vidu', 'Runway'],
      fallbackAvailable: 'slideshow',
      manualPrompt: promptFor(blueprint, product),
    });
  }

  // ── 3. FFmpeg assembly (always-available fallback + final composition) ─────
  if (body.action === 'assemble') {
    if (product.images.length === 0) {
      return fail('This product has no images on your website. The slideshow needs at least one REAL product image.');
    }
    const outDir = `${rec.selectionDate}-${rec.productId}`;
    try {
      // Per-line voice segments (voice-driven sync) when the Voice Studio
      // generated them for this promotion; otherwise the single voice file.
      const segFiles = rec.content.voiceoverSegmentFiles ?? [];
      const segScenes = rec.content.voiceoverSegmentScenes ?? [];
      const voiceSegments =
        segFiles.length > 0 && segFiles.length === segScenes.length
          ? segFiles.map((rel, i) => ({ absPath: path.join(DATA_DIR, rel), sceneIndex: segScenes[i] }))
          : undefined;
      const res = await assembleVideo(product, blueprint, db.website, {
        outDir,
        voiceoverRelPath: rec.content.voiceoverFile,
        voiceSegments,
        musicRelPath: db.settings.video.musicFile,
        subtitles: db.settings.video.subtitles,
        sourceMode: db.settings.video.sourceMode ?? 'mixed',
        posterAbsPaths: rec.content.posterFiles.map((f) => path.resolve(DATA_DIR, f)),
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
        message: `Video assembled: ${res.durationSec}s, ${(res.sizeBytes / 1e6).toFixed(1)} MB (voice sync: ${res.voiceSyncMode}).`,
        video: { relPath: res.relPath, durationSec: res.durationSec, sizeBytes: res.sizeBytes, voiceSyncMode: res.voiceSyncMode, sceneDurationsSec: res.sceneDurationsSec, endCardDurationSec: res.endCardDurationSec },
        log: res.log,
      });
    } catch (err) {
      await log('video', `Assembly failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      return fail(err instanceof Error ? err.message : String(err), 500);
    }
  }

  return fail('Unknown action');
}
