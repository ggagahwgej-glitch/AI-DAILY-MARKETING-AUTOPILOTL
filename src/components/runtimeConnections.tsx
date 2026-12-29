'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, Field, StatusPill } from './ui';

const EMPTY_VALUES: Record<string, string> = {
  SUPABASE_URL: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  SUPABASE_PUBLISHABLE_KEY: '',
  SUPABASE_BUCKET: '',
  YOUTUBE_CLIENT_ID: '',
  YOUTUBE_CLIENT_SECRET: '',
  YT_REDIRECT_ORIGIN: '',
  YOUTUBE_AUTO_PUBLISH: '',
  MACHIAVELLI_API_URL: '',
  MACHIAVELLI_API_KEY: '',
  MACHIAVELLI_WEBHOOK_SECRET: '',
};

type FieldStatus = { saved: boolean; configured: boolean };
type ConfigStatus = {
  fields?: Record<string, FieldStatus>;
  registry?: { shared: boolean; durable: boolean };
  bucket?: string;
};
type ConnectionHealth = {
  environment: {
    supabaseUrl: boolean;
    supabaseKey: boolean;
    youtubeClientId: boolean;
    youtubeClientSecret: boolean;
    machiavelliApiUrl: boolean;
    machiavelliApiKey: boolean;
    machiavelliWebhookSecret: boolean;
    providerKeysConfigured: number;
    providerKeysRequired: number;
  };
  registry: {
    configured: boolean;
    reachable: boolean;
    status: number | null;
    error: 'not_configured' | 'timeout' | 'network' | 'http' | null;
  };
};
type ApiResult = { ok: boolean; message?: string; status?: number; [key: string]: unknown };

const GROUPS = [
  {
    title: 'Supabase',
    description: 'Existing Vercel project URL aur service-role/secret key use karein. Publishable key optional; bucket khali chhod sakte hain.',
    fields: [
      ['SUPABASE_URL', 'Supabase URL', 'text', 'https://your-project.supabase.co'],
      ['SUPABASE_SERVICE_ROLE_KEY', 'Service role / secret key', 'password', 'Already saved service-role or secret key'],
      ['SUPABASE_PUBLISHABLE_KEY', 'Publishable key (optional)', 'password', 'Already saved publishable key'],
      ['SUPABASE_BUCKET', 'Private bucket name', 'text', 'autopilot'],
    ],
  },
  {
    title: 'YouTube / Google OAuth',
    description: 'Existing Google OAuth Client ID/Secret reuse karein. Redirect origin aur auto-publish bhi yahan set karein.',
    fields: [
      ['YOUTUBE_CLIENT_ID', 'YouTube Client ID', 'text', 'Already saved Google OAuth client ID'],
      ['YOUTUBE_CLIENT_SECRET', 'YouTube Client Secret', 'password', 'Already saved Google OAuth client secret'],
      ['YT_REDIRECT_ORIGIN', 'OAuth redirect origin', 'text', 'https://ai-daily-marketing-autopilot.vercel.app'],
      ['YOUTUBE_AUTO_PUBLISH', 'Auto-publish (true/false)', 'text', 'true or false'],
    ],
  },
  {
    title: 'Machiavelli-in',
    description: 'Existing Products API URL, optional API key aur webhook secret reuse karein.',
    fields: [
      ['MACHIAVELLI_API_URL', 'Products API URL', 'text', 'https://machiavelli-in.vercel.app/api/products'],
      ['MACHIAVELLI_API_KEY', 'API key (optional)', 'password', 'Already saved Machiavelli API key'],
      ['MACHIAVELLI_WEBHOOK_SECRET', 'Webhook secret', 'password', 'Already saved shared webhook secret'],
    ],
  },
] as const;

async function apiRequest(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<ApiResult> {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    credentials: 'same-origin',
  });
  const data = (await res.json().catch(() => ({ ok: false, message: `HTTP ${res.status}` }))) as ApiResult;
  return { ...data, status: res.status };
}

function errorText(result: ApiResult, fallback: string): string {
  const message = result.message ?? fallback;
  return result.status ? `HTTP ${result.status} — ${message}` : message;
}

