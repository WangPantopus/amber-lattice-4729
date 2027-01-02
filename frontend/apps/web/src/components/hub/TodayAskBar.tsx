'use client';

import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { TAKEN_CARE_OF_KEPT } from '@/lib/takenCareOf';
import TodayQuickStrip from './TodayQuickStrip';
import TodayStarts from './TodayStarts';

/** Ask Pantopus from Today: about the person's home when there is one. */
export const askAboutToday = (homeId: string | null) =>
  homeId ? `/app/chat/ai-assistant?surface=place&home_id=${encodeURIComponent(homeId)}` : '/app/chat/ai-assistant';

/** The one Ask bar (founder, 2026-12-24). A link, so it works from the page's first paint. */
export function AskBar({ href, words = 'What would make today better?', testId = 'today.askBar' }: { href: string; words?: string; testId?: string }) {
  return (
    <Link href={href} prefetch={false} data-testid={testId}
      className="flex min-h-[52px] w-full items-center gap-3 rounded-full border border-violet-200 bg-app-surface px-5 py-3 text-[16px] text-app-text-secondary transition hover:border-violet-300 hover:text-app-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 dark:border-violet-500/40">
      <Sparkles aria-hidden className="h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" />
      <span className="min-w-0">{words}</span>
    </Link>
  );
}

// The server's page doesn't know the switch: its HTML has both, and this device's last answer picks one before the first paint.
const PICK_SCRIPT = `(function(){try{if(localStorage.getItem('${TAKEN_CARE_OF_KEPT}')){document.getElementById('today-quick').hidden=true;document.getElementById('today-ask').hidden=false}}catch(_){}})()`;

/** The four quick buttons, or with the switch on the Ask bar in their place, with its four links under it. */
export default function TodayAsk({ on, homeId, home }: { on: boolean; homeId: string | null; /** Whether they have a home; undefined while it is being read. */ home: boolean | undefined }) {
  const hydrated = useHydrated();
  // Its key: without one React keeps the first box of the server's page for it, which the script has hidden.
  const bar = <div key="ask" className="space-y-2.5"><AskBar href={askAboutToday(homeId)} /><TodayStarts home={home} /></div>;
  if (hydrated) return on ? bar : <TodayQuickStrip homeId={homeId} />;
  return (
    <>
      <div id="today-quick" suppressHydrationWarning><TodayQuickStrip homeId={homeId} /></div>
      <div id="today-ask" hidden suppressHydrationWarning>{bar}</div>
      <script dangerouslySetInnerHTML={{ __html: PICK_SCRIPT }} />
    </>
  );
}
