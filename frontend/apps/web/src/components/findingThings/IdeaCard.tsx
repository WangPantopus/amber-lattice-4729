'use client';

// One idea in Ask Pantopus (a card of type "idea"). When it needs a place, the card asks, and sends the request itself:
// the place reaches neither the assistant nor the conversation that is kept.

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { IdeaAnswer } from '@pantopus/types';
import { IdeaPanel } from '@/components/dayHelp/RightNow';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FOCUS } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { WORDS } from '@/lib/findingThings';
import { ideaLook, Looking, MessageCard, TroubleLine, useAnother, useIdeaButtons, useKeyboardKept, useNameInSight, type IdeaButton } from './parts';
import OrderAnswer from './OrderAnswer';
import PlaceQuestion from './PlaceQuestion';
import { useIdeas } from './useIdeas';

/** `onChangeAsk`: the person's words go back into the box; with words of its own, those do. */
export default function IdeaCard({ answer: first, onChangeAsk }: { answer: IdeaAnswer; onChangeAsk?: (words?: string) => void }) {
  const { isOnline } = useOnlineStatus();
  const ideas = useIdeas({ first });
  const { answer, question, trouble, over, busy, slow } = ideas;
  const [typed, setTyped] = useState<string | null>(null);
  const asking = !!question;
  useEffect(() => { if (!asking) setTyped(null); }, [asking]);
  const buttonsOf = useIdeaButtons({
    onChange: onChangeAsk ? () => onChangeAsk() : undefined, onAgain: ideas.again, onLocate: ideas.locate, onType: ideas.askWhere,
    onAsk: onChangeAsk ? (text) => onChangeAsk(text ?? undefined) : undefined, onOrder: () => ideas.turnTo('order'), busy,
  });
  const another = useAnother(ideas);
  const heading = `idea-${first.as_of}`;
  const box = useRef<HTMLDivElement>(null);
  useKeyboardKept(box, heading);
  useNameInSight(heading, answer?.idea?.id ?? null);

  const status = busy && slow ? <Looking className="mt-3" onStop={ideas.stop} /> : trouble && !busy ? <div className="mt-3"><TroubleLine trouble={trouble} /></div> : null;
  const elsewhere: IdeaButton | null = answer?.near && answer.want !== 'done' ? { label: WORDS.elsewhere, filled: false, disabled: !isOnline, onPress: ideas.askWhere } : null;
  const card = () => {
    if ((question ?? answer)?.want === 'order' || first.want === 'order') {
      return <OrderAnswer ideas={ideas} headingId={heading} bare onChange={onChangeAsk ? () => onChangeAsk() : undefined} onAsk={onChangeAsk ? (text) => onChangeAsk(text ?? undefined) : undefined} />;
    }
    if (question) {
      return (
        <div className="relative rounded-2xl border border-app-border bg-app-surface p-5" data-testid="ideaCard.where">
          {/* Asked from an answer: the way back to it. */}
          {answer ? <button type="button" aria-label="Close" onClick={ideas.closeQuestion} className={`absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full text-app-text-secondary hover:bg-app-hover ${FOCUS}`}><X aria-hidden className="h-5 w-5" /></button> : null}
          <PlaceQuestion ideas={ideas} typed={typed} onType={setTyped} headingId={heading} bare />
        </div>
      );
    }
    if (answer?.idea) {
      const { idea } = answer;
      return (
        <div className="space-y-2" data-testid="ideaCard.idea">
          {answer.near ? <p className="px-1 text-[14px] text-app-text-secondary">{answer.near.label}</p> : null}
          <IdeaPanel nameId={heading} look={ideaLook(idea.look)} title={idea.title} lines={[idea.line]} facts={idea.facts} source={idea.source} href={webPathForAppLink(idea.link)} status={status}
            buttons={[...buttonsOf(idea.actions), ...(another ? [another] : []), ...(elsewhere ? [elsewhere] : [])]} />
        </div>
      );
    }
    if (over) return <MessageCard headingId={heading} title={WORDS.over.title} line={WORDS.over.line} status={status} buttons={[{ label: WORDS.another, filled: true, disabled: !isOnline, working: busy ? WORDS.another : undefined, onPress: ideas.another }]} />;
    if (!answer) return null;
    const { message } = answer;
    return (
      <MessageCard headingId={heading} title={message?.title ?? WORDS.unavailable.title} line={message ? message.line : WORDS.unavailable.line} nearest={answer.nearest} status={status}
        buttons={[...buttonsOf(answer.nearest?.actions), ...(message ? buttonsOf(answer.actions) : [{ label: WORDS.tryAgain, filled: false, working: busy ? WORDS.tryAgain : undefined, onPress: ideas.again }]), ...(elsewhere ? [elsewhere] : [])]} />
    );
  };
  return <div ref={box}>{card()}</div>;
}
