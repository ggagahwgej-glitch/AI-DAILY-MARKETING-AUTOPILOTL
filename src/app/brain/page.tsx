'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, Card, StatusPill, Spinner, Toggle, Field } from '@/components/ui';

type BrainStatus = {
  settings: { modelOrder: string[]; autoSwitch: boolean; maxRetriesPerStep: number; enabled: boolean };
  strictFreeMode: boolean;
  models: {
    model: { id: string; label: string; provider: string; cost: string; freeNotes: string; strengths: string[] };
    enabled: boolean;
    allowed: boolean;
  }[];
  log: { ts: string; agentName: string; task: string; decision: string; provider: string | null; source: string; ok: boolean; detail: string }[];
};

type UsageData = {
  strictFreeMode: boolean;
  today: string;
  month: string;
  providers: {
    id: string; name: string; category: string; cost: string; watermark: string; resolutionLimits: string;
    commercialUse: string; rateLimits: string; accessNotes: string; manualOnly: boolean;
    todayCount: number; monthCount: number;
  }[];
  totals: { todayCalls: number; monthCalls: number };
};

type AgentsStatus = {
  agents: { id: string; name: string; status: string }[];
  memory: { conceptsUsed: number; hooksUsed: number; stylesUsed: number; learnings: { at: string; summary: string }[] };
};

type RunReport = {
  steps: { step: string; ok: boolean; detail: string }[];
  publicationBlocked: string;
  promotionId: string | null;
  brief: { concept: string; angle: string; audience: string; hook: string; whyThisConcept: string; alternativeConcepts: string[]; source: string } | null;
  qc: { passed: boolean; issues: { severity: string; area: string; message: string }[]; checksRun: string[]; reviewedBy: string } | null;
  packagePaths: { posters: string[]; video: string | null; voiceover: string | null; captions: boolean };
  watermarkStatus: { asset: string; status: string }[];
  strictFreeMode: boolean;
  regenerationRequests: { agent: string; issue: string; resolved: boolean }[];
  durationMs: number;
};

type BatchReport = {
  requestedDays: number;
  completed: { date: string; ok: boolean; promotionId: string | null; productName: string | null; videoRelPath: string | null; posters: string[]; reason: string }[];
  skipped: { date: string; reason: string }[];
  outOfTime: boolean;
  remainingDays: number;
  durationMs: number;
  message: string;
};

const AGENT_ROLES: Record<string, string> = {
  'research-analyst': 'Analyses the website catalogue — data completeness, visuals, category mix, marketing potential — and picks the daily product with no-repeat memory.',
  'creative-director': 'Develops competing marketing concepts, selects one, and writes the creative brief (angle, audience, hook, poster look, video message, CTA placement).',
  copywriter: 'Hooks, captions, headlines, hashtags, highlights and the video script — always aligned with the brief, never inventing product facts.',
  'image-designer': 'Designs the 4 poster formats from the product\'s original images using the brief\'s layout and typography direction.',
  'video-director': 'Directs every scene: camera, lighting, transitions, visual prompts, text overlays and timing.',
  'video-producer': 'Selects the production tool (generative API or the local FFmpeg engine) and assembles the final MP4.',
  'voice-artist': 'Natural voiceovers in English / Hindi / Bengali / Assamese via the provider chain, with an honest manual fallback.',
  'quality-controller': 'Reviews accuracy, quality, readability, product consistency, watermarks and links — requests regeneration when something is wrong.',
};

