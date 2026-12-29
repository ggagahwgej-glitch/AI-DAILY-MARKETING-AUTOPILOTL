/**
 * Header construction for Supabase Storage requests.
 *
 * New publishable/secret API keys are opaque values, not JWTs. Send them only
 * in `apikey`; sending them as a Bearer token makes Supabase reject the request
 * with `Invalid Compact JWS`. Legacy JWT keys use both `apikey` and Bearer, as
 * the official Supabase client does.
 *
 * Keep this module dependency-free: secretStore.ts and storage.ts both import
 * it, and storage.ts already imports secretStore.ts.
 */
export function supabaseAuthHeaders(key: string): Record<string, string> {
  const value = key.trim();
  if (!value) return {};
  if (value.startsWith('sb_secret_') || value.startsWith('sb_publishable_')) return { apikey: value };
  return { apikey: value, Authorization: `Bearer ${value}` };
}

/** Non-sensitive key-format metadata for connection diagnostics. */
export function supabaseKeyFormat(key: string): 'new_secret' | 'new_publishable' | 'legacy_jwt' | 'other' {
  const value = key.trim();
  if (value.startsWith('sb_secret_')) return 'new_secret';
  if (value.startsWith('sb_publishable_')) return 'new_publishable';
  if (value.startsWith('eyJ')) return 'legacy_jwt';
  return 'other';
}
