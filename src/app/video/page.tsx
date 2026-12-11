'use client';

import { useState } from 'react';
import { useAppState, api, fileUrl, Card, StatusPill, Spinner, EmptyState } from '@/components/ui';

const VIDEO_STYLES = [
  { id: 'cinematic', name: 'Cinematic product ad' },
  { id: 'minimal', name: 'Minimal showcase' },
  { id: 'lifestyle', name: 'Lifestyle ad' },
  { id: 'reel', name: 'Fast-paced reel' },
  { id: 'slideshow', name: 'Animated slideshow' },
];

interface Scene {
  id: number;
  durationSec: number;
  visualDescription: string;
  cameraAngle: string;
  cameraMovement: string;
  lighting: string;
  background: string;
  imagePrompt: string;
  videoPrompt: string;
  textOverlay: string;
  transition: string;
}

interface Blueprint {
  id: string;
  style: string;
  totalDurationSec: number;
  voiceoverScript: string;
  scenes: Scene[];
}

export default function VideoPage() {
  const { state, loading, refresh } = useAppState();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [style, setStyle] = useState('slideshow');
  const [duration, setDuration] = useState(20);
  const [blueprint, setBlueprint] = useState<Blueprint | null>(null);
  const [genResult, setGenResult] = useState<{ attempts?: { provider: string; ok: boolean; message: string }[]; manualFallback?: { provider: string; website: string; message: string } | null } | null>(null);
  const [asmLog, setAsmLog] = useState<string[] | null>(null);

  if (loading || !state) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading video studio…" /></div>;

  const promo = state.todayPromo;
  const product = state.todayProduct;
  const existingBp = (state.blueprint as Blueprint | null) ?? null;
  const bp = blueprint ?? existingBp;
  const finalVideo = promo?.content?.finalVideoFile ?? null;

  if (!promo || !product) {
    return (
      <div className="space-y-6">
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Video <span className="gradient-text">Studio</span></h1>
        <EmptyState icon="▶" title="No product selected" detail="Select and approve today’s product first." action={<a href="/daily" className="btn-primary">Go to Daily Product</a>} />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">Video <span className="gradient-text">Studio</span></h1>
          <p className="muted mt-1">{product.name} · 15–30s vertical (1080×1920) · the product must look like the original — always.</p>
        </div>
      </div>

      {toast && <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white">{toast}</div>}

      {/* Controls */}
      <Card title="Video Blueprint" subtitle="Scene-by-scene production plan — 10 fields per scene">
        <div className="mb-5 flex flex-wrap items-end gap-3">
          <div>
            <label className="label">Style</label>
            <select className="input w-56" value={style} onChange={(e) => setStyle(e.target.value)}>
              {VIDEO_STYLES.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Duration</label>
            <select className="input w-32" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {[15, 20, 25, 30].map((d) => (
                <option key={d} value={d}>{d}s</option>
              ))}
            </select>
          </div>
          <button
            className="btn-primary"
            disabled={busy !== null}
            onClick={async () => {
              setBusy('bp');
              const res = await api('/api/video', 'POST', { action: 'blueprint', promotionId: promo.id, style, durationSec: duration });
              setToast(res.message as string);
              if (res.ok) setBlueprint(res.blueprint as Blueprint);
              await refresh();
              setBusy(null);
            }}
          >
            {busy === 'bp' ? <Spinner label="" /> : bp ? '↻ Regenerate blueprint' : '✎ Generate blueprint'}
          </button>
        </div>

        {!bp ? (
          <EmptyState icon="▤" title="No blueprint yet" detail="Generate a scene-by-scene plan with camera angles, lighting, prompts, overlays and transitions." />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <StatusPill kind="info">{bp.scenes.length} scenes</StatusPill>
              <StatusPill kind="info">{bp.totalDurationSec}s total</StatusPill>
              <StatusPill kind="idle">9:16 · 1080×1920</StatusPill>
              <StatusPill kind="idle">style: {bp.style}</StatusPill>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              {bp.scenes.map((s) => (
                <div key={s.id} className="card card-hover p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-semibold text-white">Scene {s.id}</span>
                    <StatusPill kind="info">{s.durationSec}s</StatusPill>
                  </div>
                  <dl className="space-y-1.5 text-xs">
                    {[
                      ['Visual', s.visualDescription],
                      ['Camera angle', s.cameraAngle],
                      ['Camera movement', s.cameraMovement],
                      ['Lighting', s.lighting],
                      ['Background', s.background],
                      ['Image prompt', s.imagePrompt],
                      ['Video prompt', s.videoPrompt],
                      ['Text overlay', s.textOverlay],
                      ['Transition', s.transition],
                    ].map(([k, v]) => (
                      <div key={k} className="flex gap-2">
                        <dt className="w-28 flex-shrink-0 text-gray-500">{k}</dt>
                        <dd className="text-gray-300">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-gray-400">Voiceover script</div>
              <p className="mt-1.5 text-sm text-gray-200">{bp.voiceoverScript}</p>
            </div>
          </div>
        )}
      </Card>

      {/* Generation */}
      <Card title="Video Generation" subtitle="Multi-provider chain with automatic fallback — no fake success states">
        <div className="flex flex-wrap gap-2">
          <button
            className="btn-primary"
            disabled={busy !== null}
            onClick={async () => {
              setBusy('gen');
              const res = await api('/api/video', 'POST', { action: 'generate', promotionId: promo.id });
              setToast(res.message as string);
              setGenResult(res as { attempts?: { provider: string; ok: boolean; message: string }[]; manualFallback?: { provider: string; website: string; message: string } | null });
              await refresh();
              setBusy(null);
            }}
          >
            {busy === 'gen' ? <Spinner label="Contacting providers…" /> : '⚡ Generate with AI providers'}
          </button>
          <a href="https://deepmind.google/models/veo/" target="_blank" rel="noreferrer" className="btn-ghost">Open Google Veo ↗</a>
          <a href="https://pixverse.ai/" target="_blank" rel="noreferrer" className="btn-ghost">Open PixVerse ↗</a>
          <a href="https://klingai.com/" target="_blank" rel="noreferrer" className="btn-ghost">Open Kling ↗</a>
          <a href="https://www.vidu.com/" target="_blank" rel="noreferrer" className="btn-ghost">Open Vidu ↗</a>
        </div>
        <p className="muted mt-2">
          Providers without API keys are skipped automatically. If none is available, generate manually on their website and upload the result in the Publishing Checklist — or use the guaranteed slideshow below.
        </p>
        {genResult && (
          <div className="mt-4 space-y-2">
            {genResult.attempts?.map((a, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <StatusPill kind={a.ok ? 'ok' : 'warn'}>{a.provider}</StatusPill>
                <span className="text-gray-400">{a.message}</span>
              </div>
            ))}
            {genResult.manualFallback && (
              <div className="rounded-xl border border-sky2/30 bg-sky2/10 p-3 text-sm text-sky2">
                Manual fallback: {genResult.manualFallback.message}{' '}
                {genResult.manualFallback.website && (
                  <a href={genResult.manualFallback.website} target="_blank" rel="noreferrer" className="underline">
                    Open {genResult.manualFallback.provider} ↗
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Assembly */}
      <Card
        title="Video Assembly & Export"
        subtitle="FFmpeg engine: Ken Burns motion over REAL product images, overlays, transitions, voiceover mix, CTA end card"
        actions={
          finalVideo && (
            <div className="flex gap-2">
              <a href={fileUrl(finalVideo)} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">Preview</a>
              <a href={fileUrl(finalVideo, true)} className="btn-primary btn-sm">↓ Download MP4</a>
            </div>
          )
        }
      >
        <div className="flex flex-wrap gap-2">
          <button
            className="btn-primary"
            disabled={busy !== null || product.images.length === 0}
            onClick={async () => {
              setBusy('asm');
              setAsmLog(null);
              const res = await api('/api/video', 'POST', { action: 'assemble', promotionId: promo.id });
              setToast(res.message as string);
              if (res.ok) setAsmLog(res.log as string[]);
              await refresh();
              setBusy(null);
            }}
          >
            {busy === 'asm' ? <Spinner label="Assembling with FFmpeg…" /> : '⧉ Assemble final video'}
          </button>
          <a href="/voice" className="btn-ghost">♪ Add voiceover first</a>
        </div>
        {product.images.length === 0 && (
          <p className="mt-2 text-xs text-amberx">Needs at least one real product image from your website.</p>
        )}

        {finalVideo && (
          <div className="mt-5 overflow-hidden rounded-2xl border border-white/10 bg-black">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <video src={fileUrl(finalVideo)} controls className="mx-auto max-h-[560px] w-auto" />
          </div>
        )}

        {asmLog && (
          <div className="mt-4 max-h-48 overflow-y-auto rounded-xl bg-ink-950/80 p-3 font-mono text-[11px] text-gray-400">
            {asmLog.map((l, i) => (
              <div key={i}>• {l}</div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
