/**
 * Microsoft Edge Neural TTS — 100% free, no API key, no login.
 * Uses the same keyless endpoint the Edge browser's "Read aloud" uses, via
 * `node-edge-tts`. Indian neural voices by default (the store's audience is
 * India); Hindi text uses the real Hindi female voice (hi-IN-SwaraNeural) —
 * the owner: "Hindi bohot weak… British accent jesa lag raha hai".
 *
 * FEMALE VOICES ONLY — male voices are BANNED (owner: "Robot jesa bilkul nahi",
 * "Female ka bas"). Never add a male voice here.
 *
 * NOTE: this is a network service at runtime. Every caller must treat
 * failure as non-fatal (the pipeline falls back through the other engines).
 */

import { EdgeTTS } from 'node-edge-tts';

export const EDGE_VOICES = {
  female: 'en-IN-NeerjaNeural', // Indian English female
  hindi: 'hi-IN-SwaraNeural', // HINDI female — real Hindi diction
  swara: 'en-IN-SwaraNeural', // Indian English female (same persona)
  jenny: 'en-US-JennyNeural', // US English female
} as const;

/** The only voices allowed to render. Everything else falls back to `female`. */
const ALLOWED = new Set<string>(Object.values(EDGE_VOICES));

const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

export async function edgeTtsSynth(
  text: string,
  opts: { voice?: string; rate?: string; outputFormat?: string } = {},
): Promise<Buffer> {
  const voice = opts.voice && ALLOWED.has(opts.voice) ? opts.voice : EDGE_VOICES.female;
  // Match the synthesis language to the voice (hi-IN-SwaraNeural speaks Hindi).
  const lang = `${voice.split('-').slice(0, 2).join('-')}`;
  const tts = new EdgeTTS({
    voice,
    lang,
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
