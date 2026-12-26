import path from 'path';
import fs from 'fs/promises';
import type { Product, VideoBlueprint, VideoSettings, WebsiteConfig } from '../types';
import { assembleVideo } from '../video/assemble';
import { recordDecision, recordUsage, hashId, todayStr } from '../store';
import { agentNameMap } from './researchAnalyst';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT F — Video Production
// Builds the actual MP4 with the permanent local FFmpeg engine (free, offline,
// watermark-free): Ken Burns motion over real product images + designed
// posters, animated text, transitions, voiceover mix, subtitles, music and a
// CTA end card. Paid generative video APIs were removed entirely — this engine
// is the only, guaranteed video path.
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
  /** Per-scene voice lines (voice-driven sync) — takes precedence over the single file. */
  voiceSegments?: Array<{ absPath: string; sceneIndex: number }>;
  /** Absolute paths of designed posters — used as video scenes (poster-to-video) */
  posterAbsPaths?: string[];
  promotionId: string;
}): Promise<VideoProductionOutput> {
  const { product, blueprint, website, settings, strictFreeMode, outDir } = input;
  const attempts: { provider: string; ok: boolean; message: string }[] = [];

  // Paid generative video APIs (Veo/PixVerse/Kling/Vidu/Runway) were removed
  // entirely — free/free-tier + local engines only. The local FFmpeg engine is
  // the permanent, guaranteed video path.
  attempts.push({ provider: 'Generative video APIs', ok: false, message: 'Removed from this build — free/local engines only' });

  // Permanent local engine — always works, free, watermark-free
  try {
    const res = await assembleVideo(product, blueprint, website, {
      outDir,
      voiceoverRelPath: input.voiceoverRelPath ?? null,
      voiceSegments: input.voiceSegments,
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
      fallbackNote: 'Local FFmpeg engine (free, offline, watermark-free) — paid video providers removed from this build',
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
