import { NextRequest, NextResponse } from 'next/server';
import { edgeTtsSynth, EDGE_VOICES } from '@/lib/providers/edgeVoice';
import { synthesizeVoicePack, voicePackStatus, VOICE_PACK } from '@/lib/voice/pack';

export const maxDuration = 240;

/**
 * GET  /api/tts — the voice pack identity + engine status (dashboard card).
 * POST /api/tts — synthesize speech.
 *   { text }                      → the MIA voice pack (polished, human-grade)
 *   { text, voice: 'en-IN-NeerjaNeural' | ... } → a raw named Edge voice
 * Returns audio/mpeg. On engine failure returns { fallback: 'client' } so the
 * UI can use the browser's window.speechSynthesis instead.
 */
export async function GET(req: NextRequest) {
  // ?text=... → live synthesis (used by the preview player and diagnostics).
  // ?engine=polly|edge|gemini → force one engine (diagnostics).
  const text = (req.nextUrl.searchParams.get('text') ?? '').slice(0, 5000);
  const only = (req.nextUrl.searchParams.get('engine') ?? '').trim() || undefined;
  const voice = (req.nextUrl.searchParams.get('voice') ?? '').trim() || undefined;
  if (req.nextUrl.searchParams.get('probe') === 'engines') {
    // Task-36: call EVERY voice engine once with a tiny line and report the
    // exact result — so the owner (and we) can SEE why a premium engine fails.
    const sample = 'Namaste, yeh ek chhota sa test hai.';
    const engines = ['mia', 'eleven', 'gemini', 'speechify', 'local'];
    const report: Record<string, unknown> = {};
    for (const eng of engines) {
      const t0 = Date.now();
      try {
        const out = await Promise.race([
          synthesizeVoicePack(sample, { only: eng }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('probe timeout 45s')), 45000)),
        ]);
        report[eng] = { ok: true, engine: out.engine, voice: out.voice, ms: Date.now() - t0 };
      } catch (err) {
        report[eng] = { ok: false, error: String((err as Error)?.message ?? err).slice(0, 300), ms: Date.now() - t0 };
      }
    }
    return NextResponse.json({ ok: true, sample, report });
  }
  if (req.nextUrl.searchParams.get('voicekeys')) {
    // Task-45: VOICE API key board — slot rotation + masked key status.
    // (Lives inside /api/tts because the Hobby plan allows max 12 serverless
    // functions per deployment — a dedicated route broke the build.)
    try {
      const { slotStatuses } = await import('@/lib/voice/slots');
      const { resolveSecret, maskKey } = await import('@/lib/store');
      const ALLOWED = [
        { name: 'GEMINI_API_KEY', label: 'Gemini TTS — Google account #1 (COMMERCIAL SAFE, free)', hint: 'aistudio.google.com → Get API key' },
        { name: 'GEMINI_API_KEY_2', label: 'Gemini TTS — Google account #2 (COMMERCIAL SAFE, free)', hint: 'dusre account se aistudio.google.com → Get API key' },
        { name: 'GEMINI_API_KEY_3', label: 'Gemini TTS — Google account #3 (COMMERCIAL SAFE, free)', hint: 'teesre account se aistudio.google.com → Get API key' },
        { name: 'GEMINI_API_KEY_4', label: 'Gemini TTS — Google account #4 (COMMERCIAL SAFE, free)', hint: 'chauthe account se aistudio.google.com → Get API key' },
        { name: 'GEMINI_API_KEY_5', label: 'Gemini TTS — Google account #5 (COMMERCIAL SAFE, free)', hint: 'paanchve account se aistudio.google.com → Get API key' },
        { name: 'SPEECHIFY_API_KEY', label: 'Speechify API — Slot 2, COMMERCIAL SAFE, 500K chars/mo free', hint: 'speechify.com/developer → free account → API key' },
        { name: 'ELEVENLABS_API_KEY', label: 'ElevenLabs (OPTIONAL — paid Starter plan se hi commercial license)', hint: 'elevenlabs.io → Profile → API key' },
        { name: 'KAGGLE_USERNAME', label: 'Kaggle username — MIA training ke liye free GPU', hint: 'kaggle.com → Settings → Username' },
        { name: 'KAGGLE_KEY', label: 'Kaggle API key — MIA training ke liye free GPU (30h/week T4×2)', hint: 'kaggle.com → Settings → API → Create API Token' },
      ];
      const board = await slotStatuses();
      const keys = [] as { name: string; label: string; hint: string; set: boolean; masked: string | null }[];
      for (const k of ALLOWED) {
        const v = await resolveSecret(k.name);
        keys.push({ ...k, set: Boolean(v), masked: maskKey(v) });
      }
      return NextResponse.json({ ok: true, ...board, keys });
    } catch (e) {
      return NextResponse.json({ ok: false, error: String(e) });
    }
  }
  if (req.nextUrl.searchParams.get('probe') === 'slots') {
    // Task-44: the free-tier VOICE SLOT board — which Hindi/Hinglish female
    // slot speaks next, this month's usage per slot, free quotas, key status.
    try {
      const { slotStatuses } = await import('@/lib/voice/slots');
      return NextResponse.json({ ok: true, ...(await slotStatuses()) });
    } catch (e) {
      return NextResponse.json({ ok: false, error: String(e) });
    }
  }
  if (req.nextUrl.searchParams.get('probe')) {
    // diagnostics: model weight locations + last storage-mirror report
    try {
      const { modelDiagnostics } = await import('../../../lib/voice/model');
      return NextResponse.json(await modelDiagnostics());
    } catch (e) {
      return NextResponse.json({ ok: false, error: String(e) });
    }
  }
  // Task-40 diagnostic: return OUR bilingual G2P's phoneme string for the
  // text — hard proof the native-Hindi G2P is live in production.
  // Task-41f: ?fullstat=1 — stats of the FULL owner-facing pipeline
  // (synthesizeVoicePackPcm: sentence split + prosody + gaps — EXACTLY what
  // the voice page and auditions produce, before mp3 encoding).
  // Task-41i diagnostic: ?devtest=1&text=… — show the EXACT Devanagari
  // script MIA speaks for the text (proof: "Hello! Main MIA hoon" →
  // "हैलो! मैं मिया हूँ" — 100% Indian) + the final phoneme string.
  if (req.nextUrl.searchParams.get('devtest')) {
    try {
      const text = (req.nextUrl.searchParams.get('text') ?? 'Hello! Main MIA hoon — aapki apni AI voice. Jo bhi text doge, main bol dungi. Try karo!').slice(0, 2000);
      const { textToIndianScript, hinglishToPhonemes } = await import('@/lib/voice/hinglishG2p');
      const devanagari = textToIndianScript(text);
      const phonemes = await hinglishToPhonemes(text);
      return NextResponse.json({ ok: true, text, devanagari, phonemes });
    } catch (err) {
      return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err) });
    }
  }
  if (req.nextUrl.searchParams.get('fullstat')) {
    try {
      const { synthesizeVoicePackPcm } = await import('@/lib/voice/pack');
      const text = (req.nextUrl.searchParams.get('text') ?? 'Hello! Main MIA hoon — aapki apni AI voice. Jo bhi text doge, main bol dungi. Try karo!').slice(0, 2000);
      const voice = req.nextUrl.searchParams.get('voice') ?? undefined;
      const t0 = Date.now();
      const { pcm, voice: usedVoice } = await synthesizeVoicePackPcm(text, { voiceOverride: voice });
      const n = pcm.length / 2; const sr = 24000;
      const frame = Math.round(sr * 0.02);
      const silences: number[] = []; const silenceStarts: number[] = []; const fineSilences: number[] = [];
      let run = 0; let runStart = 0; let sumSq = 0; let maxAbs = 0;
      for (let i = 0; i + 1 < n * 2; i += 2) { const v = pcm.readInt16LE(i) / 32768; sumSq += v * v; const a = Math.abs(v); if (a > maxAbs) maxAbs = a; }
      for (let f = 0; f + frame <= n; f += frame) {
        let e = 0;
        for (let i = f; i < f + frame; i++) { const v = pcm.readInt16LE(i * 2) / 32768; e += v * v; }
        if (Math.sqrt(e / frame) < 0.012) { if (run === 0) runStart = f / sr; run += 20; } else {
          if (run >= 120) { silences.push(run); silenceStarts.push(Math.round(runStart * 100) / 100); }
          if (run >= 40 && run < 120) fineSilences.push(run);
          run = 0;
        }
      }
      if (run >= 120) { silences.push(run); silenceStarts.push(Math.round(runStart * 100) / 100); }
      const dur = n / sr;
      // Task-41j — FINAL MP3 LOUDNESS METER (owner: "eska volume thoda down
      // lag raha hai") — run the EXACT owner-facing master (polishPcmToMp3)
      // and measure the real mp3 the owner hears: mean/max volume + loudness.
      let mp3MeanDb: string | null = null; let mp3MaxDb: string | null = null; let mp3Bytes = 0;
      try {
        const { polishPcmToMp3 } = await import('@/lib/voice/pack');
        const mp3 = await polishPcmToMp3(pcm);
        mp3Bytes = mp3.length;
        const fsp = await import('fs/promises');
        const os = await import('os');
        const pth = await import('path');
        const tmp = pth.join(os.tmpdir(), `volstat-${Date.now().toString(36)}.mp3`);
        await fsp.writeFile(tmp, mp3);
        const { runFfmpeg } = await import('@/lib/video/ffmpeg');
        const vr = await runFfmpeg(['-i', tmp, '-af', 'volumedetect', '-f', 'null', '-']);
        mp3MeanDb = /mean_volume: ([-\d.]+) dB/.exec(vr.stderr ?? '')?.[1] ?? null;
        mp3MaxDb = /max_volume: ([-\d.]+) dB/.exec(vr.stderr ?? '')?.[1] ?? null;
        await fsp.rm(tmp, { force: true }).catch(() => undefined);
      } catch { /* meter is diagnostic only */ }
      return NextResponse.json({ ok: true, path: 'FULL owner pipeline', voice: usedVoice, ms: Date.now() - t0, text, durationSec: Math.round(dur * 100) / 100, rms: Math.round(Math.sqrt(sumSq / Math.max(1, n)) * 1000) / 1000, peak: Math.round(maxAbs * 1000) / 1000, longSilences: silences, silenceStartsSec: silenceStarts, silenceCount: silences.length, microSilences40to120ms: fineSilences, microSilenceCount: fineSilences.length, speechRatio: Math.round((1 - silences.reduce((a, b) => a + b, 0) / 1000 / dur) * 100) / 100, mp3Bytes, mp3MeanDb, mp3MaxDb });
    } catch (err) {
      return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err) });
    }
  }
  // Task-41e: ?stockstat=1 — run kokoro-js's OWN stock generate() path
  // (English phonemizer -> tokenizer -> model) on a pure-English sentence and
  // return the SAME audio stats. If stock English is ALSO broken, the model/
  // inference itself is the problem, not our G2P.
  if (req.nextUrl.searchParams.get('stockstat')) {
    try {
      const { loadEngine } = await import('@/lib/voice/local');
      const engine = await loadEngine() as unknown as {
        generate: (t: string, o: Record<string, unknown>) => Promise<{ audio: Float32Array; sampling_rate: number }>;
      };
      const text = (req.nextUrl.searchParams.get('text') ?? 'Hello there! This is a simple English test of the voice engine. It should sound smooth and natural.').slice(0, 2000);
      const voice = req.nextUrl.searchParams.get('voice') ?? 'af_heart';
      const t0 = Date.now();
      const audio = await engine.generate(text, { voice, speed: 1 });
      const pcm = Buffer.alloc(audio.audio.length * 2);
      for (let i = 0; i < audio.audio.length; i++) {
        const v = Math.max(-1, Math.min(1, audio.audio[i]));
        pcm.writeInt16LE(v < 0 ? Math.round(v * 32768) : Math.round(v * 32767), i * 2);
      }
      const n = pcm.length / 2; const sr = 24000;
      const frame = Math.round(sr * 0.02);
      const silences: number[] = []; let run = 0; let sumSq = 0; let maxAbs = 0;
      for (let i = 0; i + 1 < n * 2; i += 2) { const v = pcm.readInt16LE(i) / 32768; sumSq += v * v; const a = Math.abs(v); if (a > maxAbs) maxAbs = a; }
      for (let f = 0; f + frame <= n; f += frame) {
        let e = 0;
        for (let i = f; i < f + frame; i++) { const v = pcm.readInt16LE(i * 2) / 32768; e += v * v; }
        if (Math.sqrt(e / frame) < 0.012) { run += 20; } else { if (run >= 120) silences.push(run); run = 0; }
      }
      if (run >= 120) silences.push(run);
      const dur = n / sr;
      return NextResponse.json({ ok: true, path: 'STOCK generate()', voice, ms: Date.now() - t0, text, durationSec: Math.round(dur * 100) / 100, rms: Math.round(Math.sqrt(sumSq / Math.max(1, n)) * 1000) / 1000, peak: Math.round(maxAbs * 1000) / 1000, longSilences: silences, silenceCount: silences.length, speechRatio: Math.round((1 - silences.reduce((a, b) => a + b, 0) / 1000 / dur) * 100) / 100 });
    } catch (err) {
      return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err) });
    }
  }
  // Task-41d: ?vocabtest=1 — fetch the ORIGINAL Kokoro config.json (which
  // carries the TRUE training vocab) from HF and compare it, character by
  // character, with what OUR tokenizer produces. A mismatch = wrong token ids
  // fed to the model = stuttering/broken Hindi.
  if (req.nextUrl.searchParams.get('vocabtest')) {
    try {
      const r0 = await fetch('https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/config.json', { cache: 'no-store' });
      const origCfg = r0.ok ? ((await r0.json()) as { vocab?: Record<string, number> }) : null;
      const { loadEngine } = await import('@/lib/voice/local');
      const engine = await loadEngine();
      const tok = engine.tokenizer as unknown as (s: string, o?: Record<string, unknown>) => { input_ids: { data: ArrayLike<number> } };
      const testChars = [...'hˈɛ̃mˈiəɟʰɡŋɾɹəʌɔʊˌːᵊʤʧʣʦʔAIWOQYS'];
      const cmp: Array<{ ch: string; cp: string; orig: number | null; ours: number[] }> = [];
      for (const ch of testChars) {
        let ours: number[] = [];
        try {
          const enc = tok(ch, { truncation: false });
          ours = Array.from(enc.input_ids.data ?? []).map((v) => Number(v));
        } catch { ours = [-1]; }
        cmp.push({ ch, cp: 'U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0'), orig: origCfg?.vocab?.[ch] ?? null, ours });
      }
      const r1 = await fetch('https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/tokenizer.json', { cache: 'no-store' });
      const onnxTok = r1.ok ? (await r1.text()) : null;
      const onnxVocab = onnxTok ? (JSON.parse(onnxTok) as { model?: { vocab?: Record<string, number> } }).model?.vocab ?? null : null;
      const onnxCmp = testChars.map((ch) => ({ ch, onnx: onnxVocab?.[ch] ?? null }));
      return NextResponse.json({
        ok: true,
        origConfigOk: r0.ok, origVocabSize: origCfg?.vocab ? Object.keys(origCfg.vocab).length : 0,
        onnxTokOk: r1.ok, onnxVocabSize: onnxVocab ? Object.keys(onnxVocab).length : 0,
        origVocabKeys: origCfg?.vocab ? Object.keys(origCfg.vocab).join('') : null,
        onnxVocabKeys: onnxVocab ? Object.keys(onnxVocab).join('') : null,
        cmp, onnxCmp,
      });
    } catch (err) {
      return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err) });
    }
  }
  // Task-41c: ?audiostat=1&text=…&voice=… — synthesize and return NUMERIC
  // speech-quality metrics (silence runs = stutter detector) so we can SEE
  // whether the audio itself is broken, without listening.
  if (req.nextUrl.searchParams.get('audiostat')) {
    try {
      const { synthesizeLocalPcm } = await import('@/lib/voice/local');
      const text = (req.nextUrl.searchParams.get('text') ?? 'Hello! Main MIA hoon — aapki apni AI voice. Jo bhi text doge, main bol dungi. Try karo!').slice(0, 2000);
      const voice = req.nextUrl.searchParams.get('voice') ?? undefined;
      const t0 = Date.now();
      const out = await synthesizeLocalPcm(text, 1.0, voice);
      const pcm = out.pcm;
      const n = pcm.length / 2;
      const sr = 24000;
      // RMS per 20ms frame + silence runs
      const frame = Math.round(sr * 0.02);
      const silences: number[] = [];
      const silenceStarts: number[] = [];
      const fineSilences: number[] = [];
      let run = 0; let runStart = 0; let sumSq = 0; let maxAbs = 0;
      for (let i = 0; i + 1 < n * 2; i += 2) {
        const v = pcm.readInt16LE(i) / 32768;
        sumSq += v * v;
        const a = Math.abs(v);
        if (a > maxAbs) maxAbs = a;
      }
      for (let f = 0; f + frame <= n; f += frame) {
        let e = 0;
        for (let i = f; i < f + frame; i++) { const v = pcm.readInt16LE(i * 2) / 32768; e += v * v; }
        const rms = Math.sqrt(e / frame);
        if (rms < 0.012) { if (run === 0) runStart = f / sr; run += 20; } else {
          if (run >= 120) { silences.push(run); silenceStarts.push(Math.round(runStart * 100) / 100); }
          if (run >= 40 && run < 120) fineSilences.push(run);
          run = 0;
        }
      }
      if (run >= 120) { silences.push(run); silenceStarts.push(Math.round(runStart * 100) / 100); }
      const dur = n / sr;
      return NextResponse.json({
        ok: true, voice: out.voice, ms: Date.now() - t0, text,
        durationSec: Math.round(dur * 100) / 100,
        tokensApprox: n, rms: Math.round(Math.sqrt(sumSq / Math.max(1, n)) * 1000) / 1000,
        peak: Math.round(maxAbs * 1000) / 1000,
        longSilences: silences, silenceStartsSec: silenceStarts, silenceCount: silences.length,
        microSilences40to120ms: fineSilences, microSilenceCount: fineSilences.length,
        speechRatio: Math.round((1 - silences.reduce((a, b) => a + b, 0) / 1000 / dur) * 100) / 100,
      });
    } catch (err) {
      return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err) });
    }
  }
  if (req.nextUrl.searchParams.get('g2ptest')) {
    try {
      const { hinglishToPhonemes } = await import('@/lib/voice/hinglishG2p');
      const sample = text.trim() || 'Glow game level up karna hai kya? Pehle number pe, yeh lipstick, ekdum badhiya glow, bilkul asli paisa vasool.';
      const phonemes = await hinglishToPhonemes(sample);
      // Task-41 deep diagnostic (?g2ptest=2): show EXACTLY what Kokoro's
      // tokenizer does to our phoneme string — token ids, decoded-back text,
      // and any character that maps to UNK (a dropped/mangled char is what
      // makes the model stutter mid-word).
      if (req.nextUrl.searchParams.get('g2ptest') === '2') {
        const { loadEngine } = await import('@/lib/voice/local');
        const engine = await loadEngine();
        const tok = engine.tokenizer as unknown as {
          (s: string, o?: Record<string, unknown>): { input_ids: { data: ArrayLike<number> | number[] } };
          model?: { tokens_to_ids?: (t: string[]) => number[] };
          unk_token_id?: number;
          all_special_ids?: number[];
        };
        const enc = tok(phonemes, { truncation: true });
        const rawIds = Array.from((enc.input_ids as unknown as { data: ArrayLike<number> }).data ?? (enc.input_ids as unknown as number[]));
        const ids = rawIds.map((v) => Number(v)); // BigInt-safe
        // per-character id lookup — reveals exactly which chars the vocab rejects
        const charReport = [...phonemes].map((ch) => {
          try {
            const r = tok(ch, { truncation: false }) as unknown as { input_ids: { data: ArrayLike<number> } };
            const arr = Array.from(r.input_ids.data ?? []).map((v) => Number(v)); // BigInt-safe
            return { ch, cp: 'U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0'), ids: arr };
          } catch {
            return { ch, cp: 'U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0'), ids: [-1] };
          }
        });
        return NextResponse.json({ ok: true, text: sample, phonemes, ids, unk: tok.unk_token_id ?? null, special: tok.all_special_ids ?? null, charReport });
      }
      return NextResponse.json({ ok: true, text: sample, phonemes });
    } catch (err) {
      return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err), stack: String((err as Error)?.stack ?? '').slice(0, 1200) });
    }
  }
  if (!text.trim()) {
    return NextResponse.json({ ok: true, pack: voicePackStatus() });
  }
  try {
    const out = await synthesizeVoicePack(text, { only, voiceOverride: voice });
    return new NextResponse(new Uint8Array(out.audio), {
      status: 200,
      headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'x-mia-engine': out.engine.replace(/[^\x20-\x7e]/g, '-'), 'x-mia-voice': out.voice.replace(/[^\x20-\x7e]/g, '-') },
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err), stack: String((err as Error)?.stack ?? '').slice(0, 600), pack: VOICE_PACK.name });
  }
}

