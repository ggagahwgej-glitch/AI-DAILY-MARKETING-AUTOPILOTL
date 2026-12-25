import { NextResponse } from 'next/server';
import { setSecret, maskKey, resolveSecret } from '@/lib/store';

export const dynamic = 'force-dynamic';

/**
 * Task-45 — "Warna website me api lagane ka option de dena" (owner, 12-26).
 * The dead-simple VOICE API key board: GET shows the free voice-slot rotation
 * plus which keys are configured (masked); POST pastes a key straight into
 * the encrypted Supabase secret store — no env vars, no redeploy, takes
 * effect on the very next video.
 */

const ALLOWED_KEYS: { name: string; label: string; hint: string }[] = [
  { name: 'GEMINI_API_KEY', label: 'Gemini TTS (Google) — Slot 1, COMMERCIAL SAFE, free', hint: 'aistudio.google.com → Get API key' },
  { name: 'SPEECHIFY_API_KEY', label: 'Speechify API — Slot 2, COMMERCIAL SAFE, 500K chars/mo free', hint: 'speechify.com/developer → free account → API key' },
  { name: 'ELEVENLABS_API_KEY', label: 'ElevenLabs (OPTIONAL — paid Starter plan se hi commercial license)', hint: 'elevenlabs.io → Profile → API key' },
  { name: 'KAGGLE_USERNAME', label: 'Kaggle username — MIA training ke liye free GPU', hint: 'kaggle.com → Settings → Username' },
  { name: 'KAGGLE_KEY', label: 'Kaggle API key — MIA training ke liye free GPU (30h/week T4×2)', hint: 'kaggle.com → Settings → API → Create API Token' },
];

export async function GET() {
  try {
    const { slotStatuses } = await import('@/lib/voice/slots');
    const board = await slotStatuses();
    const keys = [] as { name: string; label: string; hint: string; set: boolean; masked: string | null }[];
    for (const k of ALLOWED_KEYS) {
      const v = await resolveSecret(k.name);
      keys.push({ ...k, set: Boolean(v), masked: maskKey(v) });
    }
    return NextResponse.json({ ok: true, ...board, keys });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { name?: string; value?: string };
    const name = (body.name ?? '').trim();
    const value = (body.value ?? '').trim();
    if (!ALLOWED_KEYS.some((k) => k.name === name)) {
      return NextResponse.json({ ok: false, error: `Unknown key name '${name}'` }, { status: 400 });
    }
    if (!value) {
      return NextResponse.json({ ok: false, error: 'value is required' }, { status: 400 });
    }
    await setSecret(name, value);
    return NextResponse.json({ ok: true, name, masked: maskKey(value), note: 'Saved — agla video isi key se bolega, koi redeploy nahi chahiye.' });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String((err as Error)?.message ?? err) }, { status: 500 });
  }
}
