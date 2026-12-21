// ── SCRIPT-DRIVEN PRODUCTION SYNC (Task 28) ─────────────────────────────────
// The Hook Script Writer's output is the MASTER TIMELINE of the video: what
// the voice says (and how fast/slow), when the cuts hit, which camera move
// fires, and where the SFX land — ALL derive from its segments. ("Video me
// edits, lekhna, voice — sab script ke aadhar pe banega.")
//
// Quota-safe by design: exactly ONE TTS synthesis for the whole script; every
// per-line shaping step is local ffmpeg (split at natural pauses → atempo-fit
// each line into its own window → concat on the 30.0s grid).

import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { runFfmpeg } from './ffmpeg';
import type { TransitionKind } from './motion/stylePack';
import type { CameraPreset } from './motion/camera';

export interface ScriptLine {
  t: string;
  line: string;
  beat: string;
  direction: string;
}

export interface LineTiming {
  start: number;
  end: number;
  /** Expressive speaking rate for this line (fast/slow per the delivery note). */
  rate: number;
}

export type SfxType = 'impact' | 'whoosh' | 'pop' | 'riser';

export interface BeatEdit {
  transition: TransitionKind | 'cut';
  camera: CameraPreset;
  textAnim: 'slam' | 'pop' | 'slideUp';
  sfx: SfxType;
}

/** Locked shorts length (Task-13: ONLY 30.0s). */
export const SCRIPT_TOTAL_SEC = 90.0; // Task-30: owner — '>1 min, <2 min, COMPLETE voice must fit'. Target 90s; video follows the voice if longer (cap 118s).

/**
 * Speaking rate from the delivery direction + beat. The voice speeds up on
 * punchy/urgent lines, slows down on whispered/mysterious ones — the "fast
 * slow" pacing the owner asked for, per LINE not per video.
 */
export function rateForLine(direction: string, beat: string): number {
  const d = `${direction ?? ''} ${beat ?? ''}`.toLowerCase();
  if (/\b(fast|quick|rapid)\b/.test(d)) return 1.12;
  if (/\bpunchy\b/.test(d)) return 1.08;
  if (/\burgent\b/.test(d)) return 1.06;
  if (/\bexcited|pumped|big energy\b/.test(d)) return 1.04;
  if (/\bwhisper|mysteri|dramatic|slow\b/.test(d)) return 0.92;
  if (/\bbuild-?up|escalate\b/.test(d)) return 0.96;
  return 1.0;
}

/**
 * The script's own timeline: every line's window is weighted by its length and
 * expressive rate, then normalized to exactly 30.0s — whispered lines get more
 * room, punchy lines bite off less, and the last line always ends on the grid.
 */
export function segmentTimeline(segments: ScriptLine[], total = SCRIPT_TOTAL_SEC): LineTiming[] {
  const weights = segments.map((s) => {
    const chars = Math.max(8, (s.line ?? '').trim().length);
    return chars / rateForLine(s.direction ?? '', s.beat ?? '');
  });
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const out: LineTiming[] = [];
  let t = 0;
  for (let i = 0; i < segments.length; i++) {
    const start = t;
    t += (weights[i] / sum) * total;
    out.push({
      start: Math.round(start * 1000) / 1000,
      end: Math.round(t * 1000) / 1000,
      rate: rateForLine(segments[i].direction ?? '', segments[i].beat ?? ''),
    });
  }
  if (out.length) out[out.length - 1].end = total;
  return out;
}

/**
 * "TAGADA" edit table — the punchy style the owner asked for. Each script beat
 * drives the cut, the camera move, the text animation and the SFX hit. The
 * Edit Director's plan layers variety on top of this base.
 */
