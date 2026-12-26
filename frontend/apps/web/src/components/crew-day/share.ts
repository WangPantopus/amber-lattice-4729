import { toast } from '@/components/ui/toast-store';

/** Only the public invitation is ever shared: never a private link, a price or an address. */
export async function shareInvitation(day: { title: string; date_text: string; window_text: string; share_url: string }): Promise<void> {
  const text = `${day.title}, ${day.date_text}, ${day.window_text}. See what's included and check a price for your home.`;
  if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title: day.title, text, url: day.share_url });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${day.share_url}`);
    toast.success('Invitation copied. Paste it in a message to a neighbor.');
  } catch {
    toast.info(day.share_url, 15_000);
  }
}
