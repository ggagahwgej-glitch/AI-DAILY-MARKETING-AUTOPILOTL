'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, Card, Spinner, StatusPill } from '@/components/ui';

const SYNC_SIG = 'audio-handoff-v4';

interface PackItem {
  productId: string;
  productName: string;
  productUrl: string;
  posterRelPath: string | null;
  captionVariants: { style: string; caption: string; hashtags: string[]; cta: string }[];
}

interface SocialCaptions {
  facebook: { caption: string; hashtags: string[] };
  instagram: { caption: string; hashtags: string[] };
  source: string;
  generatedAt: string;
}

interface Pack {
  date: string;
  status: 'generating' | 'ready' | 'failed';
  productIds: string[];
  items: PackItem[];
  videoRelPath: string | null;
  voiceoverRelPath: string | null;
  voiceDurSec?: number;
  pdfRelPath: string | null;
  videoDurationSec: number | null;
  sectionAlignment?: { boundaries: number[]; method: string };
  sectionAlignmentFailure?: { syncSig: string; message: string };
  videoSyncSig?: string;
  errors: string[];
  progress?: string | null;
  heartbeatAt?: string | null;
  socialCaptions?: SocialCaptions | null;
}

interface NewProductQueueItem {
  id: string;
  name: string;
  price: string | null;
  rating: string | null;
  listedAt: string | null;
  firstDetectedAt: string | null;
  detectedAt: string;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn-ghost btn-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      }}
    >
      {done ? '✓ Copied!' : label}
    </button>
  );
}

