import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import type { Product, VideoBlueprint, WebsiteConfig } from '../types';
import { VIDEO_DIR, CACHE_DIR, hashId, fileExists, readDataFile, persistDataFile } from '../store';
import { domainOf } from '../scanner/fetcher';

// ─────────────────────────────────────────────────────────────────────────────
// Video Assembly Engine (FFmpeg) — the always-available production path.
// Builds a 1080x1920 MP4 from REAL product images with Ken Burns motion,
// per-scene text overlays, transitions, optional voiceover/music and a CTA
// end card. Duration 15–30 s. Works fully offline.
// ─────────────────────────────────────────────────────────────────────────────

export async function resolveFfmpeg(): Promise<string> {
  if (process.env.FFMPEG_PATH && (await fileExists(process.env.FFMPEG_PATH))) return process.env.FFMPEG_PATH;
  const local = path.join(process.cwd(), 'bin', 'ffmpeg');
  if (await fileExists(local)) return local;
  // Full static build shipped via npm (eq/zoompan/drawtext filters present) —
  // deterministic on Vercel because it arrives through node_modules + tracing.
  try {
    const installer = (await import('@ffmpeg-installer/ffmpeg')) as unknown as {
      default?: { path?: string };
      path?: string;
    };
    const p = installer.path ?? installer.default?.path;
    if (p && (await fileExists(p))) return p;
  } catch {
    /* not installed */
  }
  try {
    const ffmpegStatic = (await import('ffmpeg-static')).default;
    if (ffmpegStatic && (await fileExists(ffmpegStatic))) return ffmpegStatic;
  } catch {
    /* not installed */
  }
  return 'ffmpeg'; // hope it is on PATH (production containers)
}

export function runFfmpeg(args: string[], timeoutMs = 150000): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    void resolveFfmpeg().then((bin) => {
      const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        reject(new Error(`ffmpeg timed out after ${timeoutMs / 1000}s`));
      }, timeoutMs);
      proc.stderr.on('data', (d: Buffer) => {
        stderr += d.toString();
        if (stderr.length > 60000) stderr = stderr.slice(-30000);
      });
      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? -1, stderr });
      });
    });
  });
}

/**
 * Real duration (seconds) of an audio/video file, parsed from `ffmpeg -i`
 * stderr (ffmpeg-static ships no ffprobe). This measurement is what makes
 * voice-driven sync possible: scene lengths are built from the voice's
 * ACTUAL spoken lengths, never from guessed shares.
 */
export async function probeDurationSec(absPath: string): Promise<number | null> {
  try {
    const res = await runFfmpeg(['-i', absPath], 30000);
    return parseFfmpegDuration(res.stderr);
  } catch {
    return null;
  }
}

// ── PRO MOTION ENGINE (v2) — canvas frame renderer with real motion design ──
// (kinetic type, whip/zoomPunch/slideUp/glitch transitions, camera presets).
// The legacy ffmpeg filter-chain path below stays as the graceful fallback.
import { renderMotionClip, loadSceneImages } from './motion/engine';
import { accentFor, transitionFor, TIMING, BEAT } from './motion/stylePack';
import {
  planVoiceSync,
  planRescaledSingleVoice,
  parseFfmpegDuration,
  SYNC_FPS,
  type VoiceSyncPlan,
} from './voiceSync';
import { SEED_WEBSITE_URL } from '../seed';
import type { MotionSceneSpec } from './motion/scenes';
import { wrapWords } from './motion/draw';
import { extractCutout } from './motion/cutout';
import { camFor } from './motion/camera';

function escDrawText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "'\\''") // ffmpeg quote idiom: ' → '\''
    .replace(/:/g, '\\:')
    .replace(/%/g, '\\%')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function wrapOverlay(text: string, maxChars = 22): string {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars) {
      if (cur) lines.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3).join('\n');
}

const FONT_CANDIDATES = [
  // Bundled in git AND explicitly traced into every serverless function —
  // this is the only font guaranteed to exist on Vercel (system fonts and
  // dynamically-accessed package .ttf files are invisible to file tracing).
  path.join(process.cwd(), 'src/lib/fonts/DejaVuSans.ttf'),
  path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/700Bold/Poppins_700Bold.ttf'),
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
];

async function resolveFont(): Promise<string> {
  for (const rel of FONT_CANDIDATES) {
    const p = rel.startsWith('/') ? rel : path.join(process.cwd(), rel);
    if (await fileExists(p)) return p;
  }
  return FONT_CANDIDATES[FONT_CANDIDATES.length - 1];
}

/**
 * Bake a scene overlay to a FULL-FRAME transparent 1080x1920 PNG with canvas:
 * brand chip (top-right), glass caption card (bottom) with accent bar, an
 * optional verbatim price pill and an optional highlight line. ffmpeg has no
 * drawtext on the slim build, so text travels as pixels and is composited with
 * the always-available `overlay` filter at 0:0.
 */
