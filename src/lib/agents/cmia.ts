import path from 'path';
import type { CreativeBrief, Product, QcReport } from '../types';
import { readDB, recordDecision, updateDB, todayStr } from '../store';
import { manualSelect, manualSelectOnDate } from '../selection/agent';
import { researchAnalystRun, type ResearchOutput } from './researchAnalyst';
import { creativeDirectorRun } from './creativeDirector';
import { copywriterRun, type CopyOutput } from './copywriter';
import { imageDesignerRun, type ImageDesignOutput } from './imageDesigner';
import { videoDirectorRun, type VideoDirectionOutput } from './videoDirector';
import { videoProducerRun, type VideoProductionOutput } from './videoProducer';
import { voiceArtistRun, type VoiceAgentOutput } from './voiceArtist';
import { qualityControllerRun } from './qualityController';
import { brainStatus } from '../brain';

// ─────────────────────────────────────────────────────────────────────────────
// CMIA — Chief Marketing Intelligence Agent (the central brain).
// Runs the complete daily workflow with the specialised agents A–H:
//   research → selection → creative concept → copy → poster design →
//   video direction → production-tool selection → voiceover → assembly →
//   quality checks (with regeneration requests) → package for approval.
// It NEVER publishes — the final package waits for explicit user approval.
// ─────────────────────────────────────────────────────────────────────────────

export interface CmiaRunReport {
  ranAt: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  steps: { step: string; ok: boolean; detail: string }[];
  publicationBlocked: string;
  promotionId: string | null;
  brief: CreativeBrief | null;
  qc: QcReport | null;
  product: { id: string; name: string; url: string } | null;
  packagePaths: { posters: string[]; video: string | null; voiceover: string | null; captions: boolean };
  watermarkStatus: { asset: string; status: string }[];
  strictFreeMode: boolean;
  brain: { enabled: boolean; primaryModel: string; strictFreeMode: boolean };
  regenerationRequests: { agent: string; issue: string; resolved: boolean }[];
}

