/**
 * Microsoft Edge Neural TTS — 100% free, no API key, no login.
 * Uses the same keyless endpoint the Edge browser's "Read aloud" uses, via
 * `node-edge-tts`. Indian English neural voices by default (the store's
 * audience is India).
 *
 * NOTE: this is a network service at runtime. Every caller must treat
 * failure as non-fatal (the pipeline falls back to music-only video, and the
 * UI falls back to the client-side window.speechSynthesis preview).
 */

import { EdgeTTS } from 'node-edge-tts';

export const EDGE_VOICES = {
  female: 'en-IN-NeerjaNeural',
  male: 'en-IN-PrabhatNeural',
} as const;

const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

export async function edgeTtsSynth(
  text: string,
  opts: { voice?: string; rate?: string; outputFormat?: string } = {},
): Promise<Buffer> {
  const voice = opts.voice && Object.values(EDGE_VOICES).includes(opts.voice as never)
    ? opts.voice
    : EDGE_VOICES.female;
  const tts = new EdgeTTS({
    voice,
    lang: 'en-IN',
    outputFormat: opts.outputFormat ?? OUTPUT_FORMAT,
    rate: opts.rate ?? '+0%',
    timeout: 25000,
  });
  const chunks: Buffer[] = [];
  for await (const part of tts.streamAudio(text)) {
    if (Buffer.isBuffer(part)) chunks.push(part);
  }
  const audio = Buffer.concat(chunks);
  if (audio.length < 1024) throw new Error('Edge TTS returned empty audio');
  return audio;
}

/** Try the Indian English voices in order; first success wins. */
export async function edgeTtsWithFallback(text: string): Promise<{ audio: Buffer; voice: string }> {
  let lastErr: Error | null = null;
  for (const voice of [EDGE_VOICES.female, EDGE_VOICES.male]) {
    try {
      const audio = await edgeTtsSynth(text, { voice });
      return { audio, voice };
    } catch (err) {
      lastErr = err as Error;
    }
  }
  throw lastErr ?? new Error('Edge TTS failed');
}
