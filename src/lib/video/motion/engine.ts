import { spawn } from 'child_process';
import fs from 'fs';
import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { W, H, FPS, type TransitionKind } from './stylePack';
import { renderSceneFrame, compositeTransition, type MotionSceneSpec } from './scenes';
import { registerMotionFonts } from './fonts';
import { drawImageCover, gradientWash, grain, vignette, bokeh, lightSweep, productCard } from './draw';
import { seg, easeOutExpo, lerp, shake } from './easing';
import { MOTION } from './stylePack';

/**
 * PRO MOTION ENGINE — renders one scene to an h264 clip by rasterizing full
 * motion-design frames (canvas) and piping raw RGBA into ffmpeg. Every frame
 * carries real animation: camera moves, kinetic type, transitions, grain.
 */

export async function loadSceneImages(paths: Array<string | null>): Promise<Array<Image | null>> {
  const out: Array<Image | null> = [];
  for (const p of paths) {
    if (!p) {
      out.push(null);
      continue;
    }
    try {
      out.push(await loadImage(p));
    } catch {
      out.push(null);
    }
  }
  return out;
}

export interface MotionClipOpts {
  spec: MotionSceneSpec;
  prevSpec: MotionSceneSpec | null;
  transitionIn: TransitionKind | null;
  outPath: string;
  ffmpeg: string;
  /** spec.images[0] is a finished 1080x1920 poster — animate it directly. */
  posterMode?: boolean;
  onFrameError?: (err: Error) => void;
}

function drawPosterFrame(ctx: SKRSContext2D, spec: MotionSceneSpec, t: number, frame: number): void {
  const T = spec.clock + t;
  gradientWash(ctx, T, spec.accent);
  const img = spec.images[0];
  const u = seg(t, 0, MOTION.punchSec);
  const e = easeOutExpo(u);
  const scale = lerp(1.14, 1, e) * (1 + MOTION.pushIn * (t / spec.durationSec));
  const sx = shake(t, 0, MOTION.microShakeAmp * 0.6);
  const sy = shake(t, 0, MOTION.microShakeAmp);
  ctx.save();
  ctx.translate(sx, sy);
  ctx.translate(W / 2, H / 2);
  ctx.scale(scale, scale);
  ctx.translate(-W / 2, -H / 2);
  if (img) drawImageCover(ctx, img, 0, 0, W, H);
  ctx.restore();
  vignette(ctx, 0.3);
  grain(ctx, frame);
}

export async function renderMotionClip(opts: MotionClipOpts): Promise<void> {
  registerMotionFonts();
  const { spec, prevSpec, transitionIn, outPath, ffmpeg } = opts;
  const frames = Math.max(8, Math.round(spec.durationSec * FPS));
  const TR = 6; // transition frames

  const work = createCanvas(W, H);
  const wctx = work.getContext('2d');
  const out = createCanvas(W, H);
  const octx = out.getContext('2d');

  // Frozen end-frame of the previous scene (transition source).
  let prevDraw: ((c: SKRSContext2D) => void) | null = null;
  if (prevSpec && transitionIn) {
    const pv = createCanvas(W, H);
    const pctx = pv.getContext('2d');
    if (opts.posterMode && prevSpec.images[0]) drawPosterFrame(pctx, prevSpec, prevSpec.durationSec, 9999);
    else renderSceneFrame(pctx, prevSpec, prevSpec.durationSec, 9999);
    prevDraw = (c) => c.drawImage(pv, 0, 0);
  }

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(ffmpeg, [
      '-y',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgba',
      '-video_size', `${W}x${H}`,
      '-framerate', String(FPS),
      '-i', 'pipe:0',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-an',
      outPath,
    ]);
    let stderr = '';
    proc.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-4000);
    });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`motion clip ffmpeg exit ${code}: ${stderr.slice(-400)}`))));

    const stdin = proc.stdin;
    let k = 0;

    const writeFrame = (): void => {
      if (k >= frames) {
        stdin.end();
        return;
      }
      const t = k / FPS;
      let src: SKRSContext2D | typeof work = work;
      if (opts.posterMode) drawPosterFrame(wctx, spec, t, k);
      else renderSceneFrame(wctx, spec, t, k);

      if (prevDraw && transitionIn && k < TR) {
        compositeTransition(octx, prevDraw, (c) => c.drawImage(work, 0, 0), transitionIn, k / TR);
        src = out;
      } else if (!prevDraw && k < 4) {
        // cold-open fade from black
        octx.drawImage(work, 0, 0);
        octx.fillStyle = `rgba(0,0,0,${1 - k / 4})`;
        octx.fillRect(0, 0, W, H);
        src = out;
      }

      const data = (src === work ? wctx : octx).getImageData(0, 0, W, H).data;
      const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      k++;
      if (!stdin.write(buf)) {
        stdin.once('drain', writeFrame);
      } else {
        // keep the event loop breathing between frames
        setImmediate(writeFrame);
      }
    };
    writeFrame();
  });
}
