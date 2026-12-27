// Opening the page you're already on goes back to its top: its tab, its row in the menu, its link in a footer. Since
// Next 16 the router only refreshes the page then, and leaves it where it was scrolled, so the scrolling is done here,
// the one place that hears of every page change. Next runs this file in the browser before the page's own scripts.

// The address when the person pressed. At desktop width the Mailbox changes the address itself, then opens the letter
// beside its list, and that must not move the page.
let pressedOn = '';
window.addEventListener('click', () => { pressedOn = window.location.href; }, true);

export function onRouterTransitionStart(url: string, type: 'push' | 'replace' | 'traverse') {
  const { href, hash } = window.location;
  if (type !== 'push' || pressedOn !== href || new URL(url, href).href !== href) return;
  if (hash === '' || hash === '#top') window.scrollTo(0, 0);
}
