'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, Card, Spinner, StatusPill } from '@/components/ui';

interface PackItem {
  productId: string;
  productName: string;
  productUrl: string;
  posterRelPath: string | null;
  captionVariants: { style: string; caption: string; hashtags: string[]; cta: string }[];
}

interface Pack {
  date: string;
  status: 'generating' | 'ready' | 'failed';
  productIds: string[];
  items: PackItem[];
  videoRelPath: string | null;
  voiceoverRelPath: string | null;
  pdfRelPath: string | null;
  videoDurationSec: number | null;
  errors: string[];
  progress?: string | null;
  heartbeatAt?: string | null;
}

export default function PackPage() {
  const [pack, setPack] = useState<Pack | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const startedRef = useRef(false);
  const attemptsRef = useRef(0);

  const fetchPack = useCallback(async () => {
    try {
      const res = await fetch('/api/pack', { cache: 'no-store' });
      const data = await res.json();
      // Never downgrade to null during polling — a cold instance may not see
      // the pack that a warm instance is generating.
      if (data.ok && data.pack) {
        setPack(data.pack as Pack);
        try {
          localStorage.setItem('dailyPackCache', JSON.stringify(data.pack));
        } catch {
          /* quota — fine */
        }
      }
    } catch {
      /* transient network — keep last state */
    }
    setLoading(false);
  }, []);

  const ensure = useCallback(
    async (force = false) => {
      setBusy(true);
      try {
        const res = await api('/api/pack', 'POST', { action: force ? 'regenerate' : 'ensure' });
        if (res.ok && res.pack) setPack(res.pack as Pack);
        else await fetchPack();
      } catch {
        await fetchPack();
      } finally {
        setBusy(false);
      }
    },
    [fetchPack],
  );

  // First load: show the last ready pack INSTANTLY from localStorage (so the
  // page feels ready every time), then sync with the server and auto-heal.
  useEffect(() => {
    try {
      const cached = localStorage.getItem('dailyPackCache');
      if (cached) {
        const p = JSON.parse(cached) as Pack;
        if (p && p.status === 'ready') setPack((cur) => cur ?? p);
      }
    } catch {
      /* ignore */
    }
    void (async () => {
      await fetchPack();
      if (!startedRef.current) {
        startedRef.current = true;
        const r = await fetch('/api/pack', { cache: 'no-store' });
        const d = await r.json();
        const p: Pack | null = d.pack ?? null;
        if (!p || p.status !== 'ready') await ensure(false);
      }
    })();
  }, [fetchPack, ensure]);

  // Poll while not ready.
  useEffect(() => {
    if (loading || pack?.status === 'ready') return;
    const t = setInterval(() => void fetchPack(), 5000);
    return () => clearInterval(t);
  }, [loading, pack?.status, fetchPack]);

  // Watchdog: re-trigger generation when it failed, or when an interrupted run
  // is stuck on 'generating' with a DEAD heartbeat (server resumes piece-wise;
  // a fresh heartbeat means work is happening — never interrupt it). Max 4
  // attempts per page load.
  useEffect(() => {
    if (loading || busy || pack?.status === 'ready') return;
    const heartbeatFresh = pack?.status === 'generating' && pack.heartbeatAt && Date.now() - Date.parse(pack.heartbeatAt) < 60_000;
    if (heartbeatFresh) return; // work in progress — just poll
    const delay = pack?.status === 'failed' ? 3000 : 75_000;
    const t = setTimeout(() => {
      if (attemptsRef.current < 4) {
        attemptsRef.current += 1;
        void ensure(false);
      }
    }, delay);
    return () => clearTimeout(t);
  }, [loading, busy, pack?.status, pack?.heartbeatAt, ensure]);

  const ready = pack?.status === 'ready';
  const hasDeliverables = Boolean(pack && (ready || pack.items?.some((i) => i.posterRelPath)));
  const file = (kind: string, extra = '') => `/api/pack/file?kind=${kind}${extra}`;

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
            📦 Aaj ka <span className="gradient-text">Pack</span>
          </h1>
          <p className="muted mt-1">
            Roz subah 7 baje se pehle ready — AI khud 5 products chunta hai, video + posters + captions PDF banata hai.{' '}
            <span className="text-mint">Aap sirf download karein.</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {pack && <StatusPill kind={ready ? 'ok' : pack.status === 'failed' ? 'err' : 'info'}>{ready ? 'ready' : pack.status}</StatusPill>}
          <button className="btn-ghost btn-sm" disabled={busy} onClick={() => void ensure(true)}>
            ↻ Regenerate
          </button>
        </div>
      </div>

      {(loading || busy || pack?.status === 'generating') && (
        <div className="card flex items-center gap-3 px-4 py-4 text-sm text-white">
          <Spinner label="" />
          <div>
            <div className="font-semibold">{pack?.progress || 'Pack ban raha hai…'}</div>
            <div className="muted text-xs">
              5 posters + captions + voiceover + combined video + PDF — 2-3 minute. Yeh page khud refresh hota rahega,
              aur agar beech mein ruk jaye toh khud resume hoga.
            </div>
          </div>
        </div>
      )}

      {pack?.status === 'failed' && (
        <div className="card border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-white">
          {pack.errors[pack.errors.length - 1] || 'Pack generate nahi ho paya.'} —{' '}
          <button className="underline" onClick={() => void ensure(true)}>
            dobara try karein
          </button>{' '}
          (auto-retry bhi chal raha hai)
        </div>
      )}

      {hasDeliverables && pack && (
        <>
          {/* Downloads */}
          <div className="grid gap-4 sm:grid-cols-3">
            {pack.videoRelPath ? (
              <a className="card btn-primary flex flex-col items-center gap-2 py-6 text-center" href={file('video')}>
                <span className="text-3xl">🎬</span>
                <span className="font-semibold">Download Video</span>
                <span className="text-xs opacity-80">
                  {pack.videoDurationSec ?? '?'}s · 9:16 short — YouTube/IG/FB ready
                  {pack.voiceoverRelPath ? ' · voiceover' : ''}
                </span>
              </a>
            ) : (
              <div className="card flex flex-col items-center gap-2 py-6 text-center">
                <span className="text-3xl">🎬</span>
                <span className="font-semibold text-gray-400">Video ban raha hai…</span>
                <span className="text-xs text-gray-500">posters + PDF neeche ready hain</span>
              </div>
            )}
            {pack.pdfRelPath && (
              <a className="card btn-primary flex flex-col items-center gap-2 py-6 text-center" href={file('pdf')}>
                <span className="text-3xl">📄</span>
                <span className="font-semibold">Captions PDF</span>
                <span className="text-xs opacity-80">kya likhna hai + hashtags — sab ek PDF mein</span>
              </a>
            )}
            <a className="card btn-ghost flex flex-col items-center gap-2 py-6 text-center" href="/api/pack?format=zip">
              <span className="text-3xl">🗂</span>
              <span className="font-semibold">Download All (ZIP)</span>
              <span className="text-xs opacity-80">video + 5 posters + PDF ek saath</span>
            </a>
          </div>

          {/* Posters */}
          <Card title="5 Posters" subtitle="Ek per product — download karke post karein">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {pack.items.map((it) =>
                it.posterRelPath ? (
                  <a
                    key={it.productId}
                    href={file('poster', `&productId=${encodeURIComponent(it.productId)}`)}
                    className="group rounded-xl border border-white/10 p-2 transition hover:border-accent/50"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={file('poster', `&productId=${encodeURIComponent(it.productId)}&inline=1`)}
                      alt={it.productName}
                      className="w-full rounded-lg"
                      loading="lazy"
                    />
                    <div className="mt-1.5 line-clamp-2 text-[11px] text-gray-300 group-hover:text-white">{it.productName}</div>
                    <div className="mt-0.5 text-[10px] text-mint">↓ download poster</div>
                  </a>
                ) : (
                  <div key={it.productId} className="rounded-xl border border-white/10 p-2 text-[11px] text-gray-500">
                    {it.productName}
                  </div>
                ),
              )}
            </div>
          </Card>

          {/* Captions preview */}
          <Card title="Captions & Hashtags" subtitle="PDF mein yahi content milega — copy bhi kar sakte hain">
            <div className="space-y-4">
              {pack.items.map((it, idx) => (
                <div key={it.productId} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-white">
                      {idx + 1}. {it.productName}
                    </div>
                    <a className="text-xs text-mint underline" href={it.productUrl} target="_blank" rel="noreferrer">
                      buy link →
                    </a>
                  </div>
                  <div className="mt-3 space-y-3">
                    {it.captionVariants.map((v, vi) => (
                      <div key={vi} className="rounded-lg bg-white/[0.03] p-3">
                        <div className="text-[10px] uppercase tracking-wide text-gray-500">Caption {vi + 1} · {v.style}</div>
                        <div className="mt-1 whitespace-pre-wrap text-xs text-gray-200">{v.caption}</div>
                        {v.cta && <div className="mt-1 text-[11px] text-gray-400">CTA: {v.cta}</div>}
                        {v.hashtags.length > 0 && <div className="mt-1 text-[11px] text-accent-glow">{v.hashtags.join(' ')}</div>}
                        <button
                          className="mt-2 rounded-lg border border-white/10 px-2.5 py-1 text-[10px] text-gray-300 hover:border-accent/50 hover:text-white"
                          onClick={async () => {
                            await navigator.clipboard.writeText(`${v.caption}\n\n${v.cta}\n\n${v.hashtags.join(' ')}`);
                            setCopied(`${it.productId}-${vi}`);
                            setTimeout(() => setCopied(null), 1500);
                          }}
                        >
                          {copied === `${it.productId}-${vi}` ? '✓ copied' : 'copy'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {pack.errors.length > 0 && (
            <div className="card border-yellow-400/30 bg-yellow-400/10 px-4 py-3 text-xs text-yellow-100">
              {pack.errors.join(' · ')}
            </div>
          )}
        </>
      )}
    </div>
  );
}
