import { spawn } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Product, VideoBlueprint, WebsiteConfig } from '../types';
import { VIDEO_DIR, DATA_DIR, CACHE_DIR, hashId, fileExists, readDataFile, persistDataFile } from '../store';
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

// ── PRO MOTION ENGINE (v2) — canvas frame renderer with real motion design ──
// (kinetic type, whip/zoomPunch/slideUp/glitch transitions, camera presets).
// The legacy ffmpeg filter-chain path below stays as the graceful fallback.
import { renderMotionClip, loadSceneImages } from './motion/engine';
import { accentFor, transitionFor, TIMING, BEAT, type TransitionKind } from './motion/stylePack';
import { SEED_WEBSITE_URL } from '../seed';
import { voiceSfxFilterGraph } from './audioMix';
import type { MotionSceneSpec } from './motion/scenes';
import { wrapWords } from './motion/draw';
import { extractCutout } from './motion/cutout';
import { camFor, type CameraPreset } from './motion/camera';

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
  // Never drop the end of a spoken line here. The canvas layout below does
  // width-aware wrapping and shrinking instead of character-count truncation.
  return lines.join('\n');
}

/** Wrap without losing words, using the actual font metrics. */
function wrapTextToWidth(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = '';
    }
    if (ctx.measureText(word).width <= maxWidth) {
      current = word;
      continue;
    }
    // An unusually long URL/token must wrap too; never silently cut it off.
    let chunk = '';
    for (const char of word) {
      if (chunk && ctx.measureText(chunk + char).width > maxWidth) {
        lines.push(chunk);
        chunk = char;
      } else chunk += char;
    }
    current = chunk;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

