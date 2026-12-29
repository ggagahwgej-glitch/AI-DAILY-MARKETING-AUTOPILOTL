import { PROVIDERS } from './providers/registry';
import {
  getSecrets,
  hasSharedSecretsStore,
  setSecrets,
  sharedSecretsStoreHealth,
} from './secretStore';
import { getStorageConfig, normaliseBucketName } from './storage';
import type { SupabaseStorageConfig } from './storage';
import { supabaseAuthHeaders } from './supabaseAuth';

const CORE_RUNTIME_KEYS = [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_BUCKET',
  'YOUTUBE_CLIENT_ID',
  'YOUTUBE_CLIENT_SECRET',
  'YT_CLIENT_ID',
  'YT_CLIENT_SECRET',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'CLIENT_ID',
  'CLIENT_SECRET',
  'YT_REDIRECT_ORIGIN',
  'YOUTUBE_AUTO_PUBLISH',
  'MACHIAVELLI_API_URL',
  'MACHIAVELLI_API_KEY',
  'MACHIAVELLI_WEBHOOK_SECRET',
  'IG_TOKENS_KEY',
  'IG_APP_ID',
  'IG_APP_SECRET',
  'CRON_SECRET',
  'AUTOMATION_SECRET',
] as const;

const OPTIONAL_RUNTIME_KEYS = [
  'GOOGLE_API_KEY',
  'ELEVENLABS_VOICE_ID',
  'ELEVENLABS_MODEL',
  'SPEECHIFY_VOICE_ID',
  'SPEECHIFY_MODEL',
  'MIA_MODEL_DIR',
] as const;

const ALLOWED_RUNTIME_KEYS = new Set<string>([
  ...CORE_RUNTIME_KEYS,
  ...OPTIONAL_RUNTIME_KEYS,
  ...PROVIDERS.flatMap((provider) => provider.keyEnv),
]);

