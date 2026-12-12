import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Product, VideoBlueprint, WebsiteConfig } from '../types';
import { VIDEO_DIR, CACHE_DIR, hashId, fileExists } from '../store';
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
      const size = 520;
      const x = (W - size) / 2;
      const y = H * 0.18;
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
  ctx.font = '700 72px Poppins, sans-serif';
  ctx.textAlign = 'center';
  const nameLines = wrapChars(product.name, 18).slice(0, 2);
  let ty = H * 0.52;
  for (const line of nameLines) {
    ctx.fillText(line, W / 2, ty);
    ty += 88;
  }

  ctx.fillStyle = '#b7b8d8';
  ctx.font = '500 44px Inter, sans-serif';
  ctx.fillText('Available now at', W / 2, ty + 40);

  ctx.fillStyle = '#8b7cff';
  ctx.font = '700 56px Inter, sans-serif';
  const site = domainOf(config.ctaUrl || config.url) || config.name || 'our website';
  ctx.fillText(site, W / 2, ty + 130);

  // CTA button
  const btnW = 720;
  const btnH = 130;
  const bx = (W - btnW) / 2;
  const by = ty + 210;
  ctx.fillStyle = '#8b7cff';
  ctx.beginPath();
  ctx.roundRect(bx, by, btnW, btnH, 65);
  ctx.fill();
  ctx.fillStyle = '#10122b';
  ctx.font = '700 56px Inter, sans-serif';
  ctx.fillText('SHOP NOW', W / 2, by + 86);

  ctx.fillStyle = '#b7b8d8';
  ctx.font = '500 36px Inter, sans-serif';
  ctx.fillText((config.ctaUrl || config.url || '').slice(0, 52), W / 2, by + 230);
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
    return { imgPath: await cachedImagePath(product, i), isPoster: false };
  };

  const sceneFiles: string[] = [];
  for (let i = 0; i < blueprint.scenes.length; i++) {
    const scene = blueprint.scenes[i];
    const dur = Math.max(3, scene.durationSec - XF); // overlap margin for fades
    const { imgPath, isPoster } = await sceneSource(i);
    const sceneOut = path.join(workDir, `scene_${String(i).padStart(2, '0')}.mp4`);
    const frames = Math.round(dur * FPS);
    if (opts.onProgress) {
      await opts.onProgress(`Video scene ${i + 1}/${blueprint.scenes.length + 2} render ho raha hai…`);
    }

    // Ken Burns-style motion via animated crop windows (fast, smooth, no zoompan):
    // pans and zooms cycle per scene for visual interest.
    const D = dur;
    const motionVf = [
      // 0: pan left → right
      `crop=1080:1920:x='(iw-1080)*t/${D}':y='(ih-1920)/2'`,
      // 1: pan right → left
      `crop=1080:1920:x='(iw-1080)*(1-t/${D})':y='(ih-1920)/2'`,
      // 2: pan top → bottom
      `crop=1080:1920:x='(iw-1080)/2':y='(ih-1920)*t/${D}'`,
      // 3: zoom-in (animated scale-up with fixed center crop)
      `scale=w='trunc((1350+380*t/${D})/2)*2':h='trunc((2400+676*t/${D})/2)*2':eval=frame,crop=1080:1920:x='(iw-1080)/2':y='(ih-1920)/2'`,
      // 4: diagonal drift
      `crop=1080:1920:x='(iw-1080)*t/${D}':y='(ih-1920)*(1-t/${D})'`,
    ][i % 5];

    const overlayText = wrapOverlay(scene.textOverlay);
    const drawText =
      `drawtext=fontfile='${font}':text='${escDrawText(overlayText)}':fontcolor=white:fontsize=72:` +
      `box=1:boxcolor=0x0b0e17cc:boxborderw=28:x=(w-text_w)/2:y=h-700:` +
      `enable='between(t,0.6,${(dur - 0.4).toFixed(2)})'`;
    // Poster scenes already carry their own typography — no extra overlay
    const textVf = isPoster ? '' : `,${drawText}`;

    const input = imgPath
      ? ['-loop', '1', '-t', String(dur), '-i', imgPath]
      : ['-f', 'lavfi', '-t', String(dur), '-i', `color=c=0x12142b:s=1080x1920:rate=${FPS}`];

    const vf = imgPath
      ? `scale=1350:2400:force_original_aspect_ratio=increase,crop=1350:2400,${motionVf},` +
        `fade=t=in:st=0:d=0.35,fade=t=out:st=${(dur - 0.35).toFixed(2)}:d=0.35${textVf},format=yuv420p`
      : `fade=t=in:st=0:d=0.35,fade=t=out:st=${(dur - 0.35).toFixed(2)}:d=0.35${textVf},format=yuv420p`;

    const args = [
      '-y',
      ...input,
      '-vf',
      vf,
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
    ];
    const res = await runFfmpeg(args);
    if (res.code !== 0) {
      logLines.push(`scene ${i + 1} failed: ${res.stderr.slice(-400)}`);
      throw new Error(`FFmpeg scene ${i + 1} failed: ${res.stderr.slice(-400)}`);
    }
    sceneFiles.push(sceneOut);
    logLines.push(`scene ${i + 1}/${blueprint.scenes.length} rendered (${dur}s)`);
  }

  // ── End card scene ─────────────────────────────────────────────────────────
  const endCardPng = path.join(workDir, 'endcard.png');
  await renderEndCard(product, config, endCardPng);
  const endDur = 3.5;
  const endOut = path.join(workDir, 'scene_end.mp4');
  const endRes = await runFfmpeg([
    '-y',
    '-loop',
    '1',
    '-t',
    String(endDur),
    '-i',
    endCardPng,
    '-vf',
    `scale=1350:2400,crop=1080:1920:x='(iw-1080)/2':y='(ih-1920)*(1-t/${endDur})',fade=t=in:st=0:d=0.4,format=yuv420p`,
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
  sceneFiles.push(endOut);
  logLines.push('CTA end card rendered');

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

  // ── Audio mix + optional burned subtitles ──────────────────────────────────
  const voiceAbs = opts.voiceoverRelPath ? path.join(VIDEO_DIR, opts.voiceoverRelPath) : null;
  const musicAbs = opts.musicRelPath ? path.join(process.cwd(), 'data', opts.musicRelPath) : null;
  const hasVoice = voiceAbs ? await fileExists(voiceAbs) : false;
  const hasMusic = musicAbs ? await fileExists(musicAbs) : false;

  const finalPath = path.join(workDir, 'final.mp4');
  const args: string[] = ['-y', '-i', silent];
  if (hasVoice) args.push('-i', voiceAbs!);
  if (hasMusic) args.push('-i', musicAbs!);

  const filters: string[] = [];
  const mixParts: string[] = [];
  if (hasVoice && hasMusic) {
    filters.push(`[${1}:a]aresample=44100,volume=1.0[vo]`);
    filters.push(`[${2}:a]aresample=44100,volume=0.16,afade=t=out:st=${Math.max(0, blueprint.totalDurationSec + endDur - 2)}:d=2[mu]`);
    filters.push(`[vo][mu]amix=inputs=2:duration=first:dropout_transition=3[aout]`);
    mixParts.push('[aout]');
  } else if (hasVoice) {
    filters.push(`[${1}:a]aresample=44100,apad[aout]`);
    mixParts.push('[aout]');
  } else if (hasMusic) {
    filters.push(`[${1}:a]aresample=44100,volume=0.22,afade=t=out:st=${Math.max(0, blueprint.totalDurationSec + endDur - 2)}:d=2[aout]`);
    mixParts.push('[aout]');
  } else {
    filters.push(`anullsrc=channel_layout=stereo:sample_rate=44100[si]`);
  }

  // Burn scene-synced subtitles from the voiceover script (before the end card)
  if (opts.subtitles && blueprint.voiceoverScript) {
    const chunks = splitScript(blueprint.voiceoverScript, blueprint.scenes.length + 1);
    let t = 0.6;
    const total = blueprint.scenes.reduce((s, sc) => s + Math.max(3, sc.durationSec - XF), 0);
    chunks.forEach((chunk, ci) => {
      const start = t;
      const end = Math.min(total - 0.3, t + (total / chunks.length) * 0.92);
      if (chunk.trim()) {
        filters.push(
          `[0:v]drawtext=fontfile='${font}':text='${escDrawText(wrapOverlay(chunk, 26))}':` +
            `fontcolor=white:fontsize=52:box=1:boxcolor=0x000000AA:boxborderw=18:` +
            `x=(w-text_w)/2:y=h-320:enable='between(t,${start.toFixed(2)},${end.toFixed(2)})'[v${ci}]`,
        );
      }
      t = end + 0.15;
    });
    // chain the subtitle overlays
    if (chunks.length > 0 && filters.some((f) => f.includes('drawtext'))) {
      const subIdx = filters.map((f, i) => (f.includes('drawtext') ? i : -1)).filter((i) => i >= 0);
      let prev = '[0:v]';
      subIdx.forEach((fi, k) => {
        const tag = `[v${k}]`;
        filters[fi] = filters[fi].replace('[0:v]', prev).replace(/\[v\d+\]$/, tag);
        prev = tag;
      });
      filters.push(`${prev}copy[vout]`);
    } else {
      filters.push(`[0:v]copy[vout]`);
    }
  } else {
    filters.push(`[0:v]copy[vout]`);
  }

  args.push('-filter_complex', filters.join(';'));
  args.push('-map', '[vout]');
  if (mixParts.length > 0) args.push('-map', '[aout]');
  else args.push('-map', '[si]', '-shortest');
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-r', String(FPS), finalPath);

  const finalRes = await runFfmpeg(args);
  if (finalRes.code !== 0) throw new Error(`FFmpeg final render failed: ${finalRes.stderr.slice(-600)}`);
  logLines.push(hasVoice ? 'voiceover mixed' : hasMusic ? 'music mixed' : 'silent track added');

  const stat = await fs.stat(finalPath);
  // Scene clips are trimmed by the fade-overlap margin (XF) before concatenation
  const durationSec =
    blueprint.scenes.reduce((s, sc) => s + Math.max(3, sc.durationSec - XF), 0) + endDur;

  return {
    videoPath: finalPath,
    relPath: path.join('videos', opts.outDir, 'final.mp4'),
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
