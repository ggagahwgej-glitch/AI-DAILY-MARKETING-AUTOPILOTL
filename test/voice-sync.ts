/**
 * Voice-sync e2e: proves picture follows voice.
 *
 * Builds a 3-scene video whose voice lines have deliberately UNEVEN real
 * durations (1.2s tone / 2.8s tone / 0.9s tone + 1.5s CTA tone), assembles
 * through the REAL assembleVideo() path, then decodes the final audio and
 * asserts energy exists ONLY inside the planned speech windows (silence in
 * the tail-pad gaps — the old fixed-duration mix would blast voice over
 * the wrong pictures and leave dead air at the end).
 *
 * Run: npx tsx test/voice-sync.ts   (MOTION_ENGINE=0 default; set 1 to test
 * the canvas motion engine path instead)
 */
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

process.env.MOTION_ENGINE = process.env.MOTION_ENGINE ?? '0';

const ROOT = process.cwd();
const FF = path.join(ROOT, 'node_modules/@ffmpeg-installer/linux-x64/ffmpeg');
const WORK = path.join(ROOT, 'data', 'sync-test');

function ff(args: string[]): void {
  const r = spawnSync(FF, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')} failed\n${r.stderr.toString().slice(-500)}`);
}
function ffText(args: string[]): string {
  const r = spawnSync(FF, args, { encoding: 'utf8' });
  return `${r.stdout ?? ''}${r.stderr ?? ''}`;
}
function durationOf(file: string): number {
  const m = ffText(['-i', file]).match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!m) throw new Error(`no duration for ${file}`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}
/** RMS of the final mix in [t0,t1] seconds (8kHz mono decode, in-process). */
function rmsInWindow(wavMonoRaw: Buffer, sr: number, t0: number, t1: number): number {
  const a = Math.floor(t0 * sr);
  const b = Math.min(wavMonoRaw.length / 2, Math.floor(t1 * sr));
  let sum = 0;
  let n = 0;
  for (let i = a; i < b; i++) {
    const s = wavMonoRaw.readInt16LE(i * 2) / 32768;
    sum += s * s;
    n++;
  }
  return n ? Math.sqrt(sum / n) : 0;
}

async function main() {
  if (!existsSync(FF)) throw new Error(`ffmpeg not found at ${FF} (run npm ci first)`);
  await fs.mkdir(WORK, { recursive: true });

  // ── Fixtures: uneven "voice lines" (sine tones) + tall product images ──
  const lineSecs = [1.2, 2.8, 0.9];
  const endSecs = 1.5;
  const freqs = [440, 660, 880];
  const segPaths: string[] = [];
  for (let i = 0; i < 3; i++) {
    const p = path.join(WORK, `line${i}.mp3`);
    ff(['-y', '-f', 'lavfi', '-i', `sine=frequency=${freqs[i]}:sample_rate=44100`, '-t', String(lineSecs[i]), '-c:a', 'libmp3lame', '-b:a', '128k', p]);
    segPaths.push(p);
  }
  const endPath = path.join(WORK, 'line_end.mp3');
  ff(['-y', '-f', 'lavfi', '-i', 'sine=frequency=550:sample_rate=44100', '-t', String(endSecs), '-c:a', 'libmp3lame', '-b:a', '128k', endPath]);
  const imgPaths: string[] = [];
  for (let i = 0; i < 3; i++) {
    const p = path.join(WORK, `img${i}.png`);
    ff(['-y', '-f', 'lavfi', '-i', `color=c=0x2a${10 + i * 30}66:s=1350x2400`, '-frames:v', '1', p]);
    imgPaths.push(p);
  }

  const { assembleVideo, probeDurationSec } = await import('../src/lib/video/assemble');
  const { planVoiceSync, voiceLinesForBlueprint } = await import('../src/lib/video/voiceSync');
  const { buildBlueprint } = await import('../src/lib/video/blueprint');
  const { buildPackBlueprint } = await import('../src/lib/dailyPack');

  // ── Single-product blueprint: per-scene lines + endcard line ─────────────
  const bp1 = buildBlueprint(
    {
      id: 'bp1', name: 'Fossil Watch', url: 'https://example.com/p1', images: ['x.jpg'],
      price: { value: '999', currency: 'INR' }, highlights: ['Steel case.'], description: 'A watch.',
      category: 'Watches',
    } as never,
    { name: 'TestSite', url: 'https://example.com', ctaUrl: 'https://example.com' } as never,
    'reel',
    20,
  );
  const lines1 = voiceLinesForBlueprint(bp1);
  console.log('\nsingle-product lines:', lines1.map((l) => `#${l.sceneIndex} "${l.text.slice(0, 40)}"`).join(' | '));
  if (!lines1.some((l) => l.sceneIndex === bp1.scenes.length)) throw new Error('single blueprint: endcard line missing');
  if (!lines1[0]?.text.startsWith('Looking for')) throw new Error('single blueprint: hook line mismatch');
  if (!bp1.voiceoverScript.includes('Tap the link')) throw new Error('single blueprint: script missing CTA line');

  // ── Pack blueprint: every product speaks its own name on its own scene ──
  const fakeProducts = [1, 2, 3, 4, 5].map((n) => ({
    id: `prod${n}`,
    name: `Product Number ${n} Deluxe Edition`,
    url: `https://example.com/p${n}`,
    images: [],
    price: { value: `${n}99`, currency: 'INR' },
    highlights: [`Benefit ${n} is genuinely great.`],
    description: '',
    rating: '4.5',
    category: 'Test',
  })) as never[];
  const packBp = buildPackBlueprint(fakeProducts as never, 'TestSite');
  const packLines = voiceLinesForBlueprint(packBp);
  console.log(`pack lines: ${packLines.length} for ${packBp.scenes.length} scenes + endcard`);
  for (const l of packLines) console.log(`  scene#${l.sceneIndex}: ${l.text}`);
  if (packLines.length !== 12) throw new Error(`pack lines ${packLines.length} != 12 (hook + 5×2 + endcard)`);
  if (packLines[packLines.length - 1].sceneIndex !== packBp.scenes.length) throw new Error('pack: endcard line must target scenes.length');
  for (let n = 0; n < 5; n++) {
    const aScene = 1 + n * 2; // hook=0, then A/B per product
    const aLine = packLines.find((l) => l.sceneIndex === aScene);
    if (!aLine?.text.includes(`Product Number ${n + 1}`)) throw new Error(`pack: product ${n + 1} name line missing on its A scene`);
    const bLine = packLines.find((l) => l.sceneIndex === aScene + 1);
    if (!bLine?.text.includes(`Benefit ${n + 1}`)) throw new Error(`pack: product ${n + 1} benefit line missing on its B scene`);
  }
  console.log('PASS blueprint line mapping (single + 5-product pack)');

  // ── Planner unit expectations (pure) ─────────────────────────────────────
  const measured = [
    ...lineSecs.map((d, i) => ({ sceneIndex: i, durationSec: d })),
    { sceneIndex: 3, durationSec: endSecs },
  ];
  const plan = planVoiceSync({ fallbackDurations: [4, 4, 4], endCardFallbackSec: 3.22, segments: measured });
  console.log('plan scenes:', plan.scenes.map((s) => `${s.startSec.toFixed(2)}+${s.durationSec.toFixed(2)}`).join('  '), '| end:', plan.endCard.startSec.toFixed(2), '+', plan.endCard.durationSec.toFixed(2), '| total', plan.totalSec.toFixed(2));
  // Scene0: 0.20 lead + 1.2 + 0.35 tail = 1.75 -> snapped 1.76 (min voiced 2.0!) => 2.0
  // Scene1: 0.24 + 2.8 + 0.35 = 3.39 -> 3.40 ; Scene2: max(2.0, 0.24+0.9+0.35=1.49) = 2.0
  // End: max(2.4, 0.24+1.5+0.35=2.09) = 2.4
  const expectDur = [2.0, 3.4, 2.0];
  expectDur.forEach((d, i) => {
    if (Math.abs(plan.scenes[i].durationSec - d) > 0.001) throw new Error(`scene ${i} plan ${plan.scenes[i].durationSec} != ${d}`);
  });
  if (Math.abs(plan.totalSec - (2.0 + 3.4 + 2.0 + 2.4)) > 0.001) throw new Error(`total ${plan.totalSec} != 9.8`);

  // ── Real assembly with per-line segments ─────────────────────────────────
  const blueprint = {
    id: 'sync-test-bp',
    productId: 'p1',
    style: 'reel',
    totalDurationSec: 12,
    aspect: '9:16',
    resolution: '1080x1920',
    voiceoverScript: 'line one. line two. line three.',
    endCardVoiceText: 'tap the link',
    createdAt: new Date().toISOString(),
    scenes: [0, 1, 2].map((i) => ({
      id: i + 1,
      durationSec: 4, // FIXED fallback — must be overridden by voice timing
      visualDescription: `test scene ${i}`,
      cameraAngle: 'front',
      cameraMovement: 'slow push',
      lighting: 'studio',
      background: 'gradient',
      imagePrompt: 'test',
      videoPrompt: 'test',
      textOverlay: `Product ${i + 1}`,
      transition: 'cut',
      voiceText: `line ${i}`,
    })),
  } as never;
  const product = { id: 'p1', name: 'Test Product', images: [] } as never;
  const site = { name: 'TestSite', url: 'https://example.com', ctaUrl: 'https://example.com' } as never;

  // MP3 encoder padding shifts real durations slightly (1.2s tone measures
  // ~1.23s) — expectations must come from MEASURED durations, like prod.
  const realMeasured: Array<{ sceneIndex: number; durationSec: number }> = [];
  for (let i = 0; i < 3; i++) realMeasured.push({ sceneIndex: i, durationSec: (await probeDurationSec(segPaths[i]))! });
  realMeasured.push({ sceneIndex: 3, durationSec: (await probeDurationSec(endPath))! });
  const realPlan = planVoiceSync({ fallbackDurations: [4, 4, 4], endCardFallbackSec: 3.22, segments: realMeasured });
  console.log('measured lines:', realMeasured.map((m) => m.durationSec.toFixed(2)).join(', '), '-> total', realPlan.totalSec.toFixed(2));

  const res = await assembleVideo(product, blueprint, site, {
    outDir: 'sync-test-run',
    voiceSegments: [
      ...segPaths.map((absPath, i) => ({ absPath, sceneIndex: i })),
      { absPath: endPath, sceneIndex: 3 },
    ],
    sceneOverrides: imgPaths.map((p) => ({ imageAbsPath: p })),
  });
  console.log('\nassemble log:');
  for (const l of res.log) console.log('  ', l);
  if (res.voiceSyncMode !== 'per-line') throw new Error(`mode ${res.voiceSyncMode} != per-line`);
  realPlan.scenes.forEach((s, i) => {
    if (Math.abs(res.sceneDurationsSec[i] - s.durationSec) > 0.001) throw new Error(`rendered scene ${i} ${res.sceneDurationsSec[i]} != planned ${s.durationSec}`);
  });
  const finalDur = await probeDurationSec(res.videoPath);
  console.log(`final duration probe: ${finalDur}s (plan ${realPlan.totalSec}s)`);
  if (!finalDur || Math.abs(finalDur - realPlan.totalSec) > 0.5) throw new Error('final duration does not match voice-driven plan');

  // ── Audio placement: energy ONLY inside planned speech windows ──────────
  const rawPath = path.join(WORK, 'final-audio.raw');
  ff(['-y', '-i', res.videoPath, '-map', '0:a', '-ac', '1', '-ar', '8000', '-f', 's16le', rawPath]);
  const raw = await fs.readFile(rawPath);
  const SR = 8000;
  const check = (label: string, t0: number, t1: number, shouldHaveVoice: boolean) => {
    const rms = rmsInWindow(raw, SR, t0, t1);
    const ok = shouldHaveVoice ? rms > 0.05 : rms < 0.02;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label} [${t0.toFixed(2)}..${t1.toFixed(2)}] rms=${rms.toFixed(3)}${shouldHaveVoice ? ' (speech)' : ' (silence)'}`);
    if (!ok) throw new Error(`audio placement failed: ${label}`);
  };
  // Every planned speech window must carry its line; every inter-line gap
  // (tail pad + next transition offset) must be silent.
  for (const seg of realPlan.segments) {
    const t0 = seg.startSec + 0.18;
    const t1 = seg.startSec + seg.durationSec - 0.18;
    if (t1 > t0) check(`scene ${seg.sceneIndex + 1} line`, t0, t1, true);
  }
  for (let i = 0; i + 1 < realPlan.segments.length; i++) {
    const end = realPlan.segments[i].startSec + realPlan.segments[i].durationSec;
    const nextStart = realPlan.segments[i + 1].startSec;
    if (nextStart - end > 0.4) check(`gap after scene ${realPlan.segments[i].sceneIndex + 1}`, end + 0.15, nextStart - 0.15, false);
  }
  // Trailing tail pad silent (voice must NOT run past the plan)
  const last = realPlan.segments[realPlan.segments.length - 1];
  check('tail pad', last.startSec + last.durationSec + 0.12, realPlan.totalSec - 0.08, false);

  // ── Legacy single-file voice: rescaled fit (no truncation) ──────────────
  const singlePath = path.join(WORK, 'single.mp3');
  ff(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '6', '-c:a', 'libmp3lame', '-b:a', '128k', singlePath]);
  const relSingle = path.relative(path.join(ROOT, 'data', 'videos'), singlePath); // VIDEO_DIR-relative, like prod 'audio/…'
  const res2 = await assembleVideo(product, blueprint, site, {
    outDir: 'sync-test-run2',
    voiceoverRelPath: relSingle,
    sceneOverrides: imgPaths.map((p) => ({ imageAbsPath: p })),
  });
  console.log('\nlegacy single-file: mode', res2.voiceSyncMode, 'dur', res2.durationSec, 'scenes', res2.sceneDurationsSec.join(','));
  if (res2.voiceSyncMode !== 'rescaled') throw new Error(`legacy mode ${res2.voiceSyncMode} != rescaled`);
  // 6s voice + 0.2 lead + 0.35 tail = 6.55 target vs 15.22 fallback -> scale ~0.6 clamp
  // total must be in a sane band around the clamped rescale (not 15.2s fixed, not truncated)
  if (res2.durationSec < 5 || res2.durationSec > 11) throw new Error(`rescaled total ${res2.durationSec} out of band`);

  console.log('\nALL VOICE-SYNC CHECKS PASSED');
}

main().catch((e) => {
  console.error('\nVOICE-SYNC TEST FAILED:', e);
  process.exit(1);
});
