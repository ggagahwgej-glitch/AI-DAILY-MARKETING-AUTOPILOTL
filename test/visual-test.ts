/** Quick visual test: overlay layout + color grade on a local image fixture. */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { assembleVideo } from '../src/lib/video/assemble';
import { SEED_WEBSITE } from '../src/lib/seed';

async function main() {
  // Keep this manual visual test hermetic: the old ignored image-search
  // fixture was not present in a fresh checkout and silently produced a blank
  // card. Generate a non-empty local image instead of depending on downloads.
  const img = path.join(process.cwd(), 'data', 'tmp', 'visual-test-product.png');
  await fs.mkdir(path.dirname(img), { recursive: true });
  const fixture = createCanvas(900, 1200);
  const fctx = fixture.getContext('2d');
  const bg = fctx.createLinearGradient(0, 0, 900, 1200);
  bg.addColorStop(0, '#d9e5ef');
  bg.addColorStop(1, '#f7f7f7');
  fctx.fillStyle = bg;
  fctx.fillRect(0, 0, 900, 1200);
  fctx.fillStyle = '#17202a';
  fctx.fillRect(250, 250, 400, 700);
  fctx.fillStyle = '#ffffff';
  fctx.font = '700 64px sans-serif';
  fctx.textAlign = 'center';
  fctx.fillText('AGEasy', 450, 360);
  fctx.font = '500 34px sans-serif';
  fctx.fillText('LOCAL VISUAL TEST', 450, 850);
  await fs.writeFile(img, fixture.toBuffer('image/png'));
  const product = {
    id: 'visual-test',
    name: 'AGEasy Wrap-Cross Knee Support',
    price: { value: '₹399', currency: 'INR' },
    images: [],
    highlights: ['Metal side stabilizers for firm support'],
    description: 'test',
  } as never;
  const blueprint = {
    id: 'vt',
    productId: 'visual-test',
    style: 'reel',
    totalDurationSec: 8,
    aspect: '9:16',
    resolution: '1080x1920',
    voiceoverScript: '',
    createdAt: new Date().toISOString(),
    scenes: [
      { id: 0, durationSec: 4, visualDescription: 'a', cameraAngle: '', cameraMovement: '', lighting: '', background: '', imagePrompt: '', videoPrompt: '', textOverlay: 'AGEasy Wrap-Cross Knee Support', transition: 'fade', priceText: '₹399', highlightText: 'Metal side stabilizers for firm support' },
      { id: 1, durationSec: 4, visualDescription: 'b', cameraAngle: '', cameraMovement: '', lighting: '', background: '', imagePrompt: '', videoPrompt: '', textOverlay: 'AGEasy Wrap-Cross Knee Support', transition: 'cut', highlightText: 'Ships across India' },
      { id: 2, durationSec: 4, visualDescription: 'c', cameraAngle: '', cameraMovement: '', lighting: '', background: '', imagePrompt: '', videoPrompt: '', textOverlay: 'AGEasy Wrap-Cross Knee Support', transition: 'cut' },
      { id: 3, durationSec: 4, visualDescription: 'd', cameraAngle: '', cameraMovement: '', lighting: '', background: '', imagePrompt: '', videoPrompt: '', textOverlay: 'AGEasy Wrap-Cross Knee Support', transition: 'cut', priceText: '₹399' },
      { id: 4, durationSec: 4, visualDescription: 'e', cameraAngle: '', cameraMovement: '', lighting: '', background: '', imagePrompt: '', videoPrompt: '', textOverlay: 'AGEasy Wrap-Cross Knee Support', transition: 'cut', highlightText: 'Everyday comfort' },
    ],
  } as never;
  const res = await assembleVideo(product as never, blueprint as never, SEED_WEBSITE, {
    outDir: 'visual-test',
    sourceMode: 'product',
    sceneOverrides: [{ imageAbsPath: img }, { imageAbsPath: img }, { imageAbsPath: img }, { imageAbsPath: img }, { imageAbsPath: img }],
    onProgress: (m: string) => console.log(m),
  });
  console.log('video:', res.relPath, res.durationSec + 's');

  const installer = (await import('@ffmpeg-installer/ffmpeg')) as unknown as { path?: string };
  const ff = installer.path ?? 'ffmpeg';
  const outDir = path.join(process.cwd(), 'data', 'tmp', 'visual-frames');
  await fs.mkdir(outDir, { recursive: true });
  for (const t of [1.5, 5, 11]) {
    const out = path.join(outDir, `v${String(t).replace('.', '_')}.png`);
    await new Promise<void>((res2, rej) => {
      const p = spawn(ff, ['-ss', String(t), '-i', path.join(process.cwd(), 'data', res.relPath), '-frames:v', '1', '-y', out], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (d) => (err += d.toString()));
      p.on('close', (c) => (c === 0 ? res2() : rej(new Error(err.slice(-300)))));
    });
    console.log('frame @' + t + 's →', out);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
