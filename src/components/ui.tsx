'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ClientState } from '@/lib/api';

// Shared client-side state hook backed by /api/state.
export function useAppState() {
  const [state, setState] = useState<ClientState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      const data = (await res.json()) as { ok: boolean; state: ClientState };
      if (data.ok) {
        setState(data.state);
        setError(null);
      } else setError('Failed to load state');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { state, loading, error, refresh, setState };
}

export async function api(path: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET', body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({ ok: false, message: `HTTP ${res.status}` }));
  return data as { ok: boolean; message?: string; [key: string]: unknown };
}

export function fileUrl(relPath: string, download = false): string {
  return `/api/files/${relPath.replace(/\\/g, '/')}${download ? '?download=1' : ''}`;
}

// ── Tiny UI atoms ────────────────────────────────────────────────────────────

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-gray-400">
      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
      {label ?? 'Working…'}
    </div>
  );
}

export function StatusPill({ kind, children }: { kind: 'ok' | 'warn' | 'err' | 'info' | 'idle'; children: React.ReactNode }) {
  const styles = {
    ok: 'bg-mint/15 text-mint border-mint/30',
    warn: 'bg-amberx/15 text-amberx border-amberx/30',
    err: 'bg-rose/15 text-rose border-rose/30',
    info: 'bg-sky2/15 text-sky2 border-sky2/30',
    idle: 'bg-white/[0.06] text-gray-400 border-white/10',
  }[kind];
  return <span className={`pill border ${styles}`}>{children}</span>;
}

export function Card({ title, subtitle, actions, children, className = '' }: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`card p-5 ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h3 className="section-title">{title}</h3>}
            {subtitle && <p className="muted mt-1">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-6.5 h-[26px] w-[48px] rounded-full transition-colors ${checked ? 'bg-accent' : 'bg-white/10'}`}
    >
      <span
        className={`absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[25px]' : 'left-[3px]'}`}
      />
      {label && <span className="sr-only">{label}</span>}
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

export function EmptyState({ icon = '◌', title, detail, action }: { icon?: string; title: string; detail: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 px-6 py-12 text-center">
      <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-white/[0.05] text-2xl text-gray-500">{icon}</div>
      <h4 className="text-base font-semibold text-white">{title}</h4>
      <p className="muted mt-1 max-w-md">{detail}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LogConsole({ logs }: { logs: { ts: string; level: string; scope: string; message: string }[] }) {
  return (
    <div className="max-h-64 overflow-y-auto rounded-xl bg-ink-950/80 p-3 font-mono text-[11px] leading-relaxed">
      {logs.length === 0 && <div className="text-gray-600">No activity yet.</div>}
      {logs.map((l, i) => (
        <div key={i} className="flex gap-2">
          <span className="text-gray-600">{new Date(l.ts).toLocaleTimeString()}</span>
          <span
            className={
              l.level === 'error' ? 'text-rose' : l.level === 'warn' ? 'text-amberx' : l.level === 'success' ? 'text-mint' : 'text-gray-500'
            }
          >
            [{l.scope}]
          </span>
          <span className="text-gray-300">{l.message}</span>
        </div>
      ))}
    </div>
  );
}
