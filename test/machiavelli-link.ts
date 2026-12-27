import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Database, Product } from '../src/lib/types';

async function main() {
  const originalCwd = process.cwd();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'machiavelli-link-test-'));
  process.chdir(tmpDir);

  const originalFetch = globalThis.fetch;
  const seenUrls: string[] = [];

  try {
    // Dynamic imports after chdir so DATA_DIR points to isolated tmpDir.
    const storeSync = await import(path.join(originalCwd, 'src/lib/providers/storeSync.ts'));
    const monitor = await import(path.join(originalCwd, 'src/lib/monitor.ts'));
    const store = await import(path.join(originalCwd, 'src/lib/store.ts'));

    // 1. Endpoint resolution
    const epDefault = storeSync.resolveStoreEndpoint('https://machiavelli-in.vercel.app/');
    assert.equal(epDefault.apiUrl, 'https://machiavelli-in.vercel.app/api/products');
    assert.equal(epDefault.storeOrigin, 'https://machiavelli-in.vercel.app');

    const epCustom = storeSync.resolveStoreEndpoint('https://shop.example.com/catalog');
    assert.equal(epCustom.apiUrl, 'https://shop.example.com/api/products');
    assert.equal(epCustom.storeOrigin, 'https://shop.example.com');

    // 2. Timestamp parsing (never invents)
    assert.equal(storeSync.parseStoreTimestamp(''), null);
    assert.equal(storeSync.parseStoreTimestamp('not-a-date'), null);
    assert.equal(storeSync.parseStoreTimestamp('2026-12-27'), '2026-12-27T00:00:00.000Z');

    // Helper to mock Machiavelli /api/products response
    let mockPayload: Record<string, unknown> = {};
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      seenUrls.push(url);
      return new Response(JSON.stringify(mockPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    // 3. New product arrives on live google-sheets feed
    mockPayload = {
      source: 'google-sheets',
      lastUpdated: '2026-12-27T05:00:00.000Z',
      totalActive: 2,
      totalInactive: 1,
      products: [
        {
          id: 'NEW-101',
          name: 'Aura Smart Lamp',
          price: '₹1,299',
          numericPrice: 1299,
          rating: '4.7',
          category: 'Home & Living',
          details: 'Warm ambient desk lamp',
          images: ['/products/101/lamp.webp'],
          link: 'https://machiavelli-in.vercel.app/buy/aura-lamp',
          store: 'Aura',
          active: true,
          updated_at: '2026-12-27',
        },
        {
          id: 'NEW-102',
          name: 'Zen Steel Flask',
          price: '₹799',
          numericPrice: 799,
          rating: '4.5',
          category: 'Wellness & Recovery',
          details: 'Insulated steel bottle',
          images: ['https://cdn.example.com/flask.jpg'],
          link: 'https://machiavelli-in.vercel.app/buy/zen-flask',
          store: 'Zen',
          active: true,
          updated_at: '2026-12-26',
        },
      ],
    };

    const first = await monitor.runStoreMonitor(true, { via: 'webhook' });
    assert.ok(seenUrls[0]?.includes('refresh=1'), 'forced monitor check must pass ?refresh=1');
    assert.equal(first.monitor.lastStatus, 'ok');
    assert.equal(first.monitor.feedSource, 'google-sheets');
    assert.equal(first.monitor.added, 2);
    assert.ok(first.monitor.lastWebhookAt, 'webhook timestamp must be recorded');
    assert.equal(first.newProductsQueue.length, 2);
    // Newest listedAt (2026-12-27) must be first in queue!
    assert.equal(first.newProductsQueue[0].storeId, 'NEW-101');
    assert.equal(first.newProductsQueue[0].listedAt, '2026-12-27T00:00:00.000Z');
    assert.equal(
      first.newProductsQueue[0].productPageUrl,
      'https://machiavelli-in.vercel.app/product/NEW-101',
    );
    assert.equal(first.newProductsQueue[1].storeId, 'NEW-102');

    // Relative image URL must be normalized to Machiavelli origin
    const dbAfterFirst = await store.readDB();
    const lamp = dbAfterFirst.products.find((p: Product) => p.storeId === 'NEW-101');
    assert.ok(lamp, 'Aura Smart Lamp must be in DB');
    assert.equal(lamp!.images[0], 'https://machiavelli-in.vercel.app/products/101/lamp.webp');
    assert.equal(monitor.isProductFreshNew(lamp!), true);

    // 4. Fallback-cache safety: MUST NOT delist real products or invent fake added events!
    mockPayload = {
      source: 'fallback-cache',
      lastUpdated: '2026-12-27T05:01:00.000Z',
      totalActive: 1,
      totalInactive: 0,
      error: 'Google Sheets timeout',
      products: [
        {
          id: 'SAMPLE-1',
          name: 'Fallback Sample Item',
          price: '₹999',
          images: ['/placeholder-product.svg'],
          link: 'https://machiavelli-in.vercel.app/sample',
          active: true,
        },
      ],
    };
    const fb = await monitor.runStoreMonitor(true, { via: 'poll' });
    assert.equal(fb.monitor.lastStatus, 'fallback');
    assert.equal(fb.monitor.added, 0, 'fallback-cache must never emit added products');
    assert.equal(fb.monitor.delisted, 0, 'fallback-cache must never delist real products');
    const dbAfterFb = await store.readDB();
    assert.equal(dbAfterFb.products.find((p: Product) => p.storeId === 'NEW-101')?.delistedAt ?? null, null);

    // 5. Rename matched by storeId updates name in place (no duplicate, no delist)
    mockPayload = {
      source: 'google-sheets',
      lastUpdated: '2026-12-27T05:02:00.000Z',
      totalActive: 1,
      totalInactive: 0,
      products: [
        {
          id: 'NEW-101',
          name: 'Aura Smart Lamp Pro',
          price: '₹1,399',
          numericPrice: 1399,
          rating: '4.8',
          category: 'Home & Living',
          details: 'Warm ambient desk lamp',
          images: ['/products/101/lamp.webp'],
          link: 'https://machiavelli-in.vercel.app/buy/aura-lamp-pro',
          store: 'Aura',
          active: true,
          updated_at: '2026-12-27',
        },
      ],
    };
    const renamed = await monitor.runStoreMonitor(true, { via: 'poll' });
    assert.equal(renamed.monitor.added, 0, 'storeId match must prevent duplicate on rename');
    assert.equal(renamed.monitor.delisted, 1, 'NEW-102 vanished on live feed and must be marked delisted');
    const dbAfterRename = await store.readDB();
    const lampPro = dbAfterRename.products.find((p: Product) => p.storeId === 'NEW-101');
    assert.equal(lampPro?.name, 'Aura Smart Lamp Pro', 'name must actually update');
    assert.equal(lampPro?.price?.value, '₹1,399');
    assert.equal(lampPro?.rating, '4.8');
    const flaskDelisted = dbAfterRename.products.find((p: Product) => p.storeId === 'NEW-102');
    assert.ok(flaskDelisted?.delistedAt, 'NEW-102 should have delistedAt set');
    // Delisted item must drop out of the new-products video queue
    assert.equal(renamed.newProductsQueue.length, 1);
    assert.equal(renamed.newProductsQueue[0].storeId, 'NEW-101');

    // 6. Once promoted/served, product leaves the new-products queue
    await store.updateDB((db: Database) => {
      db.servedProductIds = [...(db.servedProductIds ?? []), lampPro!.id];
    });
    const dbFinal = await store.readDB();
    assert.equal(monitor.getUnpromotedNewProducts(dbFinal).length, 0);

    console.log('PASS: Machiavelli live link, timestamp tracking, fallback safety, rename matching, delist, and new-product queue verified.');
  } finally {
    globalThis.fetch = originalFetch;
    process.chdir(originalCwd);
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
