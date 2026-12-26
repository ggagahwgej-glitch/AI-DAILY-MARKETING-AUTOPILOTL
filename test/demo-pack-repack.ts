/**
 * DEMO (2026-12-26): "website ko bolo aaj ka daily video change kar de —
 * kisi aur product ka video banaye." Ye script exactly wahi karta hai jo
 * owner website se karwana chahta hai: aaj ke pack ke products CHANGE
 * karke (catalog se dusre 3 products), unka naya pack video REAL pipeline
 * se banata hai (pause-detect → boundaries → blueprint lead-in →
 * assembleVideo) aur DB mein aaj ke pack ke roop mein save karta hai —
 * taaki /pack page par naya video dikhe.
 *
 * Sandbox limit (imandari): yahan neural voice model download blocked hai
 * (Piper .onnx missing, network restricted), isliye voice track demo-sync
 * wala tone-pattern hai. Production (Vercel+Supabase+keys) par same flow
 * real MIA voice se chalega. Timing/sync logic 100% production code hai.
 *
 * Run: npx tsx test/demo-pack-repack.ts
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, readDB, updateDB, todayStr, hashId } from '../src/lib/store';
import { assembleVideo, resolveFfmpeg } from '../src/lib/video/assemble';
import { runFfmpeg } from '../src/lib/video/ffmpeg';
import { detectVoicePauses, safeFallbackHandoffs, safeSectionTimeline, type TaggedLine } from '../src/lib/video/sectionSync';
import { buildPackBlueprint, AUDIO_SIG, VIDEO_SYNC_SIG } from '../src/lib/dailyPack';
import { mixCheck } from '../src/lib/video/scriptSync';
import type { DailyPack, Product } from '../src/lib/types';

const SR = 22050;
const PICK_IDS = ['mch-ageasy-massage-gun', 'mch-ageasy-bp-monitor', 'mch-muscleblaze-biozyme-whey'];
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
    const f0 = f0Base * (1 + 0.16 * Math.exp(-t * 2.2)) * (1 - 0.09 * frac) * (1 + 0.012 * Math.sin(2 * Math.PI * 4.3 * t));
    phase += (2 * Math.PI * f0) / SR;
    const s = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.24 * Math.sin(3 * phase) + 0.1 * Math.sin(4 * phase);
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

const shortName = (p: Product) => p.name.split(/\s+/).slice(0, 3).join(' ');

async function main() {
  const date = todayStr();
  const db0 = await readDB();
  const picked = PICK_IDS.map((id) => db0.products.find((p) => p.id === id)).filter(Boolean) as Product[];
  const products = (picked.length === 3 ? picked : db0.products.slice(0, 3));
  if (products.length < 3) throw new Error('Catalog mein kam se kam 3 products chahiye demo ke liye');
  const siteName = db0.website?.name || 'Machiavelli';
  console.log('Naye products (aaj ka pack CHANGE):');
  products.forEach((p, i) => console.log(`  ${i + 1}. ${p.id} | ${p.name}`));
  console.log('storeEvents:', (db0.storeEvents ?? []).length, '| promotions:', (db0.promotions ?? []).length);

  const lines: TaggedLine[] = [
    { product: 0, line: 'Ruko! Ye teen cheezein aaj aapko khush kar dengi', beat: 'hook', direction: 'urgent', t: '' },
    { product: 0, line: 'Status wali feeling, bilkul sahi price me. Dekhte jao', beat: 'loop', direction: 'punchy', t: '' },
  ];
  products.forEach((p, i) => {
    lines.push({ product: i + 1, line: `Pehla dusra teesra product, ${shortName(p)} suno dhyaan se`.replace('Pehla dusra teesra', ['Pehla', 'Dusra', 'Teesra'][i] ?? 'Product'), beat: 'tease', direction: 'punchy', t: '' });
    const hl = (p.highlights?.[0] ?? 'Iska result sabko turant dikhta hai').split(/\s+/).slice(0, 9).join(' ');
    lines.push({ product: i + 1, line: hl || 'Iska result sabko turant dikhta hai', beat: 'proof', direction: 'confident', t: '' });
  });
  lines.push({ product: 6, line: `${siteName} se abhi grab karo aur order karo`, beat: 'cta', direction: 'payoff', t: '' });

  // Voice (single take)
  const PAUSE = 0.55;
  const chunks: Float32Array[] = [];
  const trueStarts: number[] = [];
  let cursor = 0;
  lines.forEach((line, i) => {
    const seg = synthLine(line.line, LINE_PITCH[i] ?? 200);
    trueStarts.push(+cursor.toFixed(2));
    chunks.push(seg);
    cursor += seg.length / SR;
    if (i < lines.length - 1) { chunks.push(new Float32Array(Math.round(PAUSE * SR))); cursor += PAUSE; }
  });
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const merged = new Float32Array(total);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.length; }
  const wav = encodeWav(merged);
  const voiceFile = `pack-${date}-demo-voice.wav`;
  await fs.mkdir(path.join(DATA_DIR, 'audio'), { recursive: true });
  await fs.writeFile(path.join(DATA_DIR, 'audio', voiceFile), wav);
  const voiceRel = path.join('audio', voiceFile).split(path.sep).join('/');
  const duration = total / SR;
  console.log(`Voice: ${duration.toFixed(2)}s -> ${voiceRel}`);

  // Real alignment
  const pauses = await detectVoicePauses(wav);
  const local = safeFallbackHandoffs(lines, 3, duration, pauses);
  const trueBoundaries = [2, 4, 6, 8].map((i) => trueStarts[i]);
  local.boundaries.forEach((b, i) => console.log(`  Block ${i + 1}: detected ${b.toFixed(2)}s true ${trueBoundaries[i].toFixed(2)}s err ${Math.round((b - trueBoundaries[i]) * 1000)}ms (${local.method})`));
  const timing = safeSectionTimeline(lines, 3, duration, local.boundaries);
  const blueprint = buildPackBlueprint(products, siteName, lines, timing);

  // Backdrop PNGs (offline)
  await resolveFfmpeg();
  const colors = ['0x3d2c8d', '0x0f5e63', '0x7a2e1d'];
  const pngs: string[] = [];
  for (let i = 0; i < 3; i++) {
    const png = path.join(DATA_DIR, 'demo-repack', `product-${i + 1}.png`);
    await fs.mkdir(path.dirname(png), { recursive: true });
    const r = await runFfmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${colors[i]}:s=1080x1350:r=1`, '-vf', 'noise=alls=16:allf=t,vignette=PI/5,format=yuv420p', '-frames:v', '1', png], 30000);
    if (r.code !== 0) throw new Error(`backdrop failed: ${r.stderr.slice(-250)}`);
    pngs.push(png);
  }
  const byId = new Map(products.map((p) => [p.id, p]));
  const sceneOverrides = blueprint.scenes.map((s) => {
    if (s.titleCard) return undefined;
    const idx = products.findIndex((p) => p.id === s.productId);
    return { imageAbsPath: pngs[Math.max(0, idx)] };
  }) as never;

  const finalName = `final-${hashId(`${VIDEO_SYNC_SIG}|${voiceRel}|${products.map((p) => p.id).join('|')}|${local.boundaries.join('|')}`).slice(0, 12)}.mp4`;
  console.log('Assemble shuru…');
  const res = await assembleVideo(products[0], blueprint, db0.website, {
    outDir: `pack-${date}`,
    finalName,
    voiceoverRelPath: voiceRel,
    subtitles: db0.settings?.video?.subtitles ?? false,
    sourceMode: 'product',
    sceneOverrides,
    resolveProduct: (pid: string) => byId.get(pid),
    onProgress: (m: string) => console.log('  ', m),
  } as never);
  const mix = await mixCheck(path.join(DATA_DIR, ...res.relPath.split('/'))).catch(() => null);
  console.log(`Video: ${res.relPath} (${res.durationSec}s) mix=${JSON.stringify(mix)}`);

  const now = new Date().toISOString();
  const rec: DailyPack = {
    date,
    status: 'ready',
    productIds: products.map((p) => p.id),
    items: products.map((p) => ({ productId: p.id, productName: p.name, productUrl: p.url, posterRelPath: null, captionVariants: [] })),
    videoRelPath: res.relPath,
    voiceoverRelPath: voiceRel,
    pdfRelPath: null,
    videoDurationSec: res.durationSec,
    createdAt: now,
    readyAt: now,
    errors: [],
    progress: null,
    audioSig: AUDIO_SIG,
    videoSyncSig: VIDEO_SYNC_SIG,
    voiceDurSec: +duration.toFixed(2),
    scriptTimeline: timing,
    mixCheck: mix ?? undefined,
    sectionAlignment: { voiceRelPath: voiceRel, productIds: products.map((p) => p.id), durationSec: +duration.toFixed(2), boundaries: local.boundaries, method: local.method },
    hookScript: { full: lines.map((l) => l.line).join(' '), segments: lines.map((l) => ({ t: l.t ?? '', line: l.line, beat: l.beat ?? '', direction: l.direction ?? '' })), donts: [], language: 'hi', source: 'template' },
  } as DailyPack;
  await updateDB((db) => {
    const idx = db.packs.findIndex((p) => p.date === date);
    if (idx >= 0) db.packs[idx] = rec; else db.packs.unshift(rec);
  });
  console.log(`\nPACK UPDATED: aaj (${date}) ke products change ho gaye -> ${products.map((p) => p.id).join(', ')}`);
  console.log(`Video path: ${res.relPath} | pack status ready lekar /pack page par dikhega`);
}

main().catch((e) => { console.error('REPACK FAILED:', e); process.exitCode = 1; });
