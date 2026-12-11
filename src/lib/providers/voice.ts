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
 * must fall through to TTSMaker / Azure / manual recording.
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
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw new Error(`StreamElements TTS error ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 500) throw new Error('StreamElements returned no usable audio');
    return { audio: buf, contentType: 'audio/mpeg', ext: 'mp3', note: `StreamElements ${voice} (free, no key)` };
  },
};

export const elevenlabs: { info: ProviderInfo; run: (text: string, s: VoiceSettings) => Promise<VoiceOutput> } = {
  info: providerInfo('elevenlabs')!,
  run: async (text, settings) => {
    const key = await resolveSecret('ELEVENLABS_API_KEY');
    if (!key) throw new Error('ELEVENLABS_API_KEY not configured');
    // Multilingual v2 voice; default public voice id "Rachel" unless user chose one
    const voiceId = settings.voiceId && settings.voiceId.startsWith('eleven:') ? settings.voiceId.replace('eleven:', '') : '21m00Tcm4TlvDq8ikWAM';
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({
        text,
        model_id: 'eleven_multilingual_v2',
        voice_settings: { stability: settings.voiceStyle === 'calm' ? 0.7 : 0.45, similarity_boost: 0.75 },
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`ElevenLabs API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return { audio: Buffer.from(await res.arrayBuffer()), contentType: 'audio/mpeg', ext: 'mp3', note: `ElevenLabs (${settings.voiceStyle})` };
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
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw new Error(`TTSMaker API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { status?: number; audio_file_url?: string; message?: string };
    if (data.status !== 1 || !data.audio_file_url) throw new Error(`TTSMaker: ${data.message ?? 'no audio returned'}`);
    const audioRes = await fetch(data.audio_file_url, { signal: AbortSignal.timeout(45000) });
    if (!audioRes.ok) throw new Error(`TTSMaker audio download failed: ${audioRes.status}`);
    return { audio: Buffer.from(await audioRes.arrayBuffer()), contentType: 'audio/mpeg', ext: 'mp3', note: `TTSMaker (${langTag(settings.language)})` };
  },
};

export const azureSpeech: { info: ProviderInfo; run: (text: string, s: VoiceSettings) => Promise<VoiceOutput> } = {
  info: providerInfo('azure-speech')!,
  run: async (text, settings) => {
    const key = await resolveSecret('AZURE_SPEECH_KEY');
    const region = await resolveSecret('AZURE_SPEECH_REGION');
    if (!key || !region) throw new Error('AZURE_SPEECH_KEY / AZURE_SPEECH_REGION not configured');
    const lang = langTag(settings.language);
    const voiceName =
      settings.voiceId && settings.voiceId.startsWith('azure:') ? settings.voiceId.replace('azure:', '') : `${lang}-Neural2A`;
    const rate = settings.voiceStyle === 'energetic' ? '+12%' : settings.voiceStyle === 'calm' ? '-10%' : '+0%';
    const ssml = `<speak version="1.0" xml:lang="${lang}"><voice name="${voiceName}"><prosody rate="${rate}">${text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')}</prosody></voice></speak>`;
    const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-16khz-128kbitrate-mono-mp3',
        'User-Agent': 'AIMarketingAutopilot',
      },
      body: ssml,
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw new Error(`Azure Speech error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return { audio: Buffer.from(await res.arrayBuffer()), contentType: 'audio/mpeg', ext: 'mp3', note: `Azure Speech (${voiceName})` };
  },
};

export function voiceStyleDescription(settings: VoiceSettings): string {
  return `${styleHint(settings.voiceStyle)} — ${langTag(settings.language)}`;
}
