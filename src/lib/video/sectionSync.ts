import { segmentTimeline, type ScriptLine, type LineTiming } from './scriptSync';

export type TaggedLine = ScriptLine & { product?: number };

/** No provider/key is required. A best-effort acoustic cut aligns the visual
 * switch to the end of the nearest breath/pause; with continuous speech the
 * script-weighted position is only an estimate, never a publish approval. */
export function fallbackHandoffs(
  lines: TaggedLine[],
  productCount: number,
  duration: number,
  pauses: Array<{ start: number; end: number }>,
): { boundaries: number[]; method: 'local-acoustic' | 'script-estimate' } {
  const tags = lines.map((s) => s.product);
  const groups = tags.filter((id, i) => i === 0 || id !== tags[i - 1]);
  if (groups.join(',') !== [0, ...Array.from({ length: productCount }, (_, i) => i + 1), 6].join(',')) {
    throw new Error('Cannot align unordered product script');
  }
  // Leave a rounding margin: sectionTimeline requires every segment >= 0.7s.
  const MIN_SECTION = 0.75;
  if (!Number.isFinite(duration) || duration < (productCount + 2) * MIN_SECTION) throw new Error('Voice too short for product handoffs');
  const weights = lines.map((line) => Math.max(8, line.line.trim().length));
  const sum = weights.reduce((a, b) => a + b, 0);
  let usedPauses = 0;
  let previous = 0;
  const boundaries: number[] = [];
  for (let section = 1; section <= productCount + 1; section++) {
    const idx = tags.findIndex((tag) => tag === (section <= productCount ? section : 6));
    const estimated = duration * weights.slice(0, idx).reduce((a, b) => a + b, 0) / sum;
    const remaining = productCount + 2 - section;
    const low = previous + MIN_SECTION;
    const high = duration - remaining * MIN_SECTION;
    if (high < low) throw new Error('Insufficient voice duration for cuts');
    const target = Math.max(low, Math.min(high, estimated));
    const radius = Math.max(1.5, Math.min(3, duration * 0.09));
    const matches = pauses.filter((p) => p.end > low && p.end < high && p.end - p.start >= 0.07 && Math.abs(p.end - target) <= radius);
    matches.sort((a, b) => (Math.abs(a.end - target) - Math.min(0.3, a.end - a.start) * 0.4) -
                            (Math.abs(b.end - target) - Math.min(0.3, b.end - b.start) * 0.4));
    const chosen = matches[0]?.end ?? target;
    if (matches.length) usedPauses++;
    boundaries.push(+chosen.toFixed(2));
    previous = chosen;
  }
  return { boundaries, method: usedPauses === boundaries.length ? 'local-acoustic' : 'script-estimate' };
}

