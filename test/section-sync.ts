import assert from 'node:assert/strict';
import { locateSpokenHandoffs, fallbackHandoffs, detectVoicePauses, sectionTimeline, safeFallbackHandoffs, safeSectionTimeline, type TaggedLine } from '../src/lib/video/sectionSync';
import { runFfmpeg } from '../src/lib/video/ffmpeg';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const lines: TaggedLine[] = [
  ...[0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 6].map((product, i) => ({
    product, line: `Spoken beat ${i} for product ${product}`, beat: 'proof', direction: '', t: '',
  })),
];
const voice = Buffer.from('approved voice bytes stay unchanged');
const original = Buffer.from(voice);
const mockFetch = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const body = JSON.parse(String(init?.body)) as { contents: { parts: { inlineData?: { data: string } }[] }[] };
  assert.deepEqual(Buffer.from(body.contents[0].parts[1].inlineData!.data, 'base64'), voice);
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"times":[4.2,13.5,21.8,29.4]}' }] } }] }), { status: 200 });
};

async function main() {
  const cuts = await locateSpokenHandoffs(voice, ['Face Wash', 'Shirt', 'Tee'], 34, ['test-key'], mockFetch as typeof fetch);
  assert.deepEqual(cuts, [4.2, 13.5, 21.8, 29.4]);
  const timeline = sectionTimeline(lines, 3, 34, cuts);
  assert.equal(timeline.length, 15, 'every script line receives a real section window');
  assert.equal(timeline[2].start, 4.2, 'intro ends exactly when product 1 starts speaking');
  assert.equal(timeline[6].start, 13.5, 'product 2 must wait until narrator begins it');
  assert.equal(timeline[10].start, 21.8, 'product 3 must wait until narrator begins it');
  assert.equal(timeline[14].start, 29.4, 'CTA/outro must wait until product 3 narration finishes');
  assert.equal(timeline[14].end, 34);
  assert.deepEqual(voice, original, 'approved voice must not be changed');
  assert.throws(() => sectionTimeline(lines, 3, 34, [4.2, 21.8, 13.5, 29.4]), /ordered/);
  assert.throws(() => sectionTimeline(lines.slice(2), 3, 34, cuts), /ordered intro/);
  const local = fallbackHandoffs(lines, 3, 34, cuts.map((end) => ({ start: end - 0.2, end })));
  assert.equal(local.method, 'local-acoustic');
  assert.deepEqual(local.boundaries, cuts);
  assert.equal(sectionTimeline(lines, 3, 34, local.boundaries)[10].start, 21.8);
  const offline = fallbackHandoffs(lines, 3, 34, []);
  assert.equal(offline.method, 'script-estimate');
  const five: TaggedLine[] = [0, 1, 2, 3, 4, 5, 6].map((product) => ({ product, line: `Hindi product ${product} ki baat`, t: '', beat: 'setup', direction: 'steady' }));
  const fiveCuts = fallbackHandoffs(five, 5, 32, []);
  assert.equal(fiveCuts.boundaries.length, 6);
  assert.equal(sectionTimeline(five, 5, 32, fiveCuts.boundaries).length, 7);
  assert.throws(() => fallbackHandoffs(five.slice(1), 5, 32, []), /unordered/);
  assert.equal(offline.boundaries.length, 4);
  assert.ok(offline.boundaries.every((v, i) => i === 0 || v > offline.boundaries[i - 1]));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-test-'));
  try {
    const raw = path.join(dir, 'voice.pcm');
    const mp3 = path.join(dir, 'voice.mp3');
    const rate = 16000;
    const pcm = Buffer.alloc(rate * 5 * 2);
    for (let i = 0; i < rate * 5; i++) {
      if (i >= rate * 2 && i < rate * 2.3) continue; // a human breath
      pcm.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * i * 330 / rate)), i * 2);
    }
    await fs.writeFile(raw, pcm);
    const encoded = await runFfmpeg(['-y', '-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', raw, '-c:a', 'libmp3lame', mp3]);
    assert.equal(encoded.code, 0, encoded.stderr.slice(-400));
    const pauses = await detectVoicePauses(await fs.readFile(mp3));
    assert.ok(pauses.some((p) => p.end > 2.2 && p.end < 2.4), JSON.stringify(pauses));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
  // ── NEVER-THROW safe fallbacks (2026-12-26 pack-deadlock fix) ──
  // Disordered/missing script tags that make the strict aligner throw must
  // degrade to ordered estimates, never fail the pack.
  const disordered: TaggedLine[] = [
    { product: 1, line: 'Product one spoken first by a mis-tagged script', t: '', beat: 'proof', direction: '' },
    { product: 0, line: 'Late intro line', t: '', beat: 'hook', direction: '' },
    { product: 2, line: 'Product two line yahan hai', t: '', beat: 'proof', direction: '' },
    { product: 6, line: 'Closing CTA line yahan', t: '', beat: 'cta', direction: '' },
  ];
  const safe = safeFallbackHandoffs(disordered, 3, 30, []);
  assert.equal(safe.boundaries.length, 4, 'safe fallback always yields N+1 boundaries');
  assert.ok(safe.boundaries.every((v, i) => v > 0 && v < 30 && (i === 0 || v > safe.boundaries[i - 1])), JSON.stringify(safe.boundaries));
  const safeTimeline = safeSectionTimeline(lines, 3, 34, [4.2, 21.8, 13.5, 29.4]); // unordered → degrades
  assert.equal(safeTimeline.length, lines.length, 'safeSectionTimeline never throws');
  const goodTimeline = safeSectionTimeline(lines, 3, 34, cuts);
  assert.equal(goodTimeline[2].start, 4.2, 'valid boundaries still take the strict path');
  // 404 on every model (screenshot-3 failure) → locate rejects fast with the
  // HTTP evidence instead of hanging or returning garbage.
  const notFoundFetch = async () => new Response('not found', { status: 404 });
  await assert.rejects(
    locateSpokenHandoffs(voice, ['Face Wash', 'Shirt', 'Tee'], 34, ['test-key'], notFoundFetch as typeof fetch),
    /HTTP 404/,
  );
  // Hallucinated boundaries far from the local estimate are rejected.
  const farFetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"times":[1,2,3,4]}' }] } }] }), { status: 200 });
  await assert.rejects(
    locateSpokenHandoffs(voice, ['Face Wash', 'Shirt', 'Tee'], 34, ['test-key'], farFetch as typeof fetch, [8, 16, 24, 30]),
    /align product handoffs/,
  );
  console.log('Audio handoffs: AI, local breath detection, and offline fallback tested');
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
