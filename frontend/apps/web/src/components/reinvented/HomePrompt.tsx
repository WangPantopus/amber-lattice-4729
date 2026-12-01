'use client';

// "Set your Home once" (founder, 2026-11-30). Someone with no home can post from anywhere, and a post made at their
// house would show where it was taken. When they post again near where they posted before (the server's word, in the
// new Moment's or Studio post's answer: `home_prompt`), the website offers once, in this browser and for this account,
// to set their Home: from then on what they post there floats over the town. "Set my Home" opens adding one. Only while
// "Pulse, reinvented" is on for them; the words are the founder's. As on the iPhone and Android apps.

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { confirmStore } from '@/components/ui/confirm-store';
import { useReinventedOn } from '@/components/reinvented/pulse/useReinventedOn';

/** The founder's words (2026-11-30), as given. */
export const HOME_PROMPT_WORDS =
  'Set your Home once so Pantopus automatically blurs your exact house and keeps your address private.';

const EVENT = 'pantopus:home-prompt';
const SHOWN = 'pantopus.homePrompt.shown.';

/** A post's answer carried `home_prompt: true`: the app shell offers it (once per account) a moment later. */
export function offerHomePrompt(answer: unknown): void {
  if (typeof window === 'undefined' || !(answer as { home_prompt?: unknown } | null)?.home_prompt) return;
  window.dispatchEvent(new Event(EVENT));
}

/** Listens for the offer over the signed-in app. Draws nothing itself: the shared confirm dialog shows it. */
export default function HomePrompt({ accountId }: { accountId?: string | null }) {
  const router = useRouter();
  // Never a read of its own: another screen's switch answer, else the one kept in this browser.
  const on = useReinventedOn(false);
  useEffect(() => {
    if (!accountId || !on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const offered = () => {
      try {
        if (localStorage.getItem(SHOWN + accountId) === '1') return;
        localStorage.setItem(SHOWN + accountId, '1');
      } catch {
        return; // Storage refused (a private window): never asked again and again.
      }
      timer = setTimeout(() => {
        void confirmStore
          .open({ title: HOME_PROMPT_WORDS, confirmLabel: 'Set my Home', cancelLabel: 'Not now' })
          .then((yes) => {
            if (yes) router.push('/app/homes/new');
          });
      }, 900);
    };
    window.addEventListener(EVENT, offered);
    return () => {
      window.removeEventListener(EVENT, offered);
      if (timer) clearTimeout(timer);
    };
  }, [accountId, on, router]);
  return null;
}
