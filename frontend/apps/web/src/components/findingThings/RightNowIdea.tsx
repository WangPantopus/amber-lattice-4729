'use client';

// The card "Right now" on Around you: one idea, or nothing at all.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RightNow } from '@/components/dayHelp/RightNow';
import { webPathForAppLink } from '@/lib/appLinks';
import { ideaLook, Looking, TroubleLine, useAnother, useIdeaButtons, useKeyboardKept, useNameInSight } from './parts';
import { useIdeas, type Ideas } from './useIdeas';

/** It is asked for when it comes into sight, and again when the last answer, or the last try, is older than this. */
const FRESH_MS = 30 * 60_000;
/** The news has been on the screen this long: someone is reading, and a card over it would move it under their finger. */
const READING_MS = 500;
const TITLE = 'right-now';

export interface RightNowState {
  ideas: Ideas;
  /** Over the news, or below its first stories when it came while they were being read. */
  place: 'over' | 'below' | null;
}

/** `showing`: Around you is on the screen. The answer is kept while Today is open, so going between its halves asks once. */
export function useRightNow(showing: boolean): RightNowState {
  const ideas = useIdeas({ card: true });
  const { ask, readAt, busy, trouble } = ideas;
  const until = trouble?.until ?? 0;
  const last = useRef({ readAt, busy, until });
  useEffect(() => { last.current = { readAt, busy, until }; });
  useEffect(() => {
    if (!showing) return;
    const appear = () => {
      const { readAt: read, busy: asking, until: wait } = last.current;
      if (document.visibilityState !== 'visible' || asking || Date.now() - read < FRESH_MS || Date.now() < wait) return;
      ask('around');
    };
    appear();
    document.addEventListener('visibilitychange', appear);
    return () => document.removeEventListener('visibilitychange', appear);
  }, [showing, ask]);

  // Where it goes is settled when it comes. Closed and opened again, it leads.
  const here = !!ideas.answer?.idea;
  const [place, setPlace] = useState<RightNowState['place']>(null);
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = showing ? performance.now() : 0;
    if (!showing) setPlace((was) => (was ? 'over' : null));
  }, [showing]);
  useLayoutEffect(() => {
    setPlace(!here ? null : since.current > 0 && performance.now() - since.current > READING_MS ? 'below' : 'over');
  }, [here]);
  return { ideas, place };
}

export default function RightNowIdea({ ideas }: { ideas: Ideas }) {
  const buttonsOf = useIdeaButtons({});
  const another = useAnother(ideas);
  const box = useRef<HTMLDivElement>(null);
  const idea = ideas.answer?.idea ?? null;
  useKeyboardKept(box, TITLE);
  useNameInSight(TITLE, idea?.id ?? null);
  if (!idea) return null;
  return (
    <div ref={box}>
      <RightNow headingId={TITLE} look={ideaLook(idea.look)} title={idea.title} lines={[idea.line]} facts={idea.facts} source={idea.source} href={webPathForAppLink(idea.link)}
        yes={buttonsOf(idea.actions)[0] ?? null} no={another}
        status={ideas.busy && ideas.slow ? <Looking className="mt-3" onStop={ideas.stop} /> : !ideas.busy && ideas.trouble && another ? <div className="mt-3"><TroubleLine trouble={ideas.trouble} /></div> : null} />
    </div>
  );
}
