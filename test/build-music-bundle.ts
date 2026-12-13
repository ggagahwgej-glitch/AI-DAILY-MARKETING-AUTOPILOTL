/**
 * Builds the local royalty-free music bundle in /public/music/:
 * 5 original lo-fi / ambient tracks (synthesized from first principles —
 * copyright-free BY CONSTRUCTION, safe for Reels/Shorts/Facebook).
 *
 * Run: npx tsx test/build-music-bundle.ts
 */

import fs from 'fs/promises';
import path from 'path';
import { runFfmpeg } from '../src/lib/video/assemble';

const SR = 44100;
const BPM = 112; // half-time feel → sounds like slow lofi, keeps the edit grid
const BEAT = 60 / BPM;

function nf(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function env(t: number, a: number, d: number, s: number, r: number, dur: number): number {
  if (t < a) return t / a;
  if (t < a + d) return 1 - (1 - s) * ((t - a) / d);
  if (t < dur - r) return s;
  if (t < dur) return s * (1 - (t - (dur - r)) / r);
  return 0;
}

function makeNoise(seedRef: { s: number }): number {
  let x = seedRef.s;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  seedRef.s = x;
  return ((x >>> 0) / 0xffffffff) * 2 - 1;
}

interface TrackDef {
  file: string;
  chords: number[][]; // 4 bars of 7th-chord voicings (MIDI)
  roots: number[];
  melody: Array<Array<{ step: number; midi: number; dur: number }>>;
  vinyl: number;
}

const TRACKS: TrackDef[] = [
  {
    file: 'lofi-cafe-mornings',
    chords: [
      [60, 64, 67, 71], // Cmaj7
      [57, 60, 64, 67], // Am7
      [53, 57, 60, 64], // Fmaj7
      [55, 59, 62, 66], // G7
    ],
    roots: [36, 33, 29, 31],
    melody: [
      [{ step: 0, midi: 76, dur: 1.6 }, { step: 2, midi: 72, dur: 1.4 }],
      [{ step: 0.5, midi: 74, dur: 1.8 }],
      [{ step: 0, midi: 72, dur: 1.2 }, { step: 1.5, midi: 69, dur: 1.8 }],
      [{ step: 1, midi: 71, dur: 2.2 }],
    ],
    vinyl: 0.05,
  },
  {
    file: 'lofi-rainy-window',
    chords: [
      [62, 65, 69, 72], // Dm7
      [58, 62, 65, 69], // Bbmaj7
      [60, 64, 67, 71], // Cmaj7
      [57, 60, 64, 67], // Am7
    ],
    roots: [38, 34, 36, 33],
    melody: [
      [{ step: 0, midi: 74, dur: 2.4 }],
      [{ step: 1, midi: 72, dur: 1.6 }, { step: 3, midi: 69, dur: 1 }],
      [{ step: 0, midi: 76, dur: 2 }],
      [{ step: 0.5, midi: 72, dur: 2.6 }],
    ],
    vinyl: 0.07,
  },
  {
    file: 'ambient-study-glow',
    chords: [
      [57, 60, 64, 67], // Am7
      [53, 57, 60, 64], // Fmaj7
      [55, 59, 62, 67], // Gsus/G
      [52, 55, 59, 64], // Em7
    ],
    roots: [33, 29, 31, 28],
    melody: [
      [{ step: 0, midi: 76, dur: 2.8 }],
      [{ step: 2, midi: 77, dur: 1.8 }],
      [{ step: 0, midi: 74, dur: 1.6 }, { step: 2, midi: 79, dur: 1.8 }],
      [{ step: 0.5, midi: 76, dur: 2.6 }],
    ],
    vinyl: 0.04,
  },
  {
    file: 'lofi-late-night-desk',
    chords: [
      [65, 69, 72, 76], // Fmaj7 high
      [64, 67, 71, 74], // Em7-ish
      [62, 65, 69, 72], // Dm7
      [60, 64, 67, 71], // Cmaj7
    ],
    roots: [29, 28, 26, 36],
    melody: [
      [{ step: 1, midi: 81, dur: 1.8 }],
      [{ step: 0, midi: 79, dur: 2.2 }],
      [{ step: 0.5, midi: 77, dur: 1.6 }, { step: 2.5, midi: 74, dur: 1.4 }],
      [{ step: 0, midi: 72, dur: 2.8 }],
    ],
    vinyl: 0.06,
  },
  {
    file: 'ambient-morning-drift',
    chords: [
      [60, 64, 67, 72], // Cmaj
      [59, 62, 66, 71], // G/B-ish
      [57, 60, 64, 69], // Am
      [53, 57, 60, 65], // Fmaj
    ],
    roots: [36, 35, 33, 29],
    melody: [
      [{ step: 0, midi: 79, dur: 2.2 }],
      [{ step: 1, midi: 76, dur: 2 }],
      [{ step: 0, midi: 72, dur: 1.4 }, { step: 2, midi: 76, dur: 1.8 }],
      [{ step: 0.5, midi: 74, dur: 2.6 }],
    ],
    vinyl: 0.05,
  },
];

function renderTrack(def: TrackDef, durationSec: number): Buffer {
  const bar = BEAT * 4;
  const total = Math.ceil(durationSec * SR);
  const L = new Float64Array(total);
  const R = new Float64Array(total);
  const seed = { s: 987654321 };
  const add = (i: number, l: number, r: number) => {
    if (i >= 0 && i < total) {
      L[i] += l;
      R[i] += r;
    }
  };

  const nBars = Math.ceil(durationSec / bar) + 1;
  for (let b = 0; b < nBars; b++) {
    const bi = b % 4;
    const barStart = b * bar;
    const chord = def.chords[bi].map(nf);
    const root = nf(def.roots[bi]);

    // warm pad (detuned sines, slow swell)
    const barSamples = Math.round(bar * SR);
    for (let s = 0; s < barSamples; s++) {
      const t = s / SR;
      const e = env(t, 0.5, 0.4, 0.8, 0.7, bar);
      let v = 0;
      chord.forEach((f, k) => {
        v += Math.sin(2 * Math.PI * f * t + k * 0.9) * (0.16 / (k + 1.5));
        v += Math.sin(2 * Math.PI * f * 1.003 * t + k * 1.7) * (0.07 / (k + 1.5));
      });
      add(Math.round((barStart + t) * SR), v * e, v * e * 1.02);
    }

    // sub bass — long root on 1, soft fifth on 3
    for (const [st, f, dur] of [[0, root, 1.8], [2, root * 1.5, 1.4]] as Array<[number, number, number]>) {
      const s0 = Math.round((barStart + st * BEAT) * SR);
      for (let s = 0; s < dur * BEAT * SR; s++) {
        const t = s / SR;
        const e = env(t, 0.04, 0.2, 0.75, 0.35, dur * BEAT);
        const v = (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 2 * t) * 0.08) * e * 0.4;
        add(s0 + s, v, v);
      }
    }

    // soft kick on 1 and 3 (half-time), brush hat on offbeats
    for (const st of [0, 2]) {
      const s0 = Math.round((barStart + st * BEAT) * SR);
      for (let s = 0; s < 0.14 * SR; s++) {
        const t = s / SR;
        const f = 50 + 70 * Math.exp(-t * 30);
        const v = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 22) * 0.5;
        add(s0 + s, v, v);
      }
    }
    for (const st of [1, 3]) {
      const s0 = Math.round((barStart + st * BEAT) * SR);
      for (let s = 0; s < 0.06 * SR; s++) {
        const t = s / SR;
        const v = makeNoise(seed) * Math.exp(-t * 60) * 0.07;
        add(s0 + s, v * 0.9, v * 1.1);
      }
    }

    // melody — soft bell (sine + octave), long decays
    for (const n of def.melody[bi]) {
      const s0 = Math.round((barStart + n.step * BEAT) * SR);
      const dur = n.dur * BEAT;
      for (let s = 0; s < dur * SR; s++) {
        const t = s / SR;
        const e = env(t, 0.06, 0.5, 0.55, 0.6, dur);
        const f = nf(n.midi);
        const v = (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 2 * t) * 0.16 + Math.sin(2 * Math.PI * f * 3.01 * t) * 0.05) * e * 0.16;
        add(s0 + s, v * 1.02, v * 0.98);
      }
    }
  }

  // vinyl-ish crackle floor (deterministic)
  for (let i = 0; i < total; i++) {
    const n = makeNoise(seed) * def.vinyl * (Math.random() < 0.0006 ? 6 : 1) * 0.32;
    L[i] += n;
    R[i] += n * 0.9;
  }

  // master
  let maxAbs = 0;
  for (let i = 0; i < total; i++) {
    L[i] = Math.tanh(L[i] * 1.2);
    R[i] = Math.tanh(R[i] * 1.2);
    maxAbs = Math.max(maxAbs, Math.abs(L[i]), Math.abs(R[i]));
  }
  const g = maxAbs > 0 ? 0.8 / maxAbs : 1;
  const fi = Math.round(0.4 * SR);
  const fo = Math.round(1.2 * SR);
  for (let i = 0; i < total; i++) {
    let f = 1;
    if (i < fi) f = i / fi;
    if (i > total - fo) f = Math.min(f, (total - i) / fo);
    L[i] *= g * f;
    R[i] *= g * f;
  }

  const dataBytes = total * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < total; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 44 + i * 4 + 2);
  }
  return buf;
}

async function main() {
  const outDir = path.join(process.cwd(), 'public', 'music');
  await fs.mkdir(outDir, { recursive: true });
  for (const def of TRACKS) {
    const wav = renderTrack(def, 42);
    const wavPath = path.join(outDir, `${def.file}.wav`);
    const mp3Path = path.join(outDir, `${def.file}.mp3`);
    await fs.writeFile(wavPath, wav);
    const r = await runFfmpeg(['-y', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', '128k', mp3Path]);
    if (r.code !== 0) throw new Error(`mp3 encode failed for ${def.file}: ${r.stderr.slice(-200)}`);
    await fs.unlink(wavPath);
    const st = await fs.stat(mp3Path);
    console.log(`${def.file}.mp3 ${(st.size / 1024).toFixed(0)}KB`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
