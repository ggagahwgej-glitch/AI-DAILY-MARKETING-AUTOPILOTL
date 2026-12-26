/**
 * DEMO (2026-12-26): ek nayi pack-style video REAL production pipeline se
 * banata hai taaki owner dekh sake voice-picture sync future mein bhi
 * deterministic rahega. Sandbox mein neural voice model download blocked
 * hai, isliye voice track synthetic "speech-like" tones se banta hai
 * (har line ka alag pitch + word rhythm + saans pauses) — lekin baaki
 * sab kuch production code hai: detectVoicePauses → safeFallbackHandoffs
 * → safeSectionTimeline → buildPackBlueprint (0.24s lead-in) →
 * assembleVideo. Script TRUE line-starts track karta hai aur print karta
 * hai ki detected boundary aur actual cut kitne ms pehle/painche aaye.
 *
 * Run: npx tsx test/demo-sync-video.ts
 * Output: data/videos/demo-sync/final... mp4 (DATA_DIR relative)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA_DIR } from '../src/lib/store';
import { assembleVideo, resolveFfmpeg } from '../src/lib/video/assemble';
import { runFfmpeg } from '../src/lib/video/ffmpeg';
import { detectVoicePauses, safeFallbackHandoffs, safeSectionTimeline, type TaggedLine } from '../src/lib/video/sectionSync';
import { buildPackBlueprint } from '../src/lib/dailyPack';
import { SEED_WEBSITE } from '../src/lib/seed';
import type { Product } from '../src/lib/types';

const execFileP = promisify(execFile);
const SR = 22050;

const products = [
  { id: 'demo-p1', name: 'Glow Vitamin C Face Wash', description: 'Daily glow cleanser', highlights: ['Sirf 7 din mein visible glow'], price: { value: '₹349', currency: 'INR' }, rating: 4.6, images: [] },
  { id: 'demo-p2', name: 'Premium Cotton Oversized Shirt', description: 'Breathable summer shirt', highlights: ['Soft cotton, perfect fitting'], price: { value: '₹799', currency: 'INR' }, rating: 4.5, images: [] },
  { id: 'demo-p3', name: 'Casual Street Tee', description: 'Everyday street-style tee', highlights: ['Roz ke look ke liye best'], price: { value: '₹499', currency: 'INR' }, rating: 4.4, images: [] },
] as unknown as Product[];

const lines: TaggedLine[] = [
  { product: 0, line: 'Ruko! Ye teen cheezein aapki vibe puri badal dengi', beat: 'hook', direction: 'urgent', t: '' },
  { product: 0, line: 'Status wali feeling, bilkul budget me. Dekhte jao', beat: 'loop', direction: 'punchy', t: '' },
  { product: 1, line: 'Pehla product, khaas Vitamin C face wash suno', beat: 'tease', direction: 'punchy', t: '' },
  { product: 1, line: 'Isi se saat din me glow dikhta hai sabko', beat: 'proof', direction: 'confident', t: '' },
  { product: 2, line: 'Dusra product premium oversized shirt hai', beat: 'tease', direction: 'punchy', t: '' },
  { product: 2, line: 'Kapda soft hai, fitting ekdum perfect hai', beat: 'proof', direction: 'confident', t: '' },
  { product: 3, line: 'Teesra product casual street tee hai doston', beat: 'tease', direction: 'punchy', t: '' },
  { product: 3, line: 'Roz wale look ke liye sabse best choice hai', beat: 'proof', direction: 'confident', t: '' },
  { product: 6, line: 'Machiavelli se abhi grab karo aur order karo', beat: 'cta', direction: 'payoff', t: '' },
];

/** Har line ka alag base pitch — taaki kaan se bhi block change sunai de. */
const LINE_PITCH = [232, 244, 178, 192, 204, 214, 164, 174, 252];

function synthLine(line: string, f0Base: number): Float32Array {
  const words = line.trim().split(/\s+/).length;
  const dur = Math.max(1.7, Math.min(4.4, words * 0.46));
  const n = Math.round(dur * SR);
  const out = new Float32Array(n);
  let phase = 0;
  const wordDur = dur / words;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const frac = t / dur;
    // Pitch contour: shuru mein uncha, phir settle — natural prosody jaisa.
    const f0 = f0Base * (1 + 0.16 * Math.exp(-t * 2.2)) * (1 - 0.09 * frac) * (1 + 0.012 * Math.sin(2 * Math.PI * 4.3 * t));
    phase += (2 * Math.PI * f0) / SR;
    let s = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.24 * Math.sin(3 * phase) + 0.1 * Math.sin(4 * phase);
    // Syllable envelope: har word ke andar 2 bol-pulse + word-end halka gap.
    const wp = (t % wordDur) / wordDur;
    const syll = 0.35 + 0.65 * Math.abs(Math.sin(Math.PI * wp * 2));
    const wordGap = wp > 0.88 ? 0.25 : 1;
    const fade = Math.min(1, Math.min(t, dur - t) / 0.04);
    out[i] = (s / 1.84) * syll * wordGap * Math.max(0, fade) * 0.75;
  }
  return out;
}

function encodeWav(samples: Float32Array): Buffer {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buf;
}

