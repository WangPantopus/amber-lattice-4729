'use client';

// The card "Right now" on Around you: one idea, or nothing at all.

import { useEffect, useRef } from 'react';
import { RightNow } from '@/components/dayHelp/RightNow';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { webPathForAppLink } from '@/lib/appLinks';
import { WORDS } from '@/lib/findingThings';
import { ideaLook, Looking, stopAndStay, TroubleLine, useIdeaButtons } from './parts';
import { useIdeas, type Ideas } from './useIdeas';

/** It is asked for when it comes into sight, and again when the last answer is older than this. */
const FRESH_MS = 30 * 60_000;
const TITLE = 'right-now';

/** `showing`: Around you is on the screen. The answer is kept while Today is open, so going between its halves asks once. */
export function useRightNow(showing: boolean): Ideas {
  const ideas = useIdeas({ card: true });
  const { ask, readAt, busy } = ideas;
  const last = useRef({ readAt, busy });
  useEffect(() => { last.current = { readAt, busy }; });
  useEffect(() => {
    if (!showing) return;
    const appear = () => {
      if (document.visibilityState !== 'visible' || last.current.busy || Date.now() - last.current.readAt < FRESH_MS) return;
      ask('around');
    };
    appear();
    document.addEventListener('visibilitychange', appear);
    return () => document.removeEventListener('visibilitychange', appear);
  }, [showing, ask]);
  return ideas;
}

export default function RightNowIdea({ ideas }: { ideas: Ideas }) {
  const { isOnline } = useOnlineStatus();
  const buttonsOf = useIdeaButtons({});
  const idea = ideas.answer?.idea ?? null;
  const more = ideas.canAnother;
  // "Another idea" had the keyboard and there isn't one: it goes to the card's name.
  const had = useRef(more);
  useEffect(() => {
    if (had.current && !more && document.activeElement === document.body) document.getElementById(TITLE)?.focus({ preventScroll: true });
    had.current = more;
  }, [more]);
  if (!idea) return null;
  return (
    <RightNow headingId={TITLE} look={ideaLook(idea.look)} title={idea.title} lines={[idea.line]} facts={idea.facts} source={idea.source} href={webPathForAppLink(idea.link)}
      yes={buttonsOf(idea.actions)[0] ?? null} no={more ? { label: WORDS.another, disabled: !isOnline, onPress: ideas.another } : null}
      status={ideas.busy && ideas.slow ? <Looking className="mt-3" onStop={() => stopAndStay(ideas, TITLE)} /> : ideas.trouble && more ? <div className="mt-3"><TroubleLine trouble={ideas.trouble} /></div> : null} />
  );
}
