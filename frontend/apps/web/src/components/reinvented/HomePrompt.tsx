'use client';

// "Set your Home once" (founder, 2026-11-30). Someone with no home can post from anywhere, and a post made at their
// house would show where it was taken. When they post again near where they posted before (the server's word, in the
// new Moment's or Studio post's answer: `home_prompt`), the website offers once, in this browser and for this account,
// to set their Home: from then on what they post there floats over the town. "Set my Home" opens adding one. Only while
// "Pulse, reinvented" is on for them; the words are the founder's. As on the iPhone and Android apps.
//
// It waits its turn (Pulse step 1, A6): after a post made on Pulse, at least 8 seconds from when its row showed, with Pulse
// in front, nothing open over it and no finger down; otherwise the next time Pulse is. A post made anywhere else is asked
// about a moment later, as before. It counts as shown only once it was.

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { confirmStore } from '@/components/ui/confirm-store';
import { useReinventedOn } from '@/components/reinvented/pulse/useReinventedOn';

/** The founder's words (2026-11-30), as given. */
export const HOME_PROMPT_WORDS =
  'Set your Home once so Pantopus automatically blurs your exact house and keeps your address private.';

const EVENT = 'pantopus:home-prompt';
const ROW_EVENT = 'pantopus:own-post-shown';
const SHOWN = 'pantopus.homePrompt.shown.';
const PULSE = '/app/feed';
/** From the post, or from when Pulse comes to the front; and from when the new post's row showed. */
const SOON_MS = 900;
const AFTER_ROW_MS = 8000;
/** No finger, wheel or key for this long. */
const STILL_MS = 1000;

/** A post's answer carried `home_prompt: true`: the app shell offers it (once per account) a moment later. */
export function offerHomePrompt(answer: unknown): void {
  if (typeof window === 'undefined' || !(answer as { home_prompt?: unknown } | null)?.home_prompt) return;
  window.dispatchEvent(new Event(EVENT));
}

/** The new Pulse shows the person's own new post, first in its list, or no row of theirs is to come: the wait starts here. */
export function startHomeWait(): void {
  window.dispatchEvent(new Event(ROW_EVENT));
}

const onScreen = (el: Element) => el.getClientRects().length > 0;
// What covers the page (a watched Moment is the browser's own <dialog>, which says neither role nor aria-modal), and what is
// open over it with the page still usable beside it.
const COVERS = '[aria-modal="true"], dialog[open], [data-feed-composer], #mobile-navigation';
const OPEN = `${COVERS}, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-notification-panel], .rp-lens-card`;
const somethingOver = (what: string) => [...document.querySelectorAll(what)].some(onScreen);

/** Runs once Pulse is what the person sees: their browser tab in front, and no composer or viewer over the list. */
export function whenPulseInFront(then: () => void): () => void {
  let timer: number | undefined;
  const look = () => {
    if (document.visibilityState === 'visible' && !somethingOver(COVERS)) then();
    else timer = window.setTimeout(look, 250);
  };
  look();
  return () => window.clearTimeout(timer);
}

/** Listens for the offer over the signed-in app. Draws nothing itself: the shared confirm dialog shows it. */
export default function HomePrompt({ accountId }: { accountId?: string | null }) {
  const router = useRouter();
  const onPulse = usePathname() === PULSE;
  // An offer not shown yet: made on Pulse or not, and from when it may be shown (not known until its row shows).
  const offer = useRef<{ pulse: boolean; at: number } | null>(null);
  const here = useRef(onPulse);
  useEffect(() => {
    here.current = onPulse;
    // Back on Pulse with it still to ask: soon, or 8 seconds from the row when that is later.
    const o = offer.current;
    if (onPulse && o?.pulse) o.at = o.at === Infinity ? Date.now() + AFTER_ROW_MS : Math.max(o.at, Date.now() + SOON_MS);
  }, [onPulse]);
  // Never a read of its own: another screen's switch answer, else the one kept in this browser.
  const on = useReinventedOn(false);
  useEffect(() => {
    if (!accountId || !on) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    let down = false;
    let touched = 0;
    const shown = () => {
      try {
        return localStorage.getItem(SHOWN + accountId) === '1';
      } catch {
        return true; // Storage refused (a private window): never asked again and again.
      }
    };
    const hand = (e: Event) => {
      touched = Date.now();
      if (e.type === 'pointerdown' || e.type === 'touchstart') down = true;
      else if (e.type !== 'wheel' && e.type !== 'keydown') down = false;
    };
    // A finger that scrolls ends its pointer (pointercancel) while it is still down: its touch says when it is lifted.
    const hands = ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'touchcancel', 'wheel', 'keydown'] as const;
    const stop = () => {
      offer.current = null;
      clearInterval(timer);
      timer = undefined;
      hands.forEach((h) => window.removeEventListener(h, hand, true));
    };
    const look = () => {
      const o = offer.current;
      if (!o) return stop();
      if (Date.now() < o.at) return;
      if (o.pulse && (!here.current || document.visibilityState !== 'visible' || down || Date.now() - touched < STILL_MS || somethingOver(OPEN))) return;
      stop();
      try {
        if (shown()) return;
        localStorage.setItem(SHOWN + accountId, '1');
      } catch {
        return;
      }
      void confirmStore.open({ title: HOME_PROMPT_WORDS, confirmLabel: 'Set my Home', cancelLabel: 'Not now' }).then((yes) => {
        if (yes) router.push('/app/homes/new');
      });
    };
    const offered = () => {
      if (shown()) return;
      stop();
      down = false;
      offer.current = here.current ? { pulse: true, at: Infinity } : { pulse: false, at: Date.now() + SOON_MS };
      hands.forEach((h) => window.addEventListener(h, hand, { capture: true, passive: true }));
      timer = setInterval(look, 250);
    };
    const rowShown = () => {
      if (offer.current?.pulse) offer.current.at = Date.now() + AFTER_ROW_MS;
    };
    window.addEventListener(EVENT, offered);
    window.addEventListener(ROW_EVENT, rowShown);
    return () => {
      window.removeEventListener(EVENT, offered);
      window.removeEventListener(ROW_EVENT, rowShown);
      stop();
    };
  }, [accountId, on, router]);
  return null;
}