export default function BrainPage() {
  const [brain, setBrain] = useState<BrainStatus | null>(null);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [agents, setAgents] = useState<AgentsStatus | null>(null);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<RunReport | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batch, setBatch] = useState<BatchReport | null>(null);
  const [batchDays, setBatchDays] = useState(30);
  const [toast, setToast] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [b, u, a] = await Promise.all([api('/api/brain'), api('/api/usage'), api('/api/agents/status')]);
    if (b.ok) setBrain(b.data as BrainStatus);
    if (u.ok) setUsage(u.data as UsageData);
    if (a.ok) setAgents(a.data as AgentsStatus);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const patchBrain = async (body: Record<string, unknown>, msg: string) => {
    const res = await api('/api/brain', 'PATCH', body);
    setToast(res.ok ? msg : (res.data as { message?: string })?.message ?? 'Update failed');
    await refresh();
    setTimeout(() => setToast(null), 3500);
  };

  const runPipeline = async () => {
    setRunning(true);
    setReport(null);
    const res = await api('/api/agents/run', 'POST');
    if (res.ok) {
      setReport((res.data as { report: RunReport }).report);
      setToast('Multi-agent workflow complete — package ready for approval (nothing published).');
    } else {
      setToast((res.data as { message?: string })?.message ?? 'Pipeline failed');
    }
    setRunning(false);
    await refresh();
    setTimeout(() => setToast(null), 4000);
  };

  const runBatch = async () => {
    setBatchRunning(true);
    setBatch(null);
    const res = await api('/api/agents/batch', 'POST', { days: batchDays });
    if (res.ok) {
      setBatch((res.data as { report: BatchReport }).report);
      setToast((res.data as { message?: string })?.message ?? 'Batch complete.');
    } else {
      setToast((res.data as { message?: string })?.message ?? 'Batch failed');
    }
    setBatchRunning(false);
    await refresh();
    setTimeout(() => setToast(null), 5000);
  };

  const downloadMonthPack = () => {
    if (!batch || batch.completed.length === 0) return;
    const ids = batch.completed.map((c) => c.promotionId).filter(Boolean).join(',');
    window.open(`/api/exports/batch?ids=${ids}`, '_blank');
  };

  if (!brain || !usage || !agents) return <div className="flex h-96 items-center justify-center"><Spinner label="Loading the AI brain…" /></div>;

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">AI Brain <span className="gradient-text">&amp; Agents</span></h1>
        <p className="muted mt-1">
          One central brain (CMIA) with persistent marketing memory, specialised agents A–H, multi-provider orchestration,
          automatic backup switching and free-first resource management. The brain <span className="text-mint">never publishes</span> — every package waits for your approval.
        </p>
      </div>

      {toast && <div className="card border-accent/40 bg-accent/10 px-4 py-3 text-sm text-white">{toast}</div>}

      {/* ── Brain controls ─────────────────────────────────────────────── */}
      <Card
        title="◉ Central Brain (CMIA)"
        subtitle="Chief Marketing Intelligence Agent — reasoning, planning and provider selection"
        actions={<StatusPill kind={brain.settings.enabled ? 'ok' : 'idle'}>{brain.settings.enabled ? 'enabled' : 'disabled'}</StatusPill>}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="STRICT FREE MODE" hint="Never use paid APIs or credits. Local engines preferred.">
            <Toggle
              checked={brain.strictFreeMode}
              onChange={(v) => void patchBrain({ strictFreeMode: v }, `Strict Free Mode ${v ? 'enabled — paid providers are now blocked' : 'disabled'}`)}
              label={brain.strictFreeMode ? 'ON — paid providers blocked' : 'off — paid fallbacks allowed'}
            />
          </Field>
          <Field label="Brain reasoning" hint="LLM planning (falls back to local planners without it)">
            <Toggle
              checked={brain.settings.enabled}
              onChange={(v) => void patchBrain({ enabled: v }, `Brain reasoning ${v ? 'enabled' : 'disabled'}`)}
              label={brain.settings.enabled ? 'on' : 'off'}
            />
          </Field>
          <Field label="Automatic backup switching" hint="Switch to the next model when one fails">
            <Toggle
              checked={brain.settings.autoSwitch}
              onChange={(v) => void patchBrain({ autoSwitch: v }, `Auto-switch ${v ? 'enabled' : 'disabled'}`)}
              label={brain.settings.autoSwitch ? 'on' : 'off'}
            />
          </Field>
          <Field label="Regeneration retries / step" hint="QC can request regeneration (0–5)">
            <select
              className="input w-24"
              value={brain.settings.maxRetriesPerStep}
              onChange={(e) => void patchBrain({ maxRetriesPerStep: Number(e.target.value) }, 'Retry limit saved')}
            >
              {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
        </div>

        <div className="mt-5">
          <h3 className="text-sm font-semibold text-white">Configurable model registry</h3>
          <p className="muted mt-0.5 text-xs">Priority order top → bottom. Free-tier quotas are real and rate-limited — unlimited free access is never assumed.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {brain.models.map(({ model, allowed }, idx) => (
              <div key={model.id} className={`rounded-xl border p-3 ${allowed ? 'border-white/[0.08] bg-white/[0.02]' : 'border-rose/20 bg-rose/5 opacity-60'}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-white">{idx + 1}. {model.label}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${model.cost === 'free' ? 'bg-mint/15 text-mint' : model.cost === 'free-tier' ? 'bg-sky2/15 text-sky2' : 'bg-rose/15 text-rose'}`}>
                    {model.cost === 'free' ? 'free' : model.cost === 'free-tier' ? 'free tier' : 'paid'}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-gray-400">{model.freeNotes}</p>
                {!allowed && <p className="mt-1 text-[11px] text-rose">Blocked (paid models are not shipped in this build)</p>}
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* ── Autonomous daily workflow ──────────────────────────────────── */}
      <Card
        title="⚙ Autonomous Daily Workflow"
        subtitle="Research → selection → creative concept → copy → posters → video direction → production tool → voiceover → assembly → QC → package"
        actions={
          <button
            className="btn-primary"
            disabled={running}
            onClick={() => void runPipeline()}
          >
            {running ? 'Agents working…' : 'Run complete multi-agent workflow'}
          </button>
        }
      >
        {running && <div className="py-6"><Spinner label="CMIA is orchestrating agents A–H…" /></div>}
        {report && (
          <div className="space-y-4">
            <div className="rounded-xl border border-mint/20 bg-mint/5 p-3 text-sm text-mint">{report.publicationBlocked}</div>
            <div className="space-y-1.5">
              {report.steps.map((s, i) => (
                <div key={i} className="flex items-start gap-2.5 text-sm">
                  <span className={`mt-0.5 ${s.ok ? 'text-mint' : 'text-rose'}`}>{s.ok ? '✓' : '✗'}</span>
                  <div>
                    <span className="font-medium text-white">{s.step}</span>
                    <span className="muted ml-2 text-xs">{s.detail}</span>
                  </div>
                </div>
              ))}
            </div>
            {report.brief && (
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
                <h4 className="text-sm font-semibold text-white">Creative brief (Agent B · {report.brief.source})</h4>
                <p className="mt-1 text-sm text-white">“{report.brief.concept}” — {report.brief.angle}</p>
                <p className="muted mt-1 text-xs">Audience: {report.brief.audience} · Hook: {report.brief.hook}</p>
                <p className="muted mt-1 text-xs">Why: {report.brief.whyThisConcept}</p>
                {report.brief.alternativeConcepts.length > 0 && (
                  <p className="muted mt-1 text-xs">Alternatives considered: {report.brief.alternativeConcepts.join(' · ')}</p>
                )}
              </div>
            )}
            {report.qc && (
              <div className={`rounded-xl border p-4 ${report.qc.passed ? 'border-mint/20 bg-mint/5' : 'border-amber/20 bg-amber/5'}`}>
                <h4 className="text-sm font-semibold text-white">Quality Control (Agent H) — {report.qc.passed ? 'PASS' : 'REVIEW NEEDED'}
                  <span className="muted ml-2 text-xs font-normal">({report.qc.checksRun.length} checks · {report.qc.reviewedBy})</span>
                </h4>
                {report.qc.issues.length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {report.qc.issues.map((issue, i) => (
                      <li key={i} className={`text-xs ${issue.severity === 'error' ? 'text-rose' : 'text-amber-200'}`}>
                        [{issue.severity} · {issue.area}] {issue.message}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted mt-1 text-xs">No issues found.</p>
                )}
              </div>
            )}
            {report.regenerationRequests.length > 0 && (
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 text-xs">
                <span className="font-semibold text-white">Regeneration requests:</span>
                {report.regenerationRequests.map((r, i) => (
                  <p key={i} className="muted mt-1">→ {r.agent}: {r.issue} {r.resolved ? '(resolved)' : '(open)'}</p>
                ))}
              </div>
            )}
            {report.watermarkStatus.length > 0 && (
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 text-xs">
                <span className="font-semibold text-white">Watermark status (before download):</span>
                {report.watermarkStatus.map((w, i) => (
                  <p key={i} className="muted mt-1">{w.asset}: {w.status}</p>
                ))}
              </div>
            )}
            <p className="muted text-xs">Finished in {(report.durationMs / 1000).toFixed(1)}s · strict free mode: {report.strictFreeMode ? 'ON' : 'off'}</p>
          </div>
        )}
      </Card>

      {/* ── Monthly content pack (one video per day) ────────────────────── */}
      <Card
        title="🗓 Monthly Content Pack"
        subtitle="One complete package per day — pick, brief, captions, posters, poster-to-video MP4, voiceover — for the next 1–30 days"
        actions={
          <button className="btn-primary" disabled={batchRunning} onClick={() => void runBatch()}>
            {batchRunning ? 'Generating packages…' : `Generate ${batchDays}-day pack`}
          </button>
        }
      >
        <p className="muted mb-3 text-xs leading-relaxed">
          Covers the whole month in one click. The no-repeat memory ensures no product is used twice; nothing is ever auto-published. If a run
          reaches the server time limit, click again to continue where it stopped. The daily cron (<code>/api/cron/daily</code>, scheduled in{' '}
          <code>vercel.json</code>) can also generate one package every day by itself.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs">
            <span className="muted">Days to generate</span>
            <input
              type="number"
              min={1}
              max={30}
              value={batchDays}
              onChange={(e) => setBatchDays(Math.min(30, Math.max(1, Number(e.target.value) || 1)))}
              className="input w-20"
            />
          </label>
          {batch && batch.completed.length > 0 && (
            <button className="rounded-xl border border-white/[0.1] px-4 py-2 text-sm text-white hover:border-white/25" onClick={downloadMonthPack}>
              Download month pack (ZIP)
            </button>
          )}
        </div>
        {batchRunning && <div className="py-6"><Spinner label="Agents generating one complete package per day…" /></div>}
        {batch && (
          <div className="mt-4 rounded-xl border border-white/[0.08] p-4">
            <div className="mb-2 text-sm text-white">{batch.message}</div>
            {batch.completed.length > 0 && (
              <div className="space-y-1">
                {batch.completed.map((c) => (
                  <div key={c.promotionId ?? c.date} className="flex items-center gap-2 text-xs">
                    <span className="text-mint">✓</span>
                    <span className="font-mono text-white">{c.date}</span>
                    <span className="muted">{c.productName}</span>
                    {c.videoRelPath && <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-gray-400">video</span>}
                    {c.posters.length > 0 && <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-gray-400">{c.posters.length} posters</span>}
                  </div>
                ))}
              </div>
            )}
            {batch.skipped.length > 0 && (
              <div className="mt-2 space-y-1">
                {batch.skipped.map((s) => (
                  <div key={s.date} className="flex items-center gap-2 text-xs">
                    <span className="text-amberx">○</span>
                    <span className="font-mono text-white">{s.date}</span>
                    <span className="muted">{s.reason}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* ── Agent team ─────────────────────────────────────────────────── */}
      <Card title="⛭ Specialised Agent Team" subtitle="Structured inputs & outputs under one shared task context — not disconnected chatbots">
        <div className="grid gap-3 sm:grid-cols-2">
          {agents.agents.map((a) => (
            <div key={a.id} className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-white">{a.name}</span>
                <StatusPill kind="ok">{a.status}</StatusPill>
              </div>
              <p className="muted mt-1 text-xs leading-relaxed">{AGENT_ROLES[a.id]}</p>
            </div>
          ))}
        </div>
      </Card>

      {/* ── AI Resource Manager ────────────────────────────────────────── */}
      <Card
        title="⛬ AI Resource Manager"
        subtitle={`Free-resource usage · ${usage.totals.todayCalls} call(s) today · ${usage.totals.monthCalls} this month · nothing is ever charged in Strict Free Mode`}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-gray-500">
                <th className="py-2 pr-3 font-medium">Provider</th>
                <th className="py-2 pr-3 font-medium">Category</th>
                <th className="py-2 pr-3 font-medium">Cost</th>
                <th className="py-2 pr-3 font-medium">Today / Month</th>
                <th className="py-2 pr-3 font-medium">Watermark</th>
                <th className="py-2 pr-3 font-medium">Commercial use</th>
                <th className="py-2 font-medium">Limits</th>
              </tr>
            </thead>
            <tbody>
              {usage.providers.map((p) => (
                <tr key={p.id} className="border-b border-white/[0.04] align-top">
                  <td className="py-2.5 pr-3 text-white">
                    {p.name}
                    {p.manualOnly && <span className="ml-1.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">manual</span>}
                  </td>
                  <td className="py-2.5 pr-3 text-gray-400">{p.category}</td>
                  <td className="py-2.5 pr-3">
                    <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${p.cost === 'free' ? 'bg-mint/15 text-mint' : p.cost === 'free-tier' ? 'bg-sky2/15 text-sky2' : 'bg-rose/15 text-rose'}`}>
                      {p.cost === 'free' ? 'free' : p.cost === 'free-tier' ? 'free tier' : 'paid'}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-gray-300">{p.todayCount} / {p.monthCount}</td>
                  <td className="py-2.5 pr-3 text-gray-400">{p.watermark}</td>
                  <td className="py-2.5 pr-3 text-gray-400">{p.commercialUse}</td>
                  <td className="py-2.5 text-gray-400">{p.rateLimits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ── Memory & decisions ─────────────────────────────────────────── */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="◫ Marketing Memory & Learning" subtitle="Real campaign results only — performance numbers are never invented">
          <div className="flex flex-wrap gap-3 text-sm">
            <div className="rounded-xl border border-white/[0.08] px-3 py-2"><span className="font-semibold text-white">{agents.memory.conceptsUsed}</span><span className="muted ml-1.5 text-xs">concepts used</span></div>
            <div className="rounded-xl border border-white/[0.08] px-3 py-2"><span className="font-semibold text-white">{agents.memory.hooksUsed}</span><span className="muted ml-1.5 text-xs">hooks used</span></div>
            <div className="rounded-xl border border-white/[0.08] px-3 py-2"><span className="font-semibold text-white">{agents.memory.stylesUsed}</span><span className="muted ml-1.5 text-xs">style combinations</span></div>
          </div>
          <div className="mt-3 space-y-1.5">
            {agents.memory.learnings.length > 0 ? (
              agents.memory.learnings.map((l, i) => <p key={i} className="text-xs text-gray-400">• {l.summary}</p>)
            ) : (
              <p className="text-xs text-gray-500">No learnings yet — they appear once campaigns record real clicks/visits.</p>
            )}
          </div>
        </Card>

        <Card title="☷ Brain Decision Log" subtitle="Every agent decision is recorded with its source (brain / local / engine)">
          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {brain.log.length > 0 ? (
              brain.log.map((d, i) => (
                <div key={i} className="rounded-lg border border-white/[0.05] bg-white/[0.01] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{d.agentName}</span>
                    <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${d.source === 'brain' ? 'bg-accent/20 text-white' : d.source === 'engine' ? 'bg-mint/15 text-mint' : 'bg-white/[0.06] text-gray-300'}`}>
                      {d.source}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-gray-300">{d.decision}</p>
                  <p className="text-[10px] text-gray-500">{new Date(d.ts).toLocaleTimeString()} {d.provider ? `· ${d.provider}` : ''}</p>
                </div>
              ))
            ) : (
              <p className="text-xs text-gray-500">No decisions recorded yet — run the daily workflow.</p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
