import type { ProviderCategory, ProviderInfo, ProviderRuntimeState } from '../types';
import { PROVIDERS } from './registry';
import { maskKey, resolveSecret, updateDB } from '../store';

// ─────────────────────────────────────────────────────────────────────────────
// Provider Manager: priority-ordered fallback chains per category.
//   Provider A → B → C → always-available local/manual fallback.
// Secrets are resolved server-side only; only masked versions leave the server.
// ─────────────────────────────────────────────────────────────────────────────

export function defaultRuntime(info: ProviderInfo): ProviderRuntimeState {
  return {
    enabled: true,
    order: PROVIDERS.filter((p) => p.category === info.category).indexOf(info),
    status: info.requiresKey ? 'needs-key' : 'ready',
    lastError: null,
    lastChecked: null,
    credits: null,
    keyConfigured: false,
    keyMasked: null,
  };
}

export async function ensureProviderStates(): Promise<Record<string, ProviderRuntimeState>> {
  return updateDB((db) => {
    for (const info of PROVIDERS) {
      if (!db.providers[info.id]) db.providers[info.id] = defaultRuntime(info);
    }
    return db.providers;
  });
}

/** Refresh key-configured/status flags from env + secrets store. */
export async function refreshProviderStatus(): Promise<Record<string, ProviderRuntimeState>> {
  const states = await ensureProviderStates();
  for (const info of PROVIDERS) {
    let key: string | null = null;
    for (const envName of info.keyEnv) {
      key = await resolveSecret(envName);
      if (key) break;
    }
    const state = states[info.id];
    state.keyConfigured = !!key;
    state.keyMasked = maskKey(key);
    if (!info.requiresKey) state.status = 'ready';
    else if (!state.enabled) state.status = 'disabled';
    else state.status = key ? 'unknown' : 'needs-key';
    state.lastChecked = new Date().toISOString();
  }
  await updateDB((db) => {
    db.providers = states;
    return undefined;
  });
  return states;
}

export async function getChain(category: ProviderCategory): Promise<{ info: ProviderInfo; state: ProviderRuntimeState }[]> {
  const states = await refreshProviderStatus();
  return PROVIDERS.filter((p) => p.category === category)
    .map((info) => ({ info, state: states[info.id] }))
    .filter((x) => x.state.enabled)
    .sort((a, b) => a.state.order - b.state.order);
}

export interface ChainResult<T> {
  ok: boolean;
  provider: string | null;
  value: T | null;
  attempts: { provider: string; ok: boolean; message: string }[];
  manualFallback: { provider: string; website: string; message: string } | null;
}

export interface ProviderCall<T> {
  info: ProviderInfo;
  run: () => Promise<T>;
}

/**
 * Execute providers in priority order until one succeeds.
 * The final entry of each chain should be the always-available local/manual
 * engine, so `ok` is achievable offline whenever possible.
 */
export async function executeWithFallback<T>(category: ProviderCategory, calls: ProviderCall<T>[]): Promise<ChainResult<T>> {
  const chain = await getChain(category);
  const attempts: ChainResult<T>['attempts'] = [];
  const callById = new Map(calls.map((c) => [c.info.id, c]));

  for (const { info, state } of chain) {
    const call = callById.get(info.id);
    if (!call) continue;
    if (info.requiresKey && !state.keyConfigured) {
      attempts.push({ provider: info.name, ok: false, message: 'Skipped — API key not configured' });
      continue;
    }
    if (state.status === 'disabled') {
      attempts.push({ provider: info.name, ok: false, message: 'Skipped — disabled in provider settings' });
      continue;
    }
    try {
      const value = await call.run();
      await updateDB((db) => {
        const s = db.providers[info.id];
        if (s) {
          s.status = 'ready';
          s.lastError = null;
          s.lastChecked = new Date().toISOString();
        }
        return undefined;
      });
      attempts.push({ provider: info.name, ok: true, message: 'Succeeded' });
      return { ok: true, provider: info.name, value, attempts, manualFallback: null };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      attempts.push({ provider: info.name, ok: false, message });
      await updateDB((db) => {
        const s = db.providers[info.id];
        if (s) {
          s.status = 'error';
          s.lastError = message;
          s.lastChecked = new Date().toISOString();
        }
        return undefined;
      });
    }
  }

  // Nothing succeeded — surface the first provider with a website for manual upload
  const manual = chain.find((c) => c.info.website && c.info.requiresKey);
  return {
    ok: false,
    provider: null,
    value: null,
    attempts,
    manualFallback: manual
      ? {
          provider: manual.info.name,
          website: manual.info.website,
          message: `Open ${manual.info.name} and generate manually, then upload the result here.`,
        }
      : null,
  };
}

export async function setProviderOrder(id: string, direction: 'up' | 'down'): Promise<void> {
  await updateDB((db) => {
    const info = PROVIDERS.find((p) => p.id === id);
    if (!info || !db.providers[id]) return undefined;
    const siblings = PROVIDERS.filter((p) => p.category === info.category)
      .map((p) => ({ id: p.id, order: db.providers[p.id]?.order ?? 0 }))
      .sort((a, b) => a.order - b.order);
    const idx = siblings.findIndex((s) => s.id === id);
    const swapWith = direction === 'up' ? idx - 1 : idx + 1;
    if (swapWith < 0 || swapWith >= siblings.length) return undefined;
    const a = siblings[idx];
    const b = siblings[swapWith];
    const tmp = db.providers[a.id].order;
    db.providers[a.id].order = db.providers[b.id].order;
    db.providers[b.id].order = tmp;
    return undefined;
  });
}

export async function setProviderEnabled(id: string, enabled: boolean): Promise<void> {
  await updateDB((db) => {
    if (db.providers[id]) db.providers[id].enabled = enabled;
    return undefined;
  });
}