export async function runDailyPipeline(opts: { includeScan?: boolean; date?: string } = {}): Promise<CmiaRunReport> {
  const startTime = Date.now();
  const steps: { step: string; ok: boolean; detail: string }[] = [];
  const db = await readDB();
  const { settings, website } = db;
  const strictFreeMode = settings.strictFreeMode;
  const targetDate = opts.date ?? todayStr();

  const report: CmiaRunReport = {
    ranAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    finishedAt: '',
    durationMs: 0,
    steps,
    publicationBlocked: 'The brain NEVER publishes automatically — the complete package awaits your explicit approval.',
    promotionId: null,
    brief: null,
    qc: null,
    product: null,
    packagePaths: { posters: [], video: null, voiceover: null, captions: false },
    watermarkStatus: [],
    strictFreeMode,
    brain: {
      enabled: settings.brain.enabled,
      primaryModel: settings.brain.modelOrder[0] ?? 'gemini-2.0-flash',
      strictFreeMode,
    },
    regenerationRequests: [],
  };

  const push = (step: string, ok: boolean, detail: string) => steps.push({ step, ok, detail });

  await recordDecision({
    agent: 'cmia',
    agentName: 'Chief Marketing Intelligence Agent',
    task: 'Daily pipeline start',
    decision: `Running complete multi-agent workflow (strict free mode: ${strictFreeMode ? 'ON' : 'off'})`,
    provider: null,
    model: null,
    source: 'local',
    ok: true,
    detail: `Agents A–H engaged · brain ${settings.brain.enabled ? 'enabled' : 'disabled (local planners only)'} · ${settings.brain.modelOrder.join(' → ')}`,
    promotionId: null,
  });

  // ── Step 0 (optional): catalogue scan ──────────────────────────────────────
  if (opts.includeScan && website.url) {
    try {
      const { scanWebsite } = await import('../scanner');
      const scan = await scanWebsite(website);
      push('Website Scan', scan.status !== 'failed', scan.status !== 'failed' ? `Catalogue synced — ${scan.productsFound} products (${scan.methods.join(', ')})` : scan.message);
    } catch (err) {
      push('Website Scan', false, `Scan failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const dbAfterScan = await readDB();
  const products = dbAfterScan.products;
  const promotions = dbAfterScan.promotions;

  // ── Step 1: Agent A — Product Research & daily selection ───────────────────
  let research: ResearchOutput;
  try {
    research = await researchAnalystRun({ products, promotions, website, settings, seed: Date.now() % 100000 });
    if (!research.productId) {
      push('Product Research', true, research.reason);
      return finish(report, startTime);
    }
    const sel =
      targetDate === todayStr()
        ? await manualSelect(research.productId, research.reason)
        : await manualSelectOnDate(research.productId, targetDate, research.reason);
    if (!sel.ok || !sel.promotionId) {
      push('Product Selection', false, sel.message);
      return finish(report, startTime);
    }
    report.promotionId = sel.promotionId;
    report.product = { id: research.productId, name: research.productName ?? '', url: products.find((p) => p.id === research.productId)?.url ?? '' };
    push('Product Research (Agent A)', true, `Selected "${research.productName}" — ${research.reason.slice(0, 160)}`);
    push('Daily Selection', true, `Recorded as today's product (${research.eligibleCount} eligible candidates, ${research.source} analysis)`);
  } catch (err) {
    push('Product Research (Agent A)', false, `Research failed: ${err instanceof Error ? err.message : String(err)}`);
    return finish(report, startTime);
  }

  const product = products.find((p) => p.id === research.productId) as Product;
  const promotionId = report.promotionId as string;

  // ── Step 2: Agent B — Creative concept + brief ─────────────────────────────
  let brief: CreativeBrief;
  try {
    brief = await creativeDirectorRun({ product, promotionId, website, seed: Date.now() % 100000, researchAnalysis: research.analysis });
    report.brief = brief;
    push('Creative Concept (Agent B)', true, `Chose "${brief.concept}" — ${brief.angle} (alternatives considered: ${brief.alternativeConcepts.join(', ') || 'none'})`);
  } catch (err) {
    push('Creative Concept (Agent B)', false, `Creative direction failed: ${err instanceof Error ? err.message : String(err)}`);
    return finish(report, startTime);
  }

  // ── Step 3: Agent C — Copy (captions, hashtags, video script) ──────────────
  let copy: CopyOutput;
  try {
    copy = await copywriterRun({ product, brief, website, tone: `${settings.captionTone}, ${brief.tone}`, platforms: settings.platforms });
    await updateDB((db) => {
      db.captions[promotionId] = copy.captions;
      return undefined;
    });
    report.packagePaths.captions = true;
    push('Captions & Copy (Agent C)', true, `Wrote ${copy.captions.length} caption variants + voiceover script (${copy.source} source, ${copy.attempts.filter((a) => a.ok).length} provider hit(s))`);
  } catch (err) {
    push('Captions & Copy (Agent C)', false, `Copywriting failed: ${err instanceof Error ? err.message : String(err)}`);
    return finish(report, startTime);
  }

  // ── Step 4: Agent D — Poster design + rendering ────────────────────────────
  let imageOut: ImageDesignOutput;
  try {
    imageOut = await imageDesignerRun({
      product,
      brief,
      website,
      outDirName: `${todayStr()}-${promotionId.slice(0, 8)}`,
    });
    report.packagePaths.posters = imageOut.posters.map((p) => p.relPath);
    report.watermarkStatus.push({ asset: 'Posters (4 formats)', status: imageOut.watermarkStatus });
    push('Poster Design (Agent D)', true, `Designed ${imageOut.posters.length} posters (${brief.poster.styleId} style) — ${imageOut.designNotes.slice(0, 100)}`);
  } catch (err) {
    push('Poster Design (Agent D)', false, `Poster design failed: ${err instanceof Error ? err.message : String(err)}`);
    return finish(report, startTime);
  }

  // ── Step 5: Agent E — Video direction (scene blueprint) ────────────────────
  let videoDir: VideoDirectionOutput;
  try {
    videoDir = await videoDirectorRun({ product, brief, website, settings: settings.video });
    await updateDB((db) => {
      db.blueprints[promotionId] = videoDir.blueprint;
      return undefined;
    });
    push('Video Direction (Agent E)', true, `Directed ${videoDir.blueprint.scenes.length}-scene ${videoDir.blueprint.totalDurationSec}s storyboard (camera, lighting, transitions, overlays per scene)`);
  } catch (err) {
    push('Video Direction (Agent E)', false, `Video direction failed: ${err instanceof Error ? err.message : String(err)}`);
    return finish(report, startTime);
  }

  // ── Step 6: Agent G voiceover (recorded BEFORE assembly so it can be mixed) ─
  const vidFolderName = `${todayStr()}-${promotionId.slice(0, 8)}-v`;
  const absVidDir = path.join(process.cwd(), 'data', 'videos', vidFolderName);
  const relVidDir = path.join('videos', vidFolderName);
  let voiceOut: VoiceAgentOutput | null = null;
  try {
    voiceOut = await voiceArtistRun({
      product,
      website,
      settings: settings.voice,
      blueprint: videoDir.blueprint,
      outDir: absVidDir,
      relDir: relVidDir,
      promotionId,
    });
    report.packagePaths.voiceover = voiceOut.voiceoverRelPath;
    report.watermarkStatus.push({ asset: `Voiceover (${voiceOut.provider})`, status: 'No watermark — generated audio or user-recorded' });
    push(
      'Voiceover (Agent G)',
      true,
      voiceOut.voiceoverRelPath
        ? `Produced the ${settings.voice.language} voiceover via ${voiceOut.provider}`
        : `No configured voice provider succeeded — manual recording fallback provided (script ready, NOT faked as success)`,
    );
  } catch (err) {
    push('Voiceover (Agent G)', false, `Voiceover failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // ── Step 7: Agent F — Production tool selection + assembly ─────────────────
  let videoOut: VideoProductionOutput | null = null;
  try {
    videoOut = await videoProducerRun({
      product,
      blueprint: videoDir.blueprint,
      website,
      settings: settings.video,
      strictFreeMode,
      outDir: vidFolderName,
      voiceoverRelPath: voiceOut?.voiceoverRelPath ?? null,
      voiceSegments: (voiceOut?.voiceSegments ?? []).map((s) => ({ absPath: s.absPath, sceneIndex: s.sceneIndex })),
      posterAbsPaths: imageOut.posters.map((p) => p.path),
      promotionId,
    });
    report.packagePaths.video = videoOut.videoRelPath;
    report.watermarkStatus.push({ asset: `Video (${videoOut.provider})`, status: videoOut.watermarkStatus });
    push(
      'Video Production (Agent F)',
      videoOut.assembled,
      videoOut.assembled
        ? `Produced the ${Math.round(videoOut.durationSec)}s MP4 via ${videoOut.provider} (${(videoOut.sizeBytes / 1e6).toFixed(1)} MB)${videoOut.fallbackNote ? ` — ${videoOut.fallbackNote}` : ''}`
        : `Assembly failed — ${videoOut.fallbackNote ?? 'manual production required'}`,
    );
  } catch (err) {
    push('Video Production (Agent F)', false, `Video production failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // ── Step 8: Agent H — Quality control (with regeneration loop) ─────────────
  try {
    const runQc = () =>
      qualityControllerRun({
        promotionId,
        product,
        website,
        captions: copy.captions,
        headline: brief.headline,
        posters: imageOut.posters,
        blueprint: videoDir.blueprint,
        videoRelPath: videoOut?.videoRelPath ?? null,
        voiceoverRelPath: voiceOut?.voiceoverRelPath ?? null,
        briefConcept: brief.concept,
      });
    let qc = await runQc();
    report.qc = qc;

    // Regeneration loop: fixable caption errors go back to the Copywriter once
    const regenTargets = qc.issues.filter((i) => i.severity === 'error' && i.regenAgent === 'copywriter');
    if (regenTargets.length > 0 && settings.brain.maxRetriesPerStep > 0) {
      report.regenerationRequests.push(...regenTargets.map((i) => ({ agent: 'copywriter', issue: i.message, resolved: true })));
      copy = await copywriterRun({
        product,
        brief,
        website,
        tone: `${settings.captionTone}, ${brief.tone} (QC feedback: fix flagged claims)`,
        platforms: settings.platforms,
      });
      await updateDB((db) => {
        db.captions[promotionId] = copy.captions;
        return undefined;
      });
      qc = await runQc();
      report.qc = qc;
      push('Quality Control (Agent H)', true, `Re-reviewed after regeneration request — ${qc.passed ? 'PASS' : `${qc.issues.filter((i) => i.severity === 'error').length} open issue(s)`} (${qc.reviewedBy})`);
    } else {
      push(
        'Quality Control (Agent H)',
        true,
        `Review complete — ${qc.passed ? 'PASS' : `${qc.issues.filter((i) => i.severity === 'error').length} issue(s) to address`} (${qc.checksRun.length} checks, ${qc.reviewedBy})`,
      );
    }
  } catch (err) {
    push('Quality Control (Agent H)', false, `QC failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // ── Step 9: Persist content state + package for approval (NEVER publishes) ─
  try {
    await updateDB((db) => {
      const rec = db.promotions.find((p) => p.id === promotionId);
      if (rec) {
        rec.content.captionsGenerated = true;
        rec.content.videoScriptGenerated = true;
        rec.content.posterGenerated = imageOut.posters.length > 0;
        rec.content.posterFiles = imageOut.posters.map((p) => p.relPath);
        if (voiceOut && (voiceOut.voiceoverRelPath || voiceOut.voiceSegments.length > 0)) {
          rec.content.voiceoverGenerated = true;
          rec.content.voiceoverFile = voiceOut.voiceoverRelPath;
          rec.content.voiceProvider = voiceOut.provider;
          rec.content.voiceoverSegmentFiles = voiceOut.voiceSegments.map((s) => s.relPath);
          rec.content.voiceoverSegmentScenes = voiceOut.voiceSegments.map((s) => s.sceneIndex);
        }
        if (videoOut?.assembled && videoOut.videoRelPath) {
          rec.content.videoGenerated = true;
          rec.content.videoFile = videoOut.videoRelPath;
          rec.content.videoProvider = videoOut.provider;
          rec.content.finalVideoAssembled = true;
          rec.content.finalVideoFile = videoOut.videoRelPath;
        }
      }
      return undefined;
    });
    const ctaLink = website.ctaUrl || website.url;
    push('Package for Approval', true, `Complete package ready for review — NOTHING has been published. Website CTA: ${ctaLink}`);
  } catch (err) {
    push('Package for Approval', false, `Packaging failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  await recordDecision({
    agent: 'cmia',
    agentName: 'Chief Marketing Intelligence Agent',
    task: 'Daily pipeline complete',
    decision: `Package ready for approval — ${steps.filter((s) => s.ok).length}/${steps.length} steps done, QC ${report.qc?.passed ? 'PASS' : 'REVIEW NEEDED'}`,
    provider: null,
    model: null,
    source: 'local',
    ok: true,
    detail: 'Awaiting explicit user approval — the brain never publishes on its own.',
    promotionId,
  });

  return finish(report, startTime);
}

function finish(report: CmiaRunReport, startTime: number): CmiaRunReport {
  report.finishedAt = new Date().toISOString();
  report.durationMs = Date.now() - startTime;
  return report;
}

// ── Batch / Monthly Content Pack ─────────────────────────────────────────────
// Generates complete packages for upcoming days (poster + captions + video +
// voiceover per day). Stops at the time budget so serverless calls stay inside
// their limit — call again to continue (the no-repeat memory prevents
// duplicate products across calls).

export interface BatchItem {
  date: string;
  ok: boolean;
  promotionId: string | null;
  productName: string | null;
  videoRelPath: string | null;
  posters: string[];
  reason: string;
}

export interface BatchReport {
  requestedDays: number;
  completed: BatchItem[];
  skipped: { date: string; reason: string }[];
  outOfTime: boolean;
  remainingDays: number;
  durationMs: number;
  message: string;
}

function addDaysIso(dateIso: string, n: number): string {
  const d = new Date(dateIso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function runBatch(opts: { days?: number; timeBudgetMs?: number } = {}): Promise<BatchReport> {
  const start = Date.now();
  const days = Math.min(30, Math.max(1, Math.floor(opts.days ?? 30)));
  const budget = Math.min(270_000, Math.max(30_000, opts.timeBudgetMs ?? 240_000));
  const completed: BatchItem[] = [];
  const skipped: { date: string; reason: string }[] = [];
  let outOfTime = false;
  let i = 0;

  for (; i < days; i++) {
    if (Date.now() - start > budget) {
      outOfTime = true;
      break;
    }
    const date = addDaysIso(todayStr(), i);
    try {
      const report = await runDailyPipeline({ includeScan: false, date });
      if (report.promotionId && report.product) {
        completed.push({
          date,
          ok: true,
          promotionId: report.promotionId,
          productName: report.product.name,
          videoRelPath: report.packagePaths.video,
          posters: report.packagePaths.posters,
          reason: report.brief ? `${report.brief.concept} — ${report.brief.angle}` : '',
        });
      } else {
        const why = report.steps.find((s) => !s.ok)?.detail ?? report.steps[report.steps.length - 1]?.detail ?? 'No eligible product';
        skipped.push({ date, reason: why });
        // If research found nothing eligible, later days won't either (same pool)
        if (/no eligible|catalogue is empty/i.test(why)) {
          for (let j = i + 1; j < days; j++) skipped.push({ date: addDaysIso(todayStr(), j), reason: 'No eligible products remaining (same pool)' });
          i = days;
          break;
        }
      }
    } catch (err) {
      skipped.push({ date, reason: err instanceof Error ? err.message : String(err) });
    }
  }

  return {
    requestedDays: days,
    completed,
    skipped,
    outOfTime,
    remainingDays: outOfTime ? days - i : 0,
    durationMs: Date.now() - start,
    message: outOfTime
      ? `Time budget reached after ${completed.length} package(s). Run the batch again to generate the remaining ${days - i} day(s) — no-repeat memory prevents duplicates.`
      : `Batch complete: ${completed.length} package(s) generated, ${skipped.length} skipped.`,
  };
}

export async function cmiaStatus() {
  const db = await readDB();
  const brain = await brainStatus();
  return {
    brain: { enabled: db.settings.brain.enabled, modelOrder: db.settings.brain.modelOrder, strictFreeMode: db.settings.strictFreeMode },
    brainStatus: brain,
    memory: {
      conceptsUsed: db.memory.conceptsUsed.length,
      hooksUsed: db.memory.hooksUsed.length,
      stylesUsed: db.memory.stylesUsed.length,
      learnings: db.memory.learnings.slice(-3),
    },
    recentDecisions: db.brainLog.slice(-30).reverse(),
    lastRun: db.settings.lastAutomationRun,
    agents: [
      { id: 'research-analyst', name: 'Agent A · Product Research Analyst', status: 'ready' },
      { id: 'creative-director', name: 'Agent B · Creative Director', status: 'ready' },
      { id: 'copywriter', name: 'Agent C · Copywriter', status: 'ready' },
      { id: 'image-designer', name: 'Agent D · Image Designer', status: 'ready' },
      { id: 'video-director', name: 'Agent E · Video Director', status: 'ready' },
      { id: 'video-producer', name: 'Agent F · Video Production', status: 'ready' },
      { id: 'voice-artist', name: 'Agent G · Voice Artist', status: 'ready' },
      { id: 'quality-controller', name: 'Agent H · Quality Controller', status: 'ready' },
    ],
  };
}