/** Deterministic per-video seed (date + ids) — same video reproduces, next day differs. */
export function videoSeed(...parts: string[]): number {
  let h = 2166136261;
  for (const ch of parts.join('|')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

type Pool<T> = readonly T[];
const TRANS: Record<string, Pool<TransitionKind | 'cut'>> = {
  hook: ['zoomPunch', 'glitch', 'whip'],
  cta: ['zoomPunch', 'glitch', 'slideUp'],
  proof: ['zoomPunch', 'glitch', 'whip', 'cut'],
  escalate: ['glitch', 'zoomPunch', 'slideUp', 'whip'],
  loop: ['whip', 'slideUp', 'cut'],
  tease: ['cut', 'slideUp', 'whip', 'glitch'],
};
const CAMS: Pool<CameraPreset> = ['crashZoom', 'fpvFly', 'whipSettle', 'pushIn', 'dollZoom', 'orbit', 'tiltRise', 'drift'];
const TEXTS: Pool<BeatEdit['textAnim']> = ['slam', 'pop', 'slideUp'];
const SFX: Record<string, Pool<SfxType>> = {
  hook: ['impact'],
  cta: ['impact'],
  proof: ['impact', 'pop'],
  escalate: ['riser', 'impact'],
  loop: ['whoosh', 'pop'],
  tease: ['pop', 'whoosh'],
};

/**
 * "TAGADA" edit table WITH VARIETY — the owner rejected the fixed look
 * ("hamesha same tarah se hi hota hai"): every beat keeps its ENERGY family,
 * but the exact transition/camera/text/sfx rotate on a per-video seed so each
 * day's cut feels hand-made and no two scenes land the same move twice in a row.
 */
export function editForBeat(beat: string, index: number, seed = 0): BeatEdit {
  const b = (beat ?? '').toLowerCase();
  const pick = <T>(pool: Pool<T>, salt: number): T => pool[(seed + index * 3 + salt) % pool.length];
  return {
    transition: pick(TRANS[b] ?? TRANS.tease, 0),
    camera: pick(CAMS, 1),
    textAnim: pick(TEXTS, 2),
    sfx: pick(SFX[b] ?? SFX.tease, 3),
  };
}

/** SFX cue at every line start — the audible "kick" of the curiosity ladder. */
export function scriptCues(timing: LineTiming[], segments: ScriptLine[]): { t: number; type: SfxType }[] {
  return segments.map((s, i) => ({
    t: Math.round((timing[i]?.start ?? 0) * 100) / 100,
    type: editForBeat(s.beat ?? '', i).sfx,
  }));
}

/**
 * Per-scene edit derived from the script line active at the scene's midpoint —
 * the cut, camera move and SFX follow what the voice is saying at that moment.
 */
export function sceneScriptEdits(
  scenes: { durationSec: number }[],
  segments: ScriptLine[],
  timing: LineTiming[],
): BeatEdit[] {
  return scenes.map((sc, i) => {
    let t = 0;
    for (let k = 0; k < i; k++) t += Math.max(0.5, scenes[k].durationSec);
    const mid = t + Math.max(0.5, sc.durationSec) / 2;
    let idx = timing.findIndex((w) => mid >= w.start && mid < w.end);
    if (idx < 0) idx = mid >= (timing[timing.length - 1]?.end ?? 0) ? timing.length - 1 : 0;
    return editForBeat(segments[idx]?.beat ?? '', idx);
  });
}

/**
 * Shape ONE synthesized voice track so each script LINE lands in its own
 * window — at a NATURAL human pace (Task-29: the 30s cramming made the voice
 * unintelligible; the owner moved the video to 58s so the speech can breathe).
 *
 * Method: split at the natural pauses nearest the line boundaries → measure
 * each line's real duration → windows ∝ (duration / expressive-rate) over the
 * 58s grid → the absolute tempo for every line = its rate × a single global
 * scale, so fast/whispered lines keep their character and NOTHING is ever
 * rushed past human plausibility. Pieces are padded, never word-cut.
 */
export async function shapeVoiceToScript(
  mp3: Buffer,
  segments: ScriptLine[],
): Promise<{ audio: Buffer; timing: LineTiming[]; shaped: boolean; note: string; durationSec: number }> {
  if (segments.length < 4) return { audio: mp3, timing: segmentTimeline(segments), shaped: false, note: 'too few lines', durationSec: 0 };

  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vshape-'));
  try {
    const src = path.join(work, 'src.mp3');
    await fs.writeFile(src, mp3);

    // Source duration (probe writes to stderr).
    const probe = await runFfmpeg(['-i', src, '-f', 'null', '-']);
    const dm = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(probe.stderr ?? '');
    const D = dm ? +dm[1] * 3600 + +dm[2] * 60 + +dm[3] : 0;
    if (!D || D < 4) return { audio: mp3, timing: segmentTimeline(segments), shaped: false, note: `no duration (${D})`, durationSec: 0 };

    // Natural pauses = the synth's breaths between lines.
    const sd = await runFfmpeg(['-i', src, '-af', 'silencedetect=noise=-34dB:d=0.09', '-f', 'null', '-']);
    const starts: number[] = [];
    const ends: number[] = [];
    const re = /silence_(start|end): ([\d.]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sd.stderr ?? ''))) (m[1] === 'start' ? starts : ends).push(+m[2]);
    const gaps: number[] = [];
    for (let i = 0; i < Math.min(starts.length, ends.length); i++) {
      const mid = (starts[i] + (ends[i] ?? starts[i] + 0.18)) / 2;
      if (mid > 0.12 && mid < D - 0.12) gaps.push(mid);
    }

    // Pass 1 — split at the pauses nearest CHAR-PROPORTIONAL positions
    // (rough line boundaries; used only to MEASURE each line's natural length).
    const totalChars = segments.reduce((a, s) => a + Math.max(8, (s.line ?? '').trim().length), 0) || 1;
    const splits: number[] = [];
    let cursor = 0;
    let acc = 0;
    for (let b = 0; b < segments.length - 1; b++) {
      acc += Math.max(8, (segments[b].line ?? '').trim().length);
      const target = (acc / totalChars) * D;
      let best = -1;
      let bestDist = 0.75;
      for (let g = cursor; g < gaps.length; g++) {
        const dist = Math.abs(gaps[g] - target);
        if (dist < bestDist) {
          best = g;
          bestDist = dist;
        }
        if (gaps[g] > target + 0.75) break;
      }
      if (best >= 0) {
        splits.push(gaps[best]);
        cursor = best + 1;
      } else {
        splits.push(target);
      }
    }

    // Natural duration of every line.
    const natural: number[] = [];
    for (let i = 0; i < segments.length; i++) {
      const s = i === 0 ? 0 : splits[i - 1];
      const e = i === segments.length - 1 ? D : splits[i];
      natural.push(Math.max(0.3, e - s));
    }

    // Pass 2 — windows ∝ (natural / expressive-rate) over the exact grid;
    // absolute tempo = expressive rate × one global scale (natural-feeling).
    const weights = natural.map((n, i) => n / rateForLine(segments[i].direction ?? '', segments[i].beat ?? ''));
    const wsum = weights.reduce((a, b) => a + b, 0) || 1;
    const timing: LineTiming[] = [];
    let t = 0;
    for (let i = 0; i < segments.length; i++) {
      const start = t;
      t += (weights[i] / wsum) * SCRIPT_TOTAL_SEC;
      timing.push({
        start: Math.round(start * 1000) / 1000,
        end: Math.round(t * 1000) / 1000,
        rate: rateForLine(segments[i].direction ?? '', segments[i].beat ?? ''),
      });
    }
    timing[timing.length - 1].end = SCRIPT_TOTAL_SEC;

    const globalScale = wsum / SCRIPT_TOTAL_SEC; // 1.0 = speech fits perfectly
    let worst = 0;

    // Per-piece: atempo toward the window, PAD-ONLY — the owner's rule is the
    // COMPLETE voice ("pura voice aa jae"): a piece that can't fit even at the
    // 1.25x human cap KEEPS its full length and the video follows the audio.
    const pieces: string[] = [];
    const effWindows: number[] = [];
    for (let i = 0; i < segments.length; i++) {
      const s = i === 0 ? 0 : splits[i - 1];
      const e = i === segments.length - 1 ? D : splits[i];
      const w = Math.max(0.35, timing[i].end - timing[i].start);
      const minDur = natural[i] / 1.25; // fastest human-plausible length
      const eff = Math.max(w, minDur);
      effWindows.push(eff);
      const tempo = Math.min(1.25, Math.max(0.78, natural[i] / eff));
      worst = Math.max(worst, tempo);
      const out = path.join(work, `p${String(i).padStart(2, '0')}.wav`);
      const r = await runFfmpeg([
        '-y', '-ss', s.toFixed(3), '-to', e.toFixed(3), '-i', src,
        '-af', `atempo=${tempo.toFixed(4)},apad`,
        '-t', eff.toFixed(3), '-ar', '44100', '-ac', '2', out,
      ]);
      if (r.code !== 0) return { audio: mp3, timing: segmentTimeline(segments), shaped: false, note: `piece ${i} failed`, durationSec: 0 };
      pieces.push(out);
    }
    // Re-time the grid to the REAL piece lengths (the video follows the voice).
    {
      const totalEff = effWindows.reduce((a, b) => a + b, 0) || 1;
      let t2 = 0;
      for (let i = 0; i < timing.length; i++) {
        timing[i].start = Math.round(t2 * 1000) / 1000;
        t2 += (effWindows[i] / totalEff) * totalEff;
        timing[i].end = Math.round(t2 * 1000) / 1000;
      }
    }

    const list = path.join(work, 'list.txt');
    await fs.writeFile(list, pieces.map((p) => `file '${p}'`).join('\n'));
    const outMp3 = path.join(work, 'shaped.mp3');
    const c = await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:a', 'libmp3lame', '-b:a', '192k', outMp3]);
    if (c.code !== 0) return { audio: mp3, timing, shaped: false, note: 'concat failed', durationSec: 0 };
    const probe2 = await runFfmpeg(['-i', outMp3, '-f', 'null', '-']);
    const dm2 = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(probe2.stderr ?? '');
    const finalDur = dm2 ? +dm2[1] * 3600 + +dm2[2] * 60 + +dm2[3] : SCRIPT_TOTAL_SEC;
    return {
      audio: await fs.readFile(outMp3),
      timing,
      shaped: true,
      durationSec: Math.round(finalDur * 10) / 10,
      note: `${segments.length} lines natural pace · complete voice ${finalDur.toFixed(1)}s (worst tempo ${worst.toFixed(2)}x)`,
    };
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Audio presence check for the FINAL video ("video me awaz aani chahiye"):
 * volumedetect on the rendered mp4 → the pack record shows real dB numbers.
 */
export async function mixCheck(videoAbs: string): Promise<{ meanDb: string; maxDb: string; ok: boolean }> {
  const r = await runFfmpeg(['-i', videoAbs, '-af', 'volumedetect', '-f', 'null', '-']);
  const mean = /mean_volume: ([-\d.]+) dB/.exec(r.stderr ?? '')?.[1] ?? 'n/a';
  const max = /max_volume: ([-\d.]+) dB/.exec(r.stderr ?? '')?.[1] ?? 'n/a';
  const ok = mean !== 'n/a' && +mean > -35 && +max > -3;
  return { meanDb: mean, maxDb: max, ok };
}
