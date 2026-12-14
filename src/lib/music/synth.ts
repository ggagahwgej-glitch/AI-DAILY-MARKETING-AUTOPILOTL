/**
 * Procedural background music + sound-design synthesizer — renders three
 * original, royalty-free tracks and micro SFX (impact / whoosh / pop / riser)
 * as a 16-bit stereo WAV entirely in JS. No samples, no third-party audio, no
 * licensing surface: every note is synthesized from first principles, so the
 * tracks are copyright-free BY CONSTRUCTION.
 *
 * THREE TRACKS (the only music the videos ever use):
 *   0 "Sunrise Pop"   — bright major chords + plucky melody hook
 *   1 "Night Drive"   — moody minor pads + sparse lead, half-time groove
 *   2 "Festival House" — four-on-the-floor, offbeat bass, arp top line
 *
 * All three run on the same fixed grid (112 BPM) so the edit can cut ON the
 * beat regardless of which track a given day's pack uses: scene durations are
 * whole beat multiples and SFX sit on the same grid → photo changes land
 * exactly on the kick/snare hits (the retention trick).
 */

export interface SfxEvent {
  /** seconds from track start (should sit on the beat grid) */
  t: number;
  type: 'impact' | 'whoosh' | 'pop' | 'riser';
}

export interface MusicOptions {
  durationSec?: number;
  bpm?: number;
  /** 0..1 master peak (default 0.82) */
  peak?: number;
  /** micro sound-design events mixed over the beat */
  sfx?: SfxEvent[];
  /** which of the three tracks to render (0|1|2, default 0) */
  track?: number;
  /** render only the SFX layer over silence (default true = full bed) */
  bed?: boolean;
}

export const BPM = 112;
export const BEAT = 60 / BPM; // 0.5357s

/** The three fixed tracks — the only music the pipeline ever uses. */
export const TRACKS = [
  { id: 'sunrise-pop', name: 'Sunrise Pop' },
  { id: 'night-drive', name: 'Night Drive' },
  { id: 'festival-house', name: 'Festival House' },
] as const;

/**
 * Deterministic per-day track choice: the same day always uses the same track
 * (every regeneration of that day's pack stays consistent), days rotate
 * through the three so feeds don't repeat.
 */
export function trackIndexForDate(date: string): number {
  let h = 0;
  for (let i = 0; i < date.length; i++) h = (h + date.charCodeAt(i) * (i + 7)) % 997;
  return h % TRACKS.length;
}

const SR = 44100;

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

