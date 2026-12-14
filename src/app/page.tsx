'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAppState, api, fileUrl, Card, StatusPill, Spinner, EmptyState } from '@/components/ui';

export default function DashboardPage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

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
          5 products, 1 video, posters + PDF — fully automatic
        </p>
      </div>

      {toast && (
        <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white animate-slide-up">{toast}</div>
      )}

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
                <a href={fileUrl('/api/pack/file?kind=pdf')} className="btn-ghost btn-sm" download>
                  ↓ Download PDF
                </a>
                <button
                  className="btn-ghost btn-sm"
                  disabled={busy !== null}
                  onClick={() => run('gen', () => api('/api/pack?ensure=1&force=1', 'GET'))}
                >
                  {busy === 'gen' ? 'Generating…' : '↻ Generate / Refresh'}
                </button>
                <Link href="/creative" className="btn-ghost btn-sm">✎ Poster</Link>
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
    </div>
  );
}