export async function POST(req: NextRequest) {
  let body: { text?: string; voice?: string; rate?: string; name?: string; value?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }
  // Task-45: voice API key save (same route — Hobby 12-function limit).
  if (req.nextUrl.searchParams.get('voicekeys')) {
    try {
      const name = (body.name ?? '').trim();
      const value = (body.value ?? '').trim();
      const ALLOWED = ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'GEMINI_API_KEY_4', 'GEMINI_API_KEY_5', 'SPEECHIFY_API_KEY', 'ELEVENLABS_API_KEY', 'KAGGLE_USERNAME', 'KAGGLE_KEY'];
      if (!ALLOWED.includes(name)) return NextResponse.json({ ok: false, error: `Unknown key name '${name}'` }, { status: 400 });
      if (!value) return NextResponse.json({ ok: false, error: 'value is required' }, { status: 400 });
      const { setSecret, maskKey } = await import('@/lib/store');
      await setSecret(name, value);
      return NextResponse.json({ ok: true, name, masked: maskKey(value), note: 'Saved — agla video isi key se bolega, koi redeploy nahi chahiye.' });
    } catch (err) {
      return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err) }, { status: 500 });
    }
  }
  const text = (body.text ?? '').slice(0, 5000);
  if (!text.trim()) {
    return NextResponse.json({ ok: false, error: 'text is required' }, { status: 400 });
  }
  try {
    let audio: Buffer;
    if (body.voice && (Object.values(EDGE_VOICES) as string[]).includes(body.voice)) {
      // Task-39b OWNER MANDATE: external voices are disabled — our own engine
      // only (no Edge/Gemini/ElevenLabs/Speechify calls, zero quota).
      return NextResponse.json({ ok: false, error: 'External voices disabled by owner mandate (Task-39b) — our own MIA engine only. Use ?engine=local&voice=hf_beta|hf_alpha|af_mia|… to audition OUR voices.' }, { status: 400 });
    }
    {
      // The voice pack — what the videos use.
      ({ audio } = await synthesizeVoicePack(text));
    }
    return new NextResponse(new Uint8Array(audio), {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: (err as Error).message, fallback: 'client', pack: VOICE_PACK.name },
      { status: 502 },
    );
  }
}
