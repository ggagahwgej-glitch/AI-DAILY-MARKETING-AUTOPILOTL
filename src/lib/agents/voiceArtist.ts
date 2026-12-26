import path from 'path';
import fs from 'fs/promises';
import type { Product, VideoBlueprint, VoiceSettings, WebsiteConfig } from '../types';
import { streamElements, ttsmaker, synthVoiceLines, type VoiceOutput } from '../providers/voice';
import { executeWithFallback, type ProviderCall } from '../providers/manager';
import { recordDecision, todayStr, hashId, log as logStore } from '../store';
import { voiceLinesForBlueprint } from '../video/voiceSync';
import { runFfmpeg } from '../video/assemble';
import { agentNameMap } from './researchAnalyst';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT G — Voice Artist
// Produces natural voiceovers in English / Hindi / Bengali / Assamese via the
// FREE-ONLY provider chain (StreamElements → TTSMaker), always ending in the
// honest manual path. Paid voice APIs (ElevenLabs, Azure Speech) were removed
// entirely from this build.
//
// SYNC: when a blueprint is present the voice is synthesized PER SCENE LINE
// (one file per scene + the end card). The assembler measures each line and
// sizes/re-times the pictures to the speech — voice and picture locked.
// The joined single file is still written for download/manual use.
// ─────────────────────────────────────────────────────────────────────────────

export interface VoiceSegmentFile {
  relPath: string;
  absPath: string;
  sceneIndex: number;
  text: string;
}

export interface VoiceAgentOutput {
  voiceoverRelPath: string | null;
  /** Per-line segment files (voice-synced assembly). Empty when unavailable. */
  voiceSegments: VoiceSegmentFile[];
  provider: string;
  script: string;
  language: string;
  attempts: { provider: string; ok: boolean; message: string }[];
  manualFallback: string | null;
}

/** Honest local voiceover script built from verified product data only. */
export function voiceScriptFor(product: Product, website: WebsiteConfig, blueprint?: VideoBlueprint): string {
  if (blueprint?.voiceoverScript) return blueprint.voiceoverScript;
  const site = website.name || 'our website';
  const price = product.price?.value ? ` It's listed at ${product.price.value}${product.price.currency ? ' ' + product.price.currency : ''}.` : '';
  return `Meet ${product.name}.${price} ${product.highlights[0] ? product.highlights[0] + '.' : ''} See it on ${site} — link below.`;
}

export async function voiceArtistRun(input: {
  product: Product;
  website: WebsiteConfig;
  settings: VoiceSettings;
  blueprint?: VideoBlueprint;
  outDir: string; // absolute directory for the audio file
  relDir: string; // data-relative dir (e.g. videos/<folder>)
  promotionId: string;
}): Promise<VoiceAgentOutput> {
  const { product, website, settings, blueprint, outDir } = input;
  const script = voiceScriptFor(product, website, blueprint);
  await fs.mkdir(outDir, { recursive: true });

  // ── Preferred: per-scene-line synthesis (voice-driven sync) ───────────────
  const lines = blueprint ? voiceLinesForBlueprint(blueprint) : [];
  if (lines.length > 0) {
    const synced = await synthVoiceLines(lines.map((l) => l.text), settings);
    if (synced) {
      const voiceSegments: VoiceSegmentFile[] = [];
      for (let i = 0; i < lines.length; i++) {
        const fileName = `voiceover-${hashId(input.promotionId)}-seg${String(i).padStart(2, '0')}.${synced.ext || 'mp3'}`;
        const abs = path.join(outDir, fileName);
        await fs.writeFile(abs, synced.segments[i]);
        voiceSegments.push({ relPath: path.join(input.relDir, fileName), absPath: abs, sceneIndex: lines[i].sceneIndex, text: lines[i].text });
      }
      // Joined single file for download / manual use (re-encoded concat).
      const joinedName = `voiceover-${hashId(input.promotionId)}.${synced.ext || 'mp3'}`;
      const joinedAbs = path.join(outDir, joinedName);
      let voiceoverRelPath: string | null = null;
      try {
        const listAbs = path.join(outDir, `voiceover-${hashId(input.promotionId)}-concat.txt`);
        await fs.writeFile(listAbs, voiceSegments.map((s) => `file '${s.absPath}'`).join('\n'));
        const cc = await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listAbs, '-c:a', 'libmp3lame', '-b:a', '128k', joinedAbs]);
        if (cc.code === 0) voiceoverRelPath = path.join(input.relDir, joinedName);
      } catch {
        /* the per-line segments stand on their own for assembly */
      }
      await log('voice-artist', `Voiceover via ${synced.provider} (${settings.language}, ${lines.length} synced lines)`, synced.provider, 'brain', true);
      return {
        voiceoverRelPath,
        voiceSegments,
        provider: synced.provider,
        script,
        language: settings.language,
        attempts: synced.attempts,
        manualFallback: null,
      };
    }
    // fall through to the whole-script synthesis below
  }

  // ── Legacy: one whole-script file (assembler rescales scenes to fit) ──────
  const calls: ProviderCall<VoiceOutput & { provider: string }>[] = [
    { info: streamElements.info, run: async () => ({ ...(await streamElements.run(script, settings)), provider: 'StreamElements TTS' }) },
    { info: ttsmaker.info, run: async () => ({ ...(await ttsmaker.run(script, settings)), provider: 'TTSMaker' }) },
  ];

  const result = await executeWithFallback('voice', calls);
  if (result.ok && result.value) {
    const fileName = `voiceover-${hashId(input.promotionId)}.${result.value.ext || 'mp3'}`;
    const abs = path.join(outDir, fileName);
    await fs.writeFile(abs, result.value.audio);
    const relPath = path.join(input.relDir, fileName);
    await log('voice-artist', `Voiceover via ${result.value.provider} (${settings.language})`, result.value.provider, 'brain', true);
    return {
      voiceoverRelPath: relPath,
      voiceSegments: [],
      provider: result.value.provider,
      script,
      language: settings.language,
      attempts: result.attempts,
      manualFallback: null,
    };
  }

  // Manual path is the final fallback — always available
  const manualNote = 'Download the script, record it (or use any free TTS site), then upload the audio file.';
  await logStore('voice', `All voice providers unavailable (${todayStr()}). Manual recording fallback provided.`, 'warn');
  await log('voice-artist', 'Voiceover fell back to the manual recording path', 'manual', 'local', true);
  return {
    voiceoverRelPath: null,
    voiceSegments: [],
    provider: 'Manual recording fallback',
    script,
    language: settings.language,
    attempts: result.attempts,
    manualFallback: manualNote,
  };
}

async function log(agent: 'voice-artist', task: string, provider: string, source: 'brain' | 'local', ok: boolean) {
  await recordDecision({
    agent,
    agentName: agentNameMap[agent],
    task,
    decision: task,
    provider,
    model: null,
    source,
    ok,
    detail: 'Voiceover generation via provider chain',
    promotionId: null,
  });
}
