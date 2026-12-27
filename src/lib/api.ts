import { NextResponse } from 'next/server';
import { readDB, todayStr, EPHEMERAL_MODE } from './store';
import { PROVIDERS } from './providers/registry';
import { ensureProviderStates } from './providers/manager';
import { getUnpromotedNewProducts } from './monitor';

// Build a client-safe snapshot: secrets never leave the server; keys are masked.
export async function clientState() {
  const db = await readDB();
  const providers = await ensureProviderStates();

  const todayPromo =
    db.promotions
      .filter((p) => p.selectionDate === todayStr() && p.status !== 'rejected')
      .sort((a, b) => (b.promotionDate ?? b.selectionDate).localeCompare(a.promotionDate ?? a.selectionDate))[0] ?? null;

  const todayProduct = todayPromo ? db.products.find((p) => p.id === todayPromo.productId) ?? null : null;

  return {
    website: db.website,
    products: db.products,
    promotions: [...db.promotions].sort((a, b) => b.selectionDate.localeCompare(a.selectionDate)),
    todayPromo,
    todayProduct,
    settings: db.settings,
    checklist: db.checklist,
    analytics: db.analytics,
    campaigns: db.campaigns,
    shortLinks: db.shortLinks,
    captions: todayPromo ? db.captions[todayPromo.id] ?? null : null,
    blueprint: todayPromo ? db.blueprints[todayPromo.id] ?? null : null,
    providers: PROVIDERS.map((info) => ({
      info,
      state: providers[info.id] ?? {
        enabled: true,
        order: 0,
        status: info.requiresKey ? 'needs-key' : 'ready',
        lastError: null,
        lastChecked: null,
        credits: null,
        keyConfigured: false,
        keyMasked: null,
      },
    })),
    logs: db.logs.slice(-60),
    monitor: db.monitor ?? null,
    storeEvents: (db.storeEvents ?? []).slice(0, 20),
    newProductsQueue: getUnpromotedNewProducts(db),
    serverTime: new Date().toISOString(),
    ephemeralMode: EPHEMERAL_MODE,
  };
}

export type ClientState = Awaited<ReturnType<typeof clientState>>;

export function ok<T>(data: T) {
  return NextResponse.json({ ok: true, ...((data && typeof data === 'object') ? data : { data }) });
}

export function fail(message: string, status = 400) {
  return NextResponse.json({ ok: false, message }, { status });
}
