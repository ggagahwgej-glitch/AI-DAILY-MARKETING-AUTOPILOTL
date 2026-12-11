import { readDB, updateDB, todayStr, emptyContent } from '../store';
import { scanWebsite } from '../scanner';
import { selectDailyProduct } from '../selection/agent';
import { composeCaptions } from '../captions/generator';
import { renderPosterSet } from '../posters/renderer';
import { buildBlueprint } from '../video/blueprint';
import { log } from '../store';

// ─────────────────────────────────────────────────────────────────────────────
// Automation Scheduler — runs the daily workflow based on user toggles.
// NEVER publishes automatically; publishing always requires explicit approval.
// ─────────────────────────────────────────────────────────────────────────────

export interface AutomationRunReport {
  ranAt: string;
  steps: { step: string; ok: boolean; detail: string }[];
  publicationBlocked: string;
}

export async function runDailyAutomation(trigger: 'manual' | 'cron'): Promise<AutomationRunReport> {
  const db = await readDB();
  const auto = db.settings.automation;
  const steps: AutomationRunReport['steps'] = [];

  await log('automation', `Daily automation started (${trigger})`);

  // 1. Website scan
  if (auto.websiteScan && db.website.url) {
    try {
      const scan = await scanWebsite(db.website);
      steps.push({ step: 'Website scan', ok: scan.status !== 'failed', detail: scan.message });
    } catch (err) {
      steps.push({ step: 'Website scan', ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  } else {
    steps.push({ step: 'Website scan', ok: true, detail: 'Skipped (disabled or no website configured)' });
  }

  // 2. Product selection (only if no active suggestion/approval exists for today)
  const dbAfterScan = await readDB();
  const todayRec = dbAfterScan.promotions.find(
    (p) => p.selectionDate === todayStr() && (p.status === 'suggested' || p.status === 'approved' || p.status === 'generated'),
  );
  let promotionId = todayRec?.id ?? null;

  if (!promotionId && auto.productSelection) {
    try {
      const sel = await selectDailyProduct();
      promotionId = sel.promotionId;
      steps.push({ step: 'Product selection', ok: !!sel.product, detail: sel.product ? sel.reason : sel.reason });
    } catch (err) {
      steps.push({ step: 'Product selection', ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  } else {
    steps.push({ step: 'Product selection', ok: true, detail: promotionId ? 'Today already has a selected product' : 'Skipped (disabled)' });
  }

  // 3. Automatic content generation (drafts only — never publish)
  const rec = promotionId ? (await readDB()).promotions.find((p) => p.id === promotionId) : null;
  const product = rec ? (await readDB()).products.find((p) => p.id === rec.productId) : null;

  if (rec && product) {
    const config = (await readDB()).website;
    const outDir = `${rec.selectionDate}-${rec.productId}`;

    if (auto.autoCaption) {
      try {
        const caps = composeCaptions(product, config);
        await updateDB((d) => {
          d.captions[rec.id] = caps;
          const r = d.promotions.find((p) => p.id === rec.id);
          if (r) r.content.captionsGenerated = true;
          return undefined;
        });
        steps.push({ step: 'Caption generation', ok: true, detail: '3 caption variations drafted' });
      } catch (err) {
        steps.push({ step: 'Caption generation', ok: false, detail: err instanceof Error ? err.message : String(err) });
      }
    }

    if (auto.autoPoster) {
      try {
        const posters = await renderPosterSet(product, config, { styleId: db.settings.defaultPosterStyle, outDir });
        await updateDB((d) => {
          const r = d.promotions.find((p) => p.id === rec.id);
          if (r) {
            r.content.posterGenerated = true;
            r.content.posterFiles = posters.map((p) => p.relPath);
          }
          return undefined;
        });
        steps.push({ step: 'Poster generation', ok: true, detail: `${posters.length} poster format(s) rendered` });
      } catch (err) {
        steps.push({ step: 'Poster generation', ok: false, detail: err instanceof Error ? err.message : String(err) });
      }
    }

    if (auto.autoVideoBlueprint) {
      try {
        const bp = buildBlueprint(product, config, db.settings.video.style, db.settings.video.durationSec);
        await updateDB((d) => {
          d.blueprints[rec.id] = bp;
          const r = d.promotions.find((p) => p.id === rec.id);
          if (r) r.content.videoScriptGenerated = true;
          return undefined;
        });
        steps.push({ step: 'Video blueprint', ok: true, detail: `${bp.scenes.length} scenes planned (${bp.totalDurationSec}s)` });
      } catch (err) {
        steps.push({ step: 'Video blueprint', ok: false, detail: err instanceof Error ? err.message : String(err) });
      }
    }

    await updateDB((d) => {
      const r = d.promotions.find((p) => p.id === rec.id);
      if (r && (r.content.captionsGenerated || r.content.posterGenerated || r.content.videoScriptGenerated) && r.status === 'suggested') {
        // stays 'suggested' — user approval is required before anything else
      }
      if (r) {
        r.content = { ...emptyContent(), ...r.content };
      }
      return undefined;
    });
  }

  await updateDB((d) => {
    d.settings.lastAutomationRun = new Date().toISOString();
    return undefined;
  });

  await log('automation', 'Daily automation finished');
  return {
    ranAt: new Date().toISOString(),
    steps,
    publicationBlocked: 'Auto-publishing is intentionally disabled. Review and publish manually from the Publishing Checklist.',
  };
}
