'use client';

import { useState } from 'react';
import { useAppState, api, Card, StatusPill, Spinner, EmptyState, fileUrl } from '@/components/ui';

export default function ScannerPage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [manualUrl, setManualUrl] = useState('');

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading catalogue…" /></div>;

  const products = state.products.filter(
    (p) =>
      !q ||
      p.name.toLowerCase().includes(q.toLowerCase()) ||
      (p.category ?? '').toLowerCase().includes(q.toLowerCase()) ||
      (p.brand ?? '').toLowerCase().includes(q.toLowerCase()),
  );
  const scan = state.website.lastScan;

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Product <span className="gradient-text">Scanner</span></h1>
          <p className="muted mt-1">Extracts products already listed on your website — API → sitemap → Schema.org → listing pages → HTML.</p>
        </div>
        <button
          className="btn-primary"
          disabled={busy !== null || !state.website.url}
          onClick={async () => {
            setBusy('scan');
            setToast('Scanning your website… this can take a minute on larger sites.');
            const res = await api('/api/scan', 'POST', {});
            setToast(res.message ?? 'Scan complete');
            await refresh();
            setBusy(null);
          }}
        >
          {busy === 'scan' ? <Spinner label="Scanning…" /> : '⌕ Scan website now'}
        </button>
      </div>

      {toast && <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white">{toast}</div>}

      {!state.website.url && (
        <EmptyState
          icon="◈"
          title="No website connected"
          detail="Add your website URL in Website Connection first. The scanner only reads the connected website — never Amazon, Flipkart, Myntra or any external marketplace."
          action={<a href="/website" className="btn-primary">Open Website Connection</a>}
        />
      )}

      {scan && (
        <Card title="Last Scan" subtitle={new Date(scan.at).toLocaleString()}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: 'Pages scanned', value: scan.pagesScanned },
              { label: 'Products found', value: scan.productsFound },
              { label: 'New', value: scan.newProducts },
              { label: 'Updated', value: scan.updatedProducts },
            ].map((s) => (
              <div key={s.label} className="rounded-xl bg-white/[0.03] px-4 py-3">
                <div className="text-xs text-gray-500">{s.label}</div>
                <div className="text-xl font-semibold text-white">{s.value}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <StatusPill kind={scan.status === 'success' ? 'ok' : scan.status === 'partial' ? 'warn' : 'err'}>{scan.status}</StatusPill>
            {scan.methods.map((m) => (
              <StatusPill key={m} kind="info">via {m}</StatusPill>
            ))}
          </div>
          <p className="muted mt-2">{scan.message}</p>
          {scan.errors.length > 0 && (
            <div className="mt-2 rounded-xl border border-amberx/25 bg-amberx/10 p-3 text-xs text-amberx">
              {scan.errors.slice(0, 5).map((e, i) => (
                <div key={i}>• {e}</div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Card
        title={`Product Catalogue (${state.products.length})`}
        subtitle="Every product here exists on YOUR website. Missing data is marked unavailable — never invented."
        actions={
          <input className="input w-64" placeholder="Search name, brand, category…" value={q} onChange={(e) => setQ(e.target.value)} />
        }
      >
        {/* Manual add */}
        <div className="mb-5 flex flex-wrap items-end gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
          <div className="flex-1 min-w-[260px]">
            <label className="label">Add product by URL (manual override)</label>
            <input className="input" value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} placeholder="https://your-site.com/product/…  (must be on the connected website)" />
          </div>
          <button
            className="btn-ghost"
            disabled={busy !== null || !manualUrl}
            onClick={async () => {
              setBusy('add');
              const res = await api('/api/scan', 'POST', { action: 'add-product', url: manualUrl });
              setToast(res.message ?? 'Done');
              if (res.ok) setManualUrl('');
              await refresh();
              setBusy(null);
            }}
          >
            {busy === 'add' ? <Spinner label="" /> : '+ Add'}
          </button>
        </div>

        {products.length === 0 ? (
          <EmptyState
            icon="⌕"
            title={state.products.length === 0 ? 'No products discovered yet' : 'No products match your search'}
            detail={
              state.products.length === 0
                ? 'Run a scan to extract products from your website listing pages. If your site renders products with heavy JavaScript only, use "Add product by URL" for individual items.'
                : 'Try a different search term.'
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {products.map((p) => (
              <div key={p.id} className="card card-hover overflow-hidden">
                <div className="h-44 overflow-hidden bg-ink-900">
                  {p.images[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.images[0]} alt={p.name} className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-gray-600">Image unavailable</div>
                  )}
                </div>
                <div className="space-y-2 p-4">
                  <h4 className="line-clamp-2 text-sm font-semibold text-white">{p.name}</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {p.price && <StatusPill kind="info">{p.price.value} {p.price.currency ?? ''}</StatusPill>}
                    {p.category && <StatusPill kind="idle">{p.category}</StatusPill>}
                    {p.missing.length > 0 && <StatusPill kind="warn">{p.missing.length} field(s) unavailable</StatusPill>}
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-gray-500">via {p.source}</span>
                    <a href={p.url} target="_blank" rel="noreferrer" className="text-xs text-accent-glow hover:underline">
                      View ↗
                    </a>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
