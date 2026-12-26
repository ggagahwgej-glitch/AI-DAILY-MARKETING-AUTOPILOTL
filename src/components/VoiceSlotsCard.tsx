'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Task-45 — the FREE VOICE SLOT board + API-key paste box, right on the Voice
 * page (owner: "Warna website me api lagane ka option de dena"). Shows which
 * Hindi/Hinglish female slot speaks next, this month's free-quota usage, the
 * COMMERCIAL-SAFE badges, and paste boxes for every key — saved straight into
 * the encrypted store, live on the next video, zero redeploy.
 */

interface Slot {
  id: string; label: string; voice: string; freeQuota: string; hindiFemale: string;
  needsKey: string | null; ready: boolean; active: boolean;
  usedCharsThisMonth: number; monthlyLimitChars: number | null; usedPct: number | null;
  pausedReason?: string;
}
interface KeyRow { name: string; label: string; hint: string; set: boolean; masked: string | null }

export default function VoiceSlotsCard() {
  const [slots, setSlots] = useState<Slot[]>([]);
  const [activeSlot, setActiveSlot] = useState('');
  const [note, setNote] = useState('');
  const [keys, setKeys] = useState<KeyRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/tts?voicekeys=1', { cache: 'no-store' });
      const j = await r.json();
      if (j.ok) { setSlots(j.slots ?? []); setActiveSlot(j.activeSlot ?? ''); setNote(j.note ?? ''); setKeys(j.keys ?? []); }
    } catch { /* board is informational */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async (name: string) => {
    const value = (drafts[name] ?? '').trim();
    if (!value) return;
    setBusy(name); setMsg(null);
    try {
      const r = await fetch('/api/tts?voicekeys=1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, value }) });
      const j = await r.json();
      setMsg(j.ok ? `✅ ${name} saved — agla video isi se bolega!` : `❌ ${j.error}`);
      if (j.ok) { setDrafts((d) => ({ ...d, [name]: '' })); await load(); }
    } catch (e) { setMsg(`❌ ${String(e)}`); }
    setBusy(null);
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-lg font-semibold">🎙️ Free Voice Slots — Hindi/Hinglish LADKI awaazein</h3>
          <p className="text-sm opacity-70">Agla video bolega: <b>{activeSlot || '…'}</b></p>
        </div>
        <a className="text-xs underline opacity-70" href="/api/tts?probe=slots" target="_blank" rel="noreferrer">raw JSON</a>
      </div>
      <p className="text-xs opacity-60">{note}</p>
      <div className="grid gap-2">
        {slots.map((s) => (
          <div key={s.id} className="rounded-xl border border-white/10 bg-black/20 p-3 text-sm">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <b>{s.label}</b>
              <span className="flex gap-2 text-xs">
                {s.active && <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-emerald-300">NEXT UP</span>}
                {s.ready ? <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-sky-300">ready</span>
                  : <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-amber-300">{s.pausedReason ? 'OUT' : 'key chahiye'}</span>}
              </span>
            </div>
            <div className="text-xs opacity-70 mt-1">{s.hindiFemale} · {s.freeQuota}</div>
            <div className="text-xs opacity-70">Voice: {s.voice} · is mahine: {s.usedCharsThisMonth.toLocaleString()} chars{s.monthlyLimitChars ? ` / ${s.monthlyLimitChars.toLocaleString()} (${s.usedPct ?? 0}%)` : ' (unlimited)'}</div>
            {s.pausedReason && <div className="text-xs text-amber-300/80 mt-1">⏸ {s.pausedReason}</div>}
          </div>
        ))}
      </div>
      <div className="pt-2 border-t border-white/10">
        <h4 className="font-semibold mb-2">🔑 API Keys yahan lagao (free — koi redeploy nahi)</h4>
        <div className="grid gap-2">
          {keys.map((k) => (
            <div key={k.name} className="rounded-xl border border-white/10 bg-black/20 p-3">
              <div className="text-sm"><b>{k.label}</b> {k.set ? <span className="text-emerald-300 text-xs">✓ laga hai ({k.masked})</span> : <span className="text-amber-300 text-xs">abhi nahi laga</span>}</div>
              <div className="text-xs opacity-60 mb-2">Kahan milega: {k.hint}</div>
              <div className="flex gap-2">
                <input
                  type="password"
                  className="flex-1 rounded-lg bg-black/40 border border-white/10 px-3 py-1.5 text-sm"
                  placeholder={`${k.name} paste karo…`}
                  value={drafts[k.name] ?? ''}
                  onChange={(e) => setDrafts((d) => ({ ...d, [k.name]: e.target.value }))}
                />
                <button
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium disabled:opacity-50"
                  disabled={busy === k.name || !(drafts[k.name] ?? '').trim()}
                  onClick={() => save(k.name)}
                >{busy === k.name ? '…' : 'Save'}</button>
              </div>
            </div>
          ))}
        </div>
        {msg && <p className="text-sm mt-2">{msg}</p>}
      </div>
    </div>
  );
}
