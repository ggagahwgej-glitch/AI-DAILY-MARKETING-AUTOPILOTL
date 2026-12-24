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
  let body: { text?: string; voice?: string; rate?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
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
