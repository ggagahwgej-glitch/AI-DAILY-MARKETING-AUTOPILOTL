import { redirect } from 'next/navigation';

/**
 * Root route opens Daily Pack directly. All other UI modules stay hidden and
 * return 404 via middleware while the automation engines run in the background.
 */
export default function HomePage() {
  redirect('/pack');
}
