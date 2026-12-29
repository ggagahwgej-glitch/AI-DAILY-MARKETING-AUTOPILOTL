import RuntimeConnections from '@/components/runtimeConnections';

export const metadata = {
  title: 'Connections — Daily Pack',
  robots: { index: false, follow: false },
};

/**
 * Public shell only: RuntimeConnections calls an owner/session-protected API.
 * No configuration values or saved secret status are rendered by this page.
 */
export default function ConnectionsPage() {
  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
          Website <span className="gradient-text">Connections</span>
        </h1>
        <p className="muted mt-1">Supabase, YouTube/Google, Machiavelli-in aur provider values ek jagah paste karein.</p>
      </div>
      <RuntimeConnections />
    </div>
  );
}
