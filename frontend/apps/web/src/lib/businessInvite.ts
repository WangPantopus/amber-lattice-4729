// "Invite them" (founder, December 8): a customer sends a business that isn't on Pantopus a link from their own phone.
// Pantopus sends nothing and stores nothing: the name rides after the link's #, which browsers never send to a server,
// and the page it opens (/list-your-business) fills it in. The iPhone and Android apps make the same link and words.

import { toast } from '@/components/ui/toast-store';

const PATH = '/list-your-business';
const MAX_NAME = 100;

export function businessInviteLink(name: string): string {
  const clean = name.trim().slice(0, MAX_NAME);
  return `${window.location.origin}${PATH}${clean ? `#name=${encodeURIComponent(clean)}` : ''}`;
}

/** The name a link carries, or ''. */
export function nameInBusinessInvite(hash: string): string {
  const name = new URLSearchParams(hash.replace(/^#/, '').replace(/\+/g, '%2B')).get('name') || '';
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

/** Opens the device's share sheet with the invitation, or copies it where there is none. */
export async function shareBusinessInvite(name: string): Promise<void> {
  const url = businessInviteLink(name);
  const text = 'You should be on Pantopus. Make your free business page here:';
  if (navigator.share) {
    try {
      await navigator.share({ text, url });
      return;
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast.success('Invitation copied. Paste it in a text to them.');
  } catch {
    toast.error('Your browser wouldn\'t copy the invitation. Try another browser.');
  }
}
