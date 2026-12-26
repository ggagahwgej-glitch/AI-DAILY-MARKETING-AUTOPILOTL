import { segmentTimeline, type ScriptLine, type LineTiming } from './scriptSync';

export type TaggedLine = ScriptLine & { product?: number };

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

/** Use Gemini's audio-understanding mode to locate audible handoffs, rather
 * than guessing them from text length. No TTS or tempo edit is performed. */
export async function locateSpokenHandoffs(
  audio: Buffer,
  productNames: string[],
  duration: number,
  keys: string[],
  request: typeof fetch = fetch,
): Promise<number[]> {
  if (!audio.length || !productNames.length || !keys.length) throw new Error('Voice alignment requires audio, product names, and a Gemini key');
  const labels = productNames.map((name, i) => `Product ${i + 1}: ${name.slice(0, 120)}`).join('\n');
  const prompt = `Listen to the attached Hindi/Hinglish marketing voice recording. Find the exact audio timestamp in seconds at which the narrator STARTS talking about each successive product and then STARTS the final closing/CTA line. Do not use the written scene times or guess by word counts. Intro starts at zero. The order is:\n${labels}\nClosing/CTA: after the last product discussion.\nReturn ONLY JSON {"times":[number for product 1 start, product 2 start, ... , final CTA start]}. Total recording ${duration.toFixed(2)} seconds. If you cannot hear a boundary, return an empty array instead of guessing.`;
  // Audio-capable generation model availability differs by key/project. The
  // previous hard-coded 2.5-flash returned HTTP 404 on the preview deployment.
  // Try the transcribe/audio models shown by models.list before the generic
  // text model; if none work, the owner can set manual cuts in /pack.
  const models = [...new Set([process.env.GEMINI_ALIGN_MODEL, 'gemini-3.5-transcribe', 'gemini-transcribe-1', 'gemini-flash-latest', 'gemini-2.5-flash'])].filter((m): m is string => Boolean(m));
  const deadline = Date.now() + 45_000;
  let lastError = 'no confident audio timestamps returned';
  for (const key of keys.slice(0, 3)) {
    for (const model of models) {
      if (Date.now() >= deadline) break;
      try {
        const response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: 'audio/mpeg', data: audio.toString('base64') } }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 256 },
          }),
          signal: AbortSignal.timeout(Math.min(18_000, Math.max(1000, deadline - Date.now()))),
          cache: 'no-store',
        });
        if (!response.ok) { lastError = `audio alignment HTTP ${response.status}`; continue; }
        const reply = (await response.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
        const text = reply.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        const raw = text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
        const parsed = JSON.parse(raw) as { times?: unknown };
        const times = parsed.times;
        if (!Array.isArray(times) || times.length !== productNames.length + 1 || !times.every((t) => typeof t === 'number')) {
          lastError = 'audio alignment returned incomplete boundaries';
          continue;
        }
        const out = times as number[];
        if (!out.every((t, i) => Number.isFinite(t) && t > 0 && t < duration && (i === 0 || t - out[i - 1] >= 0.7)) || out[0] < 0.7 || duration - out[out.length - 1] < 0.7) {
          lastError = 'audio alignment boundaries overlap or exceed voice duration';
          continue;
        }
        return out;
      } catch (err) {
        lastError = (err as Error).message;
      }
    }
  }
  throw new Error(`Could not align product handoffs to the voice (${lastError}). No unsynced video will be marked ready.`);
}
