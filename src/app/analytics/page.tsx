'use client';

import { useState } from 'react';
import { useAppState, api, Card, StatusPill, Spinner, EmptyState } from '@/components/ui';

export default function AnalyticsPage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [ga4, setGa4] = useState('');
  const [gsc, setGsc] = useState('');
  const [insights, setInsights] = useState<{ title: string; detail: string; kind: string }[] | null>(null);

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading analytics…" /></div>;

  const totalClicks = state.campaigns.reduce((s, c) => s + (c.metrics.clicks ?? 0), 0);
  const totalVisits = state.campaigns.reduce((s, c) => s + (c.metrics.visits ?? 0), 0);
  const totalImpressions = state.campaigns.reduce((s, c) => s + (c.metrics.impressions ?? 0), 0);

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Traffic <span className="gradient-text">Intelligence</span></h1>
          <p className="muted mt-1">Real numbers only — we never invent traffic or conversion data.</p>
        </div>
        <button
          className="btn-primary"
          disabled={busy !== null}
          onClick={async () => {
            setBusy('ins');
            const res = await api('/api/analytics', 'GET');
            if (res.ok) setInsights(res.insights as { title: string; detail: string; kind: string }[]);
            setToast('Insights refreshed from recorded data');
            setBusy(null);
          }}
        >
          {busy === 'ins' ? <Spinner label="" /> : '✦ Generate AI insights'}
        </button>
      </div>

      {toast && <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white">{toast}</div>}

      {/* Real stats */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: 'Tracked link clicks', value: totalClicks, note: 'counted automatically via /r/ links' },
          { label: 'Recorded visits', value: totalVisits, note: 'entered from your analytics' },
          { label: 'Recorded impressions', value: totalImpressions, note: 'entered from social platforms' },
          { label: 'Active campaigns', value: state.campaigns.length, note: 'tracked campaign links created' },
        ].map((s) => (
          <Card key={s.label}>
            <div className="text-xs text-gray-500">{s.label}</div>
            <div className="mt-1 text-3xl font-bold text-white">{s.value}</div>
            <div className="mt-1 text-[11px] text-gray-500">{s.note}</div>
          </Card>
        ))}
      </div>

      {/* AI insights */}
      {insights && (
        <Card title="AI Recommendations" subtitle="Derived strictly from recorded data">
          <div className="grid gap-3 lg:grid-cols-2">
            {insights.map((ins, i) => (
              <div
                key={i}
                className={`rounded-xl border p-4 ${
                  ins.kind === 'opportunity' ? 'border-mint/30 bg-mint/[0.07]' : ins.kind === 'warning' ? 'border-amberx/30 bg-amberx/[0.07]' : 'border-white/10 bg-white/[0.02]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <StatusPill kind={ins.kind === 'opportunity' ? 'ok' : ins.kind === 'warning' ? 'warn' : 'info'}>{ins.kind}</StatusPill>
                  <span className="text-sm font-semibold text-white">{ins.title}</span>
                </div>
                <p className="mt-1.5 text-sm text-gray-300">{ins.detail}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Campaign table */}
      <Card title="Campaigns & Metrics" subtitle="Update impressions/visits after each post — clicks count automatically">
        {state.campaigns.length === 0 ? (
          <EmptyState
            icon="◔"
            title="No campaigns yet"
            detail="Create tracked campaign links from the Publishing Checklist page. Their clicks appear here automatically; impressions and visits can be recorded manually."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-xs uppercase tracking-wider text-gray-500">
                  <th className="pb-2 pr-3">Campaign</th>
                  <th className="pb-2 pr-3">Platform</th>
                  <th className="pb-2 pr-3">Short link</th>
                  <th className="pb-2 pr-3">Impr.</th>
                  <th className="pb-2 pr-3">Clicks</th>
                  <th className="pb-2 pr-3">Visits</th>
                  <th className="pb-2">Notes</th>
                </tr>
              </thead>
              <tbody>
                {state.campaigns.map((c) => (
                  <tr key={c.id} className="table-row">
                    <td className="pr-3 text-gray-200">{c.productName}</td>
                    <td className="pr-3 capitalize text-gray-400">{c.platform}</td>
                    <td className="pr-3 font-mono text-[11px] text-gray-500">/r/{c.shortCode}</td>
                    {(['impressions', 'clicks', 'visits'] as const).map((k) => (
                      <td key={k} className="pr-3">
                        <input
                          type="number"
                          className="input w-20 py-1 text-xs"
                          value={c.metrics[k] ?? ''}
                          placeholder="—"
                          onChange={async (e) => {
                            const v = e.target.value === '' ? null : Number(e.target.value);
                            await api('/api/analytics', 'POST', {
                              action: 'metrics',
                              campaignId: c.id,
                              metrics: { [k]: v },
                            });
                          }}
                        />
                      </td>
                    ))}
                    <td>
                      <input
                        className="input w-40 py-1 text-xs"
                        value={c.metrics.notes ?? ''}
                        placeholder="optional"
                        onChange={async (e) => {
                          await api('/api/analytics', 'POST', {
                            action: 'metrics',
                            campaignId: c.id,
                            metrics: { notes: e.target.value },
                          });
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Integrations */}
      <Card title="Optional Integrations" subtitle="Google Analytics 4 & Search Console — connect for deeper data">
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <label className="label">GA4 Property ID (optional)</label>
            <input className="input" placeholder="properties/123456789" defaultValue={state.analytics.ga4PropertyId} onBlur={(e) => setGa4(e.target.value)} />
          </div>
          <div>
            <label className="label">Search Console site URL (optional)</label>
            <input className="input" placeholder="https://your-site.com/" defaultValue={state.analytics.gscSiteUrl} onBlur={(e) => setGsc(e.target.value)} />
          </div>
        </div>
        <button
          className="btn-ghost mt-3"
          disabled={busy !== null}
          onClick={async () => {
            setBusy('cfg');
            await api('/api/analytics', 'POST', { action: 'config', ga4PropertyId: ga4 || state.analytics.ga4PropertyId, gscSiteUrl: gsc || state.analytics.gscSiteUrl });
            setToast('Integration settings saved');
            await refresh();
            setBusy(null);
          }}
        >
          Save integrations
        </button>
        <p className="muted mt-3">
          GA4/GSC IDs are stored for your reference and future API integration. Deep-dive numbers should be read from those dashboards — until then, use the manual metric fields and auto-tracked clicks above.
        </p>
      </Card>
    </div>
  );
}
