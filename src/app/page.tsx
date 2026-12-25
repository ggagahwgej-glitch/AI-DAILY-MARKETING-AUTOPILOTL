'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAppState, api, fileUrl, Card, StatusPill, Spinner, EmptyState } from '@/components/ui';

export default function DashboardPage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [mon, setMon] = useState<{
    monitor?: { lastRunAt: string | null; lastStatus: string; feedCount: number; trackedCount: number; delisted?: number };
    events?: { at: string; type: string; productName: string; detail: string }[];
  } | null>(null);
  const [visits, setVisits] = useState<{
    unique: number;
    totalVisits: number;
    lastAt: string | null;
    recent: { at: string; vid: string }[];
    ownerExcluded?: boolean;
  } | null>(null);

  // Visit ping (unique visitors) + store-monitor snapshot.
  useEffect(() => {
    const g = globalThis as typeof globalThis & { __mchVisitPinged?: boolean };
    if (!g.__mchVisitPinged) {
      g.__mchVisitPinged = true;
      fetch('/api/visit', { credentials: 'same-origin' })
        .then((r) => r.json())
        .then((j) => setVisits({ unique: j.unique, totalVisits: j.totalVisits, lastAt: j.lastAt, recent: j.recent ?? [], ownerExcluded: Boolean(j.ownerExcluded) }))
        .catch(() => undefined);
    } else {
      fetch('/api/visit', { credentials: 'same-origin' })
        .then((r) => r.json())
        .then((j) => { if (j.ok) setVisits({ unique: j.unique, totalVisits: j.totalVisits, lastAt: j.lastAt, recent: j.recent ?? [], ownerExcluded: Boolean(j.ownerExcluded) }); })
        .catch(() => undefined);
    }
    fetch('/api/monitor?run=1')
      .then((r) => r.json())
      .then((j) => setMon({ monitor: j.monitor, events: j.events }))
      .catch(() => undefined);
    // Task-42: LIVE-TIME store watch — re-check the Machiavelli feed every 60s
    // while the dashboard is open, so a product added OR removed on the store
    // appears here within a minute ("add hota ya ghatta toh live time me pata
    // cal jata. Esai sahi karo").
    const t = setInterval(() => {
      fetch('/api/monitor?run=1', { cache: 'no-store' })
        .then((r) => r.json())
        .then((j) => { if (j.ok) setMon({ monitor: j.monitor, events: j.events }); })
        .catch(() => undefined);
    }, 60_000);
    return () => clearInterval(t);
  }, []);

  if (loading || !state) {
    return (
      <div className="flex h-96 items-center justify-center">
        <Spinner label="Loading your marketing control center…" />
      </div>
    );
  }

  const promo = state.todayPromo;
  const product = state.todayProduct;

  const run = async (label: string, fn: () => Promise<{ ok: boolean; message?: string }>) => {
    setBusy(label);
    const res = await fn();
    setToast(res.message ?? 'Done');
    await refresh();
    setBusy(null);
    setTimeout(() => setToast(null), 5000);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
          Daily Content <span className="gradient-text">Control Center</span>
        </h1>
        <p className="muted mt-1">
          {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} ·
          5 products, 1 video — fully automatic
        </p>
      </div>

      {toast && (
        <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white animate-slide-up">{toast}</div>
      )}

      {/* New store products in the last 24h — the AI noticed and the pack
          self-updates, so the owner SEES that every addition is caught. */}
      {(() => {
        const names = Array.from(
          new Map(
            (mon?.events ?? [])
              .filter((e) => e.type === 'added' && Date.now() - new Date(e.at).getTime() < 24 * 3600 * 1000)
              .map((e) => [e.productName, e] as const),
          ).values(),
        );
        if (names.length === 0) return null;
        return (
          <div className="card border-mint/40 bg-mint/10 px-4 py-3 text-sm text-white animate-slide-up">
            🛒 <strong>Naya product{names.length > 1 ? 's' : ''} aaya{names.length > 1 ? '' : ''}!</strong>{' '}
            {names.map((e) => e.productName).join(' · ')} — AI ne detect kar liya; aaj ka video khud update ho raha hai.
          </div>
        );
      })()}

      {/* Today's Selection — the ONLY card. Preview + quick actions live inside it. */}
      <Card
        title="Today’s Selection"
        subtitle={promo ? `Selected ${promo.selectionDate} · ${promo.reason}` : 'Nothing selected today'}
        actions={
          <Link href="/pack" className="btn-primary btn-sm">📦 Open Daily Pack</Link>
        }
      >
        {product ? (
          <div className="flex flex-col gap-5 sm:flex-row">
            <div className="h-56 w-full overflow-hidden rounded-2xl border border-white/10 bg-ink-900 sm:w-64">
              {product.images[0] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={product.images[0]} alt={product.name} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-gray-500">No image on website</div>
              )}
            </div>
            <div className="flex-1 space-y-3">
              <h2 className="text-xl font-semibold text-white">{product.name}</h2>
              <div className="flex flex-wrap gap-2">
                {(product as { rating?: string | null }).rating && (
                  <StatusPill kind="ok">★ {(product as { rating?: string | null }).rating}</StatusPill>
                )}
                {product.price && (
                  <StatusPill kind="info">
                    {product.price.value} {product.price.currency ?? ''}
                  </StatusPill>
                )}
                {product.category && <StatusPill kind="idle">{product.category}</StatusPill>}
                {product.brand && <StatusPill kind="idle">{product.brand}</StatusPill>}
              </div>
              {product.description && <p className="muted line-clamp-2">{product.description}</p>}

              {/* AI Video Studio — the in-house video tool (Pro Motion Engine). */}
              <div className="flex items-center gap-2 flex-wrap" style={{ padding: '8px 12px', borderRadius: 12, background: 'rgba(122,162,255,0.08)', border: '1px solid rgba(122,162,255,0.22)' }}>
                <span style={{ fontSize: 15 }}>🎬</span>
                <strong style={{ fontSize: 12.5, letterSpacing: 0.2 }}>AI VIDEO STUDIO</strong>
                <StatusPill kind="ok">Pro Motion v2</StatusPill>
                <StatusPill kind="ok">30s · 9:16</StatusPill>
                <StatusPill kind="idle">Cutout · Kinetic Type · 4 Transitions · Camera Presets</StatusPill>
              </div>

              {/* Quick download / generate actions */}
              <div className="flex flex-wrap gap-2">
                <a href={fileUrl('/api/pack/file?kind=video')} className="btn-primary btn-sm" download>
                  ↓ Download Video
                </a>
                <button
                  className="btn-ghost btn-sm"
                  disabled={busy !== null}
                  onClick={() => run('gen', () => api('/api/pack?ensure=1&force=1', 'GET'))}
                >
                  {busy === 'gen' ? 'Generating…' : '↻ Generate / Refresh'}
                </button>
                <Link href="/video" className="btn-ghost btn-sm">▶ Video</Link>
                <a href={product.url} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">
                  View ↗
                </a>
              </div>
              {promo && promo.status === 'suggested' && (
                <div className="flex gap-2">
                  <button
                    className="btn-primary btn-sm"
                    disabled={busy !== null}
                    onClick={() => run('approve', () => api('/api/selection', 'POST', { action: 'approve', promotionId: promo.id }))}
                  >
                    ✓ Approve
                  </button>
                  <button
                    className="btn-danger btn-sm"
                    disabled={busy !== null}
                    onClick={() => run('reject', () => api('/api/selection', 'POST', { action: 'reject', promotionId: promo.id }))}
                  >
                    ✕ Reject
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <EmptyState
            icon="✦"
            title="Nothing selected today"
            detail={
              state.products.length === 0
                ? 'Connect your website and run a product scan first — the AI selects five products per day from YOUR catalogue only.'
                : 'Today’s fresh five are picked automatically every morning — open the Daily Pack to see them.'
            }
            action={
              state.products.length === 0 ? (
                <Link href="/website" className="btn-primary">Connect website</Link>
              ) : (
                <Link href="/pack" className="btn-primary">📦 Open Daily Pack</Link>
              )
            }
          />
        )}
      </Card>

      {/* Agentic Machiavelli store monitor — what changed on the store, so the
          next poster/video always builds from fresh product data. */}
      <Card title="🛒 Machiavelli Monitor" subtitle="LIVE agentic watch — naye products, hatne wale products, price & rating changes (har 60s auto-check)">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill kind={mon?.monitor?.lastStatus === 'ok' ? 'ok' : 'idle'}>
            {mon?.monitor?.lastStatus === 'ok' ? 'Store connected' : mon?.monitor?.lastStatus === 'unreachable' ? 'Feed unreachable' : 'Checking…'}
          </StatusPill>
          {mon?.monitor && (
            <>
              <StatusPill kind="ok">{mon.monitor.feedCount} on feed</StatusPill>
              <StatusPill kind="idle">{mon.monitor.trackedCount} tracked</StatusPill>
              {(mon.monitor.delisted ?? 0) > 0 && (
                <StatusPill kind="err">{mon.monitor.delisted} hat gaye</StatusPill>
              )}
              <StatusPill kind="idle">
                last check {mon.monitor.lastRunAt ? new Date(mon.monitor.lastRunAt).toLocaleString() : '—'}
              </StatusPill>
            </>
          )}
          <button
            className="btn-ghost btn-sm"
            disabled={busy !== null}
            onClick={() => run('mon', () => api('/api/monitor?run=1', 'GET'))}
          >
            {busy === 'mon' ? 'Checking…' : '↻ Check now'}
          </button>
        </div>
        <div className="mt-3 space-y-2">
          {Array.from(
            new Map(
              (mon?.events ?? []).map((e) => [`${e.type}|${e.productName}|${e.detail}`, e] as const),
            ).values(),
          )
            .slice(0, 4)
            .map((e, i) => (
            <div key={i} className="flex items-start gap-2 text-sm">
              <StatusPill kind={e.type === 'added' || e.type === 'relisted' ? 'ok' : e.type === 'delisted' ? 'err' : 'idle'}>
                {e.type === 'added' ? 'NEW' : e.type === 'updated' ? 'CHANGED' : e.type === 'relisted' ? 'BACK' : 'HATA'}
              </StatusPill>
              <div>
                <strong>{e.productName}</strong>
                <span className="muted"> — {e.detail}</span>
                <div className="muted text-xs">{new Date(e.at).toLocaleString()}</div>
              </div>
            </div>
          ))}
          {(mon?.events ?? []).length === 0 && (
            <p className="muted text-sm">Koi change nahi — main store ko LIVE monitor kar raha hoon (har 60 second). Naya product ADD ho, product HAT jaye, ya price/rating badle — turant yahan dikhega.</p>
          )}
        </div>
      </Card>

      {/* Unique visitors — people counted ONCE, no matter how many times they
          return. Repeat visits only bump the secondary total. */}
      <Card title="👥 Visitors" subtitle="Unique log — ek insaan 10 baar aaye toh bhi count 1">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill kind="ok">{visits ? `${visits.unique} unique` : '—'}</StatusPill>
          <StatusPill kind="idle">{visits ? `${visits.totalVisits} total visits` : 'counting…'}</StatusPill>
          <StatusPill kind="idle">
            {visits ? `${Math.max(0, visits.totalVisits - visits.unique)} returning` : '—'}
          </StatusPill>
          <StatusPill kind="idle">
            last visit {visits?.lastAt ? new Date(visits.lastAt).toLocaleString() : '—'}
          </StatusPill>
          <button
            className="btn-ghost btn-sm"
            onClick={async () => {
              await fetch(`/api/visit?owner=${visits?.ownerExcluded ? '0' : '1'}`, { credentials: 'same-origin' });
              const r = await fetch('/api/visit', { credentials: 'same-origin' });
              const j = await r.json();
              if (j.ok) setVisits({ unique: j.unique, totalVisits: j.totalVisits, lastAt: j.lastAt, recent: j.recent ?? [], ownerExcluded: Boolean(j.ownerExcluded) });
            }}
          >
            {visits?.ownerExcluded ? '✓ Is device ko ignore kar rahe hain — undo' : '🚫 Meri device ko count mat karo'}
          </button>
        </div>
        {(visits?.recent ?? []).length > 0 && (
          <div className="mt-3 space-y-1">
            {(visits?.recent ?? []).slice(0, 4).map((v, i) => (
              <div key={i} className="muted flex items-center gap-2 text-xs">
                <span>#{v.vid}</span>
                <span>{new Date(v.at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
