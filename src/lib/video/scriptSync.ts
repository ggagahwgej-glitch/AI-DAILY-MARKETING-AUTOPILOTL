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
export const SCRIPT_TOTAL_SEC = 30.0;

/**
 * Speaking rate from the delivery direction + beat. The voice speeds up on
 * punchy/urgent lines, slows down on whispered/mysterious ones — the "fast
 * slow" pacing the owner asked for, per LINE not per video.
 */
export function rateForLine(direction: string, beat: string): number {
  const d = `${direction ?? ''} ${beat ?? ''}`.toLowerCase();
  if (/\b(fast|quick|rapid)\b/.test(d)) return 1.26;
  if (/\bpunchy\b/.test(d)) return 1.2;
  if (/\burgent\b/.test(d)) return 1.14;
  if (/\bexcited|pumped|big energy\b/.test(d)) return 1.1;
  if (/\bwhisper|mysteri|dramatic|slow\b/.test(d)) return 0.88;
  if (/\bbuild-?up|escalate\b/.test(d)) return 0.96;
  return 1.04;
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
export function editForBeat(beat: string, index: number): BeatEdit {
  const b = (beat ?? '').toLowerCase();
  const alt = index % 2 === 0;
  if (b === 'hook' || b === 'cta') {
    return { transition: 'zoomPunch', camera: 'crashZoom', textAnim: 'slam', sfx: 'impact' };
  }
  if (b === 'proof') {
    return { transition: alt ? 'zoomPunch' : 'glitch', camera: 'crashZoom', textAnim: 'slam', sfx: 'impact' };
  }
  if (b === 'escalate') {
    return { transition: alt ? 'glitch' : 'zoomPunch', camera: alt ? 'fpvFly' : 'crashZoom', textAnim: 'slam', sfx: 'riser' };
  }
  if (b === 'loop') {
    return { transition: 'whip', camera: 'whipSettle', textAnim: 'pop', sfx: 'whoosh' };
  }
  if (b === 'tease') {
    return { transition: alt ? 'cut' : 'slideUp', camera: alt ? 'pushIn' : 'dollZoom', textAnim: 'pop', sfx: 'pop' };
  }
  return { transition: 'whip', camera: 'pushIn', textAnim: 'pop', sfx: 'whoosh' };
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
 * window at its own pace: split at the natural pauses nearest the window
 * boundaries, atempo-fit every piece (fast lines compress, whispered lines
 * stretch), pad/trim to the exact window, concat on the 30.0s grid.
 * Returns the original audio untouched if shaping can't be done cleanly.
 */
export async function shapeVoiceToScript(
  mp3: Buffer,
  segments: ScriptLine[],
): Promise<{ audio: Buffer; timing: LineTiming[]; shaped: boolean; note: string }> {
  const timing = segmentTimeline(segments);
  if (segments.length < 4) return { audio: mp3, timing, shaped: false, note: 'too few lines' };

  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vshape-'));
  try {
    const src = path.join(work, 'src.mp3');
    await fs.writeFile(src, mp3);

    // Source duration (probe writes to stderr).
    const probe = await runFfmpeg(['-i', src, '-f', 'null', '-']);
    const dm = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(probe.stderr ?? '');
    const D = dm ? +dm[1] * 3600 + +dm[2] * 60 + +dm[3] : 0;
    if (!D || D < 4) return { audio: mp3, timing, shaped: false, note: `no duration (${D})` };

    // Natural pauses = the synth's breaths between lines (polish adds them).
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

    // Split points: the pause nearest each window boundary (monotonic, ±0.6s).
    const scale = D / SCRIPT_TOTAL_SEC;
    const splits: number[] = [];
    let cursor = 0;
    for (let b = 0; b < timing.length - 1; b++) {
      const target = timing[b].end * scale;
      let best = -1;
      let bestDist = 0.6;
      for (let g = cursor; g < gaps.length; g++) {
        const dist = Math.abs(gaps[g] - target);
        if (dist < bestDist) {
          best = g;
          bestDist = dist;
        }
        if (gaps[g] > target + 0.6) break;
      }
      if (best >= 0) {
        splits.push(gaps[best]);
        cursor = best + 1;
      } else {
        splits.push(target); // proportional fallback — still monotonic
      }
    }

    // Per-piece: atempo-fit into the exact window, then concat.
    const pieces: string[] = [];
    for (let i = 0; i < segments.length; i++) {
      const s = i === 0 ? 0 : splits[i - 1];
      const e = i === segments.length - 1 ? D : splits[i];
      const w = Math.max(0.35, timing[i].end - timing[i].start);
      const natural = Math.max(0.2, e - s);
      // expressive rate first (how the line is spoken), then window-fit;
      // combined tempo clamped to human-plausible range.
      const tempo = Math.min(1.65, Math.max(0.7, (natural / w)));
      const out = path.join(work, `p${String(i).padStart(2, '0')}.wav`);
      const r = await runFfmpeg([
        '-y', '-ss', s.toFixed(3), '-to', e.toFixed(3), '-i', src,
        '-af', `atempo=${tempo.toFixed(4)},apad`,
        '-t', w.toFixed(3), '-ar', '44100', '-ac', '2', out,
      ]);
      if (r.code !== 0) return { audio: mp3, timing, shaped: false, note: `piece ${i} failed` };
      pieces.push(out);
    }

    const list = path.join(work, 'list.txt');
    await fs.writeFile(list, pieces.map((p) => `file '${p}'`).join('\n'));
    const outMp3 = path.join(work, 'shaped.mp3');
    const c = await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:a', 'libmp3lame', '-b:a', '192k', outMp3]);
    if (c.code !== 0) return { audio: mp3, timing, shaped: false, note: 'concat failed' };
    return {
      audio: await fs.readFile(outMp3),
      timing,
      shaped: true,
      note: `${segments.length} lines on-grid (fast/slow per direction)`,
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