function fitTextToWidth(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  minSize: number,
  maxLines: number,
  setFont: (size: number) => void,
): { lines: string[]; size: number } {
  let size = startSize;
  let lines: string[] = [];
  for (; size >= minSize; size -= 2) {
    setFont(size);
    lines = wrapTextToWidth(ctx, text, maxWidth);
    if (lines.length <= maxLines) return { lines, size };
  }
  // Very long copy may need more lines, but it is still rendered in full.
  setFont(minSize);
  lines = wrapTextToWidth(ctx, text, maxWidth);
  return { lines, size: minSize };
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

// ── Task-31 VIBE STYLES: every video gets its own visual family, every scene
// its own layout. "Hamesha same edit" dies here — same photos, wildly
// different films. The owner sells style/status/profit, so the LOOK must feel
// like a lifestyle brand, not a catalog.
type Vibe = {
  name: string;
  a1: string; // accent top
  a2: string; // accent bottom
  cardBg: string;
  pill: string;
  grade: string; // ffmpeg color grade family
  tGrad: [string, string, string]; // title-card gradient stops
  tAccent: string;
};

const VIBES: Vibe[] = [
  {
    name: 'hype',
    a1: '#8b6cff',
    a2: '#22d3ee',
    cardBg: 'rgba(10, 13, 22, 0.88)',
    pill: '#8b6cff',
    grade: 'eq=saturation=1.35:contrast=1.14:brightness=0.012,vignette=PI/5.2,noise=alls=6',
    tGrad: ['#120b2e', '#241458', '#0b0e17'],
    tAccent: 'rgba(139, 108, 255, 0.35)',
  },
  {
    name: 'lux',
    a1: '#d4af37',
    a2: '#f7e7b0',
    cardBg: 'rgba(12, 14, 28, 0.92)',
    pill: '#c9a227',
    grade: 'eq=saturation=1.18:contrast=1.18:brightness=-0.006,colorbalance=rm=0.05:bm=-0.03,vignette=PI/4.6,noise=alls=4',
    tGrad: ['#0d1026', '#1c2148', '#090a16'],
    tAccent: 'rgba(212, 175, 55, 0.4)',
  },
  {
    name: 'fresh',
    a1: '#14b8a6',
    a2: '#5eead4',
    cardBg: 'rgba(8, 22, 24, 0.87)',
    pill: '#0d9488',
    grade: 'eq=saturation=1.22:contrast=1.06:brightness=0.03,vignette=PI/6,noise=alls=4',
    tGrad: ['#06262a', '#0d4a4c', '#041618'],
    tAccent: 'rgba(20, 184, 166, 0.4)',
  },
  {
    name: 'street',
    a1: '#f97316',
    a2: '#ef4444',
    cardBg: 'rgba(18, 10, 8, 0.9)',
    pill: '#ea580c',
    grade: 'eq=saturation=1.42:contrast=1.2:brightness=0.006,vignette=PI/5,noise=alls=7',
    tGrad: ['#2a0e07', '#7c2212', '#160704'],
    tAccent: 'rgba(249, 115, 22, 0.42)',
  },
];

function vibeFor(...parts: (string | number)[]): Vibe {
  const h = hashId(parts.join('|'));
  return VIBES[parseInt(h.slice(0, 4), 16) % VIBES.length];
}

async function makeTextOverlayPng(
  text: string,
  outPath: string,
  extra?: { price?: string; highlight?: string; brand?: string; vibe?: Vibe; layout?: number },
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
    ctx.fillStyle = (extra?.vibe ?? VIBES[0]).a1;
    ctx.beginPath();
    ctx.arc(bx + 44, by + bh / 2, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(extra.brand, bx + 74, by + bh / 2 + 1);
    ctx.textBaseline = 'alphabetic';
  }

  // ── Caption card — LAYOUT ROTATION (Task-31: never the same frame twice) ──
  const vibe = extra?.vibe ?? VIBES[0];
  const layout = ((extra?.layout ?? 0) % 4 + 4) % 4;
  const marginX = layout === 3 ? 0 : 64;
  const cardW = W - marginX * 2;
  const innerX = marginX + (layout === 2 ? 72 : 52);
  const innerMaxW = cardW - (layout === 2 ? 144 : 104);
  // Width-based wrap + auto-shrink: character counts lie across fonts. Fit
  // the complete spoken line instead of slicing it to three lines or adding
  // an ellipsis; the voice and the on-screen text must say the same thing.
  const setCaptionFont = (size: number) => {
    ctx.font = `600 ${size}px ${pop}, DejaVuSans, sans-serif`;
  };
  const captionFit = fitTextToWidth(ctx, text, innerMaxW, 58, 30, 4, setCaptionFont);
  const rawLines = captionFit.lines;
  const fontSize = captionFit.size;
  setCaptionFont(fontSize);
  const lineH = Math.round(fontSize * 1.32);
  const hasHighlight = !!extra?.highlight;
  const setHighlightFont = (size: number) => {
    ctx.font = `400 ${size}px ${pop}, DejaVuSans, sans-serif`;
  };
  const highlightFit = hasHighlight
    ? fitTextToWidth(ctx, extra?.highlight ?? '', innerMaxW, 36, 26, 3, setHighlightFont)
    : { lines: [] as string[], size: 36 };
  const highlightLineH = Math.round(highlightFit.size * 1.35);
  const highlightBlockH = hasHighlight ? 12 + highlightFit.lines.length * highlightLineH : 0;
  const priceRowH = extra?.price ? 104 : 0;
  const cardH = 44 + priceRowH + rawLines.length * lineH + highlightBlockH + 30;
  // L0 bottom card · L1 top card · L2 center slab · L3 edge-to-edge lower ribbon.
  // The top layout starts below the brand chip (which ends at y=378).
  const cardY =
    layout === 1 ? 430
    : layout === 2 ? Math.round(H * 0.36)
    : H - 400 - cardH;

  if (layout !== 3) {
    ctx.fillStyle = vibe.cardBg;
    roundRect(marginX, cardY, cardW, cardH, layout === 2 ? 8 : 34);
    ctx.fill();
    const grad = ctx.createLinearGradient(marginX, cardY, marginX, cardY + cardH);
    grad.addColorStop(0, vibe.a1);
    grad.addColorStop(1, vibe.a2);
    ctx.fillStyle = grad;
    if (layout === 2) {
      // center slab: accent bars top AND bottom
      roundRect(marginX, cardY, cardW, 12, 6);
      ctx.fill();
      roundRect(marginX, cardY + cardH - 12, cardW, 12, 6);
      ctx.fill();
    } else {
      roundRect(marginX, cardY, 14, cardH, 7);
      ctx.fill();
    }
  } else {
    // ribbon: edge-to-edge translucent strip with a thick accent left edge
    ctx.fillStyle = vibe.cardBg;
    ctx.fillRect(0, cardY, W, cardH);
    const grad = ctx.createLinearGradient(0, cardY, 0, cardY + cardH);
    grad.addColorStop(0, vibe.a1);
    grad.addColorStop(1, vibe.a2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, cardY, 18, cardH);
  }

  // price pill — its OWN row at the top of the card (never overlaps the name)
  let ty = cardY + 44;
  if (extra?.price) {
    ctx.font = `700 44px ${pop}, DejaVuSans, sans-serif`;
    const pw = ctx.measureText(extra.price).width + 58;
    const ph = 68;
    const px = marginX + cardW - 30 - pw;
    const py = cardY + 24;
    ctx.fillStyle = vibe.pill;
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
    setHighlightFont(highlightFit.size);
    for (const line of highlightFit.lines) {
      ctx.fillText(line, innerX, ty);
      ty += highlightLineH;
    }
  }

  await fs.writeFile(outPath, c.toBuffer('image/png'));
}

/**
 * Canvas title card for intro/outro beats — saturated gradient, big Poppins type,
 * brand chip and a thin accent line. Text is baked in, so these scenes skip the
 * floating overlay card.
 */
async function makeTitleCardPng(title: string, subtitle: string, outPath: string, brand: string, vibe: Vibe = VIBES[0]): Promise<void> {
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
  g.addColorStop(0, vibe.tGrad[0]);
  g.addColorStop(0.55, vibe.tGrad[1]);
  g.addColorStop(1, vibe.tGrad[2]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = vibe.tAccent;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(W * 0.82, H * 0.18, 190, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W * 0.12, H * 0.84, 260, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = vibe.tAccent;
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
    ctx.fillStyle = vibe.a2;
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
  ctx.fillStyle = vibe.a1;
  ctx.fillRect(W * 0.38, H * 0.82, W * 0.24, 10);
  ctx.textAlign = 'left';
  await fs.writeFile(outPath, c.toBuffer('image/png'));
}

async function isDecodableImage(buf: Buffer): Promise<boolean> {
  if (!buf.length) return false;
  try {
    const image = await loadImage(buf);
    return image.width > 0 && image.height > 0;
  } catch {
    // A 200 response can still be an HTML error page. Never cache or render
    // that as a product photo.
    return false;
  }
}

async function writeImageCache(cachePath: string, cacheRel: string, buf: Buffer): Promise<string | null> {
  if (!(await isDecodableImage(buf))) return null;
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(cachePath, buf);
  // Images are shared checkpoints too: a cold lambda should not need to
  // re-download every product photo when Supabase already has the bytes.
  await persistDataFile(cacheRel).catch(() => undefined);
  return cachePath;
}

export async function cachedImagePath(product: Product, index: number): Promise<string | null> {
  const url = product.images[index % (product.images.length || 1)];
  if (!url) return null;
  const filename = `${hashId(url)}.img`;
  const cachePath = path.join(CACHE_DIR, filename);
  const cacheRel = `cache/${filename}`;

  if (await fileExists(cachePath)) {
    const cached = await fs.readFile(cachePath).catch(() => null);
    if (cached && (await isDecodableImage(cached))) return cachePath;
  }

  // Local disk is only an instance cache. Hydrate the shared copy before
  // going back to the product's external image URL on a cold instance.
  const shared = await readDataFile(cacheRel);
  if (shared && (await isDecodableImage(shared))) {
    await fs.mkdir(CACHE_DIR, { recursive: true });
    await fs.writeFile(cachePath, shared);
    return cachePath;
  }

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return await writeImageCache(cachePath, cacheRel, buf);
  } catch {
    return null;
  }
}

async function imageFingerprint(imgPath: string | null): Promise<string> {
  if (!imgPath) return 'none';
  try {
    return createHash('sha1').update(await fs.readFile(imgPath)).digest('hex').slice(0, 12);
  } catch {
    return 'missing';
  }
}

/** Render the branded CTA end card as a PNG (real product thumbnail if available). */
async function renderEndCard(product: Product, config: WebsiteConfig, outPath: string, vibe: Vibe = VIBES[0]): Promise<void> {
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
  g.addColorStop(0, vibe.tGrad[2]);
  g.addColorStop(1, vibe.tGrad[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = vibe.tAccent;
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

  ctx.fillStyle = vibe.a2;
  ctx.font = '700 56px Inter, sans-serif';
  const site = domainOf(config.ctaUrl || config.url) || config.name || 'our website';
  ctx.fillText(site, W / 2, ty + 122);

  // CTA button
  const btnW = 720;
  const btnH = 130;
  const bx = (W - btnW) / 2;
  const by = ty + 196;
  ctx.fillStyle = vibe.a1;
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
  /** Content-addressed final name avoids serving a stale CDN-cached video. */
  finalName?: string;
  voiceoverRelPath?: string | null;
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
  /**
   * Edit Director AI — per-scene transition overrides ('cut' = hard cut /
   * no transition). Falls back to the alternating vocabulary when null.
   */
  transitionOverrides?: (TransitionKind | 'cut' | null | undefined)[];
  /** Task-28: per-scene camera move driven by the script's beat (tagada edit). */
  cameraOverrides?: (CameraPreset | null)[] | null;
  /** Tiny BGM attribution line on the end card (replaces removed caption credits). */
  endCardCredit?: string | null;
  /** Called before each scene renders — lets the caller write progress + heartbeat. */
  onProgress?: (msg: string) => Promise<void> | void;
}

export interface AssembleResult {
  videoPath: string;
  relPath: string;
  durationSec: number;
  sizeBytes: number;
  log: string[];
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
    if (scenePid && opts.resolveProduct && !sceneProduct) throw new Error(`No product for tagged scene ${i + 1}: ${scenePid}`);
    const base = sceneProduct ?? product;
    const n = Math.max(1, base.images?.length ?? 1);
    return { imgPath: await cachedImagePath(base, i % n), isPoster: false };
  };

  // Task-31: each video gets its own VIBE family (palette + grade + layouts)
  // seeded by its content — reruns of the same product set stay consistent,
  // different packs look like different shows.
  const vibe = vibeFor(...blueprint.scenes.map((s) => s.productId ?? 'x'), blueprint.scenes.length);
  const sceneFiles: string[] = [];
  const specChain: MotionSceneSpec[] = [];
  let motionClock = 0;
  // PASS BUDGET (Task-30 stall fix): a lambda pass has ~300s total. The motion
  // engine can eat 150-200s on ONE scene — that killed every pass before its
  // scene checkpoint landed, stalling the same scene forever. Strategy: run
  // the heavy engine only in the FIRST minute of a pass (at most one engine
  // scene), everything after falls to the fast Ken Burns path, and every
  // scene render is hard-capped at 110s. Each pass now lands 2-4 checkpoints.
  const passStart = Date.now();
  for (let i = 0; i < blueprint.scenes.length; i++) {
    const scene = blueprint.scenes[i];
    // Exact beat-synced length (scene durations are whole beats of the music).
    const dur = Math.max(0.5, scene.durationSec);
    let { imgPath, isPoster } = await sceneSource(i);
    const isTitleCard = Boolean((scene as { titleCard?: boolean }).titleCard);
    if (isTitleCard) {
      const cardPng = path.join(workDir, `card_${String(i).padStart(2, '0')}.png`);
      await makeTitleCardPng(scene.textOverlay ?? '', (scene as { highlightText?: string }).highlightText ?? '', cardPng, config.name || 'Machiavelli', vibe);
      imgPath = cardPng;
      isPoster = true; // text is baked in — skip the floating overlay
    }
    // Never turn a failed image download into a polished-looking blank card.
    // The owner requires the real product photo in every product scene.
    if (!isTitleCard && !isPoster && !imgPath) {
      throw new Error(`Real product image unavailable for scene ${i + 1}${scene.productId ? ` (${scene.productId})` : ''}; refusing to render a blank video`);
    }
    const imageKey = await imageFingerprint(imgPath);
    // Scene clips are content-addressed + checkpointed (local disk and shared
    // storage): a killed lambda resumes from finished scenes instead of
    // re-rendering everything — this is what keeps the 300s budget safe.
    // The image bytes are part of the key, so replacing a missing/bad cached
    // photo can never reuse an old blank scene clip.
    const clipKey = hashId(
      `kbv2|${scene.textOverlay ?? ''}|${(scene as { highlightText?: string }).highlightText ?? ''}|${(scene as { priceText?: string }).priceText ?? ''}|${dur}|${isTitleCard}|${imageKey}|${path.basename(imgPath ?? 'none')}|${imgPath !== null && i % 5 === 3}`,
    ).slice(0, 10);
    const clipRel = `videos/${opts.outDir}/sc_${String(i).padStart(2, '0')}_${clipKey}.mp4`;
    // clipRel is DATA_DIR-relative (and readDataFile/persistDataFile use that
    // same root). Do not prepend VIDEO_DIR here or checkpoints land in
    // data/videos/videos/... and can never be resumed from shared storage.
    const sceneOut = path.join(DATA_DIR, ...clipRel.split('/'));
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
    // OPT-IN (Task-30 reliability): the canvas→rawvideo engine can outlive its
    // own timeout as an orphaned ffmpeg child and starve the rest of the pass,
    // freezing renders at one scene forever. The default is the fast, smooth
    // Ken Burns path (eased pans/zooms + overlays + SFX). Set MOTION_ENGINE=1
    // to try the heavy engine for the first minute of a pass.
    if (process.env.MOTION_ENGINE === '1' && Date.now() - passStart < 60_000) {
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
          heroImg && !(isPoster && !isTitleCard)
            ? await Promise.race([
                extractCutout(heroImg, path.join(process.cwd(), 'data', 'cutouts')),
                new Promise<null>((res) => setTimeout(() => res(null), 25000)), // never stall a scene on cutout
              ])
            : null;
        const spec: MotionSceneSpec = {
          kind,
          durationSec: dur,
          title: scene.textOverlay ?? '',
          sub: kind === 'hook' || kind === 'loop' ? hl ?? undefined : undefined,
          badge: price ?? undefined,
          callouts: kind === 'productB' && hl ? wrapWords(hl, 26).slice(0, 3) : undefined,
          images: await loadSceneImages([heroImg, isPoster ? null : extraImg]),
          cutout: cutoutPath ? (await loadSceneImages([cutoutPath]))[0] : null,
          camera: opts.cameraOverrides?.[i] ?? camFor(productIdx, kind === 'productB'),
          accent: accentFor(kind === 'hook' || kind === 'loop' ? 0 : productIdx),
          brand: config.name || 'Machiavelli',
          clock: motionClock,
        };
        motionClock += dur;
        const prev = specChain.length > 0 ? specChain[specChain.length - 1] : null;
        specChain.push(spec);
        const tOv = opts.transitionOverrides?.[i] ?? null;
        // HARD time bound (Task-30 bugfix): a scene render that outlives the
        // lambda pass used to die mid-scene and re-die on every resume — stuck
        // at "scene 9/13" forever. On timeout we throw into the fast Ken Burns
        // fallback below so the pipeline ALWAYS moves forward.
        await Promise.race([
          renderMotionClip({
            spec,
            prevSpec: i > 0 ? prev : null,
            transitionIn: i > 0 ? (tOv === 'cut' ? null : (tOv ?? transitionFor(i))) : null,
            outPath: sceneOut,
            ffmpeg,
            posterMode: isPoster && !isTitleCard,
          }),
          new Promise<never>((_res, rej) =>
            setTimeout(() => rej(new Error(`motion render exceeded 110s budget (scene ${i + 1})`)), 110000),
          ),
        ]);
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

    const overlayText = scene.textOverlay ?? '';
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
        vibe,
        layout: (i + VIBES.indexOf(vibe)) % 4, // different layout per scene AND per video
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
    const grade = vibe.grade;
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
  const endDur = 3.22; // loop-bridge 2 beats + 2.15s CTA hold — keep in sync with dailyPack's END_CARD_SEC
  const endOut = path.join(workDir, 'scene_end.mp4');
  let endcardDone = false;
  // Keep the end card on the same opt-in heavy engine as ordinary scenes.
  // The previous `!== '0'` made the expensive canvas renderer run by default,
  // so a Vercel pass could time out here even though every scene used the fast
  // Ken Burns path. Default production renders must always take the fast path.
  if (process.env.MOTION_ENGINE === '1') {
    try {
      const siteUrl = config.url ?? config.ctaUrl ?? SEED_WEBSITE_URL;
      const endSpec: MotionSceneSpec = {
        kind: 'endcard',
        durationSec: endDur,
        title: 'Shop Now',
        sub: `${config.name || 'Machiavelli'} · 3 live picks · verified 4★+`,
        badge: '★ 4+ · Curated picks',
        url: siteUrl,
        credit: opts.endCardCredit ?? undefined,
        images: [],
        accent: accentFor(0),
        brand: config.name || 'Machiavelli',
        clock: motionClock,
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
    await renderEndCard(product, config, endCardPng, vibe);
    const endRes = await runFfmpeg([
      '-y',
      '-loop',
      '1',
      '-t',
      String(endDur),
      '-i',
      endCardPng,
      '-vf',
      `scale=1080:1920,fade=t=in:st=0:d=0.3,${vibe.grade},format=yuv420p`,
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

  // ── Task-33: FIVE SECTION CLIPS (owner's architecture) ─────────────────────
  // A = intro, B/C/D = one product each, E = outro + end card. Every section
  // becomes its OWN clip carrying its OWN audio slice — product N's clip can
  // only ever show product N while its voice plays — then the five clips are
  // concatenated into the final video. Sync across sections is structural:
  // impossible to show product 3 while the voice talks about product 2.
  const resolveDataPath = (rel: string) => (path.isAbsolute(rel) ? rel : path.join(DATA_DIR, rel));
  const voiceAbs = opts.voiceoverRelPath ? resolveDataPath(opts.voiceoverRelPath) : null;
  const musicAbs = opts.musicRelPath ? resolveDataPath(opts.musicRelPath) : null;
  // The manual video route can land on a cold lambda too. Hydrate shared
  // voice/SFX inputs before checking them, just like the daily-pack route.
  const hydrateInput = async (rel: string | null | undefined, abs: string | null) => {
    if (!rel || !abs || path.isAbsolute(rel) || (await fileExists(abs))) return;
    await readDataFile(rel);
  };
  await hydrateInput(opts.voiceoverRelPath, voiceAbs);
  await hydrateInput(opts.musicRelPath, musicAbs);
  const hasVoice = voiceAbs ? await fileExists(voiceAbs) : false;
  if (voiceAbs && !hasVoice) throw new Error('Requested voiceover is missing; refusing to render a silent video');
  const hasMusic = musicAbs ? await fileExists(musicAbs) : false;

  const finalName = opts.finalName ?? 'final.mp4';
  if (!/^final(?:-[a-f0-9]{8,32})?\.mp4$/.test(finalName)) throw new Error('Invalid final filename');
  const finalPath = path.join(workDir, finalName);
  // Real assembled length = exact scene beats + the CTA end card.
  const totalSec = blueprint.scenes.reduce((s, sc) => s + Math.max(0.5, sc.durationSec), 0) + endDur;
  const fadeStart = Math.max(0, totalSec - 0.3); // tiny tail fade — the beat must stay on-grid for loops

  // Full mixed audio (voice + optional ducked bed) built ONCE, then sliced per
  // section at exact video-time boundaries. The old 200ms voice delay is GONE:
  // the voice starts at t=0, locked to the scene windows (Task-33 "perfect
  // timing"). Audio inputs resolve against the DATA ROOT (not VIDEO_DIR).
  const mixWav = path.join(workDir, 'mix_full.wav');
  {
    const mArgs: string[] = ['-y'];
    if (hasVoice) mArgs.push('-i', voiceAbs!);
    if (hasMusic) mArgs.push('-i', musicAbs!);
    const filters: string[] = [];
    const mixParts: string[] = [];
    if (hasVoice && hasMusic) {
      // Voice rides above the bed; sidechain ducking drops the bed under speech.
      // Task-41j (owner: "eska volume thoda down lag raha hai. Energetic banao.
      // Jisse log sunne") — the video voice rides LOUDER (1.7 -> 1.9) behind a
      // brickwall limiter so it can never clip.
      // Pad silence after speech so end-card SFX do not disappear when the
      // voice ends; the graph also splits the sidechain key correctly.
      filters.push(voiceSfxFilterGraph());
      mixParts.push('[aout]');
    } else if (hasVoice) {
      // Keep the voice-only path at the same audible level as the mixed path;
      // alimiter's default auto-level otherwise leaves the final MP4 too quiet.
      filters.push(`[0:a]aresample=44100,volume=1.9,alimiter=limit=0.95:level=1:level_out=1.1,apad[aout]`);
      mixParts.push('[aout]');
    } else if (hasMusic) {
      filters.push(`[0:a]aresample=44100,volume=0.30,afade=t=out:st=${fadeStart.toFixed(2)}:d=0.3[aout]`);
      mixParts.push('[aout]');
    }
    if (mixParts.length > 0) {
      mArgs.push('-filter_complex', filters.join(';'), '-map', '[aout]');
    } else {
      mArgs.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    }
    mArgs.push('-t', totalSec.toFixed(3), '-ar', '44100', '-ac', '2', mixWav);
    const mixRes = await runFfmpeg(mArgs);
    if (mixRes.code !== 0) throw new Error(`FFmpeg audio mix failed: ${mixRes.stderr.slice(-400)}`);
    logLines.push(hasVoice ? 'voice mixed (full track)' : hasMusic ? 'bed mixed (full track)' : 'silent audio built');
  }

  // Clip durations + section tags (scenes in order; the end card joins E).
  const clipDurs: number[] = blueprint.scenes.map((sc) => Math.max(0.5, sc.durationSec));
  clipDurs.push(endDur);
  const sectionOf: number[] = blueprint.scenes.map((sc) => (sc as { section?: number }).section ?? 4);
  sectionOf.push(4);
  // Group CONSECUTIVE clips per section (sections are contiguous by design).
  const secGroups: Array<{ sec: number; idxs: number[] }> = [];
  sceneFiles.forEach((_, i) => {
    const sec = sectionOf[i] ?? 4;
    const g = secGroups[secGroups.length - 1];
    if (g && g.sec === sec) g.idxs.push(i);
    else secGroups.push({ sec, idxs: [i] });
  });

  const secClips: string[] = [];
  let audioT = 0;
  for (const grp of secGroups) {
    const dur = grp.idxs.reduce((s, i) => s + (clipDurs[i] ?? 0), 0);
    // 1) this section's silent video = only ITS clips
    const gList = path.join(workDir, `concat_sec${grp.sec}.txt`);
    await fs.writeFile(gList, grp.idxs.map((i) => `file '${sceneFiles[i]}'`).join('\n'), 'utf-8');
    const gSilent = path.join(workDir, `sec${grp.sec}_silent.mp4`);
    const cRes = await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', gList, '-c', 'copy', gSilent]);
    if (cRes.code !== 0) throw new Error(`FFmpeg section ${grp.sec} concat failed: ${cRes.stderr.slice(-300)}`);
    // 2) mux with THIS section's slice of the mixed audio — its own voice.
    const gOut = path.join(workDir, `sec${grp.sec}.mp4`);
    const mRes = await runFfmpeg([
      '-y', '-i', gSilent,
      '-ss', audioT.toFixed(3), '-t', dur.toFixed(3), '-i', mixWav,
      '-map', '0:v', '-map', '1:a',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ar', '44100',
      gOut,
    ]);
    if (mRes.code !== 0) throw new Error(`FFmpeg section ${grp.sec} mux failed: ${mRes.stderr.slice(-300)}`);
    secClips.push(gOut);
    audioT += dur;
    logLines.push(`section ${grp.sec}: ${grp.idxs.length} clip(s), ${dur.toFixed(2)}s with voice`);
  }

  // 3) join the section clips into the full video (re-encode = safe timestamps).
  const finalList = path.join(workDir, 'final_concat.txt');
  await fs.writeFile(finalList, secClips.map((f) => `file '${f}'`).join('\n'), 'utf-8');
  const finalRes = await runFfmpeg([
    '-y', '-f', 'concat', '-safe', '0', '-i', finalList,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
    finalPath,
  ]);
  if (finalRes.code !== 0) throw new Error(`FFmpeg final concat failed: ${finalRes.stderr.slice(-600)}`);
  logLines.push(`joined ${secClips.length} section clips into final video`);

  const stat = await fs.stat(finalPath);
  // Scene clips are trimmed by the fade-overlap margin (XF) before concatenation
  const durationSec =
    blueprint.scenes.reduce((s, sc) => s + Math.max(0.5, sc.durationSec), 0) + endDur;

  return {
    videoPath: finalPath,
    relPath: path.join('videos', opts.outDir, finalName),
    durationSec: Math.round(durationSec * 10) / 10,
    sizeBytes: stat.size,
    log: logLines,
  };
}

function splitScript(script: string, parts: number): string[] {
  const words = script.split(/\s+/);
  const per = Math.ceil(words.length / Math.max(1, parts));
  const out: string[] = [];
  for (let i = 0; i < words.length; i += per) out.push(words.slice(i, i + per).join(' '));
  return out;
}
