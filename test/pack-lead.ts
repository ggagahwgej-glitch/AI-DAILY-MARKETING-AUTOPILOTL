/**
 * Blueprint transition lead-in check (picture slow-in fix, 2026-12-26):
 * every product/group cut must START 0.24s BEFORE the spoken boundary so
 * the picture is settled exactly when the word lands.
 * Run: npx tsx test/pack-lead.ts
 */
import assert from 'node:assert/strict';
import { buildPackBlueprint } from '../src/lib/dailyPack';
import { safeSectionTimeline, type TaggedLine } from '../src/lib/video/sectionSync';
import type { Product } from '../src/lib/types';

const products = [1, 2, 3].map((i) => ({
  id: `p${i}`,
  name: `Product Number ${i}`,
  description: `Description for product ${i} with plenty of words`,
  highlights: [`Highlight ${i}`],
  price: { value: `₹${i}99`, currency: 'INR' },
  rating: 4.5,
})) as unknown as Product[];

const segments: TaggedLine[] = [
  { product: 0, line: 'Ruko! Ye teen cheezein vibe badal dengi', beat: 'hook', direction: '', t: '' },
  { product: 0, line: 'Status wali feeling budget me', beat: 'loop', direction: '', t: '' },
  { product: 1, line: 'Pehla product hai khaas face wash', beat: 'tease', direction: '', t: '' },
  { product: 1, line: 'Iska result sirf saat din me dikhta hai', beat: 'proof', direction: '', t: '' },
  { product: 2, line: 'Dusra product premium shirt hai', beat: 'tease', direction: '', t: '' },
  { product: 2, line: 'Kapda soft hai aur fitting perfect hai', beat: 'proof', direction: '', t: '' },
  { product: 3, line: 'Teesra product casual tee hai doston', beat: 'tease', direction: '', t: '' },
  { product: 3, line: 'Roz ke look ke liye best choice hai', beat: 'proof', direction: '', t: '' },
  { product: 6, line: 'Machiavelli se abhi grab karo order karo', beat: 'cta', direction: '', t: '' },
];

const D = 40;
const boundaries = [5, 14, 23, 32]; // P1@5s, P2@14s, P3@23s, CTA@32s (spoken)
const timing = safeSectionTimeline(segments, 3, D, boundaries);
const bp = buildPackBlueprint(products, 'Machiavelli', segments, timing);

// Cumulative scene starts.
const starts: number[] = [];
let acc = 0;
for (const s of bp.scenes) { starts.push(acc); acc += s.durationSec; }

// First scene of each product must begin 0.24s before its spoken boundary.
for (let pi = 1; pi <= 3; pi++) {
  const idx = bp.scenes.findIndex((s) => s.productId === `p${pi}`);
  assert.ok(idx >= 0, `product ${pi} got a scene`);
  const spoken = boundaries[pi - 1];
  const delta = spoken - starts[idx];
  assert.ok(delta > 0.14 && delta < 0.34, `P${pi} cut lead ${delta.toFixed(2)}s (want ~0.24 before ${spoken}s, cut at ${starts[idx].toFixed(2)}s)`);
}

// Sub-scene cut inside a long product window also leads its line start.
const p1Scenes = bp.scenes.map((s, i) => ({ s, start: starts[i] })).filter((x) => x.s.productId === 'p1');
if (p1Scenes.length > 1) {
  const line2Start = timing[3].start;
  const lead = line2Start - p1Scenes[1].start;
  assert.ok(lead > 0.1 && lead < 0.4, `sub-cut lead ${lead.toFixed(2)}s before line2 @${line2Start.toFixed(2)}s`);
}

console.log(`Pack lead-in OK: ${bp.scenes.length} scenes, ${acc.toFixed(2)}s total (voice ${D}s)`);
console.log('scenes:', bp.scenes.map((s, i) => `${starts[i].toFixed(1)}s[${s.productId ?? (s.titleCard ? 'card' : '?')}]`).join(' '));
