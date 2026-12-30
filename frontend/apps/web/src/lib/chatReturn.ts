import { navigateChatPath } from '@/hooks/useChatOfflineShell';

// The page a chat was opened from by a tap, for as long as this tab lives: it is then the page behind the chat.
const OPENED_FROM = 'pantopus.chat.openedFrom';

function remember(page: string | null) {
  try {
    if (page) sessionStorage.setItem(OPENED_FROM, page);
    else sessionStorage.removeItem(OPENED_FROM);
  } catch { /* Back then opens the page anew */ }
}

function openedFrom(): string | null {
  try { return sessionStorage.getItem(OPENED_FROM); } catch { return null; }
}

/**
 * A chat's address with the page it is opened from (`?returnTo=`): Back in the chat comes back here, not to Messages. For a
 * tap, in the browser: the page is read as it stands then. A chat opened from Messages keeps going back there. `page`: this
 * page's address without what isn't to stand in the chat's.
 */
export function chatFromHere(href: string, page?: string): string {
  if (typeof window === 'undefined') return href;
  const here = page ?? `${window.location.pathname}${window.location.search}`;
  if (here.startsWith('/app/chat')) return href;
  remember(here);
  return `${href}${href.includes('?') ? '&' : '?'}returnTo=${encodeURIComponent(here)}`;
}

/**
 * Back in a chat. Opened by a tap on that page, it steps back to it as it was, so that page's own Back goes on from there;
 * otherwise (a link, a page that only names itself) it opens the page.
 */
export function leaveChat(returnTo: string, router: { push: (href: string) => void; back: () => void }): void {
  const from = openedFrom();
  remember(null);
  if (from === returnTo && window.history.length > 1) router.back();
  else navigateChatPath(returnTo, router.push);
}
