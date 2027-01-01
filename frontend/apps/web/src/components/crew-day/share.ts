import { toast } from '@/components/ui/toast-store';

type Invitation = { title: string; date_text: string; window_text: string; share_url: string };
const wordsFor = (day: Invitation) => `${day.title}, ${day.date_text}, ${day.window_text}. See what's included and check a price for your home.`;

/** Only the public invitation is ever shared: never a private link, a price or an address. */
export async function copyInvitation(day: Invitation): Promise<void> {
  try {
    await navigator.clipboard.writeText(`${wordsFor(day)} ${day.share_url}`);
    toast.success('Invitation copied. Paste it in a message to a neighbor.');
  } catch {
    toast.info(day.share_url, 15_000);
  }
}

/** Through the device's own share menu, or copied where there is none. False: the person closed the menu. */
export async function shareInvitation(day: Invitation): Promise<boolean> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: day.title, text: wordsFor(day), url: day.share_url });
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
    }
  }
  await copyInvitation(day);
  return true;
}
