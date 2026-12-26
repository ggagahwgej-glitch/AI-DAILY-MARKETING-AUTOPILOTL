'use client';

import { useState } from 'react';
import { useAppState, api, Card, StatusPill, Spinner, EmptyState } from '@/components/ui';

export default function DailyPage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [noRepeat, setNoRepeat] = useState<number | null>(null);

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading daily selection…" /></div>;

  const promo = state.todayPromo;
  const product = state.todayProduct;

  const run = async (label: string, fn: () => Promise<{ ok: boolean; message?: string; [k: string]: unknown }>) => {
    setBusy(label);
    const res = await fn();
    setToast((res.message as string) ?? 'Done');
    await refresh();
    setBusy(null);
  };

  const candidates = state.products.filter(
    (p) => !search || p.name.toLowerCase().includes(search.toLowerCase()) || (p.category ?? '').toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Daily <span className="gradient-text">Product</span></h1>
          <p className="muted mt-1">One product per day, chosen from your catalogue — with full memory of past promotions.</p>
        </div>
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={() => setShowManual((v) => !v)}>{showManual ? 'Hide' : 'Manual override'}</button>
          <button
            className="btn-primary"
            disabled={busy !== null}
            onClick={() => run('regen', () => api('/api/selection', 'POST', { action: 'regenerate' }))}
          >
            {busy === 'regen' ? <Spinner label="" /> : '↻ Regenerate selection'}
          </button>
        </div>
      </div>

      {toast && <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white">{toast}</div>}

      {/* Today's selection */}
      <Card
        title="Today’s Selection"
        subtitle="The AI explains every pick — approve, reject or regenerate"
        actions={
          promo ? (
            <div className="flex gap-2">
              {promo.status === 'suggested' ? (
                <>
                  <button className="btn-primary btn-sm" disabled={busy !== null} onClick={() => run('approve', () => api('/api/selection', 'POST', { action: 'approve', promotionId: promo.id, productId: product?.id, productName: product?.name }))}>
                    ✓ Approve
                  </button>
                  <button className="btn-danger btn-sm" disabled={busy !== null} onClick={() => run('reject', () => api('/api/selection', 'POST', { action: 'reject', promotionId: promo.id, productId: product?.id, productName: product?.name }))}>
                    ✕ Reject
                  </button>
                </>
              ) : (
                <StatusPill kind={promo.status === 'published' ? 'ok' : 'info'}>{promo.status}</StatusPill>
              )}
            </div>
          ) : undefined
        }
      >
        {product && promo ? (
          <div className="grid gap-6 lg:grid-cols-[280px,1fr]">
            <div className="overflow-hidden rounded-2xl border border-white/10 bg-ink-900">
              {product.images[0] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={product.images[0]} alt={product.name} className="h-72 w-full object-cover" />
              ) : (
                <div className="flex h-72 items-center justify-center text-xs text-gray-600">No image</div>
              )}
            </div>
            <div className="space-y-4">
              <h2 className="text-2xl font-semibold text-white">{product.name}</h2>
              <div className="flex flex-wrap gap-2">
                {product.price && <StatusPill kind="info">{product.price.value} {product.price.currency ?? ''}</StatusPill>}
                {product.category && <StatusPill kind="idle">{product.category}</StatusPill>}
                <StatusPill kind="ok">Score-based pick</StatusPill>
              </div>
              <div className="rounded-2xl border border-accent/25 bg-accent/[0.07] p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-accent-glow">Why this product</div>
                <p className="mt-1.5 text-sm leading-relaxed text-gray-200">{promo.reason}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href={product.url} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">View on website ↗</a>
                <a href="/video" className="btn-primary btn-sm">Generate creatives →</a> {/* Task-42: /creative page never existed — fixed 404 link */}
              </div>
            </div>
          </div>
        ) : (
          <EmptyState
            icon="✦"
            title="No selection for today"
            detail={state.products.length === 0 ? 'Your catalogue is empty — run a website scan first.' : 'Click “Regenerate selection” or pick a product manually below.'}
          />
        )}
      </Card>

      {/* Manual override */}
      {showManual && (
        <Card title="Manual Override" subtitle="Search the catalogue and pick today’s product yourself — it must exist on your website">
          <input className="input mb-4" placeholder="Search products…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {candidates.slice(0, 12).map((p) => (
              <div key={p.id} className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
                <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-lg bg-ink-900">
                  {p.images[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.images[0]} alt={p.name} className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-white">{p.name}</div>
                  <div className="text-xs text-gray-500">{p.category ?? 'uncategorized'}</div>
                </div>
                <button
                  className="btn-ghost btn-sm"
                  disabled={busy !== null}
                  onClick={() => run('manual', () => api('/api/selection', 'POST', { action: 'manual', productId: p.id }))}
                >
                  Select
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* No-repeat memory */}
      <Card
        title="Promotion Memory (No-Repeat)"
        subtitle={`Products are not promoted again for ${noRepeat ?? state.settings.noRepeatDays} days`}
        actions={
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={365}
              className="input w-24"
              value={noRepeat ?? state.settings.noRepeatDays}
              onChange={(e) => setNoRepeat(Number(e.target.value))}
            />
            <button
              className="btn-ghost btn-sm"
              disabled={busy !== null}
              onClick={async () => {
                setBusy('nr');
                await api('/api/settings', 'PUT', { noRepeatDays: noRepeat ?? state.settings.noRepeatDays });
                await refresh();
                setBusy(null);
              }}
            >
              Save
            </button>
          </div>
        }
      >
        {state.promotions.length === 0 ? (
          <p className="muted">No promotions recorded yet. Every selection is stored here with its date, content and status.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-xs uppercase tracking-wider text-gray-500">
                  <th className="pb-2 pr-4">Date</th>
                  <th className="pb-2 pr-4">Product</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2 pr-4">Content</th>
                  <th className="pb-2">Engagement</th>
                </tr>
              </thead>
              <tbody>
                {state.promotions.slice(0, 25).map((p) => (
                  <tr key={p.id} className="table-row">
                    <td className="pr-4 text-gray-400">{p.selectionDate}</td>
                    <td className="pr-4">
                      <a href={p.productUrl} target="_blank" rel="noreferrer" className="text-gray-200 hover:text-accent-glow hover:underline">
                        {p.productName}
                      </a>
                    </td>
                    <td className="pr-4">
                      <StatusPill kind={p.status === 'published' ? 'ok' : p.status === 'rejected' ? 'err' : p.status === 'suggested' ? 'idle' : 'info'}>
                        {p.status}
                      </StatusPill>
                    </td>
                    <td className="pr-4 text-xs text-gray-400">
                      {[
                        p.content.posterGenerated && 'poster',
                        p.content.captionsGenerated && 'captions',
                        p.content.finalVideoAssembled && 'video',
                        p.content.voiceoverGenerated && 'voice',
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </td>
                    <td className="text-xs text-gray-400">
                      {p.performance.clicks != null ? `${p.performance.clicks} clicks` : '—'}
                      {p.performance.visits != null ? ` · ${p.performance.visits} visits` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
