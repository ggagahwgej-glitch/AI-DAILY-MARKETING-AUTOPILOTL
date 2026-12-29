/**
 * Header construction for Supabase Storage requests.
 *
 * The current official supabase-js Storage client sends both `apikey` and
 * `Authorization: Bearer <key>`, including for new `sb_secret_...` keys. Only
 * Edge Functions omit the Bearer fallback for new API keys; these helpers are
 * used exclusively for Storage, registry, and owner-credential checks.
 *
 * Keep this module dependency-free: secretStore.ts and storage.ts both import
 * it, and storage.ts already imports secretStore.ts.
 */
export function supabaseAuthHeaders(key: string): Record<string, string> {
  const value = key.trim();
  if (!value) return {};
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
