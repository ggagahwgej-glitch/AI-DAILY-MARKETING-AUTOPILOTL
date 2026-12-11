import { refreshProviderStatus, setProviderEnabled, setProviderOrder } from '@/lib/providers/manager';
import { setSecret, maskKey, resolveSecret } from '@/lib/store';
import { PROVIDERS } from '@/lib/providers/registry';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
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
      // Lightweight reachability check per category (never spends credits on generation)
      try {
        if (info.category === 'text' && info.id === 'gemini-text') {
          const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`, { signal: AbortSignal.timeout(10000) });
          return res.ok
            ? ok({ message: `${info.name}: key accepted (model list reachable).`, status: 'ready' })
            : ok({ message: `${info.name}: key rejected or quota error (HTTP ${res.status}).`, status: 'error' });
        }
        return ok({
          message: `${info.name}: key is configured (${maskKey(key)}). Generation will be verified on first real use — we do not fake test results.`,
          status: 'unknown',
        });
      } catch (err) {
        return ok({ message: `${info.name}: unreachable — ${err instanceof Error ? err.message : String(err)}`, status: 'error' });
      }
    }
    default:
      return fail('Unknown action');
  }
}
