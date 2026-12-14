/**
 * Motion-engine visual QA: renders representative frames of every scene kind
 * + mid-transition composites to PNGs in data/motion-preview/ for inspection.
 * Run: npx tsx test/motion-preview.ts
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { renderSceneFrame, compositeTransition, type MotionSceneSpec } from '../src/lib/video/motion/scenes';
import { loadSceneImages } from '../src/lib/video/motion/engine';
import { extractCutout } from '../src/lib/video/motion/cutout';
import { registerMotionFonts } from '../src/lib/video/motion/fonts';
import { W, H, accentFor, transitionFor } from '../src/lib/video/motion/stylePack';

const STANDINS = [
  'image-search/knee-support-brace-black-product-photo-1.jpg',
  'image-search/black-dial-chronograph-watch-men-product-1.png',
  'image-search/coffee-lip-scrub-jar-product-photo-1.jpg',
  'image-search/floral-printed-cotton-kurti-women-produc-1.jpg',
  'image-search/white-ceramic-coffee-mug-typography-prod-1.jpg',
];

async function main() {
  registerMotionFonts();
  const outDir = path.join(process.cwd(), 'data', 'motion-preview');
  await fs.mkdir(outDir, { recursive: true });

  const imgs = await loadSceneImages([path.join(process.cwd(), STANDINS[1]), path.join(process.cwd(), STANDINS[0])]);
  const cut1 = await extractCutout(path.join(process.cwd(), STANDINS[1]), path.join(process.cwd(), 'data', 'cutouts'));
  const cut2 = await extractCutout(path.join(process.cwd(), STANDINS[0]), path.join(process.cwd(), 'data', 'cutouts'));
  const cutImgs = await loadSceneImages([cut1, cut2]);
  const brand = 'Machiavelli';

  const hook: MotionSceneSpec = {
    kind: 'hook', durationSec: 2.68, title: "Today's 5 Finds",
    sub: '5 live picks · curated from verified 4★+ reviews',
    images: imgs, cutout: cutImgs[0], camera: 'crashZoom',
    accent: accentFor(0), brand, clock: 0,
  };
  const pA: MotionSceneSpec = {
    kind: 'productA', durationSec: 2.14,
    title: 'Fossil CH2600 Black Dial Watch',
    badge: '★ 4.6 • ₹6,122',
    images: imgs, cutout: cutImgs[0], camera: 'orbit',
    accent: accentFor(1), brand, clock: 2.68,
  };
  const pB: MotionSceneSpec = {
    kind: 'productB', durationSec: 2.68,
    title: 'Fossil CH2600 Black Dial Watch',
    badge: '★ 4.6 • ₹6,122',
    callouts: ['Chronograph movement', 'Stainless steel case', '2-year warranty'],
    images: imgs, cutout: cutImgs[0], camera: 'dollZoom',
    accent: accentFor(1), brand, clock: 4.82,
  };
  const end: MotionSceneSpec = {
    kind: 'endcard', durationSec: 2.14, title: 'Shop Now',
    sub: 'Machiavelli · 5 live picks · verified 4★+',
    badge: '★ 4+ · Curated picks',
    images: [], accent: accentFor(0), brand, clock: 27,
  };

  const specs: Array<[string, MotionSceneSpec, number]> = [
    ['hook-120', hook, 1.2],
    ['productA-120', pA, 1.2],
    ['productB-200', pB, 2.0],
    ['endcard-120', end, 1.2],
    ['hook-060', hook, 0.6], // mid-slam
    ['productB-050', pB, 0.5], // crash-zoom settling
  ];
  for (const [name, spec, t] of specs) {
    const c = createCanvas(W, H);
    renderSceneFrame(c.getContext('2d'), spec, t, Math.round(t * 25));
    await fs.writeFile(path.join(outDir, `${name}.png`), c.toBuffer('image/png'));
  }

  // Mid-transition composites
  const c = createCanvas(W, H);
  const pctx = createCanvas(W, H).getContext('2d');
  renderSceneFrame(pctx, hook, hook.durationSec, 999);
  const pv = pctx.canvas;
  const nctx = createCanvas(W, H).getContext('2d');
  renderSceneFrame(nctx, pA, 0.12, 3);
  const nv = nctx.canvas;
  for (const [name, kind] of [['trans-zoomPunch', 'zoomPunch'], ['trans-whip', 'whip'], ['trans-slideUp', 'slideUp'], ['trans-glitch', 'glitch']] as const) {
    compositeTransition(c.getContext('2d'), (x) => x.drawImage(pv, 0, 0), (x) => x.drawImage(nv, 0, 0), kind, 0.5);
    await fs.writeFile(path.join(outDir, `${name}.png`), c.toBuffer('image/png'));
  }
  console.log('wrote frames to', outDir);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
