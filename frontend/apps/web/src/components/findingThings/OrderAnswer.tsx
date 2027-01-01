'use client';

// One order to look at (docs/product/autopilot-v2/14-ordering-contract.md, section 4): the same decision every other
// screen shows, in the server's words. It places nothing: its button opens the shop's own checkout with the bag filled.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, CreditCard, Info, MapPin, ShoppingBag, Tag } from 'lucide-react';
import type { Idea } from '@pantopus/types';
import { Decision } from '@/components/decision/Decision';
import type { DecisionButton, DecisionView, Fact } from '@/components/decision/types';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { useSettling } from '@/components/takenCareOf/useSettling';
import { WORDS } from '@/lib/findingThings';
import { ideaLook, Looking, MessageCard, NearestPlace, TroubleCard, TroubleLine, useAnother, useIdeaButtons, useKeyboardKept, NearLine, useNameInSight } from './parts';
import PlaceQuestion from './PlaceQuestion';
import type { Ideas } from './useIdeas';

/** What there is to know before "Check out", in the order it is asked: what, when, when they are charged, where, and what we can't tell. */
function factsOf(idea: Idea): Fact[] {
  const { order } = idea;
  if (!order) return [];
  const fact = (icon: Fact['icon'], ...lines: (string | null | undefined)[]): Fact[] => {
    const [title, ...rest] = lines.filter((line): line is string => !!line);
    return title ? [{ icon, title, line: rest.join(' ') || undefined }] : [];
  };
  const several = order.items.length > 1 || order.items.some((item) => item.quantity > 1);
  const place = order.location;
  return [
    ...(several ? fact(ShoppingBag, order.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')) : []),
    ...fact(Clock, order.ready_line, order.by_line),
    ...fact(CreditCard, order.answer_line),
    ...(place ? fact(MapPin, place.name !== order.business.name ? place.name : null, place.address) : []),
    ...fact(Info, order.care_line),
    // The price itself is on the button, once.
    ...fact(Tag, order.total_note).map((one) => ({ ...one, quiet: true })),
  ];
}

/** The answer to `want: "order"`, whatever it is. `bare`: in Ask Pantopus, where each part is a card of its own. */
export default function OrderAnswer({ ideas, headingId, bare = false, onChange, onAsk }: {
  ideas: Ideas; headingId: string; bare?: boolean;
  /** "Change my ask". */
  onChange?: () => void; onAsk?: (text: string | null) => void;
}) {
  const { isOnline } = useOnlineStatus();
  const { answer, question, trouble, over, busy, slow } = ideas;
  const [typed, setTyped] = useState<string | null>(null);
  const asking = !!question;
  useEffect(() => { if (!asking) setTyped(null); }, [asking]);
  const box = useRef<HTMLDivElement>(null);
  useKeyboardKept(box, headingId);
  useNameInSight(headingId, answer?.idea?.id ?? null);
  // The next order takes the place of this one, under the same finger.
  const acted = useRef(false);
  const settling = useSettling(answer?.idea?.id ?? answer?.as_of ?? '', acted);
  const act = useMemo(() => (press?: () => void) => (press ? () => { acted.current = true; press(); } : undefined), []);
  const buttonsOf = useIdeaButtons({ onChange, onAsk, onAgain: ideas.again, onLocate: ideas.locate, onType: ideas.askWhere, busy });
  const another = useAnother(ideas);

  const looking = busy && slow ? <Looking onStop={ideas.stop} /> : null;
  // In the sheet its close button is beside it.
  const near = answer?.near ? <p className={`text-[14px] text-app-text-secondary ${bare ? 'mb-2 px-1' : 'mb-3 pr-10'}`}><NearLine answer={answer} onChange={ideas.askWhere} /></p> : null;
  const card = bare ? 'rounded-2xl border border-app-border bg-app-surface p-5' : '';

  const body = () => {
    if (question) return <div className={card}><PlaceQuestion ideas={ideas} typed={typed} onType={setTyped} headingId={headingId} bare={bare} /></div>;
    const idea = answer?.idea;
    if (idea?.order) {
      const { order } = idea;
      const yes = buttonsOf(idea.actions).find((button) => button.href || button.maps);
      const others: DecisionButton[] = [
        ...(another ? [{ ...another, label: WORDS.anotherOrder, working: another.working ? WORDS.anotherOrder : undefined, onPress: act(another.onPress) }] : []),
      ];
      const view: DecisionView = {
        look: ideaLook(idea.look), title: idea.title, line: idea.line, facts: factsOf(idea),
        status: looking ?? (trouble && !busy && isOnline ? <TroubleLine trouble={trouble} /> : null),
        warning: isOnline ? undefined : WORDS.offlineOrder,
        yes: yes ? { label: yes.label, href: yes.href, maps: yes.maps, disabled: !isOnline } : undefined,
        others, nothing: order.nothing_line ?? undefined,
      };
      return <>{near}<div className={card} data-testid="order.idea"><p role="status" className="sr-only">{`${idea.title}, ${order.total_text}`}</p><Decision view={view} headingId={headingId} /></div></>;
    }
    if (over) return <MessageCard headingId={headingId} title={WORDS.orderOver.title} line={WORDS.orderOver.line} status={looking} buttons={[{ label: WORDS.lookAgain, filled: true, disabled: !isOnline, working: busy ? WORDS.lookAgain : undefined, onPress: act(ideas.again) }]} />;
    if (!answer && trouble) return <TroubleCard headingId={headingId} trouble={trouble} busy={busy} slow={slow} onAgain={ideas.again} onStop={ideas.stop} />;
    if (!answer) return busy ? <Looking onStop={ideas.stop} /> : null;
    const said = answer.message;
    const status = looking || (trouble && !busy) ? <div className="mt-3">{looking ?? <TroubleLine trouble={trouble!} />}</div> : null;
    return (
      <div className="space-y-3" data-testid="order.nothing">
        {near}
        <MessageCard headingId={headingId} title={said?.title ?? WORDS.unavailable.title} line={said ? said.line : WORDS.unavailable.line} note={said?.note} status={status}
          buttons={[...(said ? buttonsOf(answer.actions) : [{ label: WORDS.tryAgain, filled: false, working: busy ? WORDS.tryAgain : undefined, onPress: ideas.again }])]} />
        {answer.nearest ? <NearestPlace idea={answer.nearest} buttons={buttonsOf(answer.nearest.actions)} /> : null}
      </div>
    );
  };
  // In the sheet its close button is at the top: a message that is a card of its own starts below it.
  const under = !bare && !question && !answer?.idea?.order;
  return <div ref={box} {...settling} className={bare ? 'max-w-xl' : under ? 'pt-10' : ''}>{body()}</div>;
}
