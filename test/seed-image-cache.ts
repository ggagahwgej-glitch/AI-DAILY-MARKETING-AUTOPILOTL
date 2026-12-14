/**
 * Sandbox has no egress to product CDNs — seed the image cache with local
 * stand-in product photos (same cachedImagePath hash names) for EVERY product
 * in the DB so any date-seeded selection renders real imagery in local audits.
 * Live Vercel fetches the real photos itself. Run: npx tsx test/seed-image-cache.ts
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const STANDINS = [
  'image-search/knee-support-brace-black-product-photo-1.jpg',
  'image-search/black-dial-chronograph-watch-men-product-1.png',
  'image-search/coffee-lip-scrub-jar-product-photo-1.jpg',
  'image-search/floral-printed-cotton-kurti-women-produc-1.jpg',
  'image-search/white-ceramic-coffee-mug-typography-prod-1.jpg',
];

async function main() {
  const db = JSON.parse(await fs.readFile(path.join(process.cwd(), 'data', 'db.json'), 'utf8'));
  const cacheDir = path.join(process.cwd(), 'data', 'cache');
  await fs.mkdir(cacheDir, { recursive: true });
  let n = 0;
  for (const p of db.products as Array<{ id: string; images?: string[] }>) {
    const imgs = (p.images ?? []).slice(0, 3);
    for (let k = 0; k < imgs.length; k++) {
      const hash = crypto.createHash('sha1').update(imgs[k]).digest('hex').slice(0, 12);
      const dest = path.join(cacheDir, `${hash}.img`);
      try {
        await fs.access(dest);
        continue; // already seeded
      } catch {
        /* seed it */
      }
      const src = STANDINS[(n + k) % STANDINS.length];
      await fs.copyFile(path.join(process.cwd(), src), dest);
      n++;
    }
  }
  console.log(`seeded ${n} cache entries for ${db.products.length} products`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
