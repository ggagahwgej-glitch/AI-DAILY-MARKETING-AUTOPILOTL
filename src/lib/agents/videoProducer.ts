import path from 'path';
import fs from 'fs/promises';
import type { Product, VideoBlueprint, VideoSettings, WebsiteConfig } from '../types';
import { executeWithFallback, type ProviderCall } from '../providers/manager';
import { googleVeo, pixverse, kling, vidu, runway, type VideoGenOutput } from '../providers/video';
import { assembleVideo } from '../video/assemble';
import { recordDecision, recordUsage, hashId, todayStr } from '../store';
import { agentNameMap } from './researchAnalyst';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT F — Video Production
// Picks the production tool and builds the actual MP4. In STRICT FREE MODE
// (or slideshow style) it always uses the permanent local FFmpeg engine
// (watermark-free). Otherwise it may attempt generative video APIs first —
// never bypassing their limits or paying — with the local engine as the
// guaranteed fallback.
// ─────────────────────────────────────────────────────────────────────────────

export interface VideoProductionOutput {
  videoRelPath: string | null;
  videoPath: string | null;
  provider: string;
  durationSec: number;
  sizeBytes: number;
  assembled: boolean;
  attempts: { provider: string; ok: boolean; message: string }[];
  watermarkStatus: string;
  fallbackNote: string | null;
  log: string[];
}

export async function videoProducerRun(input: {
  product: Product;
  blueprint: VideoBlueprint;
  website: WebsiteConfig;
  settings: VideoSettings;
  strictFreeMode: boolean;
  /** name of the output folder under data/videos */
  outDir: string;
  voiceoverRelPath?: string | null;
  /** Absolute paths of designed posters — used as video scenes (poster-to-video) */
  posterAbsPaths?: string[];
  promotionId: string;
}): Promise<VideoProductionOutput> {
  const { product, blueprint, website, settings, strictFreeMode, outDir } = input;
  const attempts: { provider: string; ok: boolean; message: string }[] = [];

  // Enhancement path: generative video APIs. Under Strict Free Mode these are
  // all credit/paid based → skipped entirely (their free-tier watermarks are
  // never bypassed either).
  if (!strictFreeMode) {
    const calls: ProviderCall<VideoGenOutput & { provider: string }>[] = [
      { info: googleVeo.info, run: async () => ({ ...(await googleVeo.run(blueprint, product, settings)), provider: 'Google Veo' }) },
      { info: pixverse.info, run: async () => ({ ...(await pixverse.run(blueprint, product, settings)), provider: 'PixVerse' }) },
      { info: kling.info, run: async () => ({ ...(await kling.run(blueprint, product, settings)), provider: 'Kling AI' }) },
      { info: vidu.info, run: async () => ({ ...(await vidu.run(blueprint, product, settings)), provider: 'Vidu' }) },
      { info: runway.info, run: async () => ({ ...(await runway.run(blueprint, product, settings)), provider: 'Runway' }) },
    ];
    const gen = await executeWithFallback('video', calls);
    attempts.push(...gen.attempts);
    if (gen.ok && gen.value?.videoUrl) {
      // Download the generated clip into the package so export/ZIP works
      let relPath = gen.value.videoUrl;
      let absPath = gen.value.videoUrl;
      let sizeBytes = 0;
      try {
        if (/^https?:\/\//i.test(gen.value.videoUrl)) {
          const res = await fetch(gen.value.videoUrl, { signal: AbortSignal.timeout(120000) });
          if (!res.ok) throw new Error(`download failed: ${res.status}`);
          const buf = Buffer.from(await res.arrayBuffer());
          const folderAbs = path.join(process.cwd(), 'data', 'videos', outDir);
          await fs.mkdir(folderAbs, { recursive: true });
          const fileName = `ai-${hashId(gen.value.videoUrl)}.mp4`;
          absPath = path.join(folderAbs, fileName);
          await fs.writeFile(absPath, buf);
          relPath = path.join('videos', outDir, fileName);
          sizeBytes = buf.length;
        }
      } catch {
        relPath = gen.value.videoUrl; // keep remote URL if download fails
      }
      await logDecision('video-producer', `Generated video via ${gen.provider}`, gen.provider ?? 'unknown', 'brain', true, input.promotionId);
      return {
        videoRelPath: relPath,
        videoPath: absPath,
        provider: gen.provider ?? 'unknown',
        durationSec: blueprint.totalDurationSec,
        sizeBytes,
        assembled: true,
        attempts,
        watermarkStatus: 'Check provider watermark policy before download (AI Resource Manager shows it)',
        fallbackNote: null,
        log: [`Generative provider: ${gen.value.note}`],
      };
    }
  } else {
    attempts.push({ provider: 'Generative video APIs', ok: false, message: 'Skipped — Strict Free Mode blocks paid/credit-based video APIs' });
  }

  // Permanent local engine — always works, free, watermark-free
  try {
    const res = await assembleVideo(product, blueprint, website, {
      outDir,
      voiceoverRelPath: input.voiceoverRelPath ?? null,
      musicRelPath: settings.backgroundMusic ? settings.musicFile : null,
      subtitles: settings.subtitles,
      sourceMode: settings.sourceMode ?? 'mixed',
      posterAbsPaths: input.posterAbsPaths ?? [],
    });
    attempts.push({ provider: 'FFmpeg Animated Slideshow (offline)', ok: true, message: `Assembled ${Math.round(res.durationSec)}s` });
    await recordUsage('slideshow-fallback');
    await logDecision('video-producer', `Assembled ${Math.round(res.durationSec)}s video via FFmpeg`, 'FFmpeg (local)', 'engine', true, input.promotionId);
    return {
      videoRelPath: res.relPath,
      videoPath: res.videoPath,
      provider: 'FFmpeg Animated Slideshow (offline)',
      durationSec: res.durationSec,
      sizeBytes: res.sizeBytes,
      assembled: true,
      attempts,
      watermarkStatus: 'No watermark — locally assembled (watermark-free by design)',
      fallbackNote: strictFreeMode ? 'Strict Free Mode: local engine used (free, watermark-free)' : 'Generative providers unavailable — local engine used',
      log: res.log,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    attempts.push({ provider: 'FFmpeg Animated Slideshow (offline)', ok: false, message });
    await logDecision('video-producer', 'Video assembly failed', 'FFmpeg (local)', 'engine', false, input.promotionId);
    return {
      videoRelPath: null,
      videoPath: null,
      provider: 'FFmpeg (local)',
      durationSec: 0,
      sizeBytes: 0,
      assembled: false,
      attempts,
      watermarkStatus: 'N/A',
      fallbackNote: 'FFmpeg unavailable — produce the video manually using the 10-field scene blueprint',
      log: [message],
    };
  }
}

async function logDecision(
  agent: 'video-producer',
  task: string,
  provider: string,
  source: 'brain' | 'engine',
  ok: boolean,
  promotionId: string | null,
) {
  await recordDecision({
    agent,
    agentName: agentNameMap[agent],
    task,
    decision: task,
    provider,
    model: null,
    source,
    ok,
    detail: 'Production engine selection + assembly',
    promotionId,
  });
}

export { hashId, todayStr, path };
