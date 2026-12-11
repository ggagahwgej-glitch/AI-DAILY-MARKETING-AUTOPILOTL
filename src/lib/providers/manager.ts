import type { ProviderCategory, ProviderInfo, ProviderRuntimeState, AppSettings } from '../types';
import { PROVIDERS } from './registry';
import { maskKey, readDB, recordUsage, resolveSecret, updateDB, updateDBTelemetry } from '../store';

// ─────────────────────────────────────────────────────────────────────────────
// Provider Manager: priority-ordered fallback chains per category.
//   Provider A → B → C → always-available local/manual fallback.
// STRICT FREE MODE blocks every 'paid' provider at the chain level.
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
  // Fast path: read-only structural check — most calls (every page load, every
  // chain execution) change nothing, so no disk write happens.
  const snapshot = await readDB();
  const current = snapshot.providers;
  const missing = PROVIDERS.some((p) => !current[p.id]);
  const hasStaleIds = Object.keys(current).some((id) => !PROVIDERS.some((p) => p.id === id));
  let orderNeedsFix = false;
  for (const cat of ['text', 'image', 'video', 'voice'] as const) {
    const infos = PROVIDERS.filter((p) => p.category === cat);
    const orders = infos.map((p) => current[p.id]?.order ?? -1);
    if (new Set(orders).size !== orders.length || orders.some((o) => o < 0 || o >= infos.length)) {
      orderNeedsFix = true;
      break;
    }
  }
  if (!missing && !hasStaleIds && !orderNeedsFix) return current;

  return updateDB((db) => {
    for (const info of PROVIDERS) {
      if (!db.providers[info.id]) {
        db.providers[info.id] = defaultRuntime(info);
      }
    }
    // Drop stale states for providers that no longer exist in the registry
    // (paid providers were removed from this build).
    for (const id of Object.keys(db.providers)) {
      if (!PROVIDERS.some((p) => p.id === id)) delete db.providers[id];
    }
    // If orders collide or are stale after a registry upgrade, re-normalize
    // each category's order to the registry order.
    for (const cat of ['text', 'image', 'video', 'voice'] as const) {
      const infos = PROVIDERS.filter((p) => p.category === cat);
      const orders = infos.map((p) => db.providers[p.id]?.order ?? -1);
      const hasCollision = new Set(orders).size !== orders.length;
      const hasStale = orders.some((o) => o < 0 || o >= infos.length);
      if (hasCollision || hasStale) {
        infos.forEach((p, i) => {
          if (db.providers[p.id]) db.providers[p.id].order = i;
        });
      }
    }
    return db.providers;
  });
}

/** Refresh key-configured/status flags from env + secrets store. */
export async function refreshProviderStatus(): Promise<Record<string, ProviderRuntimeState>> {
  const states = await ensureProviderStates();
  let changed = false;
  for (const info of PROVIDERS) {
    let key: string | null = null;
    for (const envName of info.keyEnv) {
      key = await resolveSecret(envName);
      if (key) break;
    }
    const state = states[info.id];
    const keyNow = !!key;
    const masked = maskKey(key);
    // Preserve real attempt outcomes ('ready' / 'error') so the refresh doesn't
    // flip statuses back and forth (which forced a DB write on every call).
    const keepOutcome = state.status === 'ready' || state.status === 'error';
    const nextStatus: ProviderRuntimeState['status'] = !info.requiresKey
      ? 'ready'
      : !state.enabled
        ? 'disabled'
        : !keyNow
          ? 'needs-key'
          : keepOutcome
            ? state.status
            : 'unknown';
    if (state.keyConfigured !== keyNow || state.keyMasked !== masked || state.status !== nextStatus) {
      changed = true;
    }
    state.keyConfigured = keyNow;
    state.keyMasked = masked;
    state.status = nextStatus;
  }
  if (changed) {
    const now = new Date().toISOString();
    for (const info of PROVIDERS) states[info.id].lastChecked = now;
    await updateDB((db) => {
      db.providers = states;
      return undefined;
    });
  }
  return states;
}

/** STRICT FREE MODE: is this provider allowed under the current settings? */
export function isProviderAllowed(info: ProviderInfo, settings: Pick<AppSettings, 'strictFreeMode' | 'watermarkPolicy'>): boolean {
  if (settings.strictFreeMode && info.cost === 'paid') return false;
  return true;
}

export async function getChain(
  category: ProviderCategory,
): Promise<{ info: ProviderInfo; state: ProviderRuntimeState }[]> {
  const [states, db] = await Promise.all([refreshProviderStatus(), readDB()]);
  const settings = db.settings;
  const watermarkPref = settings.watermarkPolicy;
  return PROVIDERS.filter((p) => p.category === category)
    .filter((p) => isProviderAllowed(p, settings))
    .map((info) => ({ info, state: states[info.id] }))
    .filter((x) => x.state.enabled)
    .sort((a, b) => {
      // In 'avoid-watermarked' mode, watermark-free providers sort first within
      // the same cost class (user order is respected first for paid/free choice).
      if (watermarkPref === 'avoid-watermarked') {
        const aW = /no watermark/i.test(a.info.watermark) ? 0 : 1;
        const bW = /no watermark/i.test(b.info.watermark) ? 0 : 1;
        if (aW !== bW && a.info.cost === b.info.cost) return aW - bW;
      }
      return a.state.order - b.state.order;
    });
}

export interface ChainResult<T> {
  ok: boolean;
  provider: string | null;
  providerId: string | null;
  value: T | null;
  attempts: { provider: string; ok: boolean; message: string }[];
  manualFallback: { provider: string; website: string; message: string } | null;
  strictFreeMode: boolean;
}

export interface ProviderCall<T> {
  info: ProviderInfo;
  run: () => Promise<T>;
}

/**
 * Execute providers in priority order until one succeeds.
 * Honors STRICT FREE MODE (paid providers are excluded from the chain),
 * skips disabled/unconfigured providers without wasting retries, records
 * usage + errors, and surfaces the manual fallback when nothing succeeds.
 */
export async function executeWithFallback<T>(category: ProviderCategory, calls: ProviderCall<T>[]): Promise<ChainResult<T>> {
  const db = await readDB();
  const strictFreeMode = db.settings.strictFreeMode;
  const chain = await getChain(category);
  const attempts: ChainResult<T>['attempts'] = [];
  const callById = new Map(calls.map((c) => [c.info.id, c]));

  for (const { info, state } of chain) {
    const call = callById.get(info.id);
    if (!call) continue;
    if (info.manualOnly) {
      attempts.push({ provider: info.name, ok: false, message: 'Manual-only provider — use the upload path' });
      continue;
    }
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
      await updateDBTelemetry((db) => {
        const s = db.providers[info.id];
        if (s) {
          s.status = 'ready';
          s.lastError = null;
          s.lastChecked = new Date().toISOString();
        }
        return undefined;
      });
      await recordUsage(info.id);
      attempts.push({ provider: info.name, ok: true, message: 'Succeeded' });
      return { ok: true, provider: info.name, providerId: info.id, value, attempts, manualFallback: null, strictFreeMode };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      attempts.push({ provider: info.name, ok: false, message });
      await updateDBTelemetry((db) => {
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
  const manual = chain.find((c) => c.info.website && (c.info.requiresKey || c.info.manualOnly));
  return {
    ok: false,
    provider: null,
    providerId: null,
    value: null,
    attempts,
    manualFallback: manual
      ? {
          provider: manual.info.name,
          website: manual.info.website,
          message: `Open ${manual.info.name} and generate manually, then upload the result here.`,
        }
      : null,
    strictFreeMode,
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
