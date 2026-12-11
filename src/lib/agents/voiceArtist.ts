import path from 'path';
import fs from 'fs/promises';
import type { Product, VideoBlueprint, VoiceSettings, WebsiteConfig } from '../types';
import { executeWithFallback, type ProviderCall } from '../providers/manager';
import { streamElements, elevenlabs, ttsmaker, azureSpeech, type VoiceOutput } from '../providers/voice';
import { recordDecision, todayStr, hashId, log as logStore } from '../store';
import { agentNameMap } from './researchAnalyst';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT G — Voice Artist
// Produces natural voiceovers in English / Hindi / Bengali / Assamese via the
// provider chain (ElevenLabs → TTSMaker → Azure), always ending in the honest
// manual path. STRICT FREE MODE permits only genuinely free tiers (TTSMaker)
// and manual recording — paid voice APIs are blocked at the chain level.
// ─────────────────────────────────────────────────────────────────────────────

export interface VoiceAgentOutput {
  voiceoverRelPath: string | null;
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

  const calls: ProviderCall<VoiceOutput & { provider: string }>[] = [
    { info: streamElements.info, run: async () => ({ ...(await streamElements.run(script, settings)), provider: 'StreamElements TTS' }) },
    { info: ttsmaker.info, run: async () => ({ ...(await ttsmaker.run(script, settings)), provider: 'TTSMaker' }) },
    { info: elevenlabs.info, run: async () => ({ ...(await elevenlabs.run(script, settings)), provider: 'ElevenLabs' }) },
    { info: azureSpeech.info, run: async () => ({ ...(await azureSpeech.run(script, settings)), provider: 'Azure Speech' }) },
  ];

  const result = await executeWithFallback('voice', calls);
  if (result.ok && result.value) {
    await fs.mkdir(outDir, { recursive: true });
    const fileName = `voiceover-${hashId(input.promotionId)}.${result.value.ext || 'mp3'}`;
    const abs = path.join(outDir, fileName);
    await fs.writeFile(abs, result.value.audio);
    const relPath = path.join(input.relDir, fileName);
    await log('voice-artist', `Voiceover via ${result.value.provider} (${settings.language})`, result.value.provider, 'brain', true);
    return {
      voiceoverRelPath: relPath,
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
