'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAppState, api, fileUrl, Card, StatusPill, Spinner, EmptyState, LogConsole, Toggle } from '@/components/ui';

const PIPELINE = [
  { key: 'product_selected', label: 'Product selected', test: (c: Record<string, unknown>) => !!c },
  { key: 'product_approved', label: 'Product approved', test: (c: Record<string, unknown>, s: string) => s !== 'suggested' && s !== 'rejected' },
  { key: 'poster_generated', label: 'Poster generated', test: (c: Record<string, unknown>) => !!c.posterGenerated },
  { key: 'captions_generated', label: 'Caption generated', test: (c: Record<string, unknown>) => !!c.captionsGenerated },
  { key: 'video_script', label: 'Video script generated', test: (c: Record<string, unknown>) => !!c.videoScriptGenerated },
  { key: 'video_generated', label: 'Video generated', test: (c: Record<string, unknown>) => !!c.videoGenerated },
  { key: 'voiceover_generated', label: 'Voiceover generated', test: (c: Record<string, unknown>) => !!c.voiceoverGenerated },
  { key: 'final_video', label: 'Final video assembled', test: (c: Record<string, unknown>) => !!c.finalVideoAssembled },
  { key: 'downloaded', label: 'Content downloaded', test: (c: Record<string, unknown>) => !!c.downloaded },
  { key: 'published', label: 'Published', test: (c: Record<string, unknown>, s: string) => s === 'published' },
];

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
  const content = (promo?.content ?? {}) as unknown as Record<string, unknown>;
  const status = promo?.status ?? '';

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
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
            Daily Content <span className="gradient-text">Control Center</span>
          </h1>
          <p className="muted mt-1">
            {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} ·
            one product, one campaign, every day
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/daily" className="btn-ghost">Daily Product →</Link>
          <button
            className="btn-primary"
            disabled={busy !== null}
            onClick={() => run('automation', () => api('/api/automation', 'POST', { trigger: 'manual' }))}
          >
            {busy === 'automation' ? <Spinner label="Running…" /> : '▶ Run today’s workflow'}
          </button>
        </div>
      </div>

      {toast && (
        <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white animate-slide-up">{toast}</div>
      )}

      {/* Today's product */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card
          className="lg:col-span-2"
          title="Today’s Product"
          subtitle={promo ? `Selected ${promo.selectionDate} · ${promo.reason}` : 'No product selected yet for today'}
          actions={
            promo && (
              <div className="flex gap-2">
                {promo.status === 'suggested' ? (
                  <>
                    <button
                      className="btn-primary btn-sm"
                      disabled={busy !== null}
                      onClick={() => run('approve', () => api('/api/selection', 'POST', { action: 'approve', promotionId: promo.id }))}
                    >
                      ✓ Approve Product
                    </button>
                    <button
                      className="btn-ghost btn-sm"
                      disabled={busy !== null}
                      onClick={() => run('regen', () => api('/api/selection', 'POST', { action: 'regenerate' }))}
                    >
                      ↻ Regenerate
                    </button>
                    <button
                      className="btn-danger btn-sm"
                      disabled={busy !== null}
                      onClick={() => run('reject', () => api('/api/selection', 'POST', { action: 'reject', promotionId: promo.id }))}
                    >
                      ✕ Reject
                    </button>
                  </>
                ) : (
                  <StatusPill kind={promo.status === 'published' ? 'ok' : 'info'}>Status: {promo.status}</StatusPill>
                )}
              </div>
            )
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
                  {product.price && (
                    <StatusPill kind="info">
                      {product.price.value} {product.price.currency ?? ''}
                    </StatusPill>
                  )}
                  {product.category && <StatusPill kind="idle">{product.category}</StatusPill>}
                  {product.brand && <StatusPill kind="idle">{product.brand}</StatusPill>}
                  {product.missing.length > 0 && (
                    <StatusPill kind="warn">Unavailable on site: {product.missing.join(', ')}</StatusPill>
                  )}
                </div>
                {product.description && <p className="muted line-clamp-3">{product.description}</p>}
                <div className="flex flex-wrap gap-2">
                  <a href={product.url} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">
                    View on website ↗
                  </a>
                  <Link href="/creative" className="btn-ghost btn-sm">Creative Studio →</Link>
                  <Link href="/video" className="btn-ghost btn-sm">Video Studio →</Link>
                </div>
              </div>
            </div>
          ) : (
            <EmptyState
              icon="✦"
              title="Nothing selected today"
              detail={
                state.products.length === 0
                  ? 'Connect your website and run a product scan first — the AI selects one product per day from YOUR catalogue only.'
                  : 'Run today’s workflow to let the AI pick a product, or choose one manually from the Daily Product page.'
              }
              action={
                state.products.length === 0 ? (
                  <Link href="/website" className="btn-primary">Connect website</Link>
                ) : (
                  <Link href="/daily" className="btn-primary">Open Daily Product</Link>
                )
              }
            />
          )}
        </Card>

        {/* Content status pipeline */}
        <Card title="Content Status" subtitle="Today’s production pipeline">
          <div className="space-y-2">
            {PIPELINE.map((step, i) => {
              const done = promo ? step.test(content as Record<string, unknown>, status) : false;
              return (
                <div
                  key={step.key}
                  className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm ${
                    done ? 'step-done text-mint' : i === (promo ? PIPELINE.findIndex((s) => !promo || !s.test(content as Record<string, unknown>, status)) : 0) ? 'step-active text-white' : 'step-pending text-gray-400'
                  }`}
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border border-current text-[11px]">
                    {done ? '✓' : i + 1}
                  </span>
                  {step.label}
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Action buttons */}
      <Card title="Generate & Produce" subtitle="Each action uses real product data only — nothing is invented">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: 'Generate Poster', href: '/creative', icon: '✎' },
            { label: 'Generate Caption', href: '/creative', icon: '✍' },
            { label: 'Generate Video', href: '/video', icon: '▶' },
            { label: 'Generate Voiceover', href: '/voice', icon: '♪' },
            { label: 'Assemble Video', href: '/video', icon: '⧉' },
            { label: 'Download All', href: '/publishing', icon: '↓' },
          ].map((a) => (
            <Link key={a.label} href={a.href} className="card card-hover flex flex-col items-center gap-2 px-3 py-5 text-center">
              <span className="text-2xl">{a.icon}</span>
              <span className="text-sm font-medium text-gray-200">{a.label}</span>
            </Link>
          ))}
        </div>
      </Card>

      {/* Checklist + activity */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Daily Checklist" subtitle="Your publishing routine for today" actions={<Link href="/publishing" className="btn-ghost btn-sm">Full checklist →</Link>}>
          <div className="space-y-2">
            {state.checklist.items && Object.keys(state.checklist.items).length > 0 ? (
              Object.entries(state.checklist.items).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between rounded-xl bg-white/[0.03] px-4 py-2.5">
                  <span className={`text-sm ${v ? 'text-mint line-through' : 'text-gray-200'}`}>{k}</span>
                  <StatusPill kind={v ? 'ok' : 'idle'}>{v ? 'done' : 'pending'}</StatusPill>
                </div>
              ))
            ) : (
              <p className="muted">Open the Publishing Checklist to track today’s steps.</p>
            )}
          </div>
        </Card>

        <Card title="Recent Activity" subtitle="Scanner, generation and provider events">
          <LogConsole logs={state.logs} />
        </Card>
      </div>

      {/* Quick settings strip */}
      <Card title="Quick Settings">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="flex items-center justify-between rounded-xl bg-white/[0.03] px-4 py-3">
            <div>
              <div className="text-sm font-medium text-white">Auto content drafts</div>
              <div className="text-xs text-gray-500">Generate captions/posters automatically after selection</div>
            </div>
            <Toggle
              checked={state.settings.automation.autoContent}
              onChange={async (v) => {
                await api('/api/settings', 'PUT', { automation: { autoContent: v } });
                await refresh();
              }}
            />
          </div>
          <div className="rounded-xl bg-white/[0.03] px-4 py-3">
            <div className="text-sm font-medium text-white">No-repeat window</div>
            <div className="text-xs text-gray-500">{state.settings.noRepeatDays} days before a product can repeat</div>
          </div>
          <div className="rounded-xl bg-white/[0.03] px-4 py-3">
            <div className="text-sm font-medium text-white">Catalogue</div>
            <div className="text-xs text-gray-500">
              {state.products.length} products from {state.website.name || state.website.url || 'no website yet'}
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
