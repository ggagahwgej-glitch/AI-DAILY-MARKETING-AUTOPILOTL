'use client';

import { useState } from 'react';
import { useAppState, api, Card, StatusPill, Spinner } from '@/components/ui';

const CATEGORY_LABEL: Record<string, string> = {
  text: '✍ Text Generation',
  image: '◫ Image Generation',
  video: '▶ Video Generation',
  voice: '♪ Voice Generation',
};

export default function ProvidersPage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<Record<string, string>>({});

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading providers…" /></div>;

  const byCategory = ['image', 'video', 'voice', 'text'].map((cat) => ({
    cat,
    providers: state.providers.filter((p) => p.info.category === cat),
  }));

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">AI <span className="gradient-text">Providers</span></h1>
        <p className="muted mt-1">
          Modular multi-provider architecture with priority-ordered fallback chains. Keys are stored <span className="text-mint">server-side only</span> and shown masked — never exposed to the browser.
        </p>
      </div>

      {toast && <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white">{toast}</div>}

      {byCategory.map(({ cat, providers }) => (
        <Card key={cat} title={CATEGORY_LABEL[cat]} subtitle="Fallback order runs top → bottom; the built-in engine is always the last resort">
          <div className="space-y-3">
            {providers.map(({ info, state: ps }, idx) => (
              <div key={info.id} className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-white">{idx + 1}. {info.name}</span>
                      <StatusPill
                        kind={
                          ps.status === 'ready' ? 'ok' : ps.status === 'needs-key' ? 'warn' : ps.status === 'error' ? 'err' : ps.status === 'disabled' ? 'idle' : 'info'
                        }
                      >
                        {ps.status === 'ready' ? 'ready' : ps.status === 'needs-key' ? 'needs API key' : ps.status === 'error' ? 'error' : ps.status === 'disabled' ? 'disabled' : 'key configured'}
                      </StatusPill>
                      {ps.keyMasked && <span className="font-mono text-[11px] text-gray-500">{ps.keyMasked}</span>}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-gray-400">{info.accessNotes}</p>
                    {ps.lastError && <p className="mt-1 text-xs text-rose">Last error: {ps.lastError}</p>}
                    {testResults[info.id] && <p className="mt-1 text-xs text-sky2">{testResults[info.id]}</p>}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {info.website && (
                        <a href={info.website} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">Official website ↗</a>
                      )}
                      {info.docs && (
                        <a href={info.docs} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">API docs ↗</a>
                      )}
                      <button
                        className="btn-ghost btn-sm"
                        disabled={busy !== null}
                        onClick={async () => {
                          setBusy(`test-${info.id}`);
                          const res = await api('/api/providers', 'POST', { action: 'test', providerId: info.id });
                          setTestResults((prev) => ({ ...prev, [info.id]: res.message as string }));
                          setBusy(null);
                        }}
                      >
                        {busy === `test-${info.id}` ? 'Testing…' : 'Test status'}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-2">
                    <div className="flex gap-1">
                      <button
                        className="btn-ghost btn-sm"
                        onClick={async () => {
                          await api('/api/providers', 'POST', { action: 'order', providerId: info.id, direction: 'up' });
                          await refresh();
                        }}
                      >
                        ↑
                      </button>
                      <button
                        className="btn-ghost btn-sm"
                        onClick={async () => {
                          await api('/api/providers', 'POST', { action: 'order', providerId: info.id, direction: 'down' });
                          await refresh();
                        }}
                      >
                        ↓
                      </button>
                      <button
                        className={`btn-sm rounded-lg px-3 py-1.5 text-xs font-semibold ${ps.enabled ? 'bg-mint/15 text-mint' : 'bg-white/[0.06] text-gray-400'}`}
                        onClick={async () => {
                          await api('/api/providers', 'POST', { action: 'toggle', providerId: info.id, value: !ps.enabled });
                          await refresh();
                        }}
                      >
                        {ps.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                    </div>
                    {info.requiresKey && (
                      <div className="flex gap-1.5">
                        <input
                          type="password"
                          className="input w-52 py-1.5 text-xs"
                          placeholder={ps.keyConfigured ? '•••••••• (replace key)' : `Enter ${info.keyEnv[0] ?? 'API key'}`}
                          value={keys[info.id] ?? ''}
                          onChange={(e) => setKeys((prev) => ({ ...prev, [info.id]: e.target.value }))}
                        />
                        <button
                          className="btn-primary btn-sm"
                          disabled={busy !== null}
                          onClick={async () => {
                            setBusy(`key-${info.id}`);
                            const res = await api('/api/providers', 'POST', {
                              action: 'set-key',
                              providerId: info.id,
                              key: keys[info.id] ?? '',
                            });
                            setToast(res.message as string);
                            setKeys((prev) => ({ ...prev, [info.id]: '' }));
                            await refresh();
                            setBusy(null);
                          }}
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ))}

      <Card title="How the fallback chain works">
        <div className="rounded-xl bg-ink-950/70 p-4 font-mono text-xs leading-relaxed text-gray-400">
          <div>IMAGE:&nbsp;&nbsp;Pollinations → Hugging Face → <span className="text-mint">Built-in Poster Renderer (offline)</span></div>
          <div>VIDEO:&nbsp;&nbsp;<span className="text-mint">FFmpeg Slideshow (offline) — paid video APIs removed</span></div>
          <div>VOICE:&nbsp;&nbsp;MIA (our own engine, human female) → <span className="text-mint">Script + manual recording</span></div>
          <div>TEXT:&nbsp;&nbsp;&nbsp;Gemini → Groq → … → Pollinations → <span className="text-mint">Local Template Composer (offline)</span></div>
        </div>
        <p className="muted mt-3">
          If no API-backed provider is available for an asset type, the app automatically offers a clearly-marked manual path — open the provider’s official website, generate there, and upload the result. We never fabricate successful generation.
        </p>
      </Card>
    </div>
  );
}
