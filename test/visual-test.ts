/** Quick visual test: overlay layout + color grade on a REAL photo. */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assembleVideo } from '../src/lib/video/assemble';
import { SEED_WEBSITE } from '../src/lib/seed';

async function main() {
  const img = path.join(process.cwd(), 'image-search', 'knee-support-brace-product-photo-white-b-1.jpg');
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
