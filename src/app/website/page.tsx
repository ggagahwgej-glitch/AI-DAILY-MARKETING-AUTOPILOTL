'use client';

import { useEffect, useState } from 'react';
import { useAppState, api, Card, Field, StatusPill, Spinner, LogConsole } from '@/components/ui';

export default function WebsitePage() {
  const { state, loading, refresh } = useAppState();
  const [form, setForm] = useState({ url: '', ctaUrl: '', name: '', autoDetectName: true, scanFrequency: 'daily', maxPagesPerScan: 40, categoryFilters: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (state?.website) {
      setForm({
        url: state.website.url,
        ctaUrl: state.website.ctaUrl,
        name: state.website.name,
        autoDetectName: state.website.autoDetectName,
        scanFrequency: state.website.scanFrequency,
        maxPagesPerScan: state.website.maxPagesPerScan,
        categoryFilters: state.website.categoryFilters.join(', '),
      });
    }
  }, [state]);

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading…" /></div>;

  const w = state.website;

  const save = async () => {
    setBusy('save');
    const res = await api('/api/website', 'PUT', {
      url: form.url,
      ctaUrl: form.ctaUrl,
      name: form.name,
      autoDetectName: form.autoDetectName,
      scanFrequency: form.scanFrequency,
      maxPagesPerScan: Number(form.maxPagesPerScan) || 40,
      categoryFilters: form.categoryFilters.split(',').map((s) => s.trim()).filter(Boolean),
    });
    setToast(res.message ?? 'Saved');
    await refresh();
    setBusy(null);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Website <span className="gradient-text">Connection</span></h1>
        <p className="muted mt-1">The connected website is the ONLY product catalogue source. Works with any product listing website — nothing is hardcoded.</p>
      </div>

      {toast && <div className="card border-mint/40 bg-mint/10 px-4 py-3 text-sm text-white">{toast}</div>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Website Configuration" subtitle="Editable anytime">
          <div className="space-y-4">
            <Field label="Website URL" hint="Example: https://your-store.com — products are discovered from this site only.">
              <input className="input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://example.com" />
            </Field>
            <Field label="Default CTA URL" hint="The link appended to captions and promotional content (can be a specific landing page).">
              <input className="input" value={form.ctaUrl} onChange={(e) => setForm({ ...form, ctaUrl: e.target.value })} placeholder="https://example.com/shop" />
            </Field>
            <Field label="Website Name" hint="Auto-detected from the site when possible; you can always edit it.">
              <div className="flex gap-2">
                <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Your Store Name" />
                <button
                  className="btn-ghost whitespace-nowrap"
                  disabled={busy !== null || !form.url}
                  onClick={async () => {
                    setBusy('detect');
                    const res = await api('/api/website/detect', 'POST', { url: form.url });
                    setToast(res.message ?? 'Done');
                    if (res.ok && res.name) setForm((f) => ({ ...f, name: res.name as string }));
                    setBusy(null);
                  }}
                >
                  {busy === 'detect' ? <Spinner label="" /> : '⚡ Detect'}
                </button>
              </div>
            </Field>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" checked={form.autoDetectName} onChange={(e) => setForm({ ...form, autoDetectName: e.target.checked })} className="h-4 w-4 accent-[#6d5cff]" />
              Auto-detect website name during scans
            </label>
            <button className="btn-primary w-full" disabled={busy !== null} onClick={save}>
              {busy === 'save' ? 'Saving…' : 'Save configuration'}
            </button>
          </div>
        </Card>

        <Card title="Scan Settings" subtitle="How the product scanner explores your site">
          <div className="space-y-4">
            <Field label="Scan frequency">
              <select className="input" value={form.scanFrequency} onChange={(e) => setForm({ ...form, scanFrequency: e.target.value })}>
                <option value="manual">Manual only</option>
                <option value="daily">Daily</option>
                <option value="twice-daily">Twice a day</option>
                <option value="weekly">Weekly</option>
              </select>
            </Field>
            <Field label="Category filters" hint="Comma-separated. Leave empty to include all categories.">
              <input className="input" value={form.categoryFilters} onChange={(e) => setForm({ ...form, categoryFilters: e.target.value })} placeholder="e.g. fashion, home decor" />
            </Field>
            <Field label="Max pages per scan" hint="Politeness limit — keeps scanner traffic friendly to your site.">
              <input className="input" type="number" min={5} max={200} value={form.maxPagesPerScan} onChange={(e) => setForm({ ...form, maxPagesPerScan: Number(e.target.value) })} />
            </Field>

            <div className="rounded-xl bg-white/[0.03] p-4 text-sm">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-gray-400">Last successful scan</span>
                {w.lastScan ? (
                  <StatusPill kind={w.lastScan.status === 'success' ? 'ok' : w.lastScan.status === 'partial' ? 'warn' : 'err'}>{w.lastScan.status}</StatusPill>
                ) : (
                  <StatusPill kind="idle">never</StatusPill>
                )}
              </div>
              {w.lastScan ? (
                <div className="space-y-1 text-gray-300">
                  <div>{new Date(w.lastScan.at).toLocaleString()}</div>
                  <div>{w.lastScan.message}</div>
                  <div className="text-xs text-gray-500">
                    Pages scanned: {w.lastScan.pagesScanned} · Methods: {w.lastScan.methods.join(', ') || '—'} · New: {w.lastScan.newProducts} · Updated: {w.lastScan.updatedProducts}
                  </div>
                  {w.lastScan.errors.length > 0 && (
                    <div className="text-xs text-amberx">Warnings: {w.lastScan.errors.slice(0, 3).join('; ')}</div>
                  )}
                </div>
              ) : (
                <p className="text-gray-500">No scans yet.</p>
              )}
              <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-3">
                <span className="text-gray-400">Total products discovered</span>
                <span className="text-lg font-semibold text-white">{w.totalProducts}</span>
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
              <div className="flex items-center gap-2 text-sm text-mint">
                <span>🛡</span> robots.txt is always respected
              </div>
              <p className="mt-1 text-xs text-gray-500">
                The scanner reads public pages only, never bypasses authentication, and never touches external marketplaces.
              </p>
            </div>
          </div>
        </Card>
      </div>

      <Card title="Activity Log">
        <LogConsole logs={state.logs} />
      </Card>
    </div>
  );
}