export const RUNTIME_FIELD_KEYS = CORE_RUNTIME_KEYS.filter(
  (key): key is (typeof CORE_RUNTIME_KEYS)[number] => !['YT_CLIENT_ID', 'YT_CLIENT_SECRET', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'].includes(key),
);

/** UI field -> every environment/store alias that can satisfy it. */
const RUNTIME_FIELD_ALIASES: Record<string, string[]> = {
  SUPABASE_SERVICE_ROLE_KEY: ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY'],
  SUPABASE_SECRET_KEY: ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY'],
  YOUTUBE_CLIENT_ID: ['YOUTUBE_CLIENT_ID', 'YT_CLIENT_ID', 'GOOGLE_CLIENT_ID', 'CLIENT_ID'],
  YOUTUBE_CLIENT_SECRET: ['YOUTUBE_CLIENT_SECRET', 'YT_CLIENT_SECRET', 'GOOGLE_CLIENT_SECRET', 'CLIENT_SECRET'],
};

export type RuntimeValues = Record<string, string>;

function assertUrl(key: string, raw: string): string {
  const value = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${key} must be a valid absolute URL.`);
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) {
    throw new Error(`${key} must use HTTPS (localhost HTTP is allowed only for development).`);
  }
  if (parsed.username || parsed.password) throw new Error(`${key} must not contain embedded credentials.`);
  return key === 'SUPABASE_URL' || key === 'YT_REDIRECT_ORIGIN' ? value.replace(/\/+$/, '') : value;
}

/** Validate and normalise a server-side runtime value without logging it. */
export function validateRuntimeValues(input: Record<string, unknown>): RuntimeValues {
  const entries = Object.entries(input);
  if (entries.length > 100) throw new Error('Too many runtime values in one request (maximum 100).');
  const out: RuntimeValues = {};
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim().toUpperCase();
    if (!ALLOWED_RUNTIME_KEYS.has(key)) throw new Error(`Runtime key is not allowed: ${key || '(empty)'}`);
    if (typeof rawValue !== 'string' && typeof rawValue !== 'number' && typeof rawValue !== 'boolean') {
      throw new Error(`${key} must be a string value.`);
    }
    const value = String(rawValue).trim();
    if (value.length > 16_384) throw new Error(`${key} is too long.`);
    // Empty values are meaningful in bulk paste: they explicitly remove a key.
    if (value === '') {
      out[key] = '';
      continue;
    }
    if (key === 'SUPABASE_BUCKET') out[key] = normaliseBucketName(value);
    else if (key === 'SUPABASE_URL' || key === 'MACHIAVELLI_API_URL' || key === 'YT_REDIRECT_ORIGIN') out[key] = assertUrl(key, value);
    else if (key === 'YOUTUBE_AUTO_PUBLISH') {
      const normalized = value.toLowerCase();
      if (!['true', 'false', '1', '0', 'yes', 'no', 'on', 'off'].includes(normalized)) {
        throw new Error('YOUTUBE_AUTO_PUBLISH must be true or false.');
      }
      out[key] = ['true', '1', 'yes', 'on'].includes(normalized) ? 'true' : 'false';
    } else out[key] = value;
  }
  return out;
}

/** Parse a pasted .env-style block or a JSON object. */
export function parseBulkRuntimeValues(text: string): RuntimeValues {
  const trimmed = text.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Bulk paste is not valid JSON.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Bulk JSON must be an object of KEY=value pairs.');
    return validateRuntimeValues(parsed as Record<string, unknown>);
  }
  const values: Record<string, string> = {};
  const errors: string[] = [];
  for (const [index, line] of trimmed.split(/\r?\n/).entries()) {
    const raw = line.trim();
    if (!raw || raw.startsWith('#')) continue;
    const cleaned = raw.replace(/^export\s+/, '');
    const match = cleaned.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|:)\s*(.*)$/);
    if (!match) {
      errors.push(`line ${index + 1}`);
      continue;
    }
    const key = match[1].toUpperCase();
    const value = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    values[key] = value;
  }
  if (errors.length) throw new Error(`Could not read bulk paste at line(s): ${errors.join(', ')}. Use KEY=value lines.`);
  return validateRuntimeValues(values);
}

/** Client-safe status: configured flags only, never secret values. */
export async function getRuntimeConfigStatus(): Promise<Record<string, unknown>> {
  const stored = await getSecrets();
  const fields: Record<string, { saved: boolean; configured: boolean }> = {};
  for (const key of RUNTIME_FIELD_KEYS) {
    const aliases = RUNTIME_FIELD_ALIASES[key] ?? [key];
    const saved = aliases.some((alias) => Boolean(stored[alias]?.trim()));
    fields[key] = {
      saved,
      configured: saved || aliases.some((alias) => Boolean(process.env[alias]?.trim())),
    };
  }
  return {
    fields,
    registry: {
      shared: hasSharedSecretsStore(),
      durable: hasSharedSecretsStore(),
    },
    bucket: stored.SUPABASE_BUCKET || process.env.SUPABASE_BUCKET || 'autopilot',
  };
}

export type RuntimeConfigHealth = {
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

let healthCache: { at: number; value: RuntimeConfigHealth } | null = null;

/**
 * Public, client-safe setup health. Only presence booleans, counts, and
 * non-sensitive HTTP/network status are returned; credentials, project URLs,
 * and upstream response bodies never leave the server.
 */
export async function getRuntimeConfigHealth(): Promise<RuntimeConfigHealth> {
  if (healthCache && Date.now() - healthCache.at < 15_000) return healthCache.value;
  const envHas = (keys: string[]) => keys.some((key) => Boolean(process.env[key]?.trim()));
  const requiredProviders = PROVIDERS.filter((provider) => provider.requiresKey);
  const registryConfigured = hasSharedSecretsStore();
  const registry = registryConfigured
    ? await sharedSecretsStoreHealth(5_000)
    : { reachable: false, status: null, error: 'not_configured' as const };
  const value: RuntimeConfigHealth = {
    environment: {
      supabaseUrl: envHas(['SUPABASE_URL']),
      supabaseKey: envHas(['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY']),
      youtubeClientId: envHas(['YOUTUBE_CLIENT_ID', 'YT_CLIENT_ID', 'GOOGLE_CLIENT_ID', 'CLIENT_ID']),
      youtubeClientSecret: envHas(['YOUTUBE_CLIENT_SECRET', 'YT_CLIENT_SECRET', 'GOOGLE_CLIENT_SECRET', 'CLIENT_SECRET']),
      machiavelliApiUrl: envHas(['MACHIAVELLI_API_URL']),
      machiavelliApiKey: envHas(['MACHIAVELLI_API_KEY']),
      machiavelliWebhookSecret: envHas(['MACHIAVELLI_WEBHOOK_SECRET']),
      providerKeysConfigured: requiredProviders.filter((provider) => (provider.keyEnv ?? []).some((key) => envHas([key]))).length,
      providerKeysRequired: requiredProviders.length,
    },
    registry: {
      configured: registryConfigured,
      ...registry,
    },
  };
  healthCache = { at: Date.now(), value };
  return value;
}

export async function saveRuntimeValues(values: RuntimeValues, clear: string[] = []): Promise<void> {
  if (!hasSharedSecretsStore()) {
    throw new Error('The shared Supabase secret registry is not connected. Configure its bootstrap credentials first; values were not saved.');
  }
  const allowedClear = clear.map((key) => key.trim().toUpperCase());
  if (allowedClear.some((key) => !ALLOWED_RUNTIME_KEYS.has(key))) throw new Error('Clear list contains a runtime key that is not allowed.');
  const updates: RuntimeValues = validateRuntimeValues(values);
  if (Object.keys(updates).length === 0 && allowedClear.length === 0) return;
  for (const key of allowedClear) updates[key] = '';
  await setSecrets(updates);
}

/** Validate credentials and optionally create a private bucket. No public visibility change. */
export async function ensureSupabaseBucket(overrides: RuntimeValues = {}): Promise<{ created: boolean; bucket: string; public: boolean; warning?: string }> {
  const config: SupabaseStorageConfig = (await getStorageConfig(overrides))!;
  if (!config) throw new Error('Save Supabase URL and service-role/secret key first.');
  const bucketUrl = `${config.url}/storage/v1/bucket/${encodeURIComponent(config.bucket)}`;
  const headers = { ...supabaseAuthHeaders(config.key), 'Content-Type': 'application/json' };
  const existing = await fetch(bucketUrl, { headers, cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  if (existing.status === 404) {
    const created = await fetch(`${config.url}/storage/v1/bucket`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: config.bucket, name: config.bucket, public: false }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!created.ok && created.status !== 409) throw new Error(`Could not create private bucket (HTTP ${created.status}).`);
    if (created.status === 409) {
      const check = await fetch(bucketUrl, { headers, cache: 'no-store', signal: AbortSignal.timeout(30_000) });
      if (check.ok) {
        const current = (await check.json()) as { public?: boolean };
        const isPublic = current.public === true;
        return { created: false, bucket: config.bucket, public: isPublic, warning: isPublic ? 'Bucket already exists and is public; visibility was not changed.' : 'Bucket already exists and is private.' };
      }
      return { created: false, bucket: config.bucket, public: false, warning: 'Bucket already exists; visibility could not be verified and was not changed.' };
    }
    return { created: true, bucket: config.bucket, public: false };
  }
  if (!existing.ok) throw new Error(`Could not validate Supabase bucket (HTTP ${existing.status}). Check the URL and service-role/secret key.`);
  const body = (await existing.json()) as { public?: boolean };
  const isPublic = body.public === true;
  return {
    created: false,
    bucket: config.bucket,
    public: isPublic,
    warning: isPublic ? 'This bucket is already public; its visibility was not changed.' : undefined,
  };
}

/** Read-only credential check; no bucket or object is created. */
export async function testSupabaseConnection(overrides: RuntimeValues = {}): Promise<{ ok: boolean; bucket: string }> {
  const config = await getStorageConfig(overrides);
  if (!config) throw new Error('Save Supabase URL and service-role/secret key first.');
  const res = await fetch(`${config.url}/storage/v1/bucket`, {
    headers: supabaseAuthHeaders(config.key),
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Supabase rejected the connection (HTTP ${res.status}).`);
  return { ok: true, bucket: config.bucket };
}
