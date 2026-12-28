import { GuestGate } from '@/components/GuestGate';
import NotificationsScreen from '@/features/account/NotificationsScreen';
import { useSession } from '@/session/SessionProvider';

// Reuse the existing notices inbox. No direct-chat service or permissions are introduced.
export default function Messages() {
  const { isGuest } = useSession();
  if (isGuest) return <GuestGate icon="mail" title="Your messages and notices" text="Sign in to read updates about your orders and account." />;
  return <NotificationsScreen title="Messages & Notices" />;
}
