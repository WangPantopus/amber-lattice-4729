'use client';

// Somebody at home looks for the same thing already (drawing 47; the founder's own in 13-spending-design.html; contract 11, section 3): a
// step of its own before the terms. It is there only for a search that was shared. Keeping one's own separate sends nothing and is
// told to nobody.

import { useEffect, useId, useRef, useState } from 'react';
import { homeSearches } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { Choice, InfoCard, Note } from '../parts';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, isRefusal, reasonOf } from '../words';

/** For somebody who joined it: said over the terms, with the way there. */
export function JoinedAlready({ found }: { found: homeSearches.ExistingSearch }) {
  const href = webPathForAppLink(found.open?.link);
  return <InfoCard title={found.title} line={found.line} testId="alreadyLooking.joined">{href && found.open ? <Link href={href} className={`-ml-2 ${TEXT_BUTTON}`}>{found.open.label}</Link> : null}</InfoCard>;
}

export default function AlreadyLooking({ found, onJoined, onSeparate, onClose }: { found: homeSearches.ExistingSearch; onJoined: (id: string) => void; onSeparate: () => void; onClose: () => void }) {
  const offline = !useOnlineStatus().isOnline;
  const name = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // It takes the place of the terms: whoever reads by ear or moves by keyboard is brought to it.
  useEffect(() => { title.current?.focus(); }, []);
  const go = async () => {
    if (working) return;
    if (!choice) { setProblem('Choose one first.'); return; }
    if (choice !== 'join') { onSeparate(); return; }
    setWorking(true); setProblem(null);
    try {
      const joined = await homeSearches.joinHomeSearch(found.id);
      onJoined(joined.id);
    } catch (error) {
      setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
      setWorking(false);
    }
  };
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void go(); }} data-testid="alreadyLooking">
      <h2 id={name} ref={title} tabIndex={-1} className="break-words px-1 text-[21px] font-bold leading-7 text-app-text outline-none">{found.title}</h2>
      <InfoCard tone="plain" title={found.name} line={found.line} />
      <div role="radiogroup" aria-labelledby={name} className="space-y-2.5">
        {found.options.map((option) => <Choice key={option.id} type="radio" name={`${name}-choice`} on={choice === option.id} title={option.title} line={option.line} disabled={working} onChange={() => { setChoice(option.id); setProblem(null); }} testId={`alreadyLooking.${option.id}`} />)}
      </div>
      <Note>{found.note}</Note>
      {problem ? <InfoCard tone="warn" title={problem} status testId="alreadyLooking.problem" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <div className="space-y-1.5">
        <button type="submit" disabled={working || (offline && choice === 'join')} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="alreadyLooking.go">{working ? 'Joining…' : 'Continue'}</button>
        <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="alreadyLooking.close">Not now</button>
      </div>
    </form>
  );
}
