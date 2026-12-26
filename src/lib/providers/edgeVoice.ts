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
  opts: { voice?: string; rate?: string } = {},
): Promise<Buffer> {
  const voice = opts.voice && Object.values(EDGE_VOICES).includes(opts.voice as never)
    ? opts.voice
    : EDGE_VOICES.female;
  const tts = new EdgeTTS({
    voice,
    lang: 'en-IN',
    outputFormat: OUTPUT_FORMAT,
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

/**
 * Synthesize one audio segment PER LINE (voice-driven sync): each scene's
 * spoken line is its own TTS call so the assembler can measure its real
 * duration and size the scene to the speech. Lines run 3-at-a-time (the
 * calls are independent) and the FIRST voice that works for a line is used —
 * in practice Neerja answers every line, keeping one consistent voice.
 */
export async function edgeTtsSegments(
  lines: string[],
): Promise<{ segments: Buffer[]; voices: string[] }> {
  const segments: Buffer[] = new Array(lines.length);
  const voices: string[] = new Array(lines.length);
  let next = 0;
  const worker = async () => {
    while (next < lines.length) {
      const i = next++;
      const { audio, voice } = await edgeTtsWithFallback(lines[i]);
      segments[i] = audio;
      voices[i] = voice;
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, lines.length) }, worker));
  return { segments, voices };
}