function registryHealthText(registry: ConnectionHealth['registry']): string {
  if (!registry.configured) return 'not configured';
  if (registry.reachable) return 'reachable';
  if (registry.status !== null) return `not reachable (HTTP ${registry.status})`;
  if (registry.error === 'timeout') return 'not reachable (timeout)';
  if (registry.error === 'network') return 'not reachable (network error)';
  return 'not reachable';
}

export default function RuntimeConnections() {
  const formRef = useRef<HTMLFormElement>(null);
  const [status, setStatus] = useState<ConfigStatus | null>(null);
  const [health, setHealth] = useState<ConnectionHealth | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const result = await apiRequest('/api/runtime-config', 'GET');
      if (result.ok) {
        setStatus(result as unknown as ConfigStatus);
        setError(null);
      } else {
        setError(errorText(result, 'Could not load connection status.'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const loadHealth = useCallback(async () => {
    try {
      const result = await apiRequest('/api/runtime-config?health=1', 'GET');
      if (result.ok) setHealth(result as unknown as ConnectionHealth);
    } catch {
      // Owner status has its own visible error; health is best-effort only.
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadHealth();
    const ytResult = new URLSearchParams(window.location.search).get('yt');
    if (ytResult === 'connected') setMessage('YouTube channel connected successfully.');
    if (ytResult === 'error') setError('YouTube connection failed. Check the OAuth settings and try again.');
    if (ytResult) window.history.replaceState({}, '', window.location.pathname);
  }, [loadStatus, loadHealth]);

  const request = async (body: Record<string, unknown>, mode: 'save' | 'test' | 'bucket') => {
    setBusy(mode);
    setMessage(null);
    setError(null);
    try {
      const result = await apiRequest('/api/runtime-config', 'POST', body);
      if (!result.ok) {
        // Keep the form intact on failure: the owner does not have to type or
        // paste everything again just to retry.
        setError(errorText(result, 'Request failed.'));
        return false;
      }
      setMessage(result.message ?? 'Done.');
      await loadStatus();
      if (mode === 'save') formRef.current?.reset();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  /** Read the live form, not only React onChange state (Chrome autofill included). */
  const payload = (createBucket = false) => {
    const formData = formRef.current ? new FormData(formRef.current) : new FormData();
    const values: Record<string, string> = {};
    for (const key of Object.keys(EMPTY_VALUES)) {
      const value = formData.get(key);
      if (typeof value === 'string' && value.trim() !== '') values[key] = value.trim();
    }
    const bulkValue = formData.get('bulk');
    return {
      values,
      bulk: typeof bulkValue === 'string' && bulkValue.trim() ? bulkValue : undefined,
      createBucket,
    };
  };

  const connectYoutube = async () => {
    setBusy('youtube');
    setError(null);
    setMessage(null);
    try {
      const result = await apiRequest('/api/publish/youtube', 'POST', { action: 'connect' });
      if (result.ok && typeof result.url === 'string') {
        window.location.href = result.url;
        return;
      }
      setError(errorText(result, 'Could not start YouTube connection.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const fieldState = (key: string) => status?.fields?.[key];

  return (
    <Card
      title="🔐 Connections — existing values reuse"
      subtitle="Supabase, YouTube/Google, Machiavelli-in aur provider values. Secrets browser response mein wapas nahi dikhte; blank fields existing Vercel fallback retain karte hain."
      actions={<StatusPill kind={status?.registry?.shared ? 'ok' : 'warn'}>{status ? (status.registry?.shared ? 'registry configured' : 'registry check required') : 'checking…'}</StatusPill>}
    >
      {health && (
        <div className="mb-4 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs text-gray-400">
          <strong className="text-gray-200">Existing Vercel environment:</strong>{' '}
          Supabase URL/key {health.environment.supabaseUrl && health.environment.supabaseKey ? 'present' : 'incomplete'} ·{' '}
          YouTube OAuth {health.environment.youtubeClientId && health.environment.youtubeClientSecret ? 'present' : 'incomplete'} ·{' '}
          Machiavelli URL {health.environment.machiavelliApiUrl ? 'present' : 'missing'} ·{' '}
          Provider keys {health.environment.providerKeysConfigured}/{health.environment.providerKeysRequired} ·{' '}
          Registry {registryHealthText(health.registry)}
        </div>
      )}
      <form
        ref={formRef}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy === null) void request(payload(), 'save');
        }}
      >
        <div className="mb-4 rounded-xl border border-sky2/20 bg-sky2/[0.05] p-3 text-xs leading-relaxed text-gray-300">
          <strong>Already bhare values dobara type/paste nahi karne hain.</strong> Save par live form (browser autofill bhi) use hoga. Pehli baar owner session ke liye existing Supabase service-role/secret key valid honi chahiye; Vercel ka existing project URL authoritative rahega. Blank fields existing values nahi badalte; <code>KEY=value</code> lines ya JSON bhi bulk mein use kar sakte hain.
        </div>
        {status?.registry && !status.registry.shared && (
          <div className="mb-4 rounded-xl border border-amberx/30 bg-amberx/[0.06] p-3 text-xs text-amberx">
            Shared secret registry abhi connected nahi dikh rahi. Save fail closed karega; values sirf is instance par local nahi rakhe jayenge.
          </div>
        )}
        {message && <div role="status" className="mb-4 rounded-xl border border-mint/30 bg-mint/[0.06] p-3 text-sm text-mint">{message}</div>}
        {error && <div role="alert" className="mb-4 rounded-xl border border-rose/30 bg-rose/[0.06] p-3 text-sm text-rose">{error}</div>}

        <div className="space-y-5">
          {GROUPS.map((group) => (
            <section key={group.title} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
              <div className="mb-3">
                <h4 className="text-sm font-semibold text-white">{group.title}</h4>
                <p className="mt-1 text-xs text-gray-500">{group.description}</p>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {group.fields.map(([key, label, type, placeholder]) => (
                  <Field key={key} label={label} hint={fieldState(key) ? (fieldState(key)?.saved ? 'Saved on server ✓' : 'Environment fallback') : undefined}>
                    <div className="flex items-center gap-2">
                      <input
                        className="input min-w-0 flex-1"
                        type={type}
                        name={key}
                        defaultValue=""
                        autoComplete={type === 'password' ? 'current-password' : 'on'}
                        placeholder={placeholder}
                      />
                      {fieldState(key)?.saved && <StatusPill kind="ok">saved</StatusPill>}
                    </div>
                  </Field>
                ))}
              </div>
            </section>
          ))}
        </div>

        <Field
          label="Bulk paste — baaki providers / related keys"
          hint="Example: GEMINI_API_KEY=… , GROQ_API_KEY=… , ELEVENLABS_API_KEY=… . Ek line mein ek key."
        >
          <textarea
            className="input min-h-28 font-mono text-xs"
            name="bulk"
            defaultValue=""
            placeholder={'GEMINI_API_KEY=...\nGROQ_API_KEY=...\nELEVENLABS_API_KEY=...'}
          />
        </Field>

        <div className="mt-5 flex flex-wrap gap-2">
          <button type="submit" className="btn-primary btn-sm" disabled={busy !== null}>
            {busy === 'save' ? 'Saving…' : '💾 Save all connections'}
          </button>
          <button type="button" className="btn-ghost btn-sm" disabled={busy !== null} onClick={() => void request({ ...payload(), action: 'test-supabase' }, 'test')}>
            {busy === 'test' ? 'Testing…' : 'Test Supabase (read-only)'}
          </button>
          <button type="button" className="btn-ghost btn-sm" disabled={busy !== null} onClick={() => void request({ ...payload(), createBucket: true }, 'bucket')}>
            {busy === 'bucket' ? 'Ensuring…' : 'Save + ensure private bucket'}
          </button>
          <button type="button" className="btn-primary btn-sm" disabled={busy !== null} onClick={() => void connectYoutube()}>
            {busy === 'youtube' ? 'Opening Google…' : '▶ Connect YouTube channel'}
          </button>
        </div>
      </form>
      <p className="mt-3 text-[11px] leading-relaxed text-gray-500">
        Failed save par form clear nahi hota. Successful save ke baad fields reset ho jayenge; saved keys dobara GET response mein nahi dikhengi. Environment variables fallback hain.
      </p>
    </Card>
  );
}
