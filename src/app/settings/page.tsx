'use client';

import { useEffect, useState } from 'react';
import { useAppState, api, Card, Field, Toggle, Spinner, StatusPill } from '@/components/ui';

const AUTO_ITEMS = [
  { key: 'websiteScan', label: 'Daily website product scan', desc: 'Discover new products automatically' },
  { key: 'productSelection', label: 'Daily product recommendation', desc: 'AI selects one product per day' },
  { key: 'autoCaption', label: 'Automatic caption generation', desc: 'Draft 3 caption variations' },
  { key: 'autoPoster', label: 'Automatic poster generation', desc: 'Render poster set from real product images' },
  { key: 'autoVideoBlueprint', label: 'Automatic video blueprint', desc: 'Scene plan ready for review' },
  { key: 'autoContent', label: 'Full automatic content generation', desc: 'Everything above, in one daily run' },
] as const;

export default function SettingsPage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [noRepeat, setNoRepeat] = useState(30);
  const [secret, setSecret] = useState('');
  const [lastReport, setLastReport] = useState<{ steps: { step: string; ok: boolean; detail: string }[]; publicationBlocked: string } | null>(null);

  useEffect(() => {
    if (state?.settings) setNoRepeat(state.settings.noRepeatDays);
  }, [state]);

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading settings…" /></div>;

  const s = state.settings;

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Settings & <span className="gradient-text">Automation</span></h1>
        <p className="muted mt-1">Control what runs automatically. The AI never publishes without your explicit authorization.</p>
      </div>

      {toast && <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white">{toast}</div>}

      <Card title="Default Workflow" subtitle="Website Scan → Product Selection → User Approval → Content Generation → Creative Review → Download & Publish → Performance Tracking">
        <div className="flex flex-wrap items-center gap-2">
          {['Website Scan', 'Product Selection', 'User Approval', 'Content Generation', 'Creative Review', 'Download & Publish', 'Performance Tracking'].map((step, i) => (
            <div key={step} className="flex items-center gap-2">
              <span className={`rounded-lg px-3 py-1.5 text-xs font-medium ${i === 2 ? 'step-active text-white' : 'step-pending text-gray-300'}`}>{step}</span>
              {i < 6 && <span className="text-gray-600">→</span>}
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-xl border border-rose/25 bg-rose/[0.06] p-3 text-sm text-rose">
          ⛔ Auto-publishing is permanently disabled by design. Content can be generated automatically, but publishing always requires your explicit confirmation.
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Automation Tasks" subtitle="Enable or disable individual steps">
          <div className="space-y-3">
            {AUTO_ITEMS.map((item) => (
              <div key={item.key} className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                <div>
                  <div className="text-sm font-medium text-white">{item.label}</div>
                  <div className="text-xs text-gray-500">{item.desc}</div>
                </div>
                <Toggle
                  checked={Boolean(s.automation[item.key])}
                  onChange={async (v) => {
                    await api('/api/settings', 'PUT', { automation: { [item.key]: v } });
                    await refresh();
                  }}
                />
              </div>
            ))}
          </div>
        </Card>

        <div className="space-y-6">
          <Card title="Promotion Rules">
            <Field label="No-repeat window (days)" hint="A product is not promoted again until this many days pass.">
              <div className="flex gap-2">
                <input type="number" min={1} max={365} className="input" value={noRepeat} onChange={(e) => setNoRepeat(Number(e.target.value))} />
                <button
                  className="btn-primary"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy('nr');
                    await api('/api/settings', 'PUT', { noRepeatDays: noRepeat });
                    setToast('No-repeat window updated');
                    await refresh();
                    setBusy(null);
                  }}
                >
                  Save
                </button>
              </div>
            </Field>
            <div className="mt-4">
              <Field label="Default poster style">
                <select
                  className="input"
                  value={s.defaultPosterStyle}
                  onChange={async (e) => {
                    await api('/api/settings', 'PUT', { defaultPosterStyle: e.target.value });
                    await refresh();
                  }}
                >
                  {['minimal', 'modern', 'premium', 'lifestyle', 'bold', 'clean'].map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="mt-4">
              <Field label="Caption tone" hint="Used by caption generation.">
                <input
                  className="input"
                  defaultValue={s.captionTone}
                  onBlur={async (e) => {
                    await api('/api/settings', 'PUT', { captionTone: e.target.value });
                    await refresh();
                  }}
                />
              </Field>
            </div>
          </Card>

          <Card title="Automation Endpoint (for cron / schedulers)">
            <p className="muted mb-3">
              Point a cron service (e.g. Vercel Cron, cron-job.org, GitHub Actions) at this URL once per day to run the workflow automatically:
            </p>
            <div className="flex gap-2">
              <input
                className="input font-mono text-xs"
                readOnly
                value={
                  typeof window !== 'undefined'
                    ? `${window.location.origin}/api/automation?secret=${secret || '••••••••'}`
                    : '/api/automation?secret=...'
                }
              />
              <button
                className="btn-ghost whitespace-nowrap"
                onClick={() => {
                  setSecret(s.automationSecret);
                  setToast('Secret revealed — copy it now; it is shown only in this session.');
                }}
              >
                Reveal
              </button>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <button
                className="btn-primary"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy('run');
                  const res = await api('/api/automation', 'POST', { trigger: 'manual' });
                  setLastReport(res.report as { steps: { step: string; ok: boolean; detail: string }[]; publicationBlocked: string });
                  setToast('Automation run complete');
                  await refresh();
                  setBusy(null);
                }}
              >
                {busy === 'run' ? <Spinner label="Running…" /> : '▶ Run workflow now'}
              </button>
              <StatusPill kind="idle">Last run: {s.lastAutomationRun ? new Date(s.lastAutomationRun).toLocaleString() : 'never'}</StatusPill>
            </div>
            {lastReport && (
              <div className="mt-4 space-y-1.5">
                {lastReport.steps.map((st, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    <StatusPill kind={st.ok ? 'ok' : 'err'}>{st.step}</StatusPill>
                    <span className="text-gray-400">{st.detail}</span>
                  </div>
                ))}
                <div className="rounded-lg bg-white/[0.03] p-2 text-[11px] text-gray-500">{lastReport.publicationBlocked}</div>
              </div>
            )}
          </Card>
        </div>
      </div>

      <Card title="Generation Defaults">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Video style">
            <select
              className="input"
              value={s.video.style}
              onChange={async (e) => {
                await api('/api/settings', 'PUT', { video: { style: e.target.value } });
                await refresh();
              }}
            >
              {['cinematic', 'minimal', 'lifestyle', 'reel', 'slideshow'].map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Field label="Video source" hint="Which visuals become the video scenes">
            <select
              className="input"
              value={s.video.sourceMode ?? 'mixed'}
              onChange={async (e) => {
                await api('/api/settings', 'PUT', { video: { sourceMode: e.target.value } });
                await refresh();
              }}
            >
              <option value="mixed">mixed — product photos + posters</option>
              <option value="product">product photos only</option>
              <option value="posters">posters only (poster-to-video)</option>
            </select>
          </Field>
          <Field label="Video duration">
            <select
              className="input"
              value={s.video.durationSec}
              onChange={async (e) => {
                await api('/api/settings', 'PUT', { video: { durationSec: Number(e.target.value) } });
                await refresh();
              }}
            >
              {[15, 20, 25, 30].map((d) => (
                <option key={d} value={d}>{d} seconds</option>
              ))}
            </select>
          </Field>
          <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
            <div>
              <div className="text-sm font-medium text-white">Burn subtitles</div>
              <div className="text-xs text-gray-500">Scene-synced captions in the final video</div>
            </div>
            <Toggle checked={s.video.subtitles} onChange={async (v) => { await api('/api/settings', 'PUT', { video: { subtitles: v } }); await refresh(); }} />
          </div>
          <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
            <div>
              <div className="text-sm font-medium text-white">Background music slot</div>
              <div className="text-xs text-gray-500">Upload music on the Voice Studio page</div>
            </div>
            <StatusPill kind={s.video.musicFile ? 'ok' : 'idle'}>{s.video.musicFile ? 'music set' : 'none'}</StatusPill>
          </div>
        </div>
      </Card>
    </div>
  );
}