export default function PackPage() {
  const [pack, setPack] = useState<Pack | null>(null);
  const [newQueue, setNewQueue] = useState<NewProductQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [capsBusy, setCapsBusy] = useState(false);
  const [caps, setCaps] = useState<SocialCaptions | null>(null);
  const [cuts, setCuts] = useState<Array<number | null>>([]);
  const [reviewToken, setReviewToken] = useState(''); // memory only — never localStorage
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const voicePlayerRef = useRef<HTMLAudioElement>(null);
  const startedRef = useRef(false);
  const attemptsRef = useRef(0);

  const fetchPack = useCallback(async () => {
    try {
      const res = await fetch('/api/pack', { cache: 'no-store' });
      const data = await res.json();
      // Never downgrade to null during polling — a cold instance may not see
      // the pack that a warm instance is generating.
      if (data.ok && Array.isArray(data.newProductsQueue)) {
        setNewQueue(data.newProductsQueue as NewProductQueueItem[]);
      }
      if (data.ok && data.pack) {
        setPack(data.pack as Pack);
        try {
          localStorage.setItem('dailyPackCache', JSON.stringify(data.pack));
        } catch {
          /* quota — fine */
        }
      }
    } catch {
      /* transient network — keep last state */
    }
    setLoading(false);
  }, []);

  const ensure = useCallback(
    async (action: 'ensure' | 'regenerate' | 'make-new-video' = 'ensure') => {
      setBusy(true);
      try {
        const res = await api('/api/pack', 'POST', { action });
        if (res.ok && res.pack) setPack(res.pack as Pack);
        else await fetchPack();
      } catch {
        await fetchPack();
      } finally {
        setBusy(false);
      }
    },
    [fetchPack],
  );

  // First load: show the last ready pack INSTANTLY from localStorage (so the
  // page feels ready every time), then sync with the server and auto-heal.
  useEffect(() => {
    try {
      const cached = localStorage.getItem('dailyPackCache');
      if (cached) {
        const p = JSON.parse(cached) as Pack;
        if (p && p.status === 'ready') setPack((cur) => cur ?? p);
      }
    } catch {
      /* ignore */
    }
    void (async () => {
      await fetchPack();
      if (!startedRef.current) {
        startedRef.current = true;
        const r = await fetch('/api/pack', { cache: 'no-store' });
        const d = await r.json();
        const p: Pack | null = d.pack ?? null;
        if (!p || (p.status !== 'ready' || p.videoSyncSig !== SYNC_SIG) && p.sectionAlignmentFailure?.syncSig !== SYNC_SIG) await ensure('ensure');
      }
    })();
  }, [fetchPack, ensure]);

  // Poll while not ready.
  useEffect(() => {
    if (loading || (pack?.status === 'ready' && pack.videoSyncSig === SYNC_SIG)) return;
    const t = setInterval(() => void fetchPack(), 5000);
    return () => clearInterval(t);
  }, [loading, pack?.status, pack?.videoSyncSig, fetchPack]);

  // Quiet background Machiavelli live sync (every 60s) so newly listed
  // products appear here immediately even though the dashboard is hidden.
  useEffect(() => {
    const ping = () => {
      fetch('/api/monitor?run=1', { cache: 'no-store' })
        .then((r) => r.json())
        .then((j) => {
          if (j.ok && Array.isArray(j.newProductsQueue)) {
            setNewQueue(j.newProductsQueue as NewProductQueueItem[]);
          }
        })
        .catch(() => undefined);
    };
    ping();
    const t = setInterval(ping, 60_000);
    return () => clearInterval(t);
  }, []);

  // Watchdog: re-trigger generation when it failed, or when an interrupted run
  // is stuck on 'generating' with a DEAD heartbeat (server resumes piece-wise;
  // a fresh heartbeat means work is happening — never interrupt it). Max 4
  // attempts per page load.
  useEffect(() => {
    if (loading || busy || (pack?.status === 'ready' && pack.videoSyncSig === SYNC_SIG) ||
        pack?.sectionAlignmentFailure?.syncSig === SYNC_SIG) return;
    const heartbeatFresh = pack?.status === 'generating' && pack.heartbeatAt && Date.now() - Date.parse(pack.heartbeatAt) < 60_000;
    if (heartbeatFresh) return; // work in progress — just poll
    const delay = pack?.status === 'failed' ? 3000 : 75_000;
    const t = setTimeout(() => {
      if (attemptsRef.current < 4) {
        attemptsRef.current += 1;
        void ensure('ensure');
      }
    }, delay);
    return () => clearTimeout(t);
  }, [loading, busy, pack?.status, pack?.videoSyncSig, pack?.heartbeatAt, pack?.errors, ensure]);

  // Task-42: the video's Facebook + Instagram captions — auto-generated the
  // moment the pack is ready ("haar baar video ke hisab se Acha captions,
  // #Hastag lekh dega ek Facebook ke liye dusra Instagram ke liye").
  const fetchCaptions = useCallback(async (regen = false) => {
    setCapsBusy(true);
    try {
      const res = await fetch(`/api/pack?captions=1${regen ? '&regen=1' : ''}`, { cache: 'no-store' });
      const data = await res.json();
      if (data.ok && data.socialCaptions) setCaps(data.socialCaptions as SocialCaptions);
    } catch {
      /* transient — the button retries */
    } finally {
      setCapsBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!pack) return;
    if (pack.socialCaptions) {
      setCaps((cur) => cur ?? pack.socialCaptions ?? null);
      return;
    }
    if (!caps && !capsBusy) void fetchCaptions(false);
  }, [pack, caps, capsBusy, fetchCaptions]);

  const ready = pack?.status === 'ready' && pack.videoSyncSig === SYNC_SIG;
  const hasDeliverables = Boolean(pack && (ready || pack.items?.length));
  const file = (kind: string, extra = '') => `/api/pack/file?kind=${kind}${extra}`;
  const saveSpokenCuts = async () => {
    if (!pack?.voiceoverRelPath || !pack.voiceDurSec || cuts.length !== pack.items.length + 1 ||
        cuts.some((t) => t === null) || !reviewToken.trim()) {
      setSyncMessage('Saare start points aur private review token bhariye.');
      return;
    }
    setSyncBusy(true);
    setSyncMessage('Visuals ko isi voice par dobara bana rahe hain…');
    try {
      const res = await fetch('/api/pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-pack-review-token': reviewToken.trim() },
        body: JSON.stringify({ action: 'set-sync', boundaries: cuts }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || 'Sync save failed');
      setReviewToken('');
      setSyncMessage('Cuts save ho gaye. Same voice ke saath naya video ban raha hai; is page par status dekhiye.');
      await fetchPack();
    } catch (err) {
      setSyncMessage((err as Error).message);
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
            📦 Aaj ka <span className="gradient-text">Pack</span>
          </h1>
          <p className="muted mt-1">
            Roz subah 7 baje se pehle ready — AI khud 3 products chunta hai (naye Machiavelli listings sabse pehle!), video banata hai.{' '}
            <span className="text-mint">Aap sirf download karein.</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a className="btn-ghost btn-sm" href="/connections">⚙ Connections</a>
          {pack && <StatusPill kind={ready ? 'ok' : pack.status === 'failed' ? 'err' : 'info'}>{ready ? 'ready' : pack.status}</StatusPill>}
          {newQueue.length > 0 && (
            <button className="btn-primary btn-sm" disabled={busy} onClick={() => void ensure('make-new-video')}>
              ▶ New ({newQueue.length}) Video Banao
            </button>
          )}
          <button className="btn-ghost btn-sm" disabled={busy} onClick={() => void ensure('regenerate')}>
            ↻ Regenerate
          </button>
        </div>
      </div>

      {newQueue.length > 0 && (
        <div className="card border-mint/40 bg-mint/10 px-4 py-3 text-sm text-white">
          <strong>🆕 {newQueue.length} naya product{newQueue.length > 1 ? 's' : ''} Machiavelli pe list hua hai!</strong>{' '}
          {newQueue.slice(0, 4).map((it) => `${it.name}${it.listedAt ? ` (${it.listedAt.slice(0, 10)})` : ''}`).join(' · ')}
          {newQueue.length > 4 ? ` +${newQueue.length - 4} more` : ''} — next video me sabse pehle pick honge.
        </div>
      )}

      {(loading || busy || pack?.status === 'generating') && (
        <div className="card flex items-center gap-3 px-4 py-4 text-sm text-white">
          <Spinner label="" />
          <div>
            <div className="font-semibold">{pack?.progress || 'Pack ban raha hai…'}</div>
            <div className="muted text-xs">
              Combined video + voiceover — 2-3 minute. Yeh page khud refresh hota rahega,
              aur agar beech mein ruk jaye toh khud resume hoga.
            </div>
          </div>
        </div>
      )}

      {pack?.status === 'failed' && (
        <div className="card border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-white">
          {pack.errors[pack.errors.length - 1] || 'Pack generate nahi ho paya.'} —{' '}
          {pack.sectionAlignmentFailure?.syncSig !== 'audio-handoff-v4' && (
            <button className="underline" onClick={() => void ensure('ensure')}>AI se phir try karein</button>
          )}{' '}
          {pack.errors.some((e) => e.includes('Could not align product handoffs'))
            ? '(automatic retry band — neeche voice sunke start points set kar sakte hain)'
            : '(auto-retry bhi chal raha hai)'}
        </div>
      )}

      {hasDeliverables && pack && (
        <>
          {/* Downloads */}
          <div className="grid gap-4 sm:grid-cols-2">
            {pack.videoRelPath ? (
              <a className="card btn-primary flex flex-col items-center gap-2 py-6 text-center" href={file('video')}>
                <span className="text-3xl">🎬</span>
                <span className="font-semibold">Download Video</span>
                <span className="text-xs opacity-80">
                  {pack.videoDurationSec ?? '?'}s · 9:16 short — pehle voice/product sync review karein
                  {pack.voiceoverRelPath ? ' · voiceover' : ''}
                </span>
              </a>
            ) : (
              <div className="card flex flex-col items-center gap-2 py-6 text-center">
                <span className="text-3xl">🎬</span>
                <span className="font-semibold text-gray-400">Video ban raha hai…</span>
                <span className="text-xs text-gray-500">auto-retry ke saath ban jayega</span>
              </div>
            )}
            <div className="card flex flex-col items-center justify-center gap-2 py-6 text-center">
              <span className="text-3xl">📣</span>
              <span className="font-semibold text-white">Captions & #Hashtags</span>
              <span className="text-xs opacity-80">Facebook + Instagram — neeche ready hain 👇</span>
            </div>
          </div>

          {pack.voiceoverRelPath && (
            <details className="card px-4 py-4" open={pack.status === 'failed'}>
              <summary className="cursor-pointer font-semibold text-white">🎧 Voice sunke visuals ka exact timing set karein</summary>
              <p className="muted mt-3 text-sm">AI audio alignment fail ho to video isi saved voice se local estimates par khud banega; kisi connector ya nayi key ki zaroorat nahi. Poora video dekhein: estimates galat hon to har product/closing ki awaaz START hote hi cut mark karein. Voice nahi badlegi.</p>
              <audio ref={voicePlayerRef} controls preload="metadata" className="mt-3 w-full" src={file('voice', '&inline=1')} />
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {[...pack.items.map((it, i) => `Product ${i + 1}: ${it.productName}`), 'Closing / CTA'].map((label, i) => (
                  <div key={i} className="rounded-lg border border-white/10 p-3 text-sm text-white">
                    <div className="mb-2 truncate" title={label}>{label}</div>
                    <div className="flex items-center gap-2">
                      <button type="button" className="btn-ghost btn-sm" onClick={() => {
                        const time = voicePlayerRef.current?.currentTime;
                        if (time === undefined || !Number.isFinite(time)) return;
                        setCuts((prev) => {
                          const next = Array.from({ length: pack.items.length + 1 }, (_, j) => prev[j] ?? null);
                          next[i] = Math.round(time * 100) / 100;
                          return next;
                        });
                      }}>Yahan shuru</button>
                      <input aria-label={`${label} start seconds`} type="number" min="0" max={pack.voiceDurSec ?? 120} step="0.01" value={cuts[i] ?? ''} onChange={(e) => {
                        setCuts((prev) => {
                          const next = Array.from({ length: pack.items.length + 1 }, (_, j) => prev[j] ?? null);
                          next[i] = e.target.value === '' ? null : Number(e.target.value);
                          return next;
                        });
                      }} className="w-20 rounded bg-white/10 px-2 py-1 text-white" />s
                    </div>
                  </div>
                ))}
              </div>
              <p className="muted mt-3 text-xs">Automatic recovery aur video review ke liye token nahi chahiye. Sirf optional manual cut editing ke liye private review token lagta hai; public site par bina authentication editing allow nahi kar sakte. Preview protection ON rakhein; token chat/GitHub mein kabhi na bhejein.</p>
              <input aria-label="Private review token" type="password" autoComplete="off" value={reviewToken} onChange={(e) => setReviewToken(e.target.value)} placeholder="Private review token" className="mt-2 w-full rounded bg-white/10 px-3 py-2 text-white" />
              <button type="button" disabled={syncBusy} className="btn-primary btn-sm mt-3" onClick={() => void saveSpokenCuts()}>
                {syncBusy ? 'Saving…' : 'Same voice se video re-edit karo'}
              </button>
              {syncMessage && <p className="muted mt-2 text-sm">{syncMessage}</p>}
            </details>
          )}

          {ready && pack.videoRelPath && (
            <Card title="🎬 Voice + product sync review" subtitle="Pehle poora dekhiye/suniye. Approval ke bina YouTube par upload nahi hoga.">
              {['local-acoustic', 'script-estimate'].includes(pack.sectionAlignment?.method ?? '') && (
                <p role="alert" className="mb-3 rounded-lg border border-amber-400/50 bg-amber-400/10 p-3 text-sm text-amber-100">
                  ⚠️ Timing estimated hai, exact spoken handoffs confirm nahi hue. Product aur ending ke cuts video sun-kar check karein. Publish na karein jab tak aap satisfied na hon.
                </p>
              )}
              <video controls playsInline preload="metadata" className="mx-auto max-h-[65vh] w-full max-w-sm rounded-xl bg-black" src={file('video', '&inline=1')} />
              {pack.sectionAlignment?.boundaries?.length ? (
                <p className="muted mt-3 text-xs">
                  Visual cut points (review zaroori): {pack.sectionAlignment.boundaries.map((t, i) =>
                    `${i < pack.items.length ? `Product ${i + 1}` : 'Closing CTA'} ${t.toFixed(1)}s`).join(' · ')}.
                  {pack.sectionAlignment.method === 'owner-manual' ? 'Aapke set kiye hue' : pack.sectionAlignment.method === 'gemini-audio' ? 'AI audio se nikale' : 'Local audio/script se sirf andaze wale'} cuts hain. Local estimate actual spoken words verify nahi karta. Jab tak aap poora video dekh-kar approve aur upload ko explicitly na bolein, YouTube upload blocked hai.
                </p>
              ) : (
                <p className="muted mt-3 text-xs">Purana video: spoken handoffs verify nahi hue. Publish na karein.</p>
              )}
            </Card>
          )}

          {/* Task-42: per-video captions + #hashtags — one set for Facebook,
              one for Instagram. The Download ZIP was removed on request. */}
          {(ready || caps || pack.socialCaptions) && (
            <Card
              title="📣 Video ke Captions & #Hashtags"
              subtitle="Har video ke liye alag — ek Facebook ke liye, ek Instagram ke liye (AI likhta hai, copy karke seedha post karein)"
            >
              {capsBusy && !caps ? (
                <div className="flex items-center gap-3 py-3 text-sm text-white">
                  <Spinner label="" /> Captions likhe ja rahe hain…
                </div>
              ) : caps ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  {/* Facebook */}
                  <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="font-semibold text-white">📘 Facebook</div>
                      <CopyButton text={`${caps.facebook.caption}\n\n${caps.facebook.hashtags.map((h) => `#${h}`).join(' ')}`} label="Copy caption + #tags" />
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-sm text-gray-200">{caps.facebook.caption}</pre>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {caps.facebook.hashtags.map((h) => (
                        <span key={h} className="rounded-full bg-white/[0.06] px-2 py-0.5 text-xs text-mint">#{h}</span>
                      ))}
                    </div>
                  </div>
                  {/* Instagram */}
                  <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="font-semibold text-white">📸 Instagram</div>
                      <CopyButton text={`${caps.instagram.caption}\n.\n.\n${caps.instagram.hashtags.map((h) => `#${h}`).join(' ')}`} label="Copy caption + #tags" />
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-sm text-gray-200">{caps.instagram.caption}</pre>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {caps.instagram.hashtags.map((h) => (
                        <span key={h} className="rounded-full bg-white/[0.06] px-2 py-0.5 text-xs text-mint">#{h}</span>
                      ))}
                    </div>
                  </div>
                  <div className="lg:col-span-2 flex items-center gap-3">
                    <button className="btn-ghost btn-sm" disabled={capsBusy} onClick={() => void fetchCaptions(true)}>
                      {capsBusy ? 'Likh raha hai…' : '↻ Naye captions likho'}
                    </button>
                    <span className="muted text-xs">
                      {caps.source === 'template' ? 'smart template se' : `AI se (${caps.source})`} · har video ke hisab se · Supabase mein saved
                    </span>
                  </div>
                </div>
              ) : (
                <button className="btn-primary btn-sm" disabled={capsBusy} onClick={() => void fetchCaptions(false)}>
                  ✍️ Captions likhwao
                </button>
              )}
            </Card>
          )}

          {/* Today's picks — simple list (posters/captions removed on request) */}
          <Card title={`Aaj ke ${pack.items.length} Products`} subtitle="AI ne chune — naye Machiavelli listings sabse pehle">
            <div className="space-y-2">
              {pack.items.map((it, idx) => (
                <div key={it.productId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-2.5">
                  <div className="flex items-center gap-2 text-sm text-white">
                    <span>{idx + 1}. {it.productName}</span>
                  </div>
                  <a className="text-xs text-mint underline" href={it.productUrl} target="_blank" rel="noreferrer">
                    buy link →
                  </a>
                </div>
              ))}
            </div>
          </Card>

          {pack.errors.length > 0 && (
            <div className="card border-yellow-400/30 bg-yellow-400/10 px-4 py-3 text-xs text-yellow-100">
              {Array.from(new Set(pack.errors)).slice(-2).join(' · ')}
            </div>
          )}
        </>
      )}
    </div>
  );
}
