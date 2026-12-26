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
    appCredentialsSaved?: boolean;
    accounts?: { id: string; name: string; username?: string; accountType?: string; expiresAt?: number | null }[];
    log?: { date: string; account: string; placement: string; status: string; error?: string; at: string }[];
  } | null>(null);
  const [igCheck, setIgCheck] = useState<{ name: string; ok: boolean; username?: string; accountType?: string; error?: string }[] | null>(null);
  const [vp, setVp] = useState<{ engine?: string; identity?: { name: string; tagline: string } } | null>(null);
  const [vpBusy, setVpBusy] = useState(false);
  const [vpSample, setVpSample] = useState('');
  const [yt, setYt] = useState<{
    configured?: boolean;
    credentialsSaved?: boolean;
    settings?: { enabled: boolean };
    accounts?: { id: string; name: string; channelId: string; subscriberCount?: string }[];
    log?: { date: string; channel: string; status: string; videoId?: string; error?: string; at: string }[];
  } | null>(null);
  const [ytCheck, setYtCheck] = useState<{ name: string; ok: boolean; subscribers?: string; error?: string }[] | null>(null);
  const [ytBusy, setYtBusy] = useState<string | null>(null);
  const [ytClientId, setYtClientId] = useState('');
  const [ytClientSecret, setYtClientSecret] = useState('');
  const [authId, setAuthId] = useState('');
  const [authSecret, setAuthSecret] = useState('');
  const [connName, setConnName] = useState('');
  const [connToken, setConnToken] = useState('');

  const loadIg = async () => {
    try {
      const r = await api('/api/publish/instagram', 'GET');
      if (r.ok) setIg(r as never);
    } catch {
      /* transient */
    }
  };
  const loadYt = async () => {
    try {
      const r = await api('/api/publish/youtube', 'GET');
      if (r.ok) setYt(r as never);
    } catch {
      /* transient */
    }
  };
  const loadVp = async () => {
    try {
      const r = await api('/api/tts', 'GET');
      const packInfo = (r as unknown as { pack?: { engine: string; identity: { name: string; tagline: string } } }).pack;
      if (packInfo) setVp(packInfo);
    } catch {
      /* transient */
    }
  };

  useEffect(() => {
    if (state?.settings) setNoRepeat(state.settings.noRepeatDays);
  }, [state]);

  useEffect(() => {
    void loadIg();
    void loadYt();
    void loadVp();
    const ytResult = new URLSearchParams(window.location.search).get('yt');
    if (ytResult === 'connected') {
      setToast('🎉 YouTube channel connected!');
      window.history.replaceState({}, '', window.location.pathname);
    } else if (ytResult === 'error') {
      setToast('YouTube connect fail — dobara try karein');
      window.history.replaceState({}, '', window.location.pathname);
    }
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

      {/* ── MIA — female voice pack ────────────────────────────────────── */}
      <Card
        title="🎙️ Voice Pack — MIA"
        subtitle="Har video ki awaaz — natural female, human jaisi (robot bilkul nahi). Ek hi voice, hamesha."
        actions={
          <StatusPill kind={vp?.engine?.includes('Gemini') ? 'ok' : 'info'}>
            {vp?.engine ?? 'checking…'}
          </StatusPill>
        }
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-xs text-gray-400">
              <strong className="text-gray-200">MIA</strong> — Indian-English female voice. Video voiceover, preview, sab jagah
              <strong className="text-gray-200"> yahi ek voice</strong>. Pipeline: neural TTS → sentence-wise natural pacing
              (saans jaisi pauses) → studio polish (EQ + compression + broadcast loudness).
              <div className="mt-2 text-[11px] text-gray-500">
                Robot/male fallback hamesha ke liye BAND — engine na mile to video bina voice ke banta hai, lekin robot kabhi nahi.
                {vp?.engine?.includes('Gemini') ? '' : ' (Aur premium chahiye? Vercel me GEMINI_API_KEY daalte hi Gemini TTS activate ho jaata hai.)'}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                className="btn-primary btn-sm"
                disabled={vpBusy}
                onClick={async () => {
                  setVpBusy(true);
                  try {
                    const res = await fetch('/api/tts', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ text: "Today's 5 finds — curated from verified four star plus reviews. Explore the full collection on our store." }),
                    });
                    if (res.ok && res.headers.get('content-type')?.includes('audio')) {
                      const blob = await res.blob();
                      const url = URL.createObjectURL(blob);
                      new Audio(url).play();
                      setVpSample('MIA ki awaaz — abhi baji 🔊');
                    } else {
                      const j = await res.json();
                      setVpSample(j.error ?? 'Preview fail — dobara try karein');
                    }
                  } catch {
                    setVpSample('Preview fail — dobara try karein');
                  }
                  setVpBusy(false);
                }}
              >
                {vpBusy ? 'Ban raha hai…' : '🔊 MIA ki awaaz suniye'}
              </button>
              <span className="self-center text-xs text-gray-500">{vpSample}</span>
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-[11px] leading-relaxed text-gray-400">
            <strong className="text-gray-200">Ye voice kahan-kahan:</strong>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              <li>Roz ka daily video — voiceover (poori script)</li>
              <li>Website previews — yahi sample</li>
              <li>Future: Voice AI upgrades isi voice identity me</li>
            </ul>
            <div className="mt-2">
              <strong className="text-gray-200">Quality rule:</strong> ElevenLabs/TikTok/Gemini class natural sound —
              isliye studio-grade post-processing har audio par lagti hai.
            </div>
          </div>
        </div>
      </Card>

      {/* ── YouTube auto-publish (PRIMARY) ─────────────────────────────── */}
      <Card
        title="▶️ YouTube Auto-Publish"
        subtitle="Roz ka video apne aap YouTube Short ban jaata hai — Shorts feed + channel + search, teeno jagah"
        actions={
          <StatusPill kind={yt?.configured ? 'ok' : 'idle'}>
            {yt?.configured ? `${yt?.accounts?.length ?? 0} channel(s) connected` : 'not connected'}
          </StatusPill>
        }
      >
        <div className="grid gap-4 lg:grid-cols-2">
          {/* LEFT: status + publish controls */}
          <div className="space-y-2">
            <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
              <div>
                <div className="text-sm font-medium text-white">Auto-publish ON</div>
                <div className="text-xs text-gray-500">OFF = kuch bhi publish nahi hoga (sirf aapke “Publish now” se)</div>
              </div>
              <Toggle
                checked={yt?.settings?.enabled === true}
                onChange={async (v) => {
                  await api('/api/settings', 'PUT', { youtube: { enabled: v } });
                  await loadYt();
                  setToast(v ? 'Auto-publish ON — kal se roz jaayega' : 'Auto-publish OFF — kuch publish nahi hoga');
                }}
              />
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-xs text-gray-400">
              Daily pack ready hote hi video <strong className="text-gray-200">Short</strong> ban kar channel par chala jaata hai — title, description, prices aur site link sab automatic. Roz sirf ek baar. (Music nahi — copyright-safe video + AI voiceover.)
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                className="btn-ghost btn-sm"
                disabled={ytBusy !== null}
                onClick={async () => {
                  setYtBusy('check');
                  const r = await api('/api/publish/youtube', 'POST', { action: 'check' });
                  setYtCheck((r as { connections?: never }).connections ?? null);
                  setToast(r.message ?? 'Check complete');
                  setYtBusy(null);
                }}
              >
                {ytBusy === 'check' ? 'Checking…' : '🔗 Connection check'}
              </button>
              <button
                className="btn-primary btn-sm"
                disabled={ytBusy !== null}
                onClick={async () => {
                  setYtBusy('pub');
                  const r = await api('/api/publish/youtube', 'POST', { action: 'publish-now' });
                  setToast(r.message ?? 'Publish complete');
                  await loadYt();
                  setYtBusy(null);
                }}
              >
                {ytBusy === 'pub' ? 'Publishing…' : '📤 Publish now'}
              </button>
            </div>
            {(ytCheck ?? []).map((c, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <StatusPill kind={c.ok ? 'ok' : 'err'}>{c.name}</StatusPill>
                <span className="text-gray-400">{c.ok ? `${c.subscribers ?? ''} subscribers` : c.error}</span>
              </div>
            ))}
            {(yt?.log ?? []).length > 0 && (
              <div className="space-y-1 pt-1">
                {(yt?.log ?? []).slice(0, 5).map((r, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    <StatusPill kind={r.status === 'ok' ? 'ok' : 'err'}>short</StatusPill>
                    <span className="text-gray-400">
                      {r.channel} · {new Date(r.at).toLocaleString()} {r.videoId ? `· youtu.be/${r.videoId}` : ''} {r.error ? `· ${r.error}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* RIGHT: one-time connect flow */}
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-white">① Google Client (ek baar)</div>
                <StatusPill kind={yt?.credentialsSaved ? 'ok' : 'idle'}>{yt?.credentialsSaved ? 'saved ✓' : 'pending'}</StatusPill>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <input className="input" placeholder="Client ID" onBlur={(e) => { setYtClientId(e.target.value); }} defaultValue={ytClientId} />
                <input className="input" type="password" placeholder="Client Secret" onBlur={(e) => { setYtClientSecret(e.target.value); }} defaultValue={ytClientSecret} />
              </div>
              <button
                className="btn-ghost btn-sm mt-2"
                disabled={ytBusy !== null}
                onClick={async () => {
                  setYtBusy('auth');
                  const r = await api('/api/publish/youtube', 'POST', { action: 'save-auth', clientId: ytClientId, clientSecret: ytClientSecret });
                  setToast(r.message ?? 'Saved');
                  await loadYt();
                  setYtBusy(null);
                }}
              >
                {ytBusy === 'auth' ? 'Saving…' : '💾 Save Google credentials'}
              </button>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-white">② Channel connect karein</div>
                <StatusPill kind={(yt?.accounts?.length ?? 0) > 0 ? 'ok' : 'idle'}>{yt?.accounts?.length ?? 0} connected</StatusPill>
              </div>
              <button
                className="btn-primary btn-sm mt-2"
                disabled={ytBusy !== null || !yt?.credentialsSaved}
                onClick={async () => {
                  setYtBusy('connect');
                  const r = await api('/api/publish/youtube', 'POST', { action: 'connect' });
                  const url = (r as { url?: string }).url;
                  if (url) {
                    window.location.href = url;
                  } else {
                    setToast(r.message ?? 'Save Google credentials first');
                    setYtBusy(null);
                  }
                }}
              >
                {ytBusy === 'connect' ? 'Opening Google…' : '🔗 Sign in with Google'}
              </button>

              {(yt?.accounts ?? []).map((a) => (
                <div key={a.id} className="mt-2 flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2 text-xs">
                  <div>
                    <span className="text-white">{a.name}</span>
                    <span className="text-gray-400"> · {a.subscriberCount ?? '?'} subscribers</span>
                    <div className="text-[10px] text-gray-500">channel id {a.channelId}</div>
                  </div>
                  <button
                    className="text-[10px] text-red-300 underline"
                    onClick={async () => {
                      await api('/api/publish/youtube', 'POST', { action: 'disconnect', id: a.id });
                      await loadYt();
                    }}
                  >
                    remove
                  </button>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-[11px] leading-relaxed text-gray-400">
              <strong className="text-gray-200">Google setup (Meta jaisa jhanjhat NAHI — 5 minute, koi verification nahi)</strong>
              <ol className="mt-1 list-decimal space-y-1 pl-4">
                <li>
                  <a className="text-mint underline" href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">console.cloud.google.com</a> → new project → <strong>APIs &amp; Services</strong> → “YouTube Data API v3” → <strong>Enable</strong>
                </li>
                <li><strong>OAuth consent screen</strong> → External → bas naam daalein → <strong>Publish</strong> (Testing me refresh token 7 din me marta hai — isliye Publish zaroor)</li>
                <li><strong>Credentials → Create → OAuth client ID → Web application</strong> → Authorized redirect URI me yeh daalein: <code className="text-mint">https://ai-daily-marketing-autopilot.vercel.app/api/publish/youtube/callback</code></li>
                <li>Client ID + Client Secret copy karke <strong>UPAR paste</strong> karein → Save</li>
                <li><strong>“Sign in with Google”</strong> dabayein — apne channel wale account se. Bas! 🎉</li>
              </ol>
            </div>
          </div>
        </div>
      </Card>

      {/* ── Instagram auto-publish ─────────────────────────────────────── */}
      <Card
        title="📲 Instagram Auto-Publish"
        subtitle="⏸ Paused — Meta account verification resolve nahi hua. Auto-publish ab YouTube par hai (upar wala card)."
        actions={
          <StatusPill kind={ig?.configured ? 'ok' : 'idle'}>
            {ig?.configured ? `${ig?.accounts?.length ?? 0} account(s) connected` : 'not connected'}
          </StatusPill>
        }
      >
        <div className="grid gap-4 lg:grid-cols-2">
          {/* LEFT: what gets published */}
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
            <Field label="🎵 Reel audio name" hint="Embedded audio ka naam — jaise: Skins — KREZUS, Surreal_dvd">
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
            {(ig?.log ?? []).length > 0 && (
              <div className="space-y-1 pt-1">
                {(ig?.log ?? []).slice(0, 5).map((r, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    <StatusPill kind={r.status === 'ok' ? 'ok' : r.status === 'processing' ? 'info' : 'err'}>{r.placement}</StatusPill>
                    <span className="text-gray-400">
                      {r.account} · {new Date(r.at).toLocaleString()} {r.error ? `· ${r.error}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* RIGHT: the one-time connect flow */}
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-white">① Meta App (ek baar)</div>
                <StatusPill kind={ig?.appCredentialsSaved ? 'ok' : 'idle'}>{ig?.appCredentialsSaved ? 'saved ✓' : 'pending'}</StatusPill>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <input className="input" placeholder="App ID" onBlur={(e) => { setAuthId(e.target.value); }} defaultValue={authId} />
                <input className="input" type="password" placeholder="App Secret" onBlur={(e) => { setAuthSecret(e.target.value); }} defaultValue={authSecret} />
              </div>
              <button
                className="btn-ghost btn-sm mt-2"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy('igauth');
                  const r = await api('/api/publish/instagram', 'POST', { action: 'save-auth', appId: authId, appSecret: authSecret });
                  setToast(r.message ?? 'Saved');
                  await loadIg();
                  setBusy(null);
                }}
              >
                {busy === 'igauth' ? 'Saving…' : '💾 Save app credentials'}
              </button>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-white">② Instagram account connect karein</div>
                <StatusPill kind={(ig?.accounts?.length ?? 0) > 0 ? 'ok' : 'idle'}>{ig?.accounts?.length ?? 0} connected</StatusPill>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <input className="input" placeholder="Naam (jaise VANTERA)" onBlur={(e) => { setConnName(e.target.value); }} defaultValue={connName} />
                <input className="input" placeholder="Access token paste karein" onBlur={(e) => { setConnToken(e.target.value); }} defaultValue={connToken} />
              </div>
              <button
                className="btn-primary btn-sm mt-2"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy('igconn');
                  const r = await api('/api/publish/instagram', 'POST', { action: 'connect', token: connToken, name: connName });
                  setToast(r.message ?? (r.ok ? 'Connected' : 'Failed'));
                  setConnToken('');
                  await loadIg();
                  setBusy(null);
                }}
              >
                {busy === 'igconn' ? 'Connecting…' : '🔗 Connect account'}
              </button>

              {(ig?.accounts ?? []).map((a) => (
                <div key={a.id} className="mt-2 flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2 text-xs">
                  <div>
                    <span className="text-white">{a.name}</span>
                    <span className="text-gray-400"> · @{a.username ?? '?'} · {a.accountType ?? ''}</span>
                    <div className="text-[10px] text-gray-500">
                      {a.expiresAt ? `token valid till ${new Date(a.expiresAt).toLocaleDateString()} (auto-refresh)` : 'token active'}
                    </div>
                  </div>
                  <button
                    className="text-[10px] text-red-300 underline"
                    onClick={async () => {
                      await api('/api/publish/instagram', 'POST', { action: 'disconnect', id: a.id });
                      await loadIg();
                    }}
                  >
                    remove
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                className="btn-ghost btn-sm"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy('igcheck');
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

            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-[11px] leading-relaxed text-gray-400">
              <strong className="text-gray-200">Token kahan se? (Meta ka poora jhanjhat yahan — 3 minute)</strong>
              <ol className="mt-1 list-decimal space-y-1 pl-4">
                <li>IG account → Settings → Account type → <strong>Professional (Business)</strong></li>
                <li>
                  <a className="text-mint underline" href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">developers.facebook.com/apps</a> → <strong>Create App</strong> → type <strong>“Other”</strong> choose karein (Business mat choose karein — verification maangega!)
                </li>
                <li>App ke left menu → <strong>Instagram</strong> → <strong>“API setup with Instagram Login”</strong> (Business Login mat chunein)</li>
                <li>Wahan ek hi button: <strong>“Generate token”</strong> → Instagram login → allow → token + user id mil jayega</li>
                <li><strong>Token copy karke UPAR paste karein</strong> — App ID/Secret bhi wahin Settings → Basic me hain. Bas!</li>
              </ol>
              <div className="mt-2">
                <strong className="text-gray-200">🎵 Music:</strong> “Skins” ka audio file video me embed hota hai (IG ki licensed library API se attach nahi hoti — Meta ki limit). File chat me bhej dein — har publish me wahi bajega.
              </div>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
