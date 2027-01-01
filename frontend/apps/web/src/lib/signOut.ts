import * as api from '@pantopus/api';
import { clearAuthToken } from '@pantopus/api';
import { clearPendingPlaces } from '@/components/place/pendingPlace';
import { clearCardAnswers, clearCardDraft } from '@/components/mailbox/cards/cardDraft';
import { clearDealDrafts } from '@/components/deals/drafts';
import { clearSupportTrainWizardDraft } from '@/components/support-trains/wizardDraft';
import { waitingChatSends } from '@/components/chat/chatOutbox';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { hardNavigate } from '@/lib/session-refresh';

/** Logs this browser out (Settings → Sign out, and Sign out on your profile), then opens the sign-in page. */
export async function signOut(): Promise<void> {
  // Signing out clears this browser's chats, messages still waiting to go out included.
  const waiting = waitingChatSends();
  if (waiting && !await confirmStore.open({
    title: waiting === 1 ? 'A message hasn\u2019t been sent' : `${waiting} messages haven\u2019t been sent`,
    description: 'Signing out now deletes what is still waiting to go out.',
    confirmLabel: 'Sign out anyway',
    cancelLabel: 'Stay signed in',
    variant: 'destructive',
  })) return;
  try {
    await api.auth.logout();
  } catch (err) {
    // Logout's Clear-Site-Data or a concurrent revocation can change the
    // session marker before its response arrives. Finish navigation if the
    // server already cleared the session cookie; preserve a newer sign-in.
    if ((err as { code?: string } | null)?.code === 'AUTH_SESSION_CHANGED') {
      const hasSessionCookie = document.cookie.split(';').some((cookie) => cookie.trim() === 'pantopus_session=1');
      if (!hasSessionCookie) {
        clearPendingPlaces();
        clearCardDraft();
        clearCardAnswers();
        clearDealDrafts();
        clearSupportTrainWizardDraft();
        clearAuthToken();
        hardNavigate('/login');
      }
      return;
    }
    toast.error('Could not confirm sign-out. Please try again.');
    return;
  }
  clearPendingPlaces();
  clearCardDraft();
  clearCardAnswers();
  clearDealDrafts();
  clearSupportTrainWizardDraft();
  clearAuthToken();
  hardNavigate('/login');
}
