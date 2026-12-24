'use client';

// One idea in Ask Pantopus (a card of type "idea"). When it needs a place, the card asks, and sends the request itself:
// the place reaches neither the assistant nor the conversation that is kept.

import { useEffect, useRef } from 'react';
import type { IdeaAnswer } from '@pantopus/types';
import { IdeaPanel } from '@/components/dayHelp/RightNow';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { webPathForAppLink } from '@/lib/appLinks';
import { WORDS } from '@/lib/findingThings';
import { ideaLook, Looking, MessageCard, stopAndStay, TroubleLine, useIdeaButtons } from './parts';
import PlaceQuestion from './PlaceQuestion';
import { useIdeas } from './useIdeas';

/** `onChangeAsk`: the person's words go back into the box; with words of its own, those do. */
export default function IdeaCard({ answer: first, onChangeAsk }: { answer: IdeaAnswer; onChangeAsk?: (words?: string) => void }) {
  const { isOnline } = useOnlineStatus();
  const ideas = useIdeas({ first });
  const { answer, question, trouble, busy, slow } = ideas;
  const change = onChangeAsk ? () => onChangeAsk() : undefined;
  const buttonsOf = useIdeaButtons({ onChange: change, onAgain: ideas.again, onLocate: ideas.locate, onType: ideas.askWhere, onAsk: onChangeAsk ? (text) => onChangeAsk(text ?? undefined) : undefined });
  const heading = `idea-${first.as_of}`;
  // The question had the keyboard and is answered: on to the answer.
  const asking = !!question;
  const wasAsking = useRef(asking);
  useEffect(() => {
    if (wasAsking.current && !asking && document.activeElement === document.body) document.getElementById(heading)?.focus({ preventScroll: true });
    wasAsking.current = asking;
  }, [asking, heading]);
  if (question) return <div className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="ideaCard.where"><PlaceQuestion ideas={ideas} headingId={heading} bare /></div>;
  if (!answer) return null;
  const status = busy && slow ? <Looking className="mt-3" onStop={() => stopAndStay(ideas, heading)} /> : trouble ? <div className="mt-3"><TroubleLine trouble={trouble} /></div> : null;
  const { idea, message } = answer;
  if (idea) {
    return (
      <div className="space-y-2" data-testid="ideaCard.idea">
        {answer.near ? <p className="px-1 text-[14px] text-app-text-secondary">{answer.near.label}</p> : null}
        <IdeaPanel nameId={heading} look={ideaLook(idea.look)} title={idea.title} lines={[idea.line]} facts={idea.facts} source={idea.source} href={webPathForAppLink(idea.link)} status={status}
          buttons={[...buttonsOf(idea.actions), ...(ideas.canAnother ? [{ label: WORDS.another, disabled: !isOnline, onPress: ideas.another }] : [])]} />
      </div>
    );
  }
  return (
    <MessageCard headingId={heading} title={message?.title ?? WORDS.unavailable.title} line={message ? message.line : WORDS.unavailable.line} nearest={answer.nearest} status={status}
      buttons={[...buttonsOf(answer.nearest?.actions), ...(message ? buttonsOf(answer.actions) : [{ label: WORDS.tryAgain, filled: false, onPress: ideas.again }])]} />
  );
}
