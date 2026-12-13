import { NextRequest, NextResponse } from 'next/server';
import { edgeTtsSynth, EDGE_VOICES } from '@/lib/providers/edgeVoice';

export const maxDuration = 60;

/**
 * POST /api/tts — free Microsoft Edge Neural TTS (no API key).
 * Body: { text: string, voice?: 'en-IN-NeerjaNeural' | 'en-IN-PrabhatNeural', rate?: string }
 * Returns audio/mpeg. On failure returns { fallback: 'client' } so the UI can
 * use the browser's window.speechSynthesis instead.
 */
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
    const audio = await edgeTtsSynth(text, {
      voice: body.voice && (Object.values(EDGE_VOICES) as string[]).includes(body.voice) ? body.voice : undefined,
      rate: body.rate,
    });
    return new NextResponse(new Uint8Array(audio), {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: (err as Error).message, fallback: 'client' },
      { status: 502 },
    );
  }
}
