'use client';

import { useEffect, useState } from 'react';
import { Card, Field, StatusPill, api } from './ui';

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

const GROUPS = [
  {
    title: 'Supabase',
    description: 'Supabase dashboard → Project Settings → API se Project URL aur service-role/secret key lein. Publishable key optional; bucket khali chhod sakte hain.',
    fields: [
      ['SUPABASE_URL', 'Supabase URL', 'text', 'https://your-project.supabase.co'],
      ['SUPABASE_SERVICE_ROLE_KEY', 'Service role / secret key', 'password', 'Paste service-role or secret key'],
      ['SUPABASE_PUBLISHABLE_KEY', 'Publishable key (optional)', 'password', 'Paste publishable key'],
      ['SUPABASE_BUCKET', 'Private bucket name', 'text', 'autopilot'],
    ],
  },
  {
    title: 'YouTube / Google OAuth',
    description: 'Google Cloud Console → APIs & Services → Credentials se OAuth Client ID/Secret lein. Redirect origin aur auto-publish bhi yahan set karein.',
    fields: [
      ['YOUTUBE_CLIENT_ID', 'YouTube Client ID', 'text', 'Paste Google OAuth client ID'],
      ['YOUTUBE_CLIENT_SECRET', 'YouTube Client Secret', 'password', 'Paste Google OAuth client secret'],
      ['YT_REDIRECT_ORIGIN', 'OAuth redirect origin', 'text', 'https://ai-daily-marketing-autopilot.vercel.app'],
      ['YOUTUBE_AUTO_PUBLISH', 'Auto-publish (true/false)', 'text', 'true or false'],
    ],
  },
  {
    title: 'Machiavelli-in',
    description: 'Machiavelli-in dashboard/feed se Products API URL, optional API key aur webhook secret paste karein.',
    fields: [
      ['MACHIAVELLI_API_URL', 'Products API URL', 'text', 'https://machiavelli-in.vercel.app/api/products'],
      ['MACHIAVELLI_API_KEY', 'API key (optional)', 'password', 'Paste Machiavelli API key'],
      ['MACHIAVELLI_WEBHOOK_SECRET', 'Webhook secret', 'password', 'Paste shared webhook secret'],
    ],
  },
] as const;

export default function RuntimeConnections() {
  const [values, setValues] = useState<Record<string, string>>({ ...EMPTY_VALUES });
  const [bulk, setBulk] = useState('');
  const [status, setStatus] = useState<ConfigStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = async () => {
    const result = (await api('/api/runtime-config', 'GET')) as unknown as ConfigStatus & { ok: boolean; message?: string };
    if (result.ok) setStatus(result);
    else setError(result.message ?? 'Could not load connection status.');
  };

  useEffect(() => {
    void loadStatus();
    const ytResult = new URLSearchParams(window.location.search).get('yt');
    if (ytResult === 'connected') setMessage('YouTube channel connected successfully.');
    if (ytResult === 'error') setError('YouTube connection failed. Check the OAuth settings and try again.');
    if (ytResult) window.history.replaceState({}, '', window.location.pathname);
  }, []);

  const request = async (body: Record<string, unknown>, mode: 'save' | 'test' | 'bucket') => {
    setBusy(mode);
    setMessage(null);
    setError(null);
    try {
      const result = (await api('/api/runtime-config', 'POST', body)) as { ok: boolean; message?: string };
      if (!result.ok) {
        setError(result.message ?? 'Request failed.');
        return false;
      }
      setMessage(result.message ?? 'Done.');
      await loadStatus();
      if (mode === 'save') {
        setValues({ ...EMPTY_VALUES });
        setBulk('');
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const payload = (createBucket = false) => {
    const entered = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim() !== ''));
    return { values: entered, bulk: bulk.trim() ? bulk : undefined, createBucket };
  };

  const connectYoutube = async () => {
    setBusy('youtube');
    setError(null);
    setMessage(null);
    try {
      const result = (await api('/api/publish/youtube', 'POST', { action: 'connect' })) as { ok: boolean; message?: string; url?: string };
      if (result.ok && result.url) {
        window.location.href = result.url;
        return;
      }
      setError(result.message ?? 'Could not start YouTube connection.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const hasInput = Object.values(values).some((value) => value.trim() !== '') || bulk.trim() !== '';
  const fieldState = (key: string) => status?.fields?.[key];

  return (
    <Card
      title="🔐 Connections — paste yahan se"
      subtitle="Supabase, YouTube/Google, Machiavelli-in aur provider keys. Values server-side store hoti hain; browser response mein wapas nahi dikhti."
      actions={<StatusPill kind={status?.registry?.shared ? 'ok' : 'warn'}>{status?.registry?.shared ? 'registry configured' : 'registry check required'}</StatusPill>}
    >
      <div className="mb-4 rounded-xl border border-sky2/20 bg-sky2/[0.05] p-3 text-xs leading-relaxed text-gray-300">
        <strong>Pehle sirf yeh 2 fields:</strong> Supabase URL + Service role/secret key → <strong>Save all connections</strong>. Bucket khali chhodne par existing <code>autopilot</code> use hoga. Phir YouTube aur Machiavelli-in values paste karein. Pehli baar same Supabase project use karke secure owner session banega. Blank fields existing values nahi badalte; <code>KEY=value</code> lines ya JSON bhi paste kar sakte hain. Bucket create karte waqt <strong>private</strong> rahega.
      </div>
      {status?.registry && !status.registry.shared && (
        <div className="mb-4 rounded-xl border border-amberx/30 bg-amberx/[0.06] p-3 text-xs text-amberx">
          Shared secret registry abhi connected nahi dikh rahi. Save fail closed karega; values sirf is instance par local nahi rakhe jayenge.
        </div>
      )}
      {message && <div className="mb-4 rounded-xl border border-mint/30 bg-mint/[0.06] p-3 text-sm text-mint">{message}</div>}
      {error && <div className="mb-4 rounded-xl border border-rose/30 bg-rose/[0.06] p-3 text-sm text-rose">{error}</div>}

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
                      autoComplete="off"
                      placeholder={placeholder}
                      value={values[key] ?? ''}
                      onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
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
          placeholder={'GEMINI_API_KEY=...\nGROQ_API_KEY=...\nELEVENLABS_API_KEY=...'}
          value={bulk}
          onChange={(event) => setBulk(event.target.value)}
        />
      </Field>

      <div className="mt-5 flex flex-wrap gap-2">
        <button className="btn-primary btn-sm" disabled={busy !== null || !hasInput} onClick={() => void request(payload(), 'save')}>
          {busy === 'save' ? 'Saving…' : '💾 Save all connections'}
        </button>
        <button className="btn-ghost btn-sm" disabled={busy !== null || !hasInput} onClick={() => void request({ ...payload(), action: 'test-supabase' }, 'test')}>
          {busy === 'test' ? 'Testing…' : 'Test Supabase (read-only)'}
        </button>
        <button className="btn-ghost btn-sm" disabled={busy !== null || !hasInput} onClick={() => void request(payload(true), 'bucket')}>
          {busy === 'bucket' ? 'Ensuring…' : 'Save + ensure private bucket'}
        </button>
        <button className="btn-primary btn-sm" disabled={busy !== null} onClick={() => void connectYoutube()}>
          {busy === 'youtube' ? 'Opening Google…' : '▶ Connect YouTube channel'}
        </button>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-gray-500">
        Saved keys ko dobara GET response mein nahi dikhaya jayega. Naya value paste karke save karein; environment variables ab bhi fallback hain.
      </p>
    </Card>
  );
}
