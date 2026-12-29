/**
 * Supabase accepts legacy JWT service-role keys as Bearer tokens. New
 * publishable/secret keys (`sb_...`) are API keys and must be sent in the
 * `apikey` header instead; sending them as a Bearer JWT makes Supabase reject
 * the request before Storage/REST can authorize it.
 *
 * Keep this module dependency-free: secretStore.ts and storage.ts both import
 * it, and storage.ts already imports secretStore.ts.
 */
export function supabaseAuthHeaders(key: string): Record<string, string> {
  const value = key.trim();
  if (!value) return {};
  if (value.startsWith('sb_')) return { apikey: value };
  return { Authorization: `Bearer ${value}` };
}