async function makeTextOverlayPng(
  text: string,
  outPath: string,
  extra?: { price?: string; highlight?: string; brand?: string },
): Promise<void> {
  // Register display fonts — Poppins/Inter from @expo-google-fonts (traced into
  // the lambda via next.config outputFileTracingIncludes) with the bundled
  // DejaVuSans as the guaranteed floor.
  const fonts: Array<[string, string]> = [
    [path.join(process.cwd(), 'src/lib/fonts/DejaVuSans.ttf'), 'DejaVuSans'],
    [path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/400Regular/Poppins_400Regular.ttf'), 'Poppins'],
    [path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/500Medium/Poppins_500Medium.ttf'), 'Poppins'],
    [path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/600SemiBold/Poppins_600SemiBold.ttf'), 'Poppins'],
    [path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/700Bold/Poppins_700Bold.ttf'), 'Poppins'],
  ];
  let hasPoppins = false;
  for (const [p, family] of fonts) {
    try {
      GlobalFonts.registerFromPath(p, family);
      if (family === 'Poppins') hasPoppins = true;
    } catch {
      /* keep the floor font */
    }
  }
  const pop = hasPoppins ? 'Poppins' : 'DejaVuSans';

  const W = 1080;
  const H = 1920;
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');
  // Transparent canvas — only the cards are drawn.

  const roundRect = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  // ── Brand chip (top-right) ──
  if (extra?.brand) {
    ctx.font = `500 38px ${pop}, DejaVuSans, sans-serif`;
    const bw = ctx.measureText(extra.brand).width + 96;
    const bh = 78;
    const bx = W - 72 - bw;
    const by = 300; // safe zone — below the Reels/Shorts top UI strip
    ctx.fillStyle = 'rgba(10, 13, 22, 0.55)';
    roundRect(bx, by, bw, bh, bh / 2);
    ctx.fill();
    ctx.fillStyle = '#8b6cff';
    ctx.beginPath();
    ctx.arc(bx + 44, by + bh / 2, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(extra.brand, bx + 74, by + bh / 2 + 1);
    ctx.textBaseline = 'alphabetic';
  }

  // ── Caption card (bottom) ──
  const marginX = 64;
  const cardW = W - marginX * 2;
  const innerX = marginX + 52;
  const innerMaxW = cardW - 104;
  // Width-based wrap + auto-shrink: character counts lie across fonts.
  const rawLines = wrapOverlay(text, 30).split('\n').slice(0, 3);
  let fontSize = 58;
  ctx.font = `600 ${fontSize}px ${pop}, DejaVuSans, sans-serif`;
  let widest = Math.max(...rawLines.map((l) => ctx.measureText(l).width), 1);
  if (widest > innerMaxW) {
    fontSize = Math.max(38, Math.floor(fontSize * (innerMaxW / widest)));
    ctx.font = `600 ${fontSize}px ${pop}, DejaVuSans, sans-serif`;
  }
  const lineH = Math.round(fontSize * 1.32);
  const hasHighlight = !!extra?.highlight;
  const priceRowH = extra?.price ? 104 : 0;
  const cardH = 44 + priceRowH + rawLines.length * lineH + (hasHighlight ? 58 : 0) + 30;
  const cardY = H - 400 - cardH; // safe zone — clear of the bottom UI strip

  ctx.fillStyle = 'rgba(10, 13, 22, 0.88)';
  roundRect(marginX, cardY, cardW, cardH, 34);
  ctx.fill();
  const grad = ctx.createLinearGradient(marginX, cardY, marginX, cardY + cardH);
  grad.addColorStop(0, '#8b6cff');
  grad.addColorStop(1, '#22d3ee');
  ctx.fillStyle = grad;
  roundRect(marginX, cardY, 14, cardH, 7);
  ctx.fill();

  // price pill — its OWN row at the top of the card (never overlaps the name)
  let ty = cardY + 44;
  if (extra?.price) {
    ctx.font = `700 44px ${pop}, DejaVuSans, sans-serif`;
    const pw = ctx.measureText(extra.price).width + 58;
    const ph = 68;
    const px = marginX + cardW - 30 - pw;
    const py = cardY + 24;
    ctx.fillStyle = '#8b6cff';
    roundRect(px, py, pw, ph, ph / 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(extra.price, px + 29, py + ph / 2 + 1);
    ctx.textBaseline = 'alphabetic';
    ty = py + ph + 38; // name starts BELOW the pill row
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = `600 ${fontSize}px ${pop}, DejaVuSans, sans-serif`;
  for (const line of rawLines) {
    ctx.fillText(line, innerX, ty);
    ty += lineH;
  }
  if (hasHighlight) {
    ty += 6;
    ctx.fillStyle = '#9aa3b2';
    ctx.font = `400 36px ${pop}, DejaVuSans, sans-serif`;
    const hlRaw = wrapOverlay(extra?.highlight ?? '', 46).split('\n')[0] ?? '';
    const hlW = ctx.measureText(hlRaw).width;
    const hl = hlW > innerMaxW ? `${hlRaw.slice(0, Math.floor(hlRaw.length * (innerMaxW / hlW)) - 1)}…` : hlRaw;
    if (hl) ctx.fillText(hl, innerX, ty);
  }

  await fs.writeFile(outPath, c.toBuffer('image/png'));
}

/**
 * Canvas title card for intro/outro beats — saturated gradient, big Poppins type,
 * brand chip and a thin accent line. Text is baked in, so these scenes skip the
 * floating overlay card.
 */
async function makeTitleCardPng(title: string, subtitle: string, outPath: string, brand: string): Promise<void> {
  try {
    GlobalFonts.registerFromPath(path.join(process.cwd(), 'src/lib/fonts/DejaVuSans.ttf'), 'DejaVuSans');
    GlobalFonts.registerFromPath(path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/500Medium/Poppins_500Medium.ttf'), 'Poppins');
    GlobalFonts.registerFromPath(path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/700Bold/Poppins_700Bold.ttf'), 'Poppins');
  } catch {
    /* floor font */
  }
  const hasPoppins = GlobalFonts.has('Poppins');
  const pop = hasPoppins ? 'Poppins' : 'DejaVuSans';
  const W = 1080;
  const H = 1920;
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');

  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#120b2e');
  g.addColorStop(0.55, '#241458');
  g.addColorStop(1, '#0b0e17');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(139, 108, 255, 0.35)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(W * 0.82, H * 0.18, 190, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W * 0.12, H * 0.84, 260, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(34, 211, 238, 0.16)';
  ctx.beginPath();
  ctx.arc(W * 0.82, H * 0.18, 120, 0, Math.PI * 2);
  ctx.fill();

  if (brand) {
    ctx.font = `500 42px ${pop}, DejaVuSans, sans-serif`;
    const bw = ctx.measureText(brand).width + 110;
    const bh = 92;
    const bx = (W - bw) / 2;
    const by = H * 0.30;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.beginPath();
    ctx.moveTo(bx + bh / 2, by);
    ctx.arcTo(bx + bw, by, bx + bw, by + bh, bh / 2);
    ctx.arcTo(bx + bw, by + bh, bx, by + bh, bh / 2);
    ctx.arcTo(bx, by + bh, bx, by, bh / 2);
    ctx.arcTo(bx, by, bx + bw, by, bh / 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#22d3ee';
    ctx.beginPath();
    ctx.arc(bx + 52, by + bh / 2, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(brand, bx + 84, by + bh / 2 + 2);
    ctx.textBaseline = 'alphabetic';
  }

  const titleLines = wrapOverlay(title.toUpperCase(), 14).split('\n').slice(0, 3);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  let titlePx = titleLines.length > 2 ? 128 : 152;
  ctx.font = `700 ${titlePx}px ${pop}, DejaVuSans, sans-serif`;
  const titleMaxW = W - 160;
  const tWidest = Math.max(...titleLines.map((l) => ctx.measureText(l).width), 1);
  if (tWidest > titleMaxW) {
    titlePx = Math.floor(titlePx * (titleMaxW / tWidest));
    ctx.font = `700 ${titlePx}px ${pop}, DejaVuSans, sans-serif`;
  }
  let ty = H * 0.42;
  for (const line of titleLines) {
    ctx.fillText(line, W / 2, ty);
    ty += titlePx * 1.16;
  }
  if (subtitle) {
    ctx.fillStyle = '#c7bfff';
    ctx.font = `500 56px ${pop}, DejaVuSans, sans-serif`;
    ty += 46;
    for (const line of wrapOverlay(subtitle, 30).split('\n').slice(0, 2)) {
      ctx.fillText(line, W / 2, ty);
      ty += 76;
    }
  }
  ctx.fillStyle = '#22d3ee';
  ctx.fillRect(W * 0.38, H * 0.82, W * 0.24, 10);
  ctx.textAlign = 'left';
  await fs.writeFile(outPath, c.toBuffer('image/png'));
}

export async function cachedImagePath(product: Product, index: number): Promise<string | null> {
  const url = product.images[index % (product.images.length || 1)];
  if (!url) return null;
  const cachePath = path.join(CACHE_DIR, `${hashId(url)}.img`);
  if (await fileExists(cachePath)) return cachePath;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      await fs.writeFile(cachePath, buf);
      return cachePath;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Render the branded CTA end card as a PNG (real product thumbnail if available). */
async function renderEndCard(product: Product, config: WebsiteConfig, outPath: string): Promise<void> {
  // Register display fonts — the end card may render before any overlay has.
  try {
    GlobalFonts.registerFromPath(path.join(process.cwd(), 'src/lib/fonts/DejaVuSans.ttf'), 'DejaVuSans');
    GlobalFonts.registerFromPath(path.join(process.cwd(), 'node_modules/@expo-google-fonts/poppins/700Bold/Poppins_700Bold.ttf'), 'Poppins');
    GlobalFonts.registerFromPath(path.join(process.cwd(), 'node_modules/@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf'), 'Inter');
    GlobalFonts.registerFromPath(path.join(process.cwd(), 'node_modules/@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf'), 'Inter');
  } catch {
    /* floor font */
  }
  const W = 1080;
  const H = 1920;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#12142b');
  g.addColorStop(1, '#2a1f5e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = 'rgba(139,124,255,0.35)';
  ctx.beginPath();
  ctx.arc(W * 0.9, H * 0.1, 320, 0, Math.PI * 2);
  ctx.fill();

  // Real product thumbnail
  for (let i = 0; i < product.images.length; i++) {
    const p = await cachedImagePath(product, i);
    if (!p) continue;
    try {
      const img = await loadImage(p);
      const size = 500;
      const x = (W - size) / 2;
      const y = H * 0.13;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 60;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(x, y, size, size, 36);
      ctx.fill();
      ctx.restore();
      const scale = Math.min((size - 60) / img.width, (size - 60) / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
      break;
    } catch {
      /* try next image */
    }
  }

  ctx.fillStyle = '#f4f4ff';
  ctx.font = '700 58px Poppins, sans-serif';
  ctx.textAlign = 'center';
  // Word-boundary truncate + 3-line wrap so the FULL name reads, cleanly.
  const nm = product.name.length > 54 ? `${product.name.slice(0, 54).replace(/\s+\S*$/, '')}…` : product.name;
  const nameLines = wrapChars(nm, 20).slice(0, 3);
  let ty = H * 0.44; // name stays clear of the thumbnail above and CTA below
  for (const line of nameLines) {
    ctx.fillText(line, W / 2, ty);
    ty += 70;
  }

  ctx.fillStyle = '#b7b8d8';
  ctx.font = '500 44px Inter, sans-serif';
  ctx.fillText('Available now at', W / 2, ty + 36);

  ctx.fillStyle = '#8b7cff';
  ctx.font = '700 56px Inter, sans-serif';
  const site = domainOf(config.ctaUrl || config.url) || config.name || 'our website';
  ctx.fillText(site, W / 2, ty + 122);

  // CTA button
  const btnW = 720;
  const btnH = 130;
  const bx = (W - btnW) / 2;
  const by = ty + 196;
  ctx.fillStyle = '#8b7cff';
  ctx.beginPath();
  ctx.roundRect(bx, by, btnW, btnH, 65);
  ctx.fill();
  ctx.fillStyle = '#10122b';
  ctx.font = '700 56px Inter, sans-serif';
  ctx.fillText('SHOP NOW', W / 2, by + 84);

  ctx.fillStyle = '#b7b8d8';
  ctx.font = '500 36px Inter, sans-serif';
  ctx.fillText((config.ctaUrl || config.url || '').slice(0, 52), W / 2, by + 215);
  ctx.textAlign = 'left';

  await fs.writeFile(outPath, canvas.toBuffer('image/png'));
}

function wrapChars(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars) {
      if (cur) lines.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

const FPS = 25;
const XF = 0.5; // cross-fade seconds

interface AssembleOptions {
  outDir: string;
  voiceoverRelPath?: string | null;
  /**
   * Per-scene voice lines (voice-driven sync): each entry is one spoken line
   * with its measured-at-assembly duration; sceneIndex == scenes.length
   * targets the CTA end card. When present, scene durations are REBUILT
   * from these lines (see voiceSync.ts) and each line is placed at its
   * scene's speech start — picture and voice locked by construction.
   */
  voiceSegments?: Array<{ absPath: string; sceneIndex: number }>;
  musicRelPath?: string | null;
  subtitles?: boolean;
  /** Scene sources: real product images, designed posters (poster-to-video), or both */
  sourceMode?: 'product' | 'posters' | 'mixed';
  /** Absolute paths of the designed posters (used when sourceMode includes posters) */
  posterAbsPaths?: string[];
  /**
   * Per-scene image overrides (absolute paths). Used by the daily multi-product
   * pack where each scene shows a DIFFERENT product. Null/undefined entries fall
   * back to the normal product/poster source logic.
   */
  sceneOverrides?: ({ imageAbsPath?: string | null; isPoster?: boolean } | null | undefined)[];
  /** Resolve a scene's productId to its product (multi-product packs). */
  resolveProduct?: (productId: string) => Product | undefined;
  /** Called before each scene renders — lets the caller write progress + heartbeat. */
  onProgress?: (msg: string) => Promise<void> | void;
}

export interface AssembleResult {
  videoPath: string;
  relPath: string;
  durationSec: number;
  sizeBytes: number;
  log: string[];
  /** Voice-sync outcome: how the final timeline was timed. */
  voiceSyncMode: VoiceSyncPlan['mode'];
  /** Effective per-scene durations actually rendered (voice-driven). */
  sceneDurationsSec: number[];
  endCardDurationSec: number;
  /** The exact plan used — callers (pack music/SFX) plan with the same inputs. */
  syncPlan: VoiceSyncPlan;
}

export async function assembleVideo(
  product: Product,
  blueprint: VideoBlueprint,
  config: WebsiteConfig,
  opts: AssembleOptions,
): Promise<AssembleResult> {
  const logLines: string[] = [];
  const workDir = path.join(VIDEO_DIR, opts.outDir);
  await fs.mkdir(workDir, { recursive: true });
  const font = await resolveFont();
  const ffmpeg = await resolveFfmpeg();
  logLines.push(`ffmpeg: ${ffmpeg}`);

  // ── VOICE-DRIVEN TIMELINE (sync fix) ───────────────────────────────────────
  // The voice decides how long each picture stays on screen — never the
  // other way round. Per-line segments (preferred) are measured and planned
  // exactly; a legacy single-file voiceover rescales the blueprint
  // proportionally so it fits instead of being truncated by -shortest.
  const END_CARD_FALLBACK_SEC = 3.22;
  const fallbackDurations = blueprint.scenes.map((s) => Math.max(0.5, s.durationSec));
  const resolvedSegments: Array<{ absPath: string; sceneIndex: number; durationSec: number }> = [];
  for (const seg of opts.voiceSegments ?? []) {
    if (!seg?.absPath || !(await fileExists(seg.absPath))) continue;
    const d = await probeDurationSec(seg.absPath);
    if (d && d > 0) resolvedSegments.push({ absPath: seg.absPath, sceneIndex: seg.sceneIndex, durationSec: d });
    else logLines.push(`voice-sync: segment for scene ${seg.sceneIndex} unmeasurable — skipped`);
  }
  let syncPlan: VoiceSyncPlan;
  if (resolvedSegments.length > 0) {
    syncPlan = planVoiceSync({
      fallbackDurations,
      endCardFallbackSec: END_CARD_FALLBACK_SEC,
      segments: resolvedSegments,
    });
    logLines.push(
      `voice-sync PER-LINE: ${resolvedSegments.length} line(s) measured — ` +
        syncPlan.segments.map((s) => `scene ${s.sceneIndex + 1} @${s.startSec.toFixed(2)}s (${s.durationSec.toFixed(2)}s)`).join(', '),
    );
  } else {
    const legacyVoiceAbs = opts.voiceoverRelPath ? path.join(VIDEO_DIR, opts.voiceoverRelPath) : null;
    const legacyDur = legacyVoiceAbs && (await fileExists(legacyVoiceAbs)) ? await probeDurationSec(legacyVoiceAbs) : null;
    if (legacyDur && legacyDur > 0) {
      syncPlan = planRescaledSingleVoice({
        fallbackDurations,
        endCardFallbackSec: END_CARD_FALLBACK_SEC,
        voiceDurationSec: legacyDur,
      });
      logLines.push(
        `voice-sync RESCALED (single-file voice ${legacyDur.toFixed(1)}s): scene durations ×${syncPlan.scaleFactor.toFixed(2)} so picture length follows the voice`,
      );
    } else {
      syncPlan = planVoiceSync({ fallbackDurations, endCardFallbackSec: END_CARD_FALLBACK_SEC, segments: [] });
      logLines.push('voice-sync FIXED: no voiceover — blueprint durations used as-is');
    }
  }
  const effectiveDurations = syncPlan.scenes.map((s) => s.durationSec);
  const sceneStarts = syncPlan.scenes.map((s) => s.startSec);
  logLines.push(
    `timeline: scenes [${effectiveDurations.map((d) => d.toFixed(2)).join(', ')}] + endcard ${syncPlan.endCard.durationSec.toFixed(2)}s = ${syncPlan.totalSec.toFixed(2)}s`,
  );

  // ── Scene clips ────────────────────────────────────────────────────────────
  // Scene image sources: real product photos and/or the designed posters
  // (poster-to-video). Poster scenes skip the text overlay — the poster's own
  // typography is already baked in.
  const mode = opts.sourceMode ?? 'product';
  const posters = (opts.posterAbsPaths ?? []).filter(Boolean);
  const sceneSource = async (i: number): Promise<{ imgPath: string | null; isPoster: boolean }> => {
    const ov = opts.sceneOverrides?.[i];
    if (ov?.imageAbsPath && (await fileExists(ov.imageAbsPath))) {
      return { imgPath: ov.imageAbsPath, isPoster: ov.isPoster ?? false };
    }
    if (mode === 'posters' && posters.length > 0) {
      return { imgPath: posters[i % posters.length], isPoster: true };
    }
    if (mode === 'mixed' && posters.length > 0) {
      // Alternate: product photos on even scenes, posters on odd scenes
      if (i % 2 === 1) return { imgPath: posters[Math.floor(i / 2) % posters.length], isPoster: true };
    }
    // Per-scene product first (multi-product packs) — never leak product #0's
    // photo into another product's scene when an override is missing.
    const scenePid = (blueprint.scenes[i] as { productId?: string } | undefined)?.productId;
    const sceneProduct = scenePid ? opts.resolveProduct?.(scenePid) : undefined;
    const base = sceneProduct ?? product;
    const n = Math.max(1, base.images?.length ?? 1);
    return { imgPath: await cachedImagePath(base, i % n), isPoster: false };
  };

  const sceneFiles: string[] = [];
  const specChain: MotionSceneSpec[] = [];
  for (let i = 0; i < blueprint.scenes.length; i++) {
    const scene = blueprint.scenes[i];
    // Voice-driven length: the picture stays up exactly as long as its
    // spoken line (plus transition offset + tail pad) — snapped to frames.
    const dur = effectiveDurations[i] ?? Math.max(0.5, scene.durationSec);
    let { imgPath, isPoster } = await sceneSource(i);
    const isTitleCard = Boolean((scene as { titleCard?: boolean }).titleCard);
    if (isTitleCard) {
      const cardPng = path.join(workDir, `card_${String(i).padStart(2, '0')}.png`);
      await makeTitleCardPng(scene.textOverlay ?? '', (scene as { highlightText?: string }).highlightText ?? '', cardPng, config.name || 'Machiavelli');
      imgPath = cardPng;
      isPoster = true; // text is baked in — skip the floating overlay
    }
    // Scene clips are content-addressed + checkpointed (local disk and shared
    // storage): a killed lambda resumes from finished scenes instead of
    // re-rendering everything — this is what keeps the 300s budget safe.
    const clipKey = hashId(
      `motion-v4sync|${scene.textOverlay ?? ''}|${(scene as { highlightText?: string }).highlightText ?? ''}|${(scene as { priceText?: string }).priceText ?? ''}|${dur}|${Math.round((sceneStarts[i] ?? 0) * SYNC_FPS)}|${isTitleCard}|${path.basename(imgPath ?? 'none')}|${imgPath !== null && i % 5 === 3}`,
    ).slice(0, 10);
    const clipRel = `videos/${opts.outDir}/sc_${String(i).padStart(2, '0')}_${clipKey}.mp4`;
    const sceneOut = path.join(VIDEO_DIR, ...clipRel.split('/'));
    await fs.mkdir(path.dirname(sceneOut), { recursive: true });
    if (!(await fileExists(sceneOut))) {
      await readDataFile(clipRel); // pull a finished clip from shared storage
    }
    if ((await fileExists(sceneOut)) && (await fs.stat(sceneOut)).size > 5_000) {
      sceneFiles.push(sceneOut);
      continue;
    }
    const frames = Math.round(dur * FPS);
    if (opts.onProgress) {
      await opts.onProgress(`Video scene ${i + 1}/${blueprint.scenes.length + 2} render ho raha hai…`);
    }

    // ── PRO MOTION ENGINE: full motion-design frames (canvas → rawvideo) ──
    if (process.env.MOTION_ENGINE !== '0') {
      try {
        const scenePid = (scene as { productId?: string }).productId;
        const sceneProduct = scenePid ? opts.resolveProduct?.(scenePid) : undefined;
        const extraImg = await cachedImagePath(sceneProduct ?? product, 1);
        const isBridgeCard = isTitleCard && i === blueprint.scenes.length - 1;
        const hl = (scene as { highlightText?: string }).highlightText;
        const price = (scene as { priceText?: string }).priceText;
        const kind: MotionSceneSpec['kind'] = isTitleCard
          ? isBridgeCard
            ? 'loop'
            : 'hook'
          : hl
            ? 'productB'
            : 'productA';
        const productIdx = Math.max(0, Math.floor((i - 1) / 2));
        // Title cards: the motion engine draws its own kinetic type — it needs
        // the real product photo (or its cutout), not a pre-baked card PNG.
        const heroImg = isTitleCard
          ? (opts.sceneOverrides?.[i]?.imageAbsPath ?? (await cachedImagePath(product, 0)))
          : imgPath;
        // Photoroom-style cutout (cached, never fails hard — null = card mode).
        const cutoutPath =
          heroImg && !(isPoster && !isTitleCard) ? await extractCutout(heroImg, path.join(process.cwd(), 'data', 'cutouts')) : null;
        const spec: MotionSceneSpec = {
          kind,
          durationSec: dur,
          title: scene.textOverlay ?? '',
          sub: kind === 'hook' || kind === 'loop' ? hl ?? undefined : undefined,
          badge: price ?? undefined,
          callouts: kind === 'productB' && hl ? wrapWords(hl, 26).slice(0, 3) : undefined,
          images: await loadSceneImages([heroImg, isPoster ? null : extraImg]),
          cutout: cutoutPath ? (await loadSceneImages([cutoutPath]))[0] : null,
          camera: camFor(productIdx, kind === 'productB'),
          accent: accentFor(kind === 'hook' || kind === 'loop' ? 0 : productIdx),
          brand: config.name || 'Machiavelli',
          clock: sceneStarts[i] ?? 0,
        };
        const prev = specChain.length > 0 ? specChain[specChain.length - 1] : null;
        specChain.push(spec);
        await renderMotionClip({
          spec,
          prevSpec: i > 0 ? prev : null,
          transitionIn: i > 0 ? transitionFor(i) : null,
          outPath: sceneOut,
          ffmpeg,
          posterMode: isPoster && !isTitleCard,
        });
        sceneFiles.push(sceneOut);
        await persistDataFile(clipRel); // checkpoint: survives lambda kills + instance switches
        logLines.push(`scene ${i + 1}/${blueprint.scenes.length} motion-rendered (${dur}s)`);
        continue;
      } catch (err) {
        logLines.push(`motion engine scene ${i + 1} fallback: ${(err as Error).message.slice(0, 140)}`);
      }
    }

    // Ken Burns-style motion via animated crop windows (fast, smooth, no zoompan):
    // pans and zooms cycle per scene for visual interest. Every move uses a
    // smoothstep ease (fast start, gentle settle) — the "graph editor" curve
    // that kills robotic linear motion.
    const D = dur;
    const E = `pow(t/${D},2)*(3-2*t/${D})`; // smoothstep(t/D)
    const motionVf = [
      // 0: pan left → right (eased)
      `crop=1080:1920:x='(iw-1080)*${E}':y='(ih-1920)/2'`,
      // 1: pan right → left (eased)
      `crop=1080:1920:x='(iw-1080)*(1-${E})':y='(ih-1920)/2'`,
      // 2: pan top → bottom (eased)
      `crop=1080:1920:x='(iw-1080)/2':y='(ih-1920)*${E}'`,
      // 3: (handled separately via zoompan — a varying scale output size breaks
      //    the old static ffmpeg with "Error reinitializing filters")
      `crop=1080:1920:x='(iw-1080)/2':y='(ih-1920)*${E}'`,
      // 4: diagonal drift (eased)
      `crop=1080:1920:x='(iw-1080)*${E}':y='(ih-1920)*(1-${E})'`,
    ][i % 5];

    const overlayText = wrapOverlay(scene.textOverlay);
    // Text overlay is BAKED to a full-frame PNG with canvas and composited via
    // the core `overlay` filter at 0:0. ffmpeg-static is built WITHOUT drawtext
    // (live-verified) — text as pixels also removes every quoting hazard.
    const textInput: string[] = [];
    let textChain = '';
    if (!isPoster && !isTitleCard && overlayText.trim()) {
      const ovPng = path.join(workDir, `text_${String(i).padStart(2, '0')}.png`);
      await makeTextOverlayPng(overlayText, ovPng, {
        price: (scene as { priceText?: string }).priceText,
        highlight: (scene as { highlightText?: string }).highlightText,
        brand: config.name || undefined,
      });
      textInput.push('-loop', '1', '-t', String(dur), '-i', ovPng);
      // Text animation: quick ease-out slide-up + fade in. On fast beat cuts the
      // text RIDES the cut (no fade-out — the edit removes it, punchier); only
      // longer holds fade out gently.
      const tIn = 0.2;
      const slide = `70*(1-pow(min(1,t/0.30),2)*(3-2*min(1,t/0.30)))`;
      const fadeOut = dur >= 1.5 ? `,fade=t=out:st=${(dur - 0.25).toFixed(2)}:d=0.25` : '';
      textChain =
        `;[1:v]format=rgba,fade=t=in:st=${tIn.toFixed(2)}:d=0.2${fadeOut}[tov]` +
        `;[base][tov]overlay=x=0:y='${slide}':eval=frame:shortest=0,format=yuv420p[outv]`;
    }

    const input = imgPath
      ? ['-loop', '1', '-t', String(dur), '-i', imgPath]
      : ['-f', 'lavfi', '-t', String(dur), '-i', `color=c=0x12142b:s=1080x1920:rate=${FPS}`];

    // Color grade kills the washed-out ("fika") look: richer saturation +
    // contrast, a soft vignette focuses the eye on the subject, and a whisper
    // of film grain unifies mixed-source photos into one aesthetic.
    const grade = 'eq=saturation=1.30:contrast=1.12:brightness=0.012,vignette=PI/5.5,noise=alls=5';
    // Hard cuts between beats keep the edit punchy; only 'fade' scenes dip to black.
    const cut = (scene.transition ?? '').toLowerCase().includes('cut');
    const fades = cut
      ? ''
      : `,fade=t=in:st=0:d=0.18,fade=t=out:st=${(dur - 0.18).toFixed(2)}:d=0.18`;
    // Scene 4 of every 5 gets a real zoom-in via zoompan (FIXED output size —
    // a per-frame varying scale output breaks the old static ffmpeg).
    const isZoomScene = imgPath !== null && i % 5 === 3;
    const zoomEase = `pow(on/${frames},2)*(3-2*on/${frames})`;
    // Title cards carry BAKED text — never crop/pan into them (the moving
    // window would slice the typography). Product photos get the full motion.
    const motionChain = imgPath
      ? isTitleCard
        ? `scale=1080:1920,${grade}${fades}`
        : isZoomScene
          ? `scale=2160:3840:force_original_aspect_ratio=increase,crop=2160:3840,zoompan=z='min(1.06,1+0.06*${zoomEase})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1920:fps=${FPS},${grade}${fades}`
          : `scale=1350:2400:force_original_aspect_ratio=increase,crop=1350:2400,${motionVf},${grade}${fades}`
      : `${grade}${fades}`;

    const args = textChain
      ? [
          '-y',
          ...input,
          ...textInput,
          '-filter_complex',
          `[0:v]${motionChain}[base]${textChain}`,
          '-map',
          '[outv]',
          '-r',
          String(FPS),
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '26',
          '-an',
          sceneOut,
        ]
      : ['-y', ...input, '-vf', `${motionChain},format=yuv420p`, '-r', String(FPS), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-an', sceneOut];
    const res = await runFfmpeg(args);
    if (res.code !== 0) {
      logLines.push(`scene ${i + 1} failed: ${res.stderr.slice(-400)}`);
      throw new Error(`FFmpeg scene ${i + 1} failed: ${res.stderr.slice(-400)}`);
    }
    sceneFiles.push(sceneOut);
    await persistDataFile(clipRel); // checkpoint: survives lambda kills + instance switches
    logLines.push(`scene ${i + 1}/${blueprint.scenes.length} rendered (${dur}s)`);
  }

  // ── End card scene ─────────────────────────────────────────────────────────
  const endDur = syncPlan.endCard.durationSec; // voice-driven (CTA line) or 3.22s fallback
  const endOut = path.join(workDir, 'scene_end.mp4');
  let endcardDone = false;
  if (process.env.MOTION_ENGINE !== '0') {
    try {
      const siteUrl = config.url ?? config.ctaUrl ?? SEED_WEBSITE_URL;
      const endSpec: MotionSceneSpec = {
        kind: 'endcard',
        durationSec: endDur,
        title: 'Shop Now',
        sub: `${config.name || 'Machiavelli'} · 5 live picks · verified 4★+`,
        badge: '★ 4+ · Curated picks',
        url: siteUrl,
        images: [],
        accent: accentFor(0),
        brand: config.name || 'Machiavelli',
        clock: syncPlan.endCard.startSec,
      };
      const prev = specChain.length > 0 ? specChain[specChain.length - 1] : null;
      specChain.push(endSpec);
      await renderMotionClip({
        spec: endSpec,
        prevSpec: prev,
        transitionIn: transitionFor(blueprint.scenes.length),
        outPath: endOut,
        ffmpeg,
      });
      endcardDone = true;
      logLines.push('CTA end card motion-rendered');
    } catch (err) {
      logLines.push(`motion endcard fallback: ${(err as Error).message.slice(0, 140)}`);
    }
  }
  if (!endcardDone) {
    const endCardPng = path.join(workDir, 'endcard.png');
    await renderEndCard(product, config, endCardPng);
    const endRes = await runFfmpeg([
      '-y',
      '-loop',
      '1',
      '-t',
      String(endDur),
      '-i',
      endCardPng,
      '-vf',
      'scale=1080:1920,fade=t=in:st=0:d=0.3,eq=saturation=1.30:contrast=1.12:brightness=0.012,vignette=PI/5.5,noise=alls=5,format=yuv420p',
      '-r',
      String(FPS),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '26',
      '-an',
      endOut,
    ]);
    if (endRes.code !== 0) throw new Error(`FFmpeg end card failed: ${endRes.stderr.slice(-400)}`);
    logLines.push('CTA end card rendered');
  }
  sceneFiles.push(endOut);

  // ── Concatenate scene clips ────────────────────────────────────────────────
  const listPath = path.join(workDir, 'concat.txt');
  await fs.writeFile(listPath, sceneFiles.map((f) => `file '${f}'`).join('\n'), 'utf-8');
  const silent = path.join(workDir, 'silent.mp4');
  const concatRes = await runFfmpeg([
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listPath,
    '-c',
    'copy',
    silent,
  ]);
  if (concatRes.code !== 0) throw new Error(`FFmpeg concat failed: ${concatRes.stderr.slice(-400)}`);
  logLines.push(`concatenated ${sceneFiles.length} clips`);

  // ── Concat drift guard ─────────────────────────────────────────────────────
  // Stream-copy concat can inherit per-clip timestamp offsets, which surface
  // as "picture came early/late" on later scenes. Verify the joined length
  // against the frame-exact plan; on drift, re-encode once with CFR
  // timestamps reset so every cut lands on its planned frame.
  let silentUsable = silent;
  const expectedSec = syncPlan.totalSec;
  const joinedSec = await probeDurationSec(silent);
  if (joinedSec && Math.abs(joinedSec - expectedSec) > 0.2) {
    logLines.push(`concat drift detected: expected ${expectedSec.toFixed(2)}s, joined ${joinedSec.toFixed(2)}s — normalizing timestamps (CFR re-encode)`);
    const fixed = path.join(workDir, 'silent_fixed.mp4');
    const fixRes = await runFfmpeg([
      '-y', '-i', silent,
      '-vf', `setpts=PTS-STARTPTS,fps=${FPS},format=yuv420p`,
      '-r', String(FPS),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-an',
      fixed,
    ]);
    if (fixRes.code === 0) {
      silentUsable = fixed;
      const fixedSec = await probeDurationSec(fixed);
      logLines.push(`concat normalized: ${fixedSec?.toFixed(2) ?? '?'}s`);
    } else {
      logLines.push(`concat normalization failed (keeping stream-copy): ${fixRes.stderr.slice(-200)}`);
    }
  } else if (joinedSec) {
    logLines.push(`concat check OK: ${joinedSec.toFixed(2)}s vs planned ${expectedSec.toFixed(2)}s`);
  }

  // ── Synced voice track (per-line placement) ────────────────────────────────
  // Each measured line is delayed to its scene's speech-start and all lines
  // are summed into ONE voice track whose timeline IS the plan. The final
  // mix then treats it like any voice file at t=0 — sample-exact alignment.
  let syncedVoiceAbs: string | null = null;
  if (syncPlan.mode === 'per-line' && syncPlan.segments.length > 0) {
    const bySceneQueue = new Map<number, string[]>();
    for (const seg of resolvedSegments) {
      const q = bySceneQueue.get(seg.sceneIndex) ?? [];
      q.push(seg.absPath);
      bySceneQueue.set(seg.sceneIndex, q);
    }
    const ordered: Array<{ absPath: string; startSec: number }> = [];
    for (const planned of syncPlan.segments) {
      const absPath = bySceneQueue.get(planned.sceneIndex)?.shift();
      if (absPath) ordered.push({ absPath, startSec: planned.startSec });
    }
    if (ordered.length === syncPlan.segments.length) {
      const syncedOut = path.join(workDir, 'voice_synced.wav');
      const buildFilter = (withNormalize: boolean) => {
        const parts = ordered.map((o, k) => `[${k}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${Math.round(o.startSec * 1000)}|${Math.round(o.startSec * 1000)}[v${k}]`);
        const labels = ordered.map((_, k) => `[v${k}]`).join('');
        const amix = withNormalize
          ? `${labels}amix=inputs=${ordered.length}:duration=longest:normalize=0:dropout_transition=0[vo]`
          : `${labels}amix=inputs=${ordered.length}:duration=longest:dropout_transition=0,volume=${ordered.length}[vo]`;
        return [...parts, amix].join(';');
      };
      const buildArgs = (withNormalize: boolean): string[] => [
        '-y',
        ...ordered.flatMap((o) => ['-i', o.absPath]),
        '-filter_complex', buildFilter(withNormalize),
        '-map', '[vo]', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
        syncedOut,
      ];
      let built = await runFfmpeg(buildArgs(true));
      if (built.code !== 0) {
        // Older ffmpeg without amix normalize=0 — compensate its 1/N mix gain.
        logLines.push('voice-sync build retry without normalize=0 (older ffmpeg)');
        built = await runFfmpeg(buildArgs(false));
      }
      if (built.code === 0 && (await fileExists(syncedOut))) {
        syncedVoiceAbs = syncedOut;
        logLines.push(`voice-sync track built: ${ordered.length} line(s) placed at planned starts`);
      } else {
        logLines.push(`voice-sync track build FAILED: ${built.stderr.slice(-300)} — falling back to single voice file if present`);
      }
    }
  }

  // ── Audio mix + optional burned subtitles ──────────────────────────────────
  const legacyVoiceAbs = opts.voiceoverRelPath ? path.join(VIDEO_DIR, opts.voiceoverRelPath) : null;
  const voiceAbs = syncedVoiceAbs ?? legacyVoiceAbs;
  const voiceIsSynced = syncedVoiceAbs !== null;
  const musicAbs = opts.musicRelPath ? path.join(process.cwd(), 'data', opts.musicRelPath) : null;
  const hasVoice = voiceAbs ? await fileExists(voiceAbs) : false;
  const hasMusic = musicAbs ? await fileExists(musicAbs) : false;

  const finalPath = path.join(workDir, 'final.mp4');
  const args: string[] = ['-y', '-i', silentUsable];
  if (hasVoice) args.push('-i', voiceAbs!);
  if (hasMusic) args.push('-i', musicAbs!);

  const filters: string[] = [];
  const mixParts: string[] = [];
  // Real assembled length = the voice-driven plan (scenes + CTA end card).
  const totalSec = syncPlan.totalSec;
  const fadeStart = Math.max(0, totalSec - 0.3); // tiny tail fade — the beat must stay on-grid for loops
  // Synced voice is ALREADY placed on the plan timeline — no extra delay.
  // Legacy single-file voice keeps its 200ms headroom delay (its rescaled
  // plan already accounts for that lead-in).
  const voiceDelay = voiceIsSynced ? '' : ',adelay=200|200';
  if (hasVoice && hasMusic) {
    // Voice rides above the bed; sidechain ducking drops the music while the
    // voice speaks (the professional "audio ducking" move). The MUSIC stays
    // locked at t=0 so beats/SFX stay glued to the (voice-timed) cuts.
    filters.push(`[${1}:a]aresample=44100,volume=1.7${voiceDelay}[vo]`);
    filters.push(`[${2}:a]aresample=44100,volume=0.30[mu]`);
    filters.push(`[mu][vo]sidechaincompress=threshold=0.06:ratio=10:attack=25:release=350[mud]`);
    filters.push(`[vo][mud]amix=inputs=2:duration=first:dropout_transition=3[aout]`);
    mixParts.push('[aout]');
  } else if (hasVoice) {
    filters.push(`[${1}:a]aresample=44100,apad${voiceDelay}[aout]`);
    mixParts.push('[aout]');
  } else if (hasMusic) {
    filters.push(`[${1}:a]aresample=44100,volume=0.30,afade=t=out:st=${fadeStart.toFixed(2)}:d=0.3[aout]`);
    mixParts.push('[aout]');
  } else {
    filters.push(`anullsrc=channel_layout=stereo:sample_rate=44100[si]`);
  }

  // Scene text is already composited per-scene via canvas overlays. ffmpeg-static
  // has NO drawtext filter (live-verified), so there is no final burn-in pass —
  // the video stream is copied and only audio is mixed: near-instant.
  args.push('-filter_complex', filters.join(';'));
  args.push('-map', '0:v');
  if (mixParts.length > 0) args.push('-map', '[aout]');
  else args.push('-map', '[si]');
  // -shortest + an explicit -t at the planned total on EVERY path: a longer
  // music bed (or apad'd voice) must never stretch the output past the
  // picture, and the voice span equals the picture span by construction.
  args.push('-t', totalSec.toFixed(3), '-shortest', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', finalPath);

  const finalRes = await runFfmpeg(args);
  if (finalRes.code !== 0) throw new Error(`FFmpeg final render failed: ${finalRes.stderr.slice(-600)}`);
  logLines.push(hasVoice ? `voiceover mixed (${syncPlan.mode}${voiceIsSynced ? ', per-line placed' : ''})` : hasMusic ? 'music mixed' : 'silent track added');

  const stat = await fs.stat(finalPath);

  return {
    videoPath: finalPath,
    relPath: path.join('videos', opts.outDir, 'final.mp4'),
    durationSec: Math.round(totalSec * 10) / 10,
    sizeBytes: stat.size,
    log: logLines,
    voiceSyncMode: syncPlan.mode,
    sceneDurationsSec: effectiveDurations,
    endCardDurationSec: endDur,
    syncPlan,
  };
}

function splitScript(script: string, parts: number): string[] {
  const words = script.split(/\s+/);
  const per = Math.ceil(words.length / Math.max(1, parts));
  const out: string[] = [];
  for (let i = 0; i < words.length; i += per) out.push(words.slice(i, i + per).join(' '));
  return out;
}
