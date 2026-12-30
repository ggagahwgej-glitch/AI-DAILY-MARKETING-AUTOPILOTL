import { redirect } from 'next/navigation';

/**
 * Root route opens Daily Pack directly. Every other module (Settings, Voice,
 * Video, Publishing, Scanner, Website, Analytics, Providers) is reachable from
 * the sidebar / ☰ menu — nothing is hidden anymore.
 */
export default function HomePage() {
  redirect('/pack');
}
