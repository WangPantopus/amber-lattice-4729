'use client';

// What a listing doesn't say (drawing 29A; contract 07, section 6). A buyer ticks what they want to know and asks once: the
// seller gets one notice for each question, however many ask, and never learns who. Nobody here is told that others asked.

import { useEffect, useRef, useState } from 'react';
import { dealItems } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { Choice, InfoCard } from '../parts';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, isRefusal, reasonOf } from '../words';

/** The most that can be asked at once. */
const MOST = 6;
const ASKED = 'Asked. You’ll hear when the seller answers.';

export default function AskCard({ listingId, item, onChanged }: { listingId: string; item: dealItems.ItemBlock; onChanged: () => Promise<void> }) {
  const offline = !useOnlineStatus().isOnline;
  const [ticked, setTicked] = useState<string[]>([]);
  /** What the answers said, until the listing has been read again. */
  const [told, setTold] = useState<Record<string, dealItems.Asked>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const version = item.facts_version;
  useEffect(() => { setTicked((now) => now.filter((key) => item.missing.some((one) => one.key === key && !one.asked))); setTold({}); }, [item.missing, version]);
  if (!item.missing.length || !(item.can_ask || item.missing.some((one) => one.asked))) return null;
  const open = item.missing.filter((one) => !one.asked && !told[one.key]);
  const ask = async () => {
    if (!ticked.length || working) return;
    setWorking(true); setProblem(null);
    try {
      const { answers } = await dealItems.askSeller(listingId, ticked);
      setTold(Object.fromEntries(answers.map((one) => [one.key, one]))); setTicked([]);
    } catch (error) {
      // Only the answer may have got lost: the listing as it is now says whether they were asked.
      const now = isRefusal(error) ? null : await dealItems.getItem(listingId).catch(() => null);
      if (now && ticked.every((key) => now.missing.find((one) => one.key === key)?.asked !== null)) setTicked([]);
      else {
        const words = isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED;
        setProblem(words);
        // This part goes when nothing can be asked any more: said where it stays in sight.
        if (isRefusal(error)) toast.error(words);
      }
    } finally {
      await onChanged().catch(() => { /* what they were told stands */ });
      setWorking(false);
      // The button had the keyboard and may be gone.
      requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) title.current?.focus({ preventScroll: true }); });
    }
  };
  return (
    <section aria-labelledby="item-ask" className="mb-6 rounded-xl border border-app-border bg-app-surface p-6 max-sm:p-4" data-testid="item.ask">
      <h2 id="item-ask" ref={title} tabIndex={-1} className="mb-3 text-lg font-semibold text-app-text outline-none">What it doesn’t say</h2>
      <ul className="space-y-2">
        {item.missing.map((one) => {
          const now = told[one.key];
          const [state, line] = now ? [now.state, now.line] : [one.asked, one.heard];
          if (!state) return <li key={one.key}><Choice on={ticked.includes(one.key)} disabled={!item.can_ask || (!ticked.includes(one.key) && ticked.length >= MOST)} title={one.question} onChange={(on) => setTicked(on ? [...ticked, one.key] : ticked.filter((key) => key !== one.key))} testId={`item.ask.${one.key}`} /></li>;
          const answered = state === 'answered' || state === 'known';
          return (
            <li key={one.key} className="rounded-xl border border-app-border px-3.5 py-2.5" data-testid={`item.asked.${one.key}`} data-state={state}>
              <p className="break-words text-[15px] leading-5 text-app-text">{one.question}</p>
              <p className={`mt-0.5 break-words text-[15px] leading-5 ${answered ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>{state === 'asked' ? ASKED : line}</p>
              {state === 'answered' ? <p className="text-[14px] leading-5 text-app-text-secondary">The seller told you this. It isn’t on the listing.</p> : null}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 space-y-2.5">
        {problem ? <InfoCard tone="warn" title={problem} status testId="item.ask.problem" /> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        {item.can_ask && open.length ? <button type="button" onClick={() => { void ask(); }} disabled={!ticked.length || working || offline} className={`w-full ${FILLED_BUTTON}`} data-testid="item.ask.send">{working ? 'Sending…' : ticked.length > 1 ? `Ask the seller ${ticked.length} things` : 'Ask the seller'}</button> : null}
      </div>
    </section>
  );
}
