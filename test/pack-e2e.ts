/**
 * Local end-to-end: seed → ensureDailyPack(force) → verify outputs + frames.
 * Run: npx tsx test/pack-e2e.ts
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureDailyPack } from '../src/lib/dailyPack';
import { readDB, updateDB } from '../src/lib/store';
import { SEED_PRODUCTS, SEED_WEBSITE, SEED_WEBSITE_URL } from '../src/lib/seed';

async function main() {
  const t0 = Date.now();
  await updateDB((db) => {
    if (!db.products.length) {
      db.website = SEED_WEBSITE;
      db.website.url = SEED_WEBSITE_URL;
      db.products = SEED_PRODUCTS;
    }
    db.settings = db.settings ?? ({} as never);
  });

  const pack = await ensureDailyPack({ force: true });
  const ms = Date.now() - t0;
  console.log(`\n══ E2E ${(ms / 1000).toFixed(1)}s ══`);
  console.log('date:', pack.date, 'status:', pack.status);
  console.log('products:', pack.productIds.join(', '));
  console.log('video:', pack.videoRelPath, pack.videoDurationSec + 's');
  console.log('voice:', pack.voiceoverRelPath);
  console.log('pdf:', pack.pdfRelPath);
  console.log('posters:', pack.items.map((i) => i.posterRelPath).join(' | '));
  console.log('captions counts:', pack.items.map((i) => i.captionVariants.length).join(','));
  console.log('errors:', JSON.stringify(pack.errors));

  const data = path.join(process.cwd(), 'data');
  const sizes = async (rel: string | null) => {
    if (!rel) return '—';
    try {
      const st = await fs.stat(path.join(data, rel));
      return `${(st.size / 1024).toFixed(1)}KB`;
    } catch {
      return 'MISSING';
    }
  };
  console.log('sizes: video', await sizes(pack.videoRelPath), '| pdf', await sizes(pack.pdfRelPath));
  const beat = path.join(data, 'audio', 'pack-beat.wav');
  const mix = path.join(data, 'audio', 'pack-music.wav');
  try {
    const st = (await fs.stat(mix).catch(() => fs.stat(beat)));
    console.log('music:', st.size > 2000 ? 'ok ' + (st.size / 1024).toFixed(1) + 'KB' : 'MISSING');
  } catch {
    console.log('music: MISSING');
  }

  // ── Frames for visual review ──
  const videoAbs = pack.videoRelPath ? path.join(data, pack.videoRelPath) : null;
  if (videoAbs) {
    const installer = (await import('@ffmpeg-installer/ffmpeg')) as unknown as { path?: string; default?: { path?: string } };
    const ff = installer.path ?? installer.default?.path ?? 'ffmpeg';
    console.log('ffmpeg:', ff);
    const outDir = path.join(process.cwd(), 'data', 'tmp', 'e2e-frames');
    await fs.mkdir(outDir, { recursive: true });
    const dur = pack.videoDurationSec ?? 40;
    const stamps = [1, 4.2, 8, Math.round(dur * 0.55), dur - 2].map((x) => Math.max(0.2, x));
    for (const t of stamps) {
      const out = path.join(outDir, `t${String(t).replace('.', '_')}.png`);
      await new Promise<void>((res, rej) => {
        const p = spawn(ff, ['-ss', String(t), '-i', videoAbs, '-frames:v', '1', '-y', out], { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        p.stderr.on('data', (d) => (err += d.toString()));
        p.on('close', (c) => (c === 0 ? res() : rej(new Error(err.slice(-300)))));
      });
      console.log('frame @' + t + 's →', out);
    }
    // audio present?
    await new Promise<void>((res) => {
      const p = spawn(ff, ['-i', videoAbs, '-map', '0:a', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (d) => (err += d.toString()));
      p.on('close', () => {
        const m = err.match(/Audio:.*?(\d+) Hz/);
        console.log('audio track:', m ? `present (${m[1]}Hz)` : err.includes('Audio:') ? 'present' : 'NONE');
        res();
      });
    });
  }
  const db = await readDB();
  console.log('promotions today:', db.promotions.filter((r) => r.id.startsWith(`pack-${pack.date}`)).length);
}

main().catch((e) => {
  console.error('E2E FAILED:', e);
  process.exit(1);
});
