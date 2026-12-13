/**
 * Procedural background music synthesizer — renders a royalty-free beat as a
 * 16-bit stereo WAV entirely in JS (no samples, no licensing surface).
 *
 * Style: light upbeat lo-fi pop for social reels — soft kick, clap, hats,
 * a round bassline and warm chord pads over an Am–F–C–G progression.
 */

export interface MusicOptions {
  durationSec?: number;
  bpm?: number;
  /** 0..1 master peak (default 0.82) */
  peak?: number;
}

const SR = 44100;

// Am – F – C – G, one bar each, looping. Frequencies: A2, F2, C3, G2 roots.
const PROG = [
  { root: 110.0, third: 130.81, fifth: 164.81 }, // Am
  { root: 87.31, third: 103.83, fifth: 130.81 }, // F
  { root: 98.0, third: 123.47, fifth: 146.83 }, // C/G voicing (root G2? no — C)
  { root: 98.0, third: 123.47, fifth: 146.83 }, // G
];
// Fix chord 3 to C: root C3=130.81? Use lower voicings for pads:
const CHORDS = [
  { root: 55.0, pad: [220.0, 261.63, 329.63] }, // Am (A1 root, A3 C4 E4)
  { root: 43.65, pad: [174.61, 220.0, 261.63] }, // F (F1, F3 A3 C4)
  { root: 65.41, pad: [196.0, 261.63, 329.63] }, // C (C2, G3 C4 E4)
  { root: 49.0, pad: [196.0, 246.94, 293.66] }, // G (G1, G3 B3 D4)
];

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function env(t: number, attack: number, decay: number, sustain: number, release: number, dur: number): number {
  if (t < attack) return t / attack;
  if (t < attack + decay) return 1 - (1 - sustain) * ((t - attack) / decay);
  if (t < dur - release) return sustain;
  if (t < dur) return sustain * (1 - (t - (dur - release)) / release);
  return 0;
}

function noise(seedRef: { s: number }): number {
  // xorshift — deterministic noise
  let x = seedRef.s;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  seedRef.s = x;
  return ((x >>> 0) / 0xffffffff) * 2 - 1;
}

export function generateMusicWav(opts: MusicOptions = {}): Buffer {
  const durationSec = opts.durationSec ?? 40;
  const bpm = opts.bpm ?? 112;
  const peak = opts.peak ?? 0.82;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const totalSamples = Math.ceil(durationSec * SR);
  const L = new Float64Array(totalSamples);
  const R = new Float64Array(totalSamples);
  const seed = { s: 123456789 };

  const add = (i: number, l: number, r: number) => {
    if (i >= 0 && i < totalSamples) {
      L[i] += l;
      R[i] += r;
    }
  };

  const nBars = Math.ceil(durationSec / bar) + 1;
  for (let b = 0; b < nBars; b++) {
    const chord = CHORDS[b % CHORDS.length];
    const barStart = b * bar;
    const barSamples = Math.round(bar * SR);

    // ── Chord pad (whole bar, soft attack) ──
    for (let s = 0; s < barSamples; s++) {
      const t = s / SR;
      const e = env(t, 0.25, 0.3, 0.75, 0.5, bar);
      const idx = Math.round((barStart + t) * SR);
      let v = 0;
      chord.pad.forEach((f, k) => {
        v += Math.sin(2 * Math.PI * f * t + k * 0.7) * (0.16 / (k + 1.6));
      });
      // gentle stereo width
      add(idx, v * e * 0.9, v * e * 1.0);
    }

    // ── Bass: root on 1 and the "and" of 2, plus beat 4 ──
    const bassHits = [0, 1.5, 2.5, 3].map((x) => x * beat);
    for (const ht of bassHits) {
      const dur = 0.34;
      const s0 = Math.round((barStart + ht) * SR);
      for (let s = 0; s < dur * SR; s++) {
        const t = s / SR;
        const e = Math.exp(-t * 7) * env(t, 0.004, 0.05, 0.85, 0.12, dur);
        const v = (Math.sin(2 * Math.PI * chord.root * t) * 0.5 + Math.sin(2 * Math.PI * chord.root * 2 * t) * 0.12) * e * 0.42;
        add(s0 + s, v, v);
      }
    }

    // ── Kick: beats 1 and 3 (+ a ghost on the "and" of 3) ──
    const kicks = [0, 2, 3.5].map((x) => x * beat);
    for (const ht of kicks) {
      const s0 = Math.round((barStart + ht) * SR);
      for (let s = 0; s < 0.16 * SR; s++) {
        const t = s / SR;
        const f = 52 + 90 * Math.exp(-t * 34);
        const e = Math.exp(-t * 19);
        const v = Math.sin(2 * Math.PI * f * t) * e * 0.72;
        add(s0 + s, v, v);
      }
    }

    // ── Clap/snare: beats 2 and 4 ──
    for (const ht of [1, 3].map((x) => x * beat)) {
      const s0 = Math.round((barStart + ht) * SR);
      for (let s = 0; s < 0.12 * SR; s++) {
        const t = s / SR;
        const e = Math.exp(-t * 26);
        const body = Math.sin(2 * Math.PI * 190 * t) * 0.25;
        const v = (noise(seed) * 0.55 + body) * e * 0.36;
        add(s0 + s, v * 1.0, v * 0.92);
      }
    }

    // ── Hats: 8ths, accents on the offbeats ──
    for (let h = 0; h < 8; h++) {
      const ht = h * beat * 0.5;
      const s0 = Math.round((barStart + ht) * SR);
      const amp = h % 2 === 1 ? 0.12 : 0.075;
      for (let s = 0; s < 0.04 * SR; s++) {
        const t = s / SR;
        const e = Math.exp(-t * 90);
        const v = noise(seed) * e * amp;
        add(s0 + s, v * 0.8, v * 1.1);
      }
    }
  }

  // ── Master: soft clip + normalize + short fades ──
  let maxAbs = 0;
  for (let i = 0; i < totalSamples; i++) {
    L[i] = Math.tanh(L[i] * 1.25);
    R[i] = Math.tanh(R[i] * 1.25);
    maxAbs = Math.max(maxAbs, Math.abs(L[i]), Math.abs(R[i]));
  }
  const g = maxAbs > 0 ? peak / maxAbs : 1;
  const fadeIn = Math.round(0.8 * SR);
  const fadeOut = Math.round(1.6 * SR);
  for (let i = 0; i < totalSamples; i++) {
    let f = 1;
    if (i < fadeIn) f = i / fadeIn;
    if (i > totalSamples - fadeOut) f = Math.min(f, (totalSamples - i) / fadeOut);
    L[i] *= g * f;
    R[i] *= g * f;
  }

  // ── WAV (16-bit stereo PCM) ──
  const dataBytes = totalSamples * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // stereo
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < totalSamples; i++) {
    buf.writeInt16LE(Math.round(clamp(L[i], -1, 1) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(clamp(R[i], -1, 1) * 32767), 44 + i * 4 + 2);
  }
  return buf;
}
