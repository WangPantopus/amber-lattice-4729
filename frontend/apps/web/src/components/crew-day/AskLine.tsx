'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles } from 'lucide-react';
import { ai, getAuthToken } from '@pantopus/api';
import { ASSISTANT_PATH } from '@/lib/appLinks';
import { chatFromHere } from '@/lib/chatReturn';
import { handToAsk } from '@/lib/findingThings';
import { quietButton } from './parts';

// STAND-IN until the API package has `ai.supportsCrewDayReads()`: without that function the answer is no. Then only `ai.supportsCrewDayReads()` stays here.
const supports = (): Promise<boolean> => (ai as { supportsCrewDayReads?: () => Promise<boolean> }).supportsCrewDayReads?.() ?? Promise.resolve(false);

// Once for this tab. A no is asked again on the next page: the server may be newer by then.
let known: Promise<boolean> | null = null;
const knows = () => {
  known ??= supports().catch(() => false).then((yes) => { if (!yes) known = null; return yes; });
  return known;
};

/**
 * One quiet line that opens Ask about this Crew Day, or about the offers of this street. It hands over which one, and a question in our own words that stands in
 * the box until the person sends it: nothing a crew or a home typed goes along. Only for who is signed in, and only where the server knows these reads. `page`: where
 * Ask's Back leads, a signed-in address without anything private in it; null where there is none.
 */
export default function AskLine({ surface, id, label, question, page, className = '' }: { surface: 'crew_day' | 'crew_day_request'; id: string; label: string; question: string; page: string | null; className?: string }) {
  const router = useRouter();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (getAuthToken() === null) return undefined;
    let live = true;
    void knows().then((yes) => { if (live) setOn(yes); });
    return () => { live = false; };
  }, []);
  if (!on) return null;
  const open = () => {
    // Signed out in another tab meanwhile.
    if (getAuthToken() === null) { setOn(false); return; }
    handToAsk(question);
    const ask = `${ASSISTANT_PATH}?surface=${surface}&id=${encodeURIComponent(id)}`;
    router.push(page ? chatFromHere(ask, page) : ask);
  };
  return <button type="button" className={`${quietButton} ${className}`} onClick={open}><Sparkles className="h-4 w-4 flex-none" aria-hidden />{label}</button>;
}
