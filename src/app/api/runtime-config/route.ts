import { NextRequest } from 'next/server';
import { fail, ok } from '@/lib/api';
import { checkConnectionAccess, createConnectionSessionCookie, hasConnectionAccess } from '@/lib/connectionAuth';
import { sharedSecretsStoreReachable } from '@/lib/secretStore';
import {
  ensureSupabaseBucket,
  getRuntimeConfigHealth,
  getRuntimeConfigStatus,
  parseBulkRuntimeValues,
  saveRuntimeValues,
  testSupabaseConnection,
  validateRuntimeValues,
  type RuntimeValues,
} from '@/lib/runtimeConfig';

export const dynamic = 'force-dynamic';

interface ConfigRequestBody {
  action?: 'save' | 'test-supabase' | 'ensure-bucket';
  values?: Record<string, unknown>;
  bulk?: string;
  clear?: string[];
  createBucket?: boolean;
}

async function readValues(body: ConfigRequestBody): Promise<RuntimeValues> {
  const values = validateRuntimeValues(body.values ?? {});
  if (body.bulk?.trim()) Object.assign(values, parseBulkRuntimeValues(body.bulk));
  return values;
}

/** GET returns configured/saved flags only; secret values never leave the server. */
export async function GET(req: NextRequest) {
  try {
    // Presence-only health is safe on the public shell and uses this existing
    // dynamic route, so it does not add another Hobby serverless function.
    if (new URL(req.url).searchParams.get('health') === '1') return ok(await getRuntimeConfigHealth());
    if (!(await hasConnectionAccess(req))) return fail('Owner access required.', 401);
    return ok(await getRuntimeConfigStatus());
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

/**
 * POST /api/runtime-config
 *   { values: { KEY: 'value' }, createBucket?: boolean }
 *   { bulk: 'KEY=value\nOTHER_KEY=value' }
 *   { action: 'test-supabase', values }       — read-only credential check
 *   { action: 'ensure-bucket', values }       — explicit private bucket ensure
 *
 * The route is protected by the same owner-only middleware as /settings.
 * Blank individual form fields are not sent as values, so they do not erase
 * existing configuration. Clearing requires an explicit `clear` key list.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as ConfigRequestBody;
    const action = body.action ?? 'save';
    const values = await readValues(body);
    if (!['save', 'test-supabase', 'ensure-bucket'].includes(action)) return fail('Unknown runtime-config action', 400);
    const clear = Array.isArray(body.clear) ? body.clear : [];
    const isEmptySave =
      action === 'save' &&
      body.createBucket !== true &&
      Object.keys(values).length === 0 &&
      clear.length === 0;
    // An empty save only re-reads flags for an existing owner. It must not
    // bootstrap a session or expose registry setup details to anonymous callers.
    if (isEmptySave && !(await hasConnectionAccess(req))) return fail('Owner access required.', 401);
    const access = await checkConnectionAccess(req, values, action === 'save');
    if (!access.allowed) return fail(access.error ?? 'Owner access required.', 401);
    // A stale browser-autofilled URL must never replace the existing Vercel
    // project; retain the registry/environment URL as the trust anchor.
    if (access.ignoreSuppliedUrl) delete values.SUPABASE_URL;

    if (action === 'test-supabase') {
      const result = await testSupabaseConnection(values);
      return ok({ ...result, message: 'Supabase connection accepted. No bucket or object was changed.' });
    }

    if (action === 'ensure-bucket') {
      const result = await ensureSupabaseBucket(values);
      return ok({
        ...result,
        message: result.warning ?? (result.created
          ? `Private bucket ${result.bucket} created.`
          : `Bucket ${result.bucket} is ready; visibility was not changed.`),
      });
    }

    if (isEmptySave) {
      // An empty save is useful after the owner session is established: report
      // the existing Vercel fallback accurately instead of pretending that a
      // new secret was written.
      return ok({
        ...(await getRuntimeConfigStatus()),
        message: 'Existing Vercel configuration is active; no values were changed.',
      });
    }
    // Do not create a bucket and then fail the registry save halfway through.
    if (body.createBucket === true && !(await sharedSecretsStoreReachable())) {
      return fail('Shared secret registry is not connected; no bucket was created and no values were saved.', 503);
    }
    // Validate/create before saving when the owner explicitly asked for a
    // bucket. This prevents a typo in a newly pasted Supabase key from being
    // persisted as though it were a working configuration.
    const bucketResult = body.createBucket === true ? await ensureSupabaseBucket(values) : null;
    await saveRuntimeValues(values, clear);
    const status = await getRuntimeConfigStatus();
    const response = ok({
      ...status,
      bucketResult,
      message: bucketResult
        ? `Connections saved. ${bucketResult.warning ?? (bucketResult.created ? 'Private bucket created.' : 'Bucket is ready; visibility was not changed.')}`
        : 'Connections saved securely on the server. Secrets will not be shown again.',
    });
    if (access.bootstrap) response.headers.append('Set-Cookie', await createConnectionSessionCookie());
    return response;
  } catch (err) {
    return fail((err as Error).message, 400);
  }
}
