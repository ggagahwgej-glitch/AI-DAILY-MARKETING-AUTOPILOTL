'use client';

import { useEffect, useState } from 'react';
import { useAppState, api, fileUrl, Card, StatusPill, Spinner, EmptyState } from '@/components/ui';

const STYLES = [
  { id: 'minimal', name: 'Minimal' },
  { id: 'modern', name: 'Modern' },
  { id: 'premium', name: 'Premium' },
  { id: 'lifestyle', name: 'Lifestyle' },
  { id: 'bold', name: 'Bold Advertising' },
  { id: 'clean', name: 'Clean Commercial' },
];

const PLATFORMS = ['instagram', 'facebook', 'youtube-shorts', 'pinterest', 'x'];

interface CaptionVariant {
  style: string;
  caption: string;
  hashtags: string[];
  cta: string;
}

export default function CreativePage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [styleId, setStyleId] = useState('modern');
  const [posterFiles, setPosterFiles] = useState<{ format: string; relPath: string; width: number; height: number }[]>([]);
  const [captions, setCaptions] = useState<CaptionVariant[] | null>(null);
  const [adapted, setAdapted] = useState<{ variant: CaptionVariant; platforms: { platform: string; text: string }[] }[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (state?.captions) setCaptions(state.captions);
    if (state?.todayPromo?.content?.posterFiles?.length) {
      setPosterFiles(
        state.todayPromo.content.posterFiles.map((rel) => {
          const m = rel.match(/([a-z]+-[a-z]+|[a-z]+)\.png$/);
          void m;
          return { format: rel.split('/').pop()?.replace('.png', '') ?? 'poster', relPath: rel, width: 1080, height: 1350 };
        }),
      );
    }
  }, [state]);

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading creative studio…" /></div>;

  const promo = state.todayPromo;
  const product = state.todayProduct;

  if (!promo || !product) {
    return (
      <div className="space-y-6">
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Creative <span className="gradient-text">Studio</span></h1>
        <EmptyState
          icon="✎"
          title="No product selected for today"
          detail="Approve today’s product first — creatives are generated from REAL product data and images only."
          action={<a href="/daily" className="btn-primary">Go to Daily Product</a>}
        />
      </div>
    );
  }

  const generatePosters = async () => {
    setBusy('posters');
    const res = await api('/api/posters', 'POST', { promotionId: promo.id, productId: product.id, productName: product.name, styleId });
    setToast(res.message as string);
    if (res.ok && Array.isArray(res.posters)) {
      setPosterFiles(res.posters as { format: string; relPath: string; width: number; height: number }[]);
    }
    await refresh();
    setBusy(null);
  };

  const generateCaptions = async () => {
    setBusy('captions');
    const res = await api('/api/captions', 'POST', { promotionId: promo.id, productId: product.id, productName: product.name });
    setToast(res.message as string);
    if (res.ok) {
      setCaptions(res.variants as CaptionVariant[]);
      setAdapted(res.adapted as { variant: CaptionVariant; platforms: { platform: string; text: string }[] }[]);
    }
    await refresh();
    setBusy(null);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Creative <span className="gradient-text">Studio</span></h1>
          <p className="muted mt-1">
            Posters use the <span className="text-mint">real product image</span> from your website. Captions never invent benefits, prices or reviews.
          </p>
        </div>
        <div className="flex gap-2">
          <button className="btn-ghost" disabled={busy !== null} onClick={generateCaptions}>
            {busy === 'captions' ? <Spinner label="" /> : '✍ Generate captions'}
          </button>
          <button className="btn-primary" disabled={busy !== null} onClick={generatePosters}>
            {busy === 'posters' ? <Spinner label="Rendering…" /> : '✎ Generate posters'}
          </button>
        </div>
      </div>

      {toast && <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white">{toast}</div>}

      {/* Posters */}
      <Card
        title="Poster Generation"
        subtitle={`${product.name} · real image + verified data`}
        actions={
          <div className="flex flex-wrap gap-1.5">
            {STYLES.map((s) => (
              <button
                key={s.id}
                className={`btn-sm rounded-lg px-3 py-1.5 text-xs font-semibold transition ${styleId === s.id ? 'bg-accent text-white' : 'bg-white/[0.05] text-gray-300 hover:bg-white/[0.1]'}`}
                onClick={() => setStyleId(s.id)}
              >
                {s.name}
              </button>
            ))}
          </div>
        }
      >
        {product.images.length === 0 && (
          <div className="mb-4 rounded-xl border border-amberx/30 bg-amberx/10 px-4 py-3 text-sm text-amberx">
            This product has no images on your website. Posters require the REAL product image — add images to your listing first. We never substitute unrelated AI-generated products.
          </div>
        )}
        {posterFiles.length === 0 ? (
          <EmptyState
            icon="◫"
            title="No posters yet"
            detail="Choose a design style and click “Generate posters”. You’ll get Instagram Feed, Instagram Story, Facebook and Pinterest formats with preview, download and regenerate."
          />
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
            {posterFiles.map((p) => (
              <div key={p.relPath} className="card card-hover overflow-hidden">
                <div className="bg-ink-950/60">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={fileUrl(p.relPath)} alt={p.format} className="mx-auto max-h-[420px] w-auto object-contain" />
                </div>
                <div className="flex items-center justify-between p-3">
                  <div className="text-xs text-gray-400">{p.format} · {p.width}×{p.height}</div>
                  <div className="flex gap-1.5">
                    <a href={fileUrl(p.relPath)} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">Preview</a>
                    <a href={fileUrl(p.relPath, true)} className="btn-primary btn-sm">↓</a>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Captions */}
      <Card
        title="Caption Variations"
        subtitle="Curiosity · Product-focused · Lifestyle — each with hook, real benefits, CTA and hashtags"
        actions={
          captions && (
            <button className="btn-ghost btn-sm" disabled={busy !== null} onClick={generateCaptions}>
              ↻ Regenerate all
            </button>
          )
        }
      >
        {!captions ? (
          <EmptyState icon="✍" title="No captions yet" detail="Generate three caption variations built strictly from the product data on your website." />
        ) : (
          <div className="grid gap-5 lg:grid-cols-3">
            {captions.map((c) => (
              <div key={c.style} className="card card-hover flex flex-col p-4">
                <div className="mb-2 flex items-center justify-between">
                  <StatusPill kind={c.style === 'curiosity' ? 'info' : c.style === 'product' ? 'ok' : 'warn'}>
                    {c.style === 'curiosity' ? 'Curiosity-based' : c.style === 'product' ? 'Product-focused' : 'Lifestyle-focused'}
                  </StatusPill>
                  <div className="flex gap-1">
                    <button
                      className="btn-ghost btn-sm"
                      onClick={() => {
                        void navigator.clipboard.writeText(c.caption);
                        setCopied(c.style);
                        setTimeout(() => setCopied(null), 2000);
                      }}
                    >
                      {copied === c.style ? '✓ Copied' : 'Copy'}
                    </button>
                    <button className="btn-ghost btn-sm" onClick={() => { setEditing(c.style); setEditText(c.caption); }}>
                      Edit
                    </button>
                  </div>
                </div>
                {editing === c.style ? (
                  <div className="flex-1 space-y-2">
                    <textarea className="input min-h-[220px]" value={editText} onChange={(e) => setEditText(e.target.value)} />
                    <div className="flex gap-2">
                      <button
                        className="btn-primary btn-sm"
                        onClick={async () => {
                          await api('/api/captions', 'POST', { promotionId: promo.id, productId: product.id, productName: product.name, edit: { style: c.style, caption: editText } });
                          setCaptions((prev) => prev?.map((x) => (x.style === c.style ? { ...x, caption: editText } : x)) ?? null);
                          setEditing(null);
                        }}
                      >
                        Save
                      </button>
                      <button className="btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <p className="flex-1 whitespace-pre-wrap text-sm leading-relaxed text-gray-200">{c.caption}</p>
                )}
                <div className="mt-3 border-t border-white/[0.06] pt-3">
                  <div className="text-xs text-gray-500">CTA: <span className="text-accent-glow">{c.cta}</span></div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {c.hashtags.map((h) => (
                      <span key={h} className="rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-gray-400">{h}</span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Platform adaptations */}
      {adapted && (
        <Card title="Platform-Optimized Versions" subtitle="Caption length, hashtags and hook adapted per network">
          <div className="space-y-4">
            {PLATFORMS.map((pf) => {
              const item = adapted[0]?.platforms.find((x) => x.platform === pf);
              if (!item) return null;
              return (
                <div key={pf} className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-semibold capitalize text-white">{pf}</span>
                    <button
                      className="btn-ghost btn-sm"
                      onClick={() => {
                        void navigator.clipboard.writeText(item.text);
                        setCopied(pf);
                        setTimeout(() => setCopied(null), 2000);
                      }}
                    >
                      {copied === pf ? '✓ Copied' : 'Copy caption'}
                    </button>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-gray-300">{item.text}</p>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
