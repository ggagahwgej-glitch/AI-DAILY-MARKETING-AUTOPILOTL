import { NextRequest, NextResponse } from 'next/server';
import { updateDB, readDB } from '@/lib/store';
import type { WebsiteConfig } from '@/lib/types';

// POST /api/state/restore — browser-side disaster recovery.
// On serverless hosts (Vercel) the /tmp data dir is ephemeral: an instance can
// start empty while the browser still holds the last-known state. The
// dashboard saves a snapshot to localStorage and posts it here when it detects
// the server has lost data. Restoration is NON-DESTRUCTIVE: each section is
// applied only where the server side is empty, so newer server data always
// wins and nothing that exists is clobbered.

type Snapshot = Record<string, unknown>;

function nonEmpty(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === 'object') return Object.keys(v as object).length > 0;
  return Boolean(v);
}

export async function POST(req: NextRequest) {
  try {
    const snap = (await req.json()) as Snapshot;
    if (!snap || typeof snap !== 'object') {
      return NextResponse.json({ error: 'Invalid snapshot' }, { status: 400 });
    }

    const before = await readDB();
    const sections: string[] = [];

    await updateDB((db) => {
      // Capture freshness BEFORE any mutation (later sections change it).
      const freshInstance = db.promotions.length === 0;

      // Website config: apply when the server has no URL, or when this looks
      // like a fresh instance (nothing scheduled) for the SAME site and the
      // backup carries user customizations (ctaUrl / name / filters).
      const snapWebsite = snap.website as Partial<WebsiteConfig> | undefined;
      const sameSite = Boolean(snapWebsite?.url) && snapWebsite?.url === db.website.url;
      if (snapWebsite?.url && (!db.website.url || (sameSite && freshInstance))) {
        db.website = { ...db.website, ...(snapWebsite as object) } as typeof db.website;
        sections.push('website');
      }

      // Products: the snapshot wins only when it has MORE products than the
      // server (server lost the catalogue).
      const snapProducts = Array.isArray(snap.products) ? (snap.products as typeof db.products) : [];
      if (snapProducts.length > db.products.length) {
        db.products = snapProducts;
        sections.push(`products(${snapProducts.length})`);
      }

      // History sections: apply only where server is empty. (Only array
      // sections here — captions/blueprints/briefs are per-promo maps.)
      const historyKeys = ['promotions', 'shortLinks', 'checklist', 'campaigns'] as const;
      for (const key of historyKeys) {
        const snapVal = snap[key];
        if (Array.isArray(snapVal) && (snapVal as unknown[]).length > 0 && (db[key] as unknown[]).length === 0) {
          (db as unknown as Record<string, unknown>)[key] = snapVal;
          sections.push(`${key}(${(snapVal as unknown[]).length})`);
        }
      }

      // Today's caption/blueprint maps (clientState exposes only today's).
      const todayId = typeof snap.todayPromoId === 'string' ? (snap.todayPromoId as string) : null;
      if (todayId && snap.todayCaptions && typeof snap.todayCaptions === 'object' && !db.captions[todayId]) {
        db.captions[todayId] = snap.todayCaptions as (typeof db.captions)[string];
        sections.push('todayCaptions');
      }
      if (todayId && snap.todayBlueprint && typeof snap.todayBlueprint === 'object' && !db.blueprints[todayId]) {
        db.blueprints[todayId] = snap.todayBlueprint as (typeof db.blueprints)[string];
        sections.push('todayBlueprint');
      }

      // Settings: only when the instance started fresh (no history) — nested
      // merge keeps schema defaults.
      const snapSettings = snap.settings as Record<string, unknown> | undefined;
      if (snapSettings && freshInstance) {
        for (const [k, v] of Object.entries(snapSettings)) {
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            (db.settings as unknown as Record<string, unknown>)[k] = {
              ...((db.settings as unknown as Record<string, unknown>)[k] as object),
              ...(v as object),
            };
          } else if (v !== undefined) {
            (db.settings as unknown as Record<string, unknown>)[k] = v;
          }
        }
        sections.push('settings');
      }

      return sections.length > 0
        ? `browser backup restored: ${sections.join(', ')}`
        : null;
    });

    return NextResponse.json({ ok: true, restored: sections, serverHad: { products: before.products.length, promotions: before.promotions.length } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
