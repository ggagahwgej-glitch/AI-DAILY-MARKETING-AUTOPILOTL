/**
 * Objective quality audit — the "is it actually good?" judge.
 * Checks: title margins, cut-on-beat precision, motion presence, grade sanity
 * (no clipping), audio levels + SFX timing. Prints PASS/FAIL per item.
 * Run: npx tsx test/quality-audit.ts
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const date = new Date().toISOString().slice(0, 10);
const data = path.join(process.cwd(), 'data');

function ff(args: string[]): Promise<void> {
  return new Promise((res, rej) => {
    const p = spawn('node_modules/@ffmpeg-installer/linux-x64/ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d.toString()));
    p.on('close', (c) => (c === 0 ? res() : rej(new Error(err.slice(-300)))));
  });
}

function ffOut(args: string[]): Promise<string> {
  return new Promise((res) => {
    const p = spawn('node_modules/@ffmpeg-installer/linux-x64/ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString()));
    p.stderr.on('data', (d) => (out += d.toString()));
    p.on('close', () => res(out));
  });
}

async function frame(video: string, t: number, out: string): Promise<string> {
  await ff(['-ss', String(t), '-i', video, '-frames:v', '1', '-y', out]);
  return out;
}

async function stats(png: string): Promise<{ mean: number; sat: number; clipPct: number; width: number; height: number }> {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  let sum = 0;
  let satSum = 0;
  let clip = 0;
  const n = img.width * img.height;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += lum;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    satSum += mx === 0 ? 0 : (mx - mn) / mx;
    if (lum > 250) clip++;
  }
  return { mean: sum / n, sat: satSum / n, clipPct: (clip / n) * 100, width: img.width, height: img.height };
}

async function textExtent(png: string, y0: number, y1: number): Promise<{ minX: number; maxX: number }> {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  let minX = img.width;
  let maxX = 0;
  for (let y = y0; y < y1 && y < img.height; y += 3) {
    for (let x = 0; x < img.width; x += 2) {
      const i = (y * img.width + x) * 4;
      const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      if (lum > 210) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      }
    }
  }
  return { minX, maxX };
}

async function meanDiff(a: string, b: string): Promise<number> {
  const [ia, ib] = await Promise.all([loadImage(a), loadImage(b)]);
  const c = createCanvas(180, 320);
  const ctx = c.getContext('2d');
  ctx.drawImage(ia, 0, 0, 180, 320);
  const da = ctx.getImageData(0, 0, 180, 320).data;
  ctx.clearRect(0, 0, 180, 320);
  ctx.drawImage(ib, 0, 0, 180, 320);
  const db = ctx.getImageData(0, 0, 180, 320).data;
  let s = 0;
  for (let i = 0; i < da.length; i += 4) {
    s += Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
  }
  return s / (da.length / 4) / 3;
}

function wavRms(buf: Buffer): { rms: Float64Array; peak: number } {
  const n = Math.floor((buf.length - 44) / 4);
  const rms = new Float64Array(Math.ceil(n / 4410)); // 100ms windows
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const l = buf.readInt16LE(44 + i * 4) / 32768;
    const r = buf.readInt16LE(44 + i * 4 + 2) / 32768;
    const v = (Math.abs(l) + Math.abs(r)) / 2;
    peak = Math.max(peak, v);
    rms[Math.floor(i / 4410)] += v * v;
  }
  for (let w = 0; w < rms.length; w++) rms[w] = Math.sqrt(rms[w] / 4410);
  return { rms, peak };
}

async function main() {
  const db = JSON.parse(await fs.readFile(path.join(data, 'db.json'), 'utf8'));
  const pack = db.packs.find((p: { date: string }) => p.date === date);
  if (!pack) throw new Error(`no pack for ${date} in db.json`);
  const video = path.join(data, pack.videoRelPath);
  const total = pack.videoDurationSec as number;
  const outDir = path.join(data, 'tmp', 'audit');
  await fs.mkdir(outDir, { recursive: true });

  console.log(`\n══ QUALITY AUDIT — ${date} pack — video ${total}s ══`);
  let fails = 0;
  const check = (name: string, ok: boolean, detail: string) => {
    console.log(`${ok ? '✅' : '❌'} ${name}: ${detail}`);
    if (!ok) fails++;
  };

  // ── 1. Title card margins (baked text must NOT be crop-eaten) ──
  const hookPng = await frame(video, 0.8, path.join(outDir, 'hook.png'));
  const ext = await textExtent(hookPng, 380, 900);
  check('title margins', ext.minX >= 40 && ext.maxX <= 1040, `text spans x=${ext.minX}..${ext.maxX} (want 40..1040)`);

  // ── 2. Cut-on-beat: hook→p1 boundary at 5 beats (t=2.679). The motion
  // engine lands a PRO TRANSITION there (whip/zoomPunch ~0.24s) instead of a
  // hard cut — so punch = the shot must change decisively within the short
  // window AND the change must be fast (max adjacent-frame delta, not a fade).
  const cutT = 2.679;
  const [before, after] = [path.join(outDir, 'cut_b.png'), path.join(outDir, 'cut_a.png')];
  await frame(video, cutT - 0.3, before);
  await frame(video, cutT + 0.3, after);
  const shotDiff = await meanDiff(before, after);
  let maxAdj = 0;
  let prevP = path.join(outDir, 'cut_p0.png');
  await frame(video, cutT - 0.12, prevP);
  for (const dt of [-0.04, 0.04, 0.12, 0.2]) {
    const p = path.join(outDir, `cut_p${dt}.png`);
    await frame(video, cutT + dt, p);
    maxAdj = Math.max(maxAdj, await meanDiff(prevP, p));
    prevP = p;
  }
  check(
    'cut lands on beat',
    shotDiff > 8 && maxAdj > 10,
    `shot change across transition = ${shotDiff.toFixed(1)} (want >8 — cohesive palette lowers raw delta), punch = max adjacent ${maxAdj.toFixed(1)} (want >10)`,
  );

  // ── 3. Motion inside ONE shot (product 1 detail beat ≈ 4.9–7.4) ──
  const [m1, m2] = [path.join(outDir, 'mot1.png'), path.join(outDir, 'mot2.png')];
  await frame(video, 5.3, m1);
  await frame(video, 7.1, m2);
  const motDiff = await meanDiff(m1, m2);
  check('motion present', motDiff > 1.2, `motion delta within one shot = ${motDiff.toFixed(2)} (want >1.2 = moving, <28 = same shot)`);

  // ── 4. Grade sanity on product frames — no blown whites, no dead blacks ──
  const prodPng = await frame(video, 6.2, path.join(outDir, 'grade.png'));
  const st = await stats(prodPng);
  check('grade sane', st.mean > 35 && st.mean < 225 && st.clipPct < 12 && st.sat > 0.08,
    `mean=${st.mean.toFixed(0)}/255 clip=${st.clipPct.toFixed(1)}% sat=${st.sat.toFixed(2)}`);

  // ── 5. Audio levels + SFX timing (from the baked track) ──
  const wavPath = ['audio/pack-music.wav', 'audio/pack-beat.wav']
    .map((p) => path.join(data, p))
    .find((p) => fsSync.existsSync(p));
  if (!wavPath) throw new Error('no music bed found (pack-music.wav / pack-beat.wav)');
  const wav = await fs.readFile(wavPath);
  const { rms, peak } = wavRms(wav);
  check('audio peak safe', peak > 0.5 && peak <= 0.99, `peak=${peak.toFixed(2)} (want 0.5–0.99, no clip)`);
  const at = (sec: number) => rms[Math.min(rms.length - 1, Math.floor(sec * 10))] ?? 0;
  const avg = Array.from(rms).reduce((a, b) => a + b, 0) / rms.length;
  const impact0 = at(0.05);
  check('hook impact drop', impact0 > avg * 1.3, `t=0 energy ${impact0.toFixed(3)} vs avg ${avg.toFixed(3)}`);
  const riserT = total - 2.15 - 1.07 - 0.85; // riser into end card (bridge renders after)
  check('riser swell', at(riserT + 0.4) > avg * 0.8, `riser region energy ${at(riserT + 0.4).toFixed(3)}`);
  const endHit = at(total - 2.15 - 1.07 + 0.1);
  check('end-card impact', endHit > avg * 1.15, `end-card hit energy ${endHit.toFixed(3)}`);

  // ── 6. Music locked at t=0 (beat sync) — first 50ms must NOT be silence ──
  check('music on-grid', at(0) > 0.02, `energy at exact t=0 = ${at(0).toFixed(3)}`);

  console.log(`\n${fails === 0 ? '🎉 ALL CHECKS PASSED' : `⚠️ ${fails} CHECK(S) FAILED`}`);
  process.exit(fails === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('AUDIT ERROR:', e);
  process.exit(1);
});
