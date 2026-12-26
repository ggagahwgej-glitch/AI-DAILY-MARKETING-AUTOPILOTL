import type { VoiceSettings } from '../types';
import { providerInfo } from './registry';
import type { ProviderInfo } from '../types';
import { synthesizeVoicePack } from '../voice/pack';

// ─────────────────────────────────────────────────────────────────────────────
// Voice (TTS) providers — MIA ONLY (our own engine, one human female voice).
// English + Hindi. The old StreamElements (Brian/Amy — male robotic) and
// TTSMaker (unknown-gender defaults) providers are BANNED by the owner:
// "Robot jesa bilkul nahi. Human jesa" + "Female ka bas".
// ─────────────────────────────────────────────────────────────────────────────

export interface VoiceOutput {
  audio: Buffer;
  contentType: string;
  ext: string;
  note: string;
  /** Diagnostic: earlier engines that failed before the winner. */
  causes?: string[];
}

export const VOICE_LANGUAGES: { id: VoiceSettings['language']; label: string; bcp47: string }[] = [
  { id: 'en', label: 'English', bcp47: 'en-US' },
  { id: 'hi', label: 'Hindi', bcp47: 'hi-IN' },
];

function langTag(lang: VoiceSettings['language']): string {
  return VOICE_LANGUAGES.find((l) => l.id === lang)?.bcp47 ?? 'en-US';
}

function styleHint(style: VoiceSettings['voiceStyle']): string {
  switch (style) {
    case 'professional':
      return 'clear, authoritative, well-paced';
    case 'friendly':
      return 'warm, conversational, approachable';
    case 'energetic':
      return 'upbeat, dynamic, exciting';
    case 'calm':
      return 'relaxed, soothing, measured';
    case 'advertising':
      return 'punchy, persuasive, commercial voiceover';
  }
}

/**
 * MIA — our own bundled voice engine (Kokoro-82M + polish chain). This is the
 * ONLY synthesizer: one female voice, human-grade prosody (breaths + micro
 * pacing), zero third-party speech services at runtime. Verified live.
 */
export const miaVoice: { info: ProviderInfo; run: (text: string, s: VoiceSettings) => Promise<VoiceOutput> } = {
  info: providerInfo('mia-local-core')!,
  run: async (text, settings) => {
    const out = await synthesizeVoicePack(text.slice(0, 5000), { language: settings.language === 'hi' ? 'hi' : 'en' });
    return {
      audio: out.audio,
      contentType: 'audio/mpeg',
      ext: out.ext,
      note: `MIA — ${out.engine} · ${out.voice} (${langTag(settings.language)})`,
      causes: out.causes,
    };
  },
};

export function voiceStyleDescription(settings: VoiceSettings): string {
  return `${styleHint(settings.voiceStyle)} — ${langTag(settings.language)} — MIA (our own human female voice)`;
}
