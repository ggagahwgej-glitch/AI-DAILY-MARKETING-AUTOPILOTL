import { refreshProviderStatus, setProviderEnabled, setProviderOrder } from '@/lib/providers/manager';
import { setSecret, maskKey, resolveSecret } from '@/lib/store';
import { PROVIDERS } from '@/lib/providers/registry';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  // ?models=1 — list the Gemini model names this key can actually use (discovery
  // when Google retires model names). Counts against nothing; models.list only.
  if (new URL(req.url).searchParams.get('models') === '1') {
    const key = await resolveSecret('GEMINI_API_KEY');
    if (!key) return ok({ models: [], note: 'no Gemini key configured' });
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=200`, { cache: 'no-store' });
      const j = (await res.json().catch(() => ({}))) as { models?: { name?: string; supportedGenerationMethods?: string[] }[] };
      const names = (j.models ?? []).map((m) => ({
        name: m.name ?? '',
        gen: (m.supportedGenerationMethods ?? []).join(','),
      }));
      return ok({ count: names.length, models: names.slice(0, 100) });
    } catch (err) {
      return ok({ models: [], error: (err as Error).message });
    }
  }

  const states = await refreshProviderStatus();
  return ok({
    providers: PROVIDERS.map((info) => ({ info, state: states[info.id] })),
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    action: 'set-key' | 'toggle' | 'order' | 'test';
    providerId: string;
    key?: string;
    value?: string | boolean;
    direction?: 'up' | 'down';
    envName?: string;
  };

  switch (body.action) {
    case 'set-key': {
      const info = PROVIDERS.find((p) => p.id === body.providerId);
      if (!info) return fail('Unknown provider');
      const envName = body.envName ?? info.keyEnv[0];
      if (!envName) return fail('This provider does not take an API key');
      await setSecret(envName, body.key ?? '');
      const masked = maskKey(body.key ?? '');
      await refreshProviderStatus();
      return ok({
        message: body.key ? `Key saved for ${info.name} (stored server-side, shown masked as ${masked}).` : `Key removed for ${info.name}.`,
        masked,
      });
    }
    case 'toggle': {
      await setProviderEnabled(body.providerId, Boolean(body.value));
      await refreshProviderStatus();
      return ok({ message: 'Provider updated.' });
    }
    case 'order': {
      await setProviderOrder(body.providerId, body.direction ?? 'down');
      return ok({ message: 'Fallback order updated.' });
    }
    case 'test': {
      const info = PROVIDERS.find((p) => p.id === body.providerId);
      if (!info) return fail('Unknown provider');
      if (!info.requiresKey) {
        return ok({ message: `${info.name} is the built-in fallback engine — always available.`, status: 'ready' });
      }
      let key: string | null = null;
      for (const env of info.keyEnv) {
        key = await resolveSecret(env);
        if (key) break;
      }
      if (!key) return ok({ message: `${info.name}: no API key configured. ${info.accessNotes}`, status: 'needs-key' });
      // Lightweight reachability check per provider — NEVER spends credits on generation
      try {
        const quick = async (url: string, init?: RequestInit) =>
          fetch(url, { ...(init ?? {}), signal: AbortSignal.timeout(12000) });
        const verdict = (res: Response) =>
          res.ok
            ? ok({ message: `${info.name}: key accepted (account endpoint reachable).`, status: 'ready' })
            : ok({ message: `${info.name}: key rejected or quota error (HTTP ${res.status}).`, status: 'error' });

        switch (info.id) {
          case 'gemini-text': {
            const res = await quick(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`);
            return verdict(res);
          }
          case 'groq-text': {
            const res = await quick('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${key}` } });
            return verdict(res);
          }
          case 'cerebras-text': {
            const res = await quick('https://api.cerebras.ai/v1/models', { headers: { Authorization: `Bearer ${key}` } });
            return verdict(res);
          }
          case 'openrouter-text': {
            const res = await quick('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` } });
            return verdict(res);
          }
          case 'hf-text': {
            const res = await quick('https://huggingface.co/api/whoami-v2', { headers: { Authorization: `Bearer ${key}` } });
            return verdict(res);
          }
          default: {
            // TTSMaker / HF image / other free-tier APIs:
            // no credit-free account probe is documented — report the configured key
            // honestly without pretending a test ran.
            return ok({
              message: `${info.name}: key is configured (${maskKey(key)}). No credit-free test endpoint exists for this API — generation will be verified on first real use (we do not fake test results).`,
              status: 'unknown',
            });
          }
        }
      } catch (err) {
        return ok({ message: `${info.name}: unreachable — ${err instanceof Error ? err.message : String(err)}`, status: 'error' });
      }
    }
    default:
      return fail('Unknown action');
  }
}
