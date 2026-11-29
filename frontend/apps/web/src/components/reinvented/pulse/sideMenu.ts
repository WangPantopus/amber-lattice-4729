// The app's side menu opened from the new Pulse's ☰ at a phone's width (the last walk: Escape did not close it, the focus
// stayed on ☰ and Tab went behind it). Today's shell draws the menu (`#mobile-navigation`, its "Close menu" backdrop) and is
// left as it is: from here, once it is there, its first item takes the focus, Tab stays inside it, Escape closes it by its
// own backdrop button, and the focus goes back to ☰ when it closes (by Escape, the backdrop or a link).

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export function openSideMenu(from: HTMLElement | null) {
  window.dispatchEvent(new Event('pantopus:open-menu'));
  let tries = 0;
  const start = () => {
    const nav = document.getElementById('mobile-navigation');
    if (!nav) {
      if (++tries < 20) window.setTimeout(start, 50);
      return;
    }
    const items = () => [...nav.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => e.getClientRects().length > 0);
    items()[0]?.focus({ preventScroll: true });
    const back = () => {
      const now = document.activeElement;
      if (from?.isConnected && (!now || now === document.body || !now.isConnected)) from.focus({ preventScroll: true });
    };
    const onKey = (e: KeyboardEvent) => {
      if (!nav.isConnected) return done();
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        document.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]')?.click();
        done();
        window.setTimeout(() => from?.isConnected && from.focus({ preventScroll: true }), 0);
        return;
      }
      if (e.key !== 'Tab') return;
      const list = items();
      if (!list.length) return;
      const first = list[0],
        last = list[list.length - 1],
        a = document.activeElement;
      if (e.shiftKey && (a === first || !nav.contains(a))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (a === last || !nav.contains(a))) {
        e.preventDefault();
        first.focus();
      }
    };
    // Closed any other way (the backdrop, a link): the focus back on ☰ if it was left on nothing.
    const parent = nav.parentElement;
    const watch = new MutationObserver(() => {
      if (nav.isConnected) return;
      done();
      window.setTimeout(back, 0);
    });
    if (parent) watch.observe(parent, { childList: true });
    function done() {
      window.removeEventListener('keydown', onKey, true);
      watch.disconnect();
    }
    window.addEventListener('keydown', onKey, true);
  };
  window.setTimeout(start, 0);
}
