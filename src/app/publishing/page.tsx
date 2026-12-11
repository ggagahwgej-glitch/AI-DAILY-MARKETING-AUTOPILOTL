'use client';

import { useState } from 'react';
import { useAppState, api, fileUrl, Card, StatusPill, Spinner, EmptyState } from '@/components/ui';

const CHECKLIST = [
  { key: 'approve', label: 'Approve product' },
  { key: 'review', label: 'Review creative' },
  { key: 'poster', label: 'Download poster' },
  { key: 'video', label: 'Download video' },
  { key: 'caption', label: 'Copy caption' },
  { key: 'upload', label: 'Upload to social media' },
  { key: 'publish', label: 'Mark as published' },
];

const PLATFORMS = ['instagram', 'facebook', 'youtube-shorts', 'pinterest', 'x'];

export default function PublishingPage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [utm, setUtm] = useState({ source: 'instagram', medium: 'social', campaign: '', content: '', term: '' });
  const [selectedPlats, setSelectedPlats] = useState<string[]>(['instagram']);

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading checklist…" /></div>;

  const promo = state.todayPromo;
  const product = state.todayProduct;
  const items = state.checklist.items ?? {};

  if (!promo) {
    return (
      <div className="space-y-6">
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Publishing <span className="gradient-text">Checklist</span></h1>
        <EmptyState icon="✓" title="Nothing to publish yet" detail="Select and approve today’s product first." action={<a href="/daily" className="btn-primary">Go to Daily Product</a>} />
      </div>
    );
  }

  const downloadManifest = [
    ...promo.content.posterFiles.map((f) => ({ label: `Poster: ${f.split('/').pop()}`, rel: f })),
    ...(promo.content.finalVideoFile ? [{ label: 'Final video (MP4)', rel: promo.content.finalVideoFile }] : []),
    ...(promo.content.voiceoverFile ? [{ label: 'Voiceover (MP3)', rel: promo.content.voiceoverFile }] : []),
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Publishing <span className="gradient-text">Checklist</span></h1>
          <p className="muted mt-1">{product?.name} · manual publishing — nothing is ever posted without your explicit action.</p>
        </div>
        <button
          className="btn-primary"
          disabled={busy !== null}
          onClick={async () => {
            setBusy('pub');
            await api('/api/promotions', 'POST', {
              action: 'published',
              promotionId: promo.id,
              productId: product?.id,
              productName: product?.name,
              platforms: selectedPlats,
            });
            await api('/api/checklist', 'POST', { key: 'publish', done: true, promotionId: promo.id });
            setToast('Marked as published — recorded with timestamp (only after your confirmation).');
            await refresh();
            setBusy(null);
          }}
        >
          {busy === 'pub' ? <Spinner label="" /> : '✓ Mark as published'}
        </button>
      </div>

      {toast && <div className="card border-mint/40 bg-mint/10 px-4 py-3 text-sm text-white">{toast}</div>}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Checklist */}
        <Card title="Daily Checklist">
          <div className="space-y-2.5">
            {CHECKLIST.map((item) => {
              const done = Boolean(items[item.key]);
              return (
                <label
                  key={item.key}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl px-4 py-3 transition ${done ? 'step-done' : 'step-pending hover:border-white/20'}`}
                >
                  <input
                    type="checkbox"
                    checked={done}
                    onChange={async (e) => {
                      await api('/api/checklist', 'POST', { key: item.key, done: e.target.checked, promotionId: promo.id });
                      await refresh();
                    }}
                    className="h-4.5 h-[18px] w-[18px] accent-[#3ddc97]"
                  />
                  <span className={`text-sm ${done ? 'text-mint line-through' : 'text-gray-200'}`}>{item.label}</span>
                </label>
              );
            })}
          </div>
          <div className="mt-4 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
            <div className="text-sm font-medium text-white">Platforms for today</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PLATFORMS.map((p) => (
                <button
                  key={p}
                  className={`btn-sm rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${selectedPlats.includes(p) ? 'bg-accent text-white' : 'bg-white/[0.05] text-gray-300'}`}
                  onClick={() => setSelectedPlats((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]))}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        </Card>

        {/* Download all assets */}
        <Card title="Content Downloads" subtitle="Everything generated for today’s campaign">
          {downloadManifest.length === 0 ? (
            <EmptyState icon="↓" title="No assets generated yet" detail="Generate posters, captions and the final video first — they appear here ready to download." />
          ) : (
            <div className="space-y-2">
              {downloadManifest.map((f) => (
                <div key={f.rel} className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
                  <span className="text-sm text-gray-200">{f.label}</span>
                  <a href={fileUrl(f.rel, true)} className="btn-primary btn-sm">↓ Download</a>
                </div>
              ))}
              <div className="pt-2">
                <a
                  className="btn-ghost w-full"
                  href={`/api/exports/manifest?promotionId=${promo.id}&productId=${product?.id ?? ''}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  ↓ Download all (ZIP bundle)
                </a>
              </div>
            </div>
          )}

          {/* Manual upload for externally-generated video */}
          <div className="mt-5 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
            <div className="text-sm font-medium text-white">Upload video from external provider</div>
            <p className="mt-1 text-xs text-gray-500">Generated a video with a free tool of your choice? Upload it here — it becomes today’s video asset.</p>
            <input
              type="file"
              accept="video/*"
              className="mt-2 block w-full text-xs text-gray-400 file:mr-3 file:rounded-lg file:border-0 file:bg-accent/20 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-accent-glow"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setBusy('up');
                const fd = new FormData();
                fd.append('file', file);
                fd.append('kind', 'video');
                fd.append('promotionId', promo.id);
                if (product?.id) fd.append('productId', product.id);
                if (product?.name) fd.append('productName', product.name);
                const res = await fetch('/api/upload', { method: 'POST', body: fd });
                const data = await res.json();
                setToast(data.message ?? 'Uploaded');
                await refresh();
                setBusy(null);
              }}
            />
          </div>
        </Card>
      </div>

      {/* Tracked links */}
      <Card
        title="Tracked Campaign Links"
        subtitle="UTM-tagged links with automatic click counting via /r/ short links"
        actions={
          <button
            className="btn-primary btn-sm"
            disabled={busy !== null}
            onClick={async () => {
              setBusy('camp');
              const res = await api('/api/analytics', 'POST', {
                action: 'campaign',
                campaign: {
                  promotionId: promo.id,
                  productId: promo.productId,
                  platform: utm.source || 'instagram',
                  utm: {
                    source: utm.source || 'instagram',
                    medium: utm.medium || 'social',
                    campaign: utm.campaign || `daily-${promo.selectionDate}`,
                    content: utm.content || (product?.name?.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) ?? ''),
                    term: utm.term,
                  },
                },
              });
              setToast(res.message as string);
              await refresh();
              setBusy(null);
            }}
          >
            + Create tracked link
          </button>
        }
      >
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {(
            [
              ['source', 'Source'],
              ['medium', 'Medium'],
              ['campaign', 'Campaign'],
              ['content', 'Content'],
              ['term', 'Term'],
            ] as const
          ).map(([k, label]) => (
            <div key={k}>
              <label className="label">{label}</label>
              <input className="input py-2 text-xs" value={utm[k]} onChange={(e) => setUtm({ ...utm, [k]: e.target.value })} />
            </div>
          ))}
        </div>
        <div className="space-y-2">
          {state.campaigns.slice(0, 6).map((c) => (
            <div key={c.id} className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm text-white">{c.productName} · <span className="capitalize">{c.platform}</span></div>
                  <div className="mt-0.5 font-mono text-[11px] text-gray-500">
                    {typeof window !== 'undefined' ? window.location.origin : ''}/r/{c.shortCode}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill kind="info">{c.metrics.clicks ?? 0} clicks</StatusPill>
                  <button
                    className="btn-ghost btn-sm"
                    onClick={() => {
                      void navigator.clipboard.writeText(`${window.location.origin}/r/${c.shortCode}`);
                      setToast('Tracked link copied!');
                    }}
                  >
                    Copy
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