async function main() {
  const demoDir = path.join(DATA_DIR, 'demo-sync');
  await fs.mkdir(demoDir, { recursive: true });

  // ── 1) Voice track (single take, production jaisa) ──
  const PAUSE = 0.55;
  const chunks: Float32Array[] = [];
  const trueStarts: number[] = [];
  let cursor = 0;
  lines.forEach((line, i) => {
    const seg = synthLine(line.line, LINE_PITCH[i] ?? 200);
    trueStarts.push(+cursor.toFixed(2));
    chunks.push(seg);
    cursor += seg.length / SR;
    if (i < lines.length - 1) {
      chunks.push(new Float32Array(Math.round(PAUSE * SR)));
      cursor += PAUSE;
    }
  });
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const merged = new Float32Array(total);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.length; }
  const wav = encodeWav(merged);
  const voiceAbs = path.join(demoDir, 'demo-voice.wav');
  await fs.writeFile(voiceAbs, wav);
  const duration = total / SR;
  console.log(`Voice: ${duration.toFixed(2)}s, ${lines.length} lines, pauses ${PAUSE}s`);

  // ── 2) REAL alignment: pauses detect → safe boundaries ──
  const pauses = await detectVoicePauses(wav);
  console.log(`Pauses detected: ${pauses.length}`);
  const local = safeFallbackHandoffs(lines, 3, duration, pauses);
  const blockFirstIdx = [2, 4, 6, 8]; // P1, P2, P3, CTA pehli lines
  const trueBoundaries = blockFirstIdx.map((i) => trueStarts[i]);
  console.log('\n── Boundary proof (detected vs TRUE spoken start) ──');
  local.boundaries.forEach((b, i) => {
    const err = (b - trueBoundaries[i]) * 1000;
    console.log(`  Block ${i + 1}: detected ${b.toFixed(2)}s | true ${trueBoundaries[i].toFixed(2)}s | error ${err >= 0 ? '+' : ''}${err.toFixed(0)}ms | method=${local.method}`);
  });

  // ── 3) Timeline + blueprint (production functions) ──
  const timing = safeSectionTimeline(lines, 3, duration, local.boundaries);
  const blueprint = buildPackBlueprint(products, 'Machiavelli', lines, timing);
  const starts: number[] = [];
  let acc = 0;
  for (const s of blueprint.scenes) { starts.push(acc); acc += s.durationSec; }
  console.log('\n── Cut proof (picture cut vs spoken word) ──');
  for (let pi = 1; pi <= 3; pi++) {
    const idx = blueprint.scenes.findIndex((s) => s.productId === `demo-p${pi}`);
    const lead = trueBoundaries[pi - 1] - starts[idx];
    console.log(`  P${pi}: cut @${starts[idx].toFixed(2)}s, word @${trueBoundaries[pi - 1].toFixed(2)}s → picture ${(lead * 1000).toFixed(0)}ms PEHLE settled`);
  }
  const endIdx = blueprint.scenes.findIndex((s, i) => i > 0 && s.titleCard && !blueprint.scenes[i - 1].titleCard && s.productId == null && starts[i] > trueBoundaries[2]);
  if (endIdx >= 0) console.log(`  CTA: cut @${starts[endIdx].toFixed(2)}s, word @${trueBoundaries[3].toFixed(2)}s → ${(1000 * (trueBoundaries[3] - starts[endIdx])).toFixed(0)}ms pehle`);
  console.log(`Scenes: ${blueprint.scenes.length}, total ${acc.toFixed(2)}s (voice ${duration.toFixed(2)}s)`);

  // ── 4) Product backdrop images (offline gradients) ──
  const ffmpeg = await resolveFfmpeg();
  // Bundled ffmpeg purana hai — `gradients` filter nahi hai. Solid color +
  // noise texture + vignette se backdrop banta hai (assemble upar text/zom lagata hai).
  const colors = ['0x274156', '0x3b2d5e', '0x522f3d'];
  const pngs: string[] = [];
  for (let i = 0; i < 3; i++) {
    const png = path.join(demoDir, `product-${i + 1}.png`);
    const r = await runFfmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${colors[i]}:s=1080x1350:r=1`, '-vf', 'noise=alls=16:allf=t,vignette=PI/5,format=yuv420p', '-frames:v', '1', png], 30000);
    if (r.code !== 0) throw new Error(`backdrop render failed: ${r.stderr.slice(-300)}`);
    pngs.push(png);
  }

  const sceneOverrides = blueprint.scenes.map((s) => {
    if (s.titleCard) return undefined;
    const n = Number((s.productId ?? '').replace('demo-p', ''));
    return { imageAbsPath: pngs[Math.max(0, Math.min(2, (n || 1) - 1))] };
  }) as never;

  // ── 5) REAL assemble ──
  console.log('\nAssemble shuru (1080x1920, Ken Burns path)…');
  const res = await assembleVideo(products[0], blueprint, SEED_WEBSITE, {
    outDir: 'demo-sync',
    finalName: 'final-deadbeef01.mp4',
    voiceoverRelPath: 'demo-sync/demo-voice.wav',
    subtitles: false,
    sourceMode: 'product',
    sceneOverrides,
    resolveProduct: (pid: string) => products.find((p) => p.id === pid),
    onProgress: (m: string) => console.log('  ', m),
  } as never);
  const outAbs = path.join(DATA_DIR, 'videos', 'demo-sync', 'final-deadbeef01.mp4');
  const st = await fs.stat(outAbs).catch(() => null);
  if (!st || st.size < 10000) throw new Error(`final video missing/small: ${JSON.stringify(res)?.slice(0, 200)}`);
  const probe = await execFileP(ffmpeg, ['-i', outAbs, '-f', 'null', '-']).catch((e) => ({ stdout: '', stderr: String(e?.stderr ?? e) } as never) as { stdout: string; stderr: string });
  const durLine = /Duration: (\d+:\d+:\d+\.\d+)/.exec((probe as { stderr: string }).stderr)?.[1];
  console.log(`\nDEMO READY: ${outAbs}`);
  console.log(`Size: ${(st.size / 1024 / 1024).toFixed(2)} MB | Duration: ${durLine ?? '?'} | ffmpeg: ${ffmpeg}`);
}

main().catch((e) => { console.error('DEMO FAILED:', e); process.exitCode = 1; });
