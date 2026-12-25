'use client';

import { useEffect, useState } from 'react';
import { useAppState, api, fileUrl, Card, StatusPill, Spinner, EmptyState } from '@/components/ui';
import VoiceSlotsCard from '@/components/VoiceSlotsCard';

const LANGS = [
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'Hindi' },
];
const STYLES = ['professional', 'friendly', 'energetic', 'calm', 'advertising'];
const SAMPLE = 'Hello! Main MIA hoon — aapki apni AI voice. Jo bhi text doge, main bol dungi. Try karo!';

export default function VoicePage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [script, setScript] = useState('');
  const [lang, setLang] = useState('en');
  const [voiceStyle, setVoiceStyle] = useState('professional');
  const [attempts, setAttempts] = useState<{ provider: string; ok: boolean; message: string }[] | null>(null);
  const [manual, setManual] = useState<{ provider: string; website: string; message: string } | null>(null);

  // ── Standalone MIA test — works WITHOUT any product selected ──────────────
  const [testText, setTestText] = useState(SAMPLE);
  const [testLang, setTestLang] = useState<'en' | 'hi'>('en');
  const [testBusy, setTestBusy] = useState(false);
  const [testAudio, setTestAudio] = useState<string | null>(null);
  const [testNote, setTestNote] = useState<string | null>(null);

  // ── Gemini key — paste once, then this vault locks & hides ───────────────
  const [gemKey, setGemKey] = useState<{ configured: boolean; masked: string | null } | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [showKeyBox, setShowKeyBox] = useState(false);

  const runMiaTest = async () => {
    if (!testText.trim()) return;
    setTestBusy(true);
    setTestAudio(null);
    setTestNote(testLang === 'hi' ? 'MIA Hindi me bol rahi hai…' : 'MIA bol rahi hai…');
    try {
      const res = await fetch(`/api/voice?generate=1&lang=${testLang}&text=${encodeURIComponent(testText.slice(0, 5000))}`, { cache: 'no-store' });
      const data = (await res.json()) as { ok?: boolean; note?: string; message?: string; error?: string; playUrl?: string; bytes?: number };
      if (data.ok && data.playUrl) {
        setTestAudio(`${data.playUrl}?cb=${Date.now()}`);
        setTestNote(`${data.note ?? data.message ?? 'Ready'} — ${Math.round((data.bytes ?? 0) / 1024)} KB`);
      } else {
        setTestNote(data.error ?? data.message ?? 'Generation failed — try again.');
      }
    } catch (e) {
      setTestNote(String(e));
    }
    setTestBusy(false);
  };

  const loadGemKey = async () => {
    try {
      const res = await fetch('/api/providers', { cache: 'no-store' });
      const data = (await res.json()) as {
        providers?: { info: { id: string }; state: { keyConfigured?: boolean; keyMasked?: string | null } }[];
      };
      const g = data.providers?.find((p) => p.info.id === 'gemini-text');
      if (g) setGemKey({ configured: Boolean(g.state.keyConfigured), masked: g.state.keyMasked ?? null });
    } catch {
      /* status chip stays hidden */
    }
  };

  const saveGemKey = async () => {
    if (!keyInput.trim()) return;
    setKeyBusy(true);
    try {
      const res = (await api('/api/providers', 'POST', {
        action: 'set-key',
        providerId: 'gemini-text',
        key: keyInput.trim(),
      })) as { message?: string };
      setToast(res.message ?? 'Key saved.');
      setKeyInput('');
      setShowKeyBox(false);
      await loadGemKey();
    } catch (e) {
      setToast(String(e));
    }
    setKeyBusy(false);
  };

  useEffect(() => {
    void loadGemKey();
  }, []);

  useEffect(() => {
    if (state?.settings?.voice) {
      // English + Hindi only — legacy 'bn'/'as' collapse to 'en'.
      const l = state.settings.voice.language;
      setLang(l === 'hi' ? 'hi' : 'en');
      setVoiceStyle(state.settings.voice.voiceStyle);
    }
    if (state?.blueprint?.voiceoverScript) setScript(state.blueprint.voiceoverScript);
  }, [state]);

  if (loading || !state) return <div className="flex h-96 items-center justify-center\"><Spinner label="Loading voice studio…" /></div>;

  const promo = state.todayPromo;
  const product = state.todayProduct;
  const voiceFile = promo?.content?.voiceoverFile ?? null;

  const saveSettings = async (l = lang, s = voiceStyle) => {
    await api('/api/voice', 'POST', { action: 'settings', promotionId: promo.id, productId: product?.id, productName: product?.name, language: l, voiceStyle: s });
    await refresh();
  };

  const browserPreview = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setToast('This browser does not support speech synthesis — use the TTS providers or record manually.');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(script.slice(0, 600));
    u.lang = lang === 'hi' ? 'hi-IN' : 'en-US';
    u.rate = voiceStyle === 'energetic' ? 1.12 : voiceStyle === 'calm' ? 0.9 : 1;
    window.speechSynthesis.speak(u);
    setToast('Playing browser speech preview (quality varies by browser/OS).');
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Voice <span className="gradient-text">Studio</span></h1>
        <p className="muted mt-1">Generate the video voiceover in English or Hindi with <b className="text-white">MIA — our own human female voice</b> (apna engine, koi robotic nahi) — with a manual fallback that always works.</p>
      </div>

      {toast && <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white">{toast}</div>}

      {/* Task-45: free voice slot board + API key paste box (owner: website me api lagane ka option) */}
      <VoiceSlotsCard />

      {/* ── Gemini key — paste once, then the vault locks & hides ─────────── */}
      <Card
        title={gemKey?.configured ? '🔐 Gemini voice key — LOCKED' : '🔑 Gemini voice key paste karein'}
        subtitle={
          gemKey?.configured
            ? 'Key safe aur hidden hai — sirv server use karta hai. Koi page, user ya hacker ise dekh nahi sakta.'
            : 'Free key: aistudio.google.com → Get API key (AIza se shuru hoti hai). Paste karo — fir sab main sambhal lunga.'
        }
      >
        {gemKey?.configured ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs text-emerald-300">
              {gemKey.masked ?? '••••••••'}
            </span>
            <span className="text-sm text-gray-400">✅ Gemini voice active — yeh jagah lock kar di gayi hai.</span>
            <button
              className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs text-gray-300 hover:bg-white/[0.06]"
              onClick={() => setShowKeyBox((v) => !v)}
            >
              Replace key
            </button>
          </div>
        ) : null}
        {(!gemKey?.configured || showKeyBox) && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              className="input w-64"
              placeholder="AIza… — paste key here"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              autoComplete="off"
            />
            <button className="btn-primary" disabled={keyBusy || !keyInput.trim()} onClick={() => void saveGemKey()}>
              {keyBusy ? <Spinner label="Saving…" /> : '🔐 Save & Lock'}
            </button>
          </div>
        )}
      </Card>

      {/* ── Try MIA right now — no product needed ──────────────────────────── */}
      <Card
        title="🎙️ Try MIA right now"
        subtitle="Type any text (English ya Hinglish) — button dabao, awaaz bajegi. Kisi product ki zaroorat nahi."
      >
        <textarea
          className="input min-h-[110px] leading-relaxed"
          value={testText}
          onChange={(e) => setTestText(e.target.value)}
          placeholder="Jo bhi bolwana hai yahan likho…"
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {/* Language: Hindi → real Hindi female voice (hi-IN-Swara) */}
          <div className="flex overflow-hidden rounded-xl border border-white/[0.12]">
            {([['en', 'English'], ['hi', 'Hindi (asli Hindi awaaz)']] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setTestLang(id)}
                className={`px-3 py-1.5 text-xs font-semibold transition ${testLang === id ? 'bg-accent text-white' : 'bg-white/[0.03] text-gray-400'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button className="btn-primary" disabled={testBusy || !testText.trim()} onClick={() => void runMiaTest()}>
            {testBusy ? <Spinner label="Synthesizing…" /> : '▶ MIA se bolwao'}
          </button>
          <button
            className="btn-ghost"
            onClick={() => {
              setTestText(SAMPLE);
              setTestAudio(null);
              setTestNote(null);
            }}
          >
            ↺ Sample text
          </button>
        </div>
        {testNote && (
          <div className="mt-3 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-xs text-gray-300">{testNote}</div>
        )}
        {testAudio && (
          <div className="mt-3">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <audio src={testAudio} controls autoPlay className="w-full" />
            <p className="muted mt-2 text-xs">Yeh awaaz MIA (our own engine) se bani hai — human female, robotic nahi. Har generate hamare Supabase storage me safe rehti hai.</p>
          </div>
        )}
      </Card>

      {!promo && (
        <div className="card border-white/[0.08] bg-white/[0.02] px-4 py-4 text-sm text-gray-400">
          <b className="text-white">Video voiceover</b> ke liye pehle aaj ka product select karein — script video blueprint se aata hai, phir yahan se generate hota hai.{' '}
          <a href="/daily" className="btn-primary btn-sm ml-2 inline-block">Go to Daily Product →</a>
        </div>
      )}

      {promo && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Voiceover Script" subtitle="Generated from the video blueprint — editable before synthesis">
            <textarea
              className="input min-h-[260px] leading-relaxed"
              value={script}
              onChange={(e) => setScript(e.target.value)}
              placeholder="Generate the video blueprint first (Video Studio) to auto-create the script."
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="btn-ghost"
                onClick={() => {
                  void navigator.clipboard.writeText(script);
                  setToast('Script copied — ready for manual recording.');
                }}
              >
                ⧉ Copy script
              </button>
              <button
                className="btn-ghost"
                onClick={() => {
                  const blob = new Blob([script], { type: 'text/plain' });
                  const a = document.createElement('a');
                  a.href = URL.createObjectURL(blob);
                  a.download = `voiceover-script-${promo.selectionDate}.txt`;
                  a.click();
                }}
              >
                ↓ Download script
              </button>
              <button className="btn-ghost" onClick={browserPreview}>▶ Browser speech preview</button>
            </div>
          </Card>

          <Card title="Voice Settings & Generation" subtitle="MIA (our own engine, human female) → manual upload fallback">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Language</label>
                <select
                  className="input"
                  value={lang}
                  onChange={async (e) => {
                    setLang(e.target.value);
                    await saveSettings(e.target.value, voiceStyle);
                  }}
                >
                  {LANGS.map((l) => (
                    <option key={l.id} value={l.id}>{l.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Voice style</label>
                <select
                  className="input"
                  value={voiceStyle}
                  onChange={async (e) => {
                    setVoiceStyle(e.target.value);
                    await saveSettings(lang, e.target.value);
                  }}
                >
                  {STYLES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
            </div>

            <button
              className="btn-primary mt-4 w-full"
              disabled={busy !== null || !script}
              onClick={async () => {
                setBusy('tts');
                const res = await api('/api/voice', 'POST', { action: 'generate', promotionId: promo.id, productId: product?.id, productName: product?.name, language: lang, voiceStyle, text: script });
                setToast(res.message as string);
                if (res.ok) {
                  setAttempts((res.attempts as { provider: string; ok: boolean; message: string }[]) ?? null);
                  setManual((res.manualFallback as { provider: string; website: string; message: string } | null) ?? null);
                  if (res.script) setScript(res.script as string);
                }
                await refresh();
                setBusy(null);
              }}
            >
              {busy === 'tts' ? <Spinner label="Synthesizing…" /> : '♪ Generate voiceover'}
            </button>

            {attempts && (
              <div className="mt-4 space-y-1.5">
                {attempts.map((a, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    <StatusPill kind={a.ok ? 'ok' : 'warn'}>{a.provider}</StatusPill>
                    <span className="text-gray-400">{a.message}</span>
                  </div>
                ))}
              </div>
            )}

            {manual && !voiceFile && (
              <div className="mt-4 rounded-xl border border-amberx/30 bg-amberx/10 p-3 text-sm text-amberx">
                {manual.message}
              </div>
            )}

            {/* Manual upload */}
            <div className="mt-5 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
              <div className="text-sm font-medium text-white">Manual fallback: upload a recording</div>
              <p className="mt-1 text-xs text-gray-500">Record the script yourself or on any TTS website, then upload the audio — it will be mixed into the final video.</p>
              <input
                type="file"
                accept="audio/*"
                className="mt-2 block w-full text-xs text-gray-400 file:mr-3 file:rounded-lg file:border-0 file:bg-accent/20 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-accent-glow"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setBusy('upload');
                  const fd = new FormData();
                  fd.append('file', file);
                  fd.append('kind', 'voice');
                  fd.append('promotionId', promo.id);
                  if (product?.id) fd.append('productId', product.id);
                  if (product?.name) fd.append('productName', product.name);
                  const res = await fetch('/api/upload', { method: 'POST', body: fd });
                  const data = await res.json();
                  setToast(data.message ?? 'Uploaded');
                  await refresh();
                  setBusy(null);
                }}
              />
            </div>
          </Card>
        </div>
      )}

      {/* Current voiceover */}
      {voiceFile && (
        <Card
          title="Generated Voiceover"
          subtitle={promo.content.voiceProvider ?? 'voice provider'}
          actions={<a href={fileUrl(voiceFile, true)} className="btn-primary btn-sm">↓ Download audio</a>}
        >
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <audio src={fileUrl(voiceFile)} controls className="w-full" />
          <p className="muted mt-2">This voiceover is automatically mixed into the final video during assembly (Video Studio).</p>
        </Card>
      )}
    </div>
  );
}
