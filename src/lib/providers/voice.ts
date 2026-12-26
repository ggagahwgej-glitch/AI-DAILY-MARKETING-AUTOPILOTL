import type { VoiceSettings } from '../types';
import { resolveSecret } from '../store';
import { providerInfo } from './registry';
import type { ProviderInfo } from '../types';

// ─────────────────────────────────────────────────────────────────────────────
// Voice (TTS) providers. Multi-language: en / hi / bn / as where supported.
// ─────────────────────────────────────────────────────────────────────────────

export interface VoiceOutput {
  audio: Buffer;
  contentType: string;
  ext: string;
  note: string;
}

export const VOICE_LANGUAGES: { id: VoiceSettings['language']; label: string; bcp47: string }[] = [
  { id: 'en', label: 'English', bcp47: 'en-US' },
  { id: 'hi', label: 'Hindi', bcp47: 'hi-IN' },
  { id: 'bn', label: 'Bengali', bcp47: 'bn-IN' },
  { id: 'as', label: 'Assamese', bcp47: 'as-IN' },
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
 * StreamElements TTS — free, NO API key. English voices only; other languages
 * must fall through to TTSMaker / manual recording.
 */
export const streamElements: { info: ProviderInfo; run: (text: string, s: VoiceSettings) => Promise<VoiceOutput> } = {
  info: providerInfo('streamelements-tts')!,
  run: async (text, settings) => {
    if (settings.language !== 'en') {
      throw new Error('StreamElements TTS is English-only — falling through for Hindi/Bengali/Assamese');
    }
    // Voice map: matches style where possible (Raveena = Indian English)
    const voice =
      settings.voiceId && settings.voiceId.startsWith('se:') ? settings.voiceId.replace('se:', '') :
      settings.voiceStyle === 'energetic' ? 'Joey' :
      settings.voiceStyle === 'calm' ? 'Matthew' :
      settings.voiceStyle === 'friendly' ? 'Amy' : 'Brian';
    const res = await fetch(`https://api.streamelements.com/kappa/v2/speech?voice=${encodeURIComponent(voice)}&text=${encodeURIComponent(text.slice(0, 1200))}`, {
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw new Error(`StreamElements TTS error ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 500) throw new Error('StreamElements returned no usable audio');
    return { audio: buf, contentType: 'audio/mpeg', ext: 'mp3', note: `StreamElements ${voice} (free, no key)` };
  },
};

export const ttsmaker: { info: ProviderInfo; run: (text: string, s: VoiceSettings) => Promise<VoiceOutput> } = {
  info: providerInfo('ttsmaker')!,
  run: async (text, settings) => {
    const key = await resolveSecret('TTSMAKER_API_KEY');
    if (!key) throw new Error('TTSMAKER_API_KEY not configured');
    const res = await fetch('https://api.ttsmaker.com/v1/create-tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: text.slice(0, 1500),
        token: key,
        lang: langTag(settings.language),
        voice_id: 0, // default voice for the language
        rate: settings.voiceStyle === 'energetic' ? 8 : settings.voiceStyle === 'calm' ? -6 : 0,
        volume: 0,
        output_format: 'mp3',
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw new Error(`TTSMaker API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { status?: number; audio_file_url?: string; message?: string };
    if (data.status !== 1 || !data.audio_file_url) throw new Error(`TTSMaker: ${data.message ?? 'no audio returned'}`);
    const audioRes = await fetch(data.audio_file_url, { signal: AbortSignal.timeout(25000) });
    if (!audioRes.ok) throw new Error(`TTSMaker audio download failed: ${audioRes.status}`);
    return { audio: Buffer.from(await audioRes.arrayBuffer()), contentType: 'audio/mpeg', ext: 'mp3', note: `TTSMaker (${langTag(settings.language)})` };
  },
};

export function voiceStyleDescription(settings: VoiceSettings): string {
  return `${styleHint(settings.voiceStyle)} — ${langTag(settings.language)}`;
}

/**
 * Synthesize ONE voice per scene line (voice-driven sync).
 *
 * The whole provider chain must succeed for ALL lines before any audio is
 * accepted — a provider that dies mid-script falls through to the next one
 * for the entire set, so one video never mixes two voices. Lines run with
 * small concurrency (TTS calls are independent) and keep their order.
 */
export interface VoiceLinesOutput {
  segments: Buffer[];
  provider: string;
  ext: string;
  note: string;
  attempts: { provider: string; ok: boolean; message: string }[];
}

async function mapConcurrent<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function synthVoiceLines(
  lines: string[],
  settings: VoiceSettings,
): Promise<VoiceLinesOutput | null> {
  const chain = [streamElements, ttsmaker];
  const attempts: VoiceLinesOutput['attempts'] = [];
  for (const p of chain) {
    try {
      const results = await mapConcurrent(lines, 3, (line) => p.run(line, settings));
      attempts.push({ provider: p.info.name, ok: true, message: `${lines.length} scene lines synthesized` });
      return {
        segments: results.map((r) => r.audio),
        provider: p.info.name,
        ext: results[0]?.ext || 'mp3',
        note: `${p.info.name} — per-scene voice lines (${lines.length})`,
        attempts,
      };
    } catch (err) {
      attempts.push({ provider: p.info.name, ok: false, message: (err as Error).message.slice(0, 160) });
    }
  }
  return null;
}
