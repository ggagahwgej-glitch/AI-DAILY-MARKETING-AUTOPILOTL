import RuntimeConnections from '@/components/runtimeConnections';
import { getRuntimeConfigHealth } from '@/lib/runtimeConfig';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Connections — Daily Pack',
  robots: { index: false, follow: false },
};

/**
 * Public shell only: RuntimeConnections calls an owner/session-protected API.
 * The server-rendered health block contains presence flags/counts only, never
 * configuration values or saved secret status.
 */
export default async function ConnectionsPage() {
  const health = await getRuntimeConfigHealth();
  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
          Website <span className="gradient-text">Connections</span>
        </h1>
        <p className="muted mt-1">Supabase, YouTube/Google, Machiavelli-in aur provider values ek jagah reuse karein.</p>
      </div>
      <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs text-gray-400">
        <strong className="text-gray-200">Existing Vercel environment:</strong>{' '}
        Supabase URL/key {health.environment.supabaseUrl && health.environment.supabaseKey ? 'present' : 'incomplete'} ·{' '}
        YouTube OAuth {health.environment.youtubeClientId && health.environment.youtubeClientSecret ? 'present' : 'incomplete'} ·{' '}
        Machiavelli URL {health.environment.machiavelliApiUrl ? 'present' : 'missing'} ·{' '}
        Provider keys {health.environment.providerKeysConfigured}/{health.environment.providerKeysRequired} ·{' '}
        Registry {health.registry.configured ? (health.registry.reachable ? 'reachable' : 'not reachable') : 'not configured'}
      </div>
      <RuntimeConnections />
    </div>
  );
}