/** MIDI note → frequency. */
function nf(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

interface Note {
  /** beat offset within the bar (0..4) */
  step: number;
  midi: number;
  /** length in beats */
  dur: number;
}

interface TrackSpec {
  /** chord voicings per bar (4-bar loop), MIDI notes */
  chords: number[][];
  /** bass MIDI roots per bar */
  roots: number[];
  /** melody notes per bar (4-bar loop) */
  melody: Note[][];
  /** bass hit offsets in beats (per bar) */
  bassSteps: number[];
  kickSteps: number[];
  clapSteps: number[];
  hatSteps: number[];
  /** arp layer: chord tones cycling on 8ths (0 = off, else level) */
  arpLevel: number;
  /** house-style offbeat bass + stabs */
  houseStabs: boolean;
  padLevel: number;
  leadLevel: number;
  /** half-time: quieter hats, longer bass */
  moody: boolean;
}

// ── The three compositions (4-bar loops, 112 BPM) ────────────────────────────
const SPECS: TrackSpec[] = [
  // 0 — Sunrise Pop: C – G – Am – F, bright plucky melody
  {
    chords: [
      [60, 64, 67], // C  (C4 E4 G4)
      [59, 62, 67], // G  (B3 D4 G4)
      [57, 60, 64], // Am (A3 C4 E4)
      [53, 57, 60], // F  (F3 A3 C4)
    ],
    roots: [36, 31, 33, 29], // C2 G1 A1 F1
    melody: [
      [
        { step: 0, midi: 72, dur: 1 },
        { step: 1, midi: 76, dur: 0.5 },
        { step: 1.5, midi: 79, dur: 0.5 },
        { step: 2.5, midi: 76, dur: 1 },
      ],
      [
        { step: 0, midi: 74, dur: 1 },
        { step: 1, midi: 71, dur: 0.5 },
        { step: 2, midi: 67, dur: 1.5 },
      ],
      [
        { step: 0, midi: 69, dur: 1 },
        { step: 1, midi: 72, dur: 0.5 },
        { step: 1.5, midi: 76, dur: 1.5 },
      ],
      [
        { step: 0, midi: 77, dur: 0.5 },
        { step: 0.5, midi: 76, dur: 0.5 },
        { step: 1, midi: 74, dur: 1 },
        { step: 2, midi: 72, dur: 1.5 },
      ],
    ],
    bassSteps: [0, 1.5, 2.5, 3],
    kickSteps: [0, 2.5],
    clapSteps: [1, 3],
    hatSteps: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
    arpLevel: 0.1,
    houseStabs: false,
    padLevel: 0.16,
    leadLevel: 0.2,
    moody: false,
  },
  // 1 — Night Drive: Dm – Bb – F – C, sparse long lead, half-time groove
  {
    chords: [
      [62, 65, 69], // Dm (D4 F4 A4)
      [58, 62, 65], // Bb (Bb3 D4 F4)
      [57, 60, 65], // F  (A3 C4 F4)
      [60, 64, 67], // C  (C4 E4 G4)
    ],
    roots: [38, 34, 29, 36], // D2 Bb1 F1 C2
    melody: [
      [{ step: 0, midi: 74, dur: 2.5 }],
      [
        { step: 0, midi: 69, dur: 1.5 },
        { step: 2, midi: 65, dur: 2 },
      ],
      [{ step: 0, midi: 72, dur: 2.5 }],
      [
        { step: 0, midi: 71, dur: 1 },
        { step: 1.5, midi: 67, dur: 2.5 },
      ],
    ],
    bassSteps: [0, 2.5],
    kickSteps: [0, 3],
    clapSteps: [2],
    hatSteps: [0, 1, 2, 3],
    arpLevel: 0,
    houseStabs: false,
    padLevel: 0.22,
    leadLevel: 0.18,
    moody: true,
  },
  // 2 — Festival House: Am – F – C – G, four-on-floor, offbeat bass, arp line
  {
    chords: [
      [57, 60, 64], // Am
      [53, 57, 60], // F
      [60, 64, 67], // C
      [55, 59, 62], // G
    ],
    roots: [33, 29, 36, 31], // A1 F1 C2 G1
    melody: [
      [
        { step: 0, midi: 76, dur: 0.25 },
        { step: 0.25, midi: 79, dur: 0.25 },
        { step: 0.5, midi: 81, dur: 0.25 },
        { step: 0.75, midi: 79, dur: 0.25 },
        { step: 1.5, midi: 76, dur: 0.25 },
        { step: 1.75, midi: 79, dur: 0.25 },
        { step: 2.5, midi: 72, dur: 0.5 },
        { step: 3, midi: 76, dur: 0.5 },
      ],
      [
        { step: 0, midi: 72, dur: 0.25 },
        { step: 0.25, midi: 77, dur: 0.25 },
        { step: 0.5, midi: 81, dur: 0.25 },
        { step: 0.75, midi: 77, dur: 0.25 },
        { step: 1.5, midi: 72, dur: 0.25 },
        { step: 1.75, midi: 76, dur: 0.25 },
        { step: 2.5, midi: 69, dur: 0.5 },
        { step: 3, midi: 72, dur: 0.5 },
      ],
      [
        { step: 0, midi: 79, dur: 0.25 },
        { step: 0.25, midi: 76, dur: 0.25 },
        { step: 0.5, midi: 72, dur: 0.25 },
        { step: 0.75, midi: 76, dur: 0.25 },
        { step: 1.5, midi: 79, dur: 0.25 },
        { step: 1.75, midi: 84, dur: 0.25 },
        { step: 2.5, midi: 79, dur: 0.5 },
        { step: 3, midi: 76, dur: 0.5 },
      ],
      [
        { step: 0, midi: 74, dur: 0.25 },
        { step: 0.25, midi: 78, dur: 0.25 },
        { step: 0.5, midi: 83, dur: 0.25 },
        { step: 0.75, midi: 78, dur: 0.25 },
        { step: 1.5, midi: 74, dur: 0.25 },
        { step: 1.75, midi: 71, dur: 0.25 },
        { step: 2.5, midi: 74, dur: 0.5 },
        { step: 3, midi: 71, dur: 0.5 },
      ],
    ],
    bassSteps: [0.5, 1.5, 2.5, 3.5],
    kickSteps: [0, 1, 2, 3],
    clapSteps: [1, 3],
    hatSteps: [0.5, 1.5, 2.5, 3.5],
    arpLevel: 0,
    houseStabs: true,
    padLevel: 0.14,
    leadLevel: 0.16,
    moody: false,
  },
];

export function generateMusicWav(opts: MusicOptions = {}): Buffer {
  const durationSec = opts.durationSec ?? 40;
  const bpm = opts.bpm ?? BPM;
  const peak = opts.peak ?? 0.82;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const totalSamples = Math.ceil(durationSec * SR);
  const L = new Float64Array(totalSamples);
  const R = new Float64Array(totalSamples);
  const seed = { s: 123456789 };
  const spec = SPECS[clamp(opts.track ?? 0, 0, SPECS.length - 1) | 0];

  const add = (i: number, l: number, r: number) => {
    if (i >= 0 && i < totalSamples) {
      L[i] += l;
      R[i] += r;
    }
  };

  // ── Small synth voices ────────────────────────────────────────────────────
  const kickAt = (t0: number, level: number) => {
    const s0 = Math.round(t0 * SR);
    for (let s = 0; s < 0.16 * SR; s++) {
      const t = s / SR;
      const f = 52 + 90 * Math.exp(-t * 34);
      const e = Math.exp(-t * 19);
      const v = Math.sin(2 * Math.PI * f * t) * e * level;
      add(s0 + s, v, v);
    }
  };
  const clapAt = (t0: number, level: number, bodyHz: number) => {
    const s0 = Math.round(t0 * SR);
    for (let s = 0; s < 0.12 * SR; s++) {
      const t = s / SR;
      const e = Math.exp(-t * 26);
      const body = Math.sin(2 * Math.PI * bodyHz * t) * 0.25;
      const v = (noise(seed) * 0.55 + body) * e * level;
      add(s0 + s, v * 1.0, v * 0.92);
    }
  };
  const hatAt = (t0: number, level: number, open: boolean) => {
    const s0 = Math.round(t0 * SR);
    const dur = open ? 0.09 : 0.04;
    for (let s = 0; s < dur * SR; s++) {
      const t = s / SR;
      const e = Math.exp(-t * (open ? 42 : 90));
      const v = noise(seed) * e * level;
      add(s0 + s, v * 0.8, v * 1.1);
    }
  };
  const bassNote = (freq: number, t0: number, dur: number, level: number, moody: boolean) => {
    const s0 = Math.round(t0 * SR);
    for (let s = 0; s < dur * SR; s++) {
      const t = s / SR;
      const e = moody
        ? env(t, 0.02, 0.1, 0.85, Math.min(0.3, dur * 0.35), dur)
        : Math.exp(-t * 7) * env(t, 0.004, 0.05, 0.85, 0.12, dur);
      const v = (Math.sin(2 * Math.PI * freq * t) * 0.5 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.12) * e * level;
      add(s0 + s, v, v);
    }
  };
  const padChord = (freqs: number[], t0: number, dur: number, level: number) => {
    const s0 = Math.round(t0 * SR);
    for (let s = 0; s < dur * SR; s++) {
      const t = s / SR;
      const e = env(t, 0.25, 0.3, 0.75, 0.5, dur);
      let v = 0;
      freqs.forEach((f, k) => {
        v += Math.sin(2 * Math.PI * f * t + k * 0.7) * (1 / (k + 1.6));
      });
      add(s0 + s, v * e * level * 0.9, v * e * level * 1.0);
    }
  };
  // plucky synth (arp / stabs): saw-ish transient
  const pluck = (freq: number, t0: number, dur: number, level: number, pan: number) => {
    const s0 = Math.round(t0 * SR);
    for (let s = 0; s < dur * SR; s++) {
      const t = s / SR;
      const e = Math.exp(-t * 11) * env(t, 0.003, 0.04, 0.6, 0.08, dur);
      const v =
        (Math.sin(2 * Math.PI * freq * t) * 0.55 +
          Math.sin(2 * Math.PI * freq * 2 * t) * 0.28 +
          Math.sin(2 * Math.PI * freq * 3 * t) * 0.1) *
        e *
        level;
      add(s0 + s, v * (1 - pan * 0.45), v * (1 + pan * 0.45));
    }
  };
  // soft lead (melody): rounded tone with slow attack
  const lead = (freq: number, t0: number, dur: number, level: number) => {
    const s0 = Math.round(t0 * SR);
    for (let s = 0; s < dur * SR; s++) {
      const t = s / SR;
      const e = env(t, 0.03, 0.12, 0.8, Math.min(0.25, dur * 0.3), dur);
      const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t);
      const v =
        (Math.sin(2 * Math.PI * freq * vib * t) * 0.62 +
          Math.sin(2 * Math.PI * freq * 2 * t) * 0.22 +
          Math.sin(2 * Math.PI * freq * 3 * t) * 0.08) *
        e *
        level;
      add(s0 + s, v * 1.05, v * 0.95);
    }
  };

  // ── Arrangement: 4-bar loops (skipped in SFX-only mode) ───────────────────
  const nBars = opts.bed === false ? 0 : Math.ceil(durationSec / bar) + 1;
  for (let b = 0; b < nBars; b++) {
    const bi = b % 4;
    const chord = spec.chords[bi].map(nf);
    const root = nf(spec.roots[bi]);
    const barStart = b * bar;

    // pad
    padChord(chord, barStart, bar, spec.padLevel);

    // bass
    for (const st of spec.bassSteps) {
      bassNote(root, barStart + st * beat, (spec.moody ? 1.9 : 0.34) * beat * (spec.moody ? 1 : 1), spec.moody ? 0.4 : 0.42, spec.moody);
    }
    if (spec.houseStabs) {
      // house: extra short octave-up bass ticks between the main hits
      for (const st of [1, 2, 3]) {
        bassNote(root * 2, barStart + (st + 0.75) * beat, 0.12, 0.16, false);
      }
    }

    // kick / clap / hats
    for (const st of spec.kickSteps) kickAt(barStart + st * beat, spec.moody ? 0.62 : spec.houseStabs ? 0.62 : 0.72);
    for (const st of spec.clapSteps) clapAt(barStart + st * beat, spec.moody ? 0.3 : 0.36, spec.moody ? 175 : 190);
    spec.hatSteps.forEach((st, hi) => {
      const open = spec.houseStabs && st % 1 === 0.5;
      hatAt(barStart + st * beat, spec.moody ? (hi % 2 === 0 ? 0.09 : 0.05) : st % 1 === 0.5 ? 0.12 : 0.075, open);
    });
    // 16th hat ghost layer for the house track (drive)
    if (spec.houseStabs) {
      for (let h = 0; h < 16; h++) {
        if (h % 4 === 2) hatAt(barStart + h * 0.25 * beat, 0.04, false);
      }
    }
    // fill at the end of every 4-bar cycle (momentum into the loop restart)
    if (b % 4 === 3) {
      for (let f = 0; f < 4; f++) {
        clapAt(barStart + (3 + f * 0.25) * beat, 0.14 + f * 0.05, 150 + f * 30);
      }
    }

    // melody / top line
    for (const n of spec.melody[bi]) {
      lead(nf(n.midi), barStart + n.step * beat, n.dur * beat, spec.leadLevel);
    }

    // arp layer (Sunrise Pop): chord tones cycling on 8ths
    if (spec.arpLevel > 0) {
      for (let h = 0; h < 8; h++) {
        const tone = chord[h % chord.length] * (h >= 4 ? 2 : 1);
        pluck(tone, barStart + h * 0.5 * beat, 0.32, spec.arpLevel, h % 2 === 0 ? -0.35 : 0.35);
      }
    }
    // house stabs: offbeat chord hits
    if (spec.houseStabs) {
      for (const st of [1.5, 3.5]) {
        chord.forEach((f, k) => pluck(f * 2, barStart + st * beat, 0.22, 0.09 - k * 0.015, k === 1 ? 0.3 : -0.2));
      }
    }
  }

  // ── Micro SFX (whoosh / pop / impact / riser) on the same grid ──
  for (const ev of opts.sfx ?? []) {
    const s0 = Math.round(ev.t * SR);
    if (ev.type === 'impact') {
      // deep boom + transient crack — the hook "sound drop"
      for (let s = 0; s < 0.55 * SR; s++) {
        const t = s / SR;
        const e = Math.exp(-t * 7.5);
        const v = (Math.sin(2 * Math.PI * (58 - 26 * t) * t) * 0.85 + noise(seed) * Math.exp(-t * 40) * 0.35) * e * 1.25;
        add(s0 + s, v, v);
      }
    } else if (ev.type === 'whoosh') {
      // band-swept noise — transition air
      for (let s = 0; s < 0.38 * SR; s++) {
        const t = s / SR;
        const e = Math.sin((Math.PI * t) / 0.38); // swell in+out
        const n = noise(seed);
        const sweep = Math.sin(2 * Math.PI * (1400 + 2200 * (t / 0.38)) * t) * 0.35;
        const v = (n * 0.55 + sweep) * e * 0.30;
        add(s0 + s, v * 1.15, v * 0.85);
      }
    } else if (ev.type === 'pop') {
      // tiny pitch-drop blip — text reveal tick
      for (let s = 0; s < 0.09 * SR; s++) {
        const t = s / SR;
        const f = 780 * Math.exp(-t * 16) + 260;
        const e = Math.exp(-t * 28);
        const v = Math.sin(2 * Math.PI * f * t) * e * 0.32;
        add(s0 + s, v * 0.9, v * 1.0);
      }
    } else if (ev.type === 'riser') {
      // noise swell + upward sweep — pre-payoff tension (swell builds early
      // enough to be audible mid-riser, not only on the last frame)
      for (let s = 0; s < 0.85 * SR; s++) {
        const t = s / SR;
        const p = t / 0.85;
        const e = Math.pow(p, 1.2);
        const sweep = Math.sin(2 * Math.PI * (220 + 620 * p) * t) * 0.4;
        const v = (noise(seed) * 0.4 + sweep) * e * 0.58;
        add(s0 + s, v, v * 1.1);
      }
    }
  }

  // ── Master: soft clip + normalize + tiny edge fades (loop-friendly) ──
  let maxAbs = 0;
  for (let i = 0; i < totalSamples; i++) {
    L[i] = Math.tanh(L[i] * 1.25);
    R[i] = Math.tanh(R[i] * 1.25);
    maxAbs = Math.max(maxAbs, Math.abs(L[i]), Math.abs(R[i]));
  }
  const g = maxAbs > 0 ? peak / maxAbs : 1;
  const fadeIn = Math.round(0.12 * SR);
  const fadeOut = Math.round(0.25 * SR);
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