/** Analyze the EXISTING MP3 with bundled ffmpeg. It never modifies the audio. */
export async function detectVoicePauses(audio: Buffer): Promise<Array<{ start: number; end: number }>> {
  const { promises: fs } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { runFfmpeg } = await import('./ffmpeg');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-pauses-'));
  try {
    const file = path.join(dir, 'voice.mp3');
    await fs.writeFile(file, audio);
    const r = await runFfmpeg(['-hide_banner', '-i', file, '-af', 'silencedetect=noise=-34dB:d=0.07', '-f', 'null', '-'], 25000);
    if (r.code !== 0) return [];
    const result: Array<{ start: number; end: number }> = [];
    let start = 0;
    for (const line of r.stderr.split('\n')) {
      const s = /silence_start:\s*([\d.]+)/.exec(line);
      if (s) start = Number(s[1]);
      const e = /silence_end:\s*([\d.]+)/.exec(line);
      if (e) result.push({ start, end: Number(e[1]) });
    }
    return result;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Four handoffs for a 3-product video: intro→P1→P2→P3→CTA.
 * The audio itself stays byte-for-byte unchanged. Only the scene boundaries
 * move to the timestamps at which the narrator actually starts each block. */
export function sectionTimeline(
  lines: TaggedLine[],
  productCount: number,
  duration: number,
  boundaries: number[],
): LineTiming[] {
  if (!Number.isFinite(duration) || duration < 4 || boundaries.length !== productCount + 1) throw new Error('Invalid voice section timing');
  const tags = lines.map((s) => s.product);
  const groups = tags.filter((id, i) => i === 0 || id !== tags[i - 1]);
  if (groups.join(',') !== [0, ...Array.from({ length: productCount }, (_, i) => i + 1), 6].join(',')) {
    throw new Error('Script must have ordered intro, each product, and CTA blocks');
  }
  const cuts = [0, ...boundaries, duration];
  if (!cuts.every((t, i) => Number.isFinite(t) && t >= 0 && t <= duration && (i === 0 || t - cuts[i - 1] >= 0.7))) {
    throw new Error('Voice section cuts must be ordered, inside the voice, and at least 0.7s apart');
  }
  const timing: LineTiming[] = [];
  let pos = 0;
  for (let block = 0; block < groups.length; block++) {
    const from = pos;
    while (pos < lines.length && lines[pos].product === groups[block]) pos++;
    const chunk = segmentTimeline(lines.slice(from, pos), cuts[block + 1] - cuts[block]);
    for (const w of chunk) timing.push({ ...w, start: +(w.start + cuts[block]).toFixed(3), end: +(w.end + cuts[block]).toFixed(3) });
    timing[timing.length - 1].end = cuts[block + 1];
  }
  return timing;
}

/**
 * NEVER-THROW fallback boundaries. Order: acoustic pauses near the
 * script-weighted estimate (fallbackHandoffs) → plain script-proportional
 * boundaries → evenly spaced cuts. Any script-tag disorder that makes the
 * strict aligner throw degrades to estimates here instead of failing the
 * whole pack — the owner-review warning carries the honesty, the pipeline
 * keeps moving and a reviewable video always renders.
 */
export function safeFallbackHandoffs(
  lines: TaggedLine[],
  productCount: number,
  duration: number,
  pauses: Array<{ start: number; end: number }>,
): { boundaries: number[]; method: 'local-acoustic' | 'script-estimate' } {
  try {
    return fallbackHandoffs(lines, productCount, duration, pauses);
  } catch {
    /* fall through to the tolerant proportional estimator */
  }
  const n = Math.max(1, productCount);
  const weights = lines.map((line) => Math.max(8, (line.line ?? '').trim().length));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const wanted = [1, ...Array.from({ length: n - 1 }, (_, i) => i + 2), 6].slice(0, n + 1);
  const boundaries: number[] = [];
  let previous = 0;
  for (let k = 0; k < n + 1; k++) {
    const tag = wanted[k];
    const idx = lines.findIndex((s, i) => s.product === tag && i > 0);
    let target: number;
    if (idx > 0) {
      target = (duration * weights.slice(0, idx).reduce((a, b) => a + b, 0)) / sum;
    } else {
      target = (duration * (k + 1)) / (n + 2);
    }
    const low = previous + 0.75;
    const high = duration - (n + 1 - k) * 0.75;
    const chosen = Math.max(low, Math.min(Math.max(low, high), target));
    const rounded = +chosen.toFixed(2);
    boundaries.push(rounded);
    previous = rounded;
  }
  return { boundaries, method: 'script-estimate' };
}

/** sectionTimeline that degrades to the plain script timeline instead of
 *  throwing (stale cached boundaries, tag disorder, degenerate cuts). */
export function safeSectionTimeline(
  lines: TaggedLine[],
  productCount: number,
  duration: number,
  boundaries: number[],
): LineTiming[] {
  try {
    return sectionTimeline(lines, productCount, duration, boundaries);
  } catch {
    return segmentTimeline(lines, Math.max(4, duration));
  }
}

/** Use Gemini's audio-understanding mode to locate audible handoffs, rather
 * than guessing them from text length. No TTS or tempo edit is performed.
 * Throws on total failure — callers MUST catch and use safeFallbackHandoffs. */
export async function locateSpokenHandoffs(
  audio: Buffer,
  productNames: string[],
  duration: number,
  keys: string[],
  request: typeof fetch = fetch,
  estimate?: number[],
): Promise<number[]> {
  if (!audio.length || !productNames.length || !keys.length) throw new Error('Voice alignment requires audio, product names, and a Gemini key');
  const labels = productNames.map((name, i) => `Product ${i + 1}: ${name.slice(0, 120)}`).join('\n');
  const prompt = `Listen to the attached Hindi/Hinglish marketing voice recording. Find the exact audio timestamp in seconds at which the narrator STARTS talking about each successive product and then STARTS the final closing/CTA line. Do not use the written scene times or guess by word counts. Intro starts at zero. The order is:\n${labels}\nClosing/CTA: after the last product discussion.\nReturn ONLY JSON {"times":[number for product 1 start, product 2 start, ... , final CTA start]}. Total recording ${duration.toFixed(2)} seconds. If you cannot hear a boundary, return an empty array instead of guessing.`;
  // Model availability differs per key/project — the old list led with
  // transcribe-only ids (gemini-3.5-transcribe / gemini-transcribe-1) that
  // 404 on most projects and burned the whole attempt budget. Lead with the
  // PROVEN live chain the captions feature already succeeds with
  // (publisher/captions.ts: gemini-flash-latest → 3.5/3.8-flash…), keep the
  // transcribe ids as later attempts, and use the same ?key= auth those
  // working calls use. `GEMINI_ALIGN_MODEL` still wins when set.
  const models = [...new Set([
    process.env.GEMINI_ALIGN_MODEL,
    'gemini-flash-latest',
    'gemini-3.5-flash',
    'gemini-3.8-flash',
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-flash-lite-latest',
    'gemini-3.5-transcribe',
  ])].filter((m): m is string => Boolean(m));
  const deadline = Date.now() + 45_000;
  const failures: string[] = [];
  for (const key of keys.slice(0, 3)) {
    for (const model of models) {
      if (Date.now() >= deadline) break;
      try {
        const response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: 'audio/mpeg', data: audio.toString('base64') } }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 256 },
          }),
          signal: AbortSignal.timeout(Math.min(15_000, Math.max(1000, deadline - Date.now()))),
          cache: 'no-store',
        });
        if (!response.ok) { failures.push(`${model} HTTP ${response.status}`); continue; }
        const reply = (await response.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
        const text = reply.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        // Models sometimes wrap JSON in fences or prose — extract the object.
        const raw = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1).trim();
        if (!raw.startsWith('{')) { failures.push(`${model} no JSON returned`); continue; }
        const parsed = JSON.parse(raw) as { times?: unknown };
        const times = parsed.times;
        if (!Array.isArray(times) || times.length !== productNames.length + 1 || !times.every((t) => typeof t === 'number')) {
          failures.push(`${model} incomplete boundaries`);
          continue;
        }
        const out = times as number[];
        if (!out.every((t, i) => Number.isFinite(t) && t > 0 && t < duration && (i === 0 || t - out[i - 1] >= 0.7)) || out[0] < 0.7 || duration - out[out.length - 1] < 0.7) {
          failures.push(`${model} boundaries overlap/out of range`);
          continue;
        }
        // Hallucination guard: a boundary wildly away from the local script
        // estimate is worse than the estimate — reject and keep trying.
        if (estimate && estimate.length === out.length) {
          const tolerance = Math.max(4, duration * 0.35);
          if (out.some((t, i) => Math.abs(t - estimate[i]) > tolerance)) {
            failures.push(`${model} boundaries implausible vs script`);
            continue;
          }
        }
        return out;
      } catch (err) {
        failures.push(`${model} ${(err as Error).message.slice(0, 60)}`);
      }
    }
  }
  const lastError = failures.slice(-3).join(' · ') || 'no confident audio timestamps returned';
  throw new Error(`Could not align product handoffs to the voice (${lastError}).`);
}
