import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeCatalog } from '../scripts/portable-catalog.mjs';

test('export is strictly public catalog, not a dump of runtime data', () => {
  const source = {
    website: { url: 'https://store.example/products?token=secret', ctaUrl: 'https://store.example/#private', name: 'Shop', lastScan: { errors: ['private'] } },
    products: [{ id: 'p1', name: 'Shirt', url: 'https://store.example/shirt?session=secret', images: ['https://store.example/shirt.jpg?sig=secret'], highlights: ['Looks great'], source: 'manual', apiKey: 'NOT_EXPORTED' }],
    secrets: { GEMINI_API_KEY: 'NOT_EXPORTED' }, settings: { automationSecret: 'NOT_EXPORTED' },
    packs: [{ voiceoverRelPath: 'NOT_EXPORTED' }], events: [{ ip: 'NOT_EXPORTED' }], logs: ['NOT_EXPORTED'],
  };
  const out = safeCatalog(source);
  const json = JSON.stringify(out);
  assert.equal(out.website.url, 'https://store.example/products');
  assert.equal(out.products[0].url, 'https://store.example/shirt');
  assert.equal(out.products[0].images[0], 'https://store.example/shirt.jpg');
  assert.equal(out.products.length, 1);
  assert.equal(out.format, 'autopilot-public-catalog-v1');
  assert.ok(!json.includes('NOT_EXPORTED'));
  assert.ok(!json.includes('token=') && !json.includes('session=') && !json.includes('sig='));
});

test('reject invalid database', () => {
  assert.throws(() => safeCatalog(null));
  assert.throws(() => safeCatalog({ products: [] }));
});
