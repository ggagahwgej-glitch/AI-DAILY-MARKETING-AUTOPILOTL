'use client';

import { useEffect, useState } from 'react';
import { useAppState, api, Card, Field, Toggle, Spinner, StatusPill } from '@/components/ui';

const AUTO_ITEMS = [
  { key: 'websiteScan', label: 'Daily website product scan', desc: 'Discover new products automatically' },
  { key: 'productSelection', label: 'Daily product recommendation', desc: 'AI selects one product per day' },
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
  const [ig, setIg] = useState<{
    configured?: boolean;
    accounts?: { name: string; userId: string }[];
    log?: { date: string; account: string; placement: string; status: string; error?: string; at: string }[];
  } | null>(null);
  const [igCheck, setIgCheck] = useState<{ name: string; ok: boolean; username?: string; accountType?: string; error?: string }[] | null>(null);

  const loadIg = async () => {
    try {
      const r = await api('/api/publish/instagram', 'GET');
      if (r.ok) setIg(r as never);
    } catch {
      /* transient */
    }
  };

  useEffect(() => {
    if (state?.settings) setNoRepeat(state.settings.noRepeatDays);
  }, [state]);

  useEffect(() => {
    void loadIg();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading settings…" /></div>;

  const s = state.settings;
  const igState = s.instagram ?? { enabled: true, placements: { reel: true, story: true, post: true }, audioName: 'Skins — KREZUS, Surreal_dvd' };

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
              value={s.video.sourceMode ?? 'product'}
              onChange={async (e) => {
                await api('/api/settings', 'PUT', { video: { sourceMode: e.target.value } });
                await refresh();
              }}
            >
              <option value="product">product photos only</option>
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

      {/* ── Instagram auto-publish ─────────────────────────────────────── */}
      <Card
        title="📲 Instagram Auto-Publish"
        subtitle="Roz ka video apne aap Reel + Story + Post dono/jitne chahein jagah publish ho jata hai"
        actions={
          <StatusPill kind={ig?.configured ? 'ok' : 'idle'}>
            {ig?.configured ? `${ig.accounts?.length ?? 0} account(s) connected` : 'not connected'}
          </StatusPill>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
              <div>
                <div className="text-sm font-medium text-white">Auto-publish ON</div>
                <div className="text-xs text-gray-500">Daily pack ready hote hi publish</div>
              </div>
              <Toggle
                checked={igState.enabled}
                onChange={async (v) => {
                  await api('/api/settings', 'PUT', { instagram: { ...igState, enabled: v } });
                  await refresh();
                }}
              />
            </div>
            {(['reel', 'story', 'post'] as const).map((pl) => (
              <div key={pl} className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                <div>
                  <div className="text-sm font-medium text-white">{pl === 'reel' ? '🎬 Reel' : pl === 'story' ? '📱 Story' : '▦ Feed Post'}</div>
                  <div className="text-xs text-gray-500">
                    {pl === 'story' ? '24 ghante baad gayab (IG rule)' : pl === 'reel' ? 'Reels tab + feed dono me' : 'Profile grid me video'}
                  </div>
                </div>
                <Toggle
                  checked={igState.placements[pl]}
                  onChange={async (v) => {
                    await api('/api/settings', 'PUT', { instagram: { ...igState, placements: { ...igState.placements, [pl]: v } } });
                    await refresh();
                  }}
                />
              </div>
            ))}
            <Field label="🎵 Audio name (Reel ke liye)" hint="Embedded audio ka naam, jaise: Skins — KREZUS, Surreal_dvd">
              <input
                className="input"
                defaultValue={igState.audioName}
                placeholder="Skins — KREZUS, Surreal_dvd"
                onBlur={async (e) => {
                  await api('/api/settings', 'PUT', { instagram: { ...igState, audioName: e.target.value } });
                  await refresh();
                }}
              />
            </Field>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <button
                className="btn-ghost btn-sm"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy('igcheck');
                  setToast('Checking Instagram connections…');
                  const r = await api('/api/publish/instagram', 'POST', { action: 'check' });
                  setIgCheck((r as { connections?: never }).connections ?? null);
                  setToast(r.message ?? 'Check complete');
                  setBusy(null);
                }}
              >
                {busy === 'igcheck' ? 'Checking…' : '🔗 Connection check'}
              </button>
              <button
                className="btn-primary btn-sm"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy('igpub');
                  setToast('Publishing today’s video…');
                  const r = await api('/api/publish/instagram', 'POST', { action: 'publish-now' });
                  setToast(r.message ?? 'Publish complete');
                  await loadIg();
                  setBusy(null);
                }}
              >
                {busy === 'igpub' ? 'Publishing…' : '📤 Publish now'}
              </button>
            </div>

            {(igCheck ?? []).map((c, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <StatusPill kind={c.ok ? 'ok' : 'err'}>{c.name}</StatusPill>
                <span className="text-gray-400">{c.ok ? `@${c.username} · ${c.accountType}` : c.error}</span>
              </div>
            ))}

            {(ig?.log ?? []).length > 0 && (
              <div className="space-y-1">
                {(ig?.log ?? []).slice(0, 6).map((r, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    <StatusPill kind={r.status === 'ok' ? 'ok' : r.status === 'processing' ? 'info' : 'err'}>{r.placement}</StatusPill>
                    <span className="text-gray-400">
                      {r.account} · {new Date(r.at).toLocaleString()} {r.error ? `· ${r.error}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-[11px] leading-relaxed text-gray-400">
              <strong className="text-gray-200">Connect karne ke liye (ek baar):</strong>
              <ol className="mt-1 list-decimal space-y-1 pl-4">
                <li>Har Instagram account me: Settings → Account type → <strong>Professional (Business)</strong> karein</li>
                <li>
                  <a className="text-mint underline" href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">developers.facebook.com</a> par free app banayein → “Instagram” product add karein
                </li>
                <li>API Explorer me permissions chunein: <code>instagram_basic</code> + <code>instagram_content_publish</code> + <code>pages_read_engagement</code> → <strong>Generate access token</strong></li>
                <li>Wahin <code>/me?fields=id,username</code> call karke apna <strong>user id</strong> note karein</li>
                <li>Vercel → Project Settings → Environment Variables me <code>IG_ACCOUNTS</code> add karein (teen entries — ek per account):<br />
                  <code className="block mt-1 whitespace-pre-wrap rounded bg-black/40 p-2 text-[10px]">{'[\n  {"name":"VANTERA","userId":"<id1>","token":"<token1>"},\n  {"name":"cheu6688","userId":"<id2>","token":"<token2>"},\n  {"name":"I\'M NOBODY","userId":"<id3>","token":"<token3>"}\n]'}</code>
                </li>
                <li>“Connection check” dabayein — green ho gaya toh bas! Roz khud publish hoga.</li>
              </ol>
              <div className="mt-2">
                <strong className="text-gray-200">🎵 Music:</strong> “Skins” ka audio file video me embed hota hai (IG ki licensed library API se attach nahi hoti — Meta ki limit). File humein de dein — chat me attach kar dein ya Voice Studio → Music slot me upload kar dein; har publish me (reel/story/post) wahi bajega aur Reel me audio naam “Skins — KREZUS, Surreal_dvd” dikhega.
              </div>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
