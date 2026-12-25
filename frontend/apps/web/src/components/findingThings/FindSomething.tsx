'use client';

// Finding things on Today for someone signed in with no address (`finding_things`): four choices, "Where are you?" over
// whatever Today shows, and one answer as a page of its own. The open choice is in the address (`?find=eat`), so Back,
// Today's own tab and a reload all do what they say; the place never is.

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import type { IdeaWant } from '@pantopus/types';
import { FirstVisit, OneAnswer, type Choice } from '@/components/dayHelp/FirstVisit';
import { LOOKS } from '@/components/dayHelp/looks';
import { FIELDS, KindPicture } from '@/components/dayHelp/pictures';
import WithDecision from '@/components/decision/WithDecision';
import { askAboutToday } from '@/components/hub/TodayAskBar';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { PageFrame, Row, RowList } from '@/components/takenCareOf/parts';
import { ASSISTANT_PATH, webPathForAppLink } from '@/lib/appLinks';
import { choiceIn, choiceInAddress, eatLabel, leadAskWith, WORDS } from '@/lib/findingThings';
import { Looking, MessageCard, TroubleCard, TroubleLine, useAnother, useIdeaButtons, useKeyboardKept, useNameInSight, type IdeaButton, OrderInstead } from './parts';
import { forgetAnswer } from './keptAnswers';
import OrderAnswer from './OrderAnswer';
import PlaceQuestion from './PlaceQuestion';
import { useIdeas } from './useIdeas';

const ANSWER = 'find-answer';
/** Its answer, and the order looked at over it, while a page opened from them is on the screen. */
const keptAs = (want: IdeaWant | null) => (want ? `today:${want}` : null);
const ORDER_KEPT = 'today:order';
const forgetKept = () => { for (const name of [...choicesNow().map(({ id }) => `today:${id}`), ORDER_KEPT]) forgetAnswer(name); };

const choicesNow = (): (Choice & { id: IdeaWant })[] => [
  { id: 'eat', look: LOOKS.food, label: eatLabel(new Date()) },
  { id: 'do', look: LOOKS.walk, label: 'Something to do' },
  { id: 'done', look: LOOKS.help, label: 'Get something done' },
  { id: 'friends', look: LOOKS.people, label: 'See friends' },
];

/** Follows the address however it changes: Back, Forward, or Today's own tab. In its own Suspense, as Next asks. */
function FollowAddress({ onWant }: { onWant: (want: IdeaWant | null) => void }) {
  const want = choiceIn(useSearchParams()?.toString() ?? '');
  useEffect(() => { onWant(want); }, [want, onWant]);
  return null;
}

/** The choice the address has open, and the way to open one. `follow` goes on the page. */
export function useOpenChoice(base: string): { want: IdeaWant | null; choose: (want: IdeaWant) => void; leave: () => void; follow: ReactNode } {
  const [want, setWant] = useState<IdeaWant | null>(null);
  const choose = useCallback((next: IdeaWant) => {
    const open = choiceInAddress();
    // Chosen now: a new question, not the way back to an old answer.
    forgetKept();
    // One already open is replaced, so Close and Back always leave to Today itself.
    if (open) window.history.replaceState(window.history.state, '', `${base}?find=${next}`);
    else window.history.pushState({ pantopusFind: true }, '', `${base}?find=${next}`);
    setWant(next);
  }, [base]);
  const leave = useCallback(() => {
    if (window.history.state?.pantopusFind && window.history.length > 1) { window.history.back(); return; }
    window.history.replaceState(null, '', base);
    setWant(null);
  }, [base]);
  return { want, choose, leave, follow: <Suspense fallback={null}><FollowAddress onWant={setWant} /></Suspense> };
}

const Opening = () => <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />;

/** The first visit itself. `opening`: the choice just pressed, until there is something to show for it. */
export function FirstVisitPage({ top, before, after, opening, onChoose }: {
  /** Today's title; what comes before the question; what comes after it. */
  top: ReactNode; before: ReactNode; after: ReactNode; opening: IdeaWant | null; onChoose: (want: IdeaWant) => void;
}) {
  return (
    <div className="mx-auto min-h-screen max-w-2xl px-4 pb-16 pt-6">
      {top}
      <div className="space-y-4">
        {before}
        <FirstVisit picture={FIELDS} choices={choicesNow().map((choice) => ({ ...choice, tag: choice.id === opening ? <Opening /> : undefined }))} onChoose={(id) => onChoose(id as IdeaWant)} askHref={askAboutToday(null)} />
        {after}
      </div>
    </div>
  );
}

/** The same four, for a Today that already shows the person's city: under its Ask bar, which asks the question. */
export function ChoiceRows({ opening, onChoose }: { opening: IdeaWant | null; onChoose: (want: IdeaWant) => void }) {
  return <RowList>{choicesNow().map((choice) => <Row key={choice.id} look={choice.look} title={choice.label} tag={choice.id === opening ? <Opening /> : undefined} onOpen={() => onChoose(choice.id)} testId={`firstVisit.${choice.id}`} />)}</RowList>;
}

/** `children`: Today, with what is needed to draw the choices on it. */
export default function FindSomething({ base, want, onLeave, children }: { base: string; want: IdeaWant | null; onLeave: () => void; children: (opening: IdeaWant | null) => ReactNode }) {
  const { isOnline } = useOnlineStatus();
  const router = useRouter();
  const ideas = useIdeas({ onOff: onLeave, keepAs: keptAs(want) });
  const { ask, restore, close, question, trouble, over, busy, slow } = ideas;
  // Nothing to choose from: Ask Pantopus itself, in place of a page with one button to it.
  const atOnce = !!want && ideas.answer?.state === 'ask' && ideas.answer.at_once === true;
  const answer = atOnce ? null : ideas.answer;
  // An order looked at over "Lunch nearby", from the same place. Closing it leaves that answer as it was.
  const [ordering, setOrdering] = useState(false);
  const orders = useIdeas({ onOff: () => setOrdering(false), keepAs: ordering ? ORDER_KEPT : null });
  const { ask: askOrder, close: forgetOrder, restore: restoreOrder } = orders;
  const closeOrder = useCallback(() => { setOrdering(false); forgetOrder(); forgetAnswer(ORDER_KEPT); }, [forgetOrder]);

  // A choice opens (a tap, a reload, Forward) and closes (Back) with the address.
  const last = useRef<IdeaWant | null>(null);
  // Gone and back (as development does on purpose): the request went with it, so it is asked again.
  useEffect(() => () => { last.current = null; }, []);
  useEffect(() => {
    if (want === last.current) return;
    last.current = want;
    setOrdering(false);
    forgetOrder();
    if (!want) { close(); if (!choiceInAddress()) forgetKept(); return; }
    // Back from the shop or a plan: what was there, and nothing is asked again.
    if (!restore(`today:${want}`)) { ask(want); return; }
    if (restoreOrder(ORDER_KEPT)) setOrdering(true);
  }, [want, ask, close, restore, forgetOrder, restoreOrder]);
  const asksFor = atOnce ? ideas.answer?.message ?? null : null;
  useEffect(() => {
    if (!atOnce) return;
    leadAskWith(asksFor);
    // In the place of `?find=done`, so Back leads to Today.
    router.replace(ASSISTANT_PATH);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the answer says so
  }, [atOnce]);

  // What is being typed lives as long as the question, whatever shape the window takes.
  const [typed, setTyped] = useState<string | null>(null);
  const asking = !!question;
  useEffect(() => { if (!asking) setTyped(null); }, [asking, want]);

  const shown = !!want && (!!answer || over || (!!trouble && !question));
  // Leaving: the keyboard goes back to the choice it came from. Arriving: to the answer's name, as on any new page.
  const was = useRef<{ want: IdeaWant | null; shown: boolean }>({ want: null, shown: false });
  useEffect(() => {
    const from = was.current;
    was.current = { want, shown };
    const to = shown && !from.shown ? () => document.getElementById(ANSWER)
      : !want && from.want ? () => document.querySelector<HTMLElement>(`[data-testid="firstVisit.${from.want}"]`) : null;
    if (!to) return;
    if (shown) window.scrollTo({ top: 0 });
    const timer = setTimeout(() => { if (shown || document.activeElement === document.body) to()?.focus({ preventScroll: true }); }, 60);
    return () => clearTimeout(timer);
  }, [want, shown]);
  const box = useRef<HTMLDivElement>(null);
  useKeyboardKept(box, question ? 'find-question' : ANSWER);
  useNameInSight(ANSWER, answer?.idea?.id ?? null);

  const onOrder = () => { setOrdering(true); askOrder('order', ideas.placeNow()); };

  const buttonsOf = useIdeaButtons({ onChange: onLeave, onAgain: ideas.again, onLocate: ideas.locate, onType: ideas.askWhere, busy });
  const another = useAnother(ideas);
  const label = choicesNow().find((choice) => choice.id === want)?.label ?? '';
  const looking = busy && slow && !question ? <Looking onStop={ideas.stop} /> : null;
  const answerPage = () => {
    const idea = answer?.idea;
    const said = answer?.message;
    // "Use another place", once this answer used one.
    const elsewhere: IdeaButton | null = answer?.near && want !== 'done' ? { label: WORDS.elsewhere, filled: false, disabled: !isOnline, onPress: ideas.askWhere } : null;
    return (
      <PageFrame title={answer?.heading || label} note={answer?.near?.label} back={base} onBack={onLeave} testId="ideas.answer">
        {idea ? <AgeLine readAt={ideas.readAt} updating={false} /> : null}
        {idea ? (
          <OneAnswer headingId={ANSWER} picture={<KindPicture look={idea.look} />} name={idea.title} line={idea.line} facts={idea.facts} source={idea.source} href={webPathForAppLink(idea.link)} busy={busy}
            go={buttonsOf(idea.actions)} another={another} elsewhere={elsewhere} status={looking ?? (trouble && !busy && !question && isOnline ? <TroubleLine trouble={trouble} /> : null)} />
        ) : trouble && !question && (!answer || over) ? <TroubleCard headingId={ANSWER} trouble={trouble} busy={busy} slow={slow} onAgain={ideas.again} onStop={ideas.stop} />
          : over ? <MessageCard headingId={ANSWER} title={WORDS.over.title} line={WORDS.over.line} status={looking ? <div className="mt-3">{looking}</div> : null}
            buttons={[{ label: WORDS.another, filled: true, disabled: !isOnline, working: busy && !question ? WORDS.another : undefined, onPress: ideas.another }]} />
            : <MessageCard headingId={ANSWER} title={said?.title ?? WORDS.unavailable.title} line={said ? said.line : WORDS.unavailable.line} note={said?.note} nearest={answer?.nearest}
              status={looking || (trouble && !busy && !question) ? <div className="mt-3">{looking ?? <TroubleLine trouble={trouble!} />}</div> : null}
              buttons={[...buttonsOf(answer?.nearest?.actions), ...(said ? buttonsOf(answer?.actions) : [{ label: WORDS.tryAgain, filled: false, working: busy ? WORDS.tryAgain : undefined, onPress: ideas.again }]), ...(elsewhere ? [elsewhere] : [])]} />}
        {over || question ? null : <OrderInstead answer={answer} onOrder={onOrder} />}
      </PageFrame>
    );
  };

  const opened = ordering && !question ? { kind: 'other' as const, name: 'order', body: (heading: string) => <OrderAnswer ideas={orders} headingId={heading} onChange={closeOrder} /> }
    : question ? { kind: 'other' as const, name: question.state, body: (heading: string) => <div id="find-question" tabIndex={-1} className="outline-none"><PlaceQuestion ideas={ideas} typed={typed} onType={setTyped} headingId={heading} /></div> }
    : busy && slow && !shown ? { kind: 'other' as const, name: 'looking', body: (heading: string) => <div className="space-y-4"><h2 id={heading} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{label}</h2><Looking onStop={onLeave} /></div> } : null;
  return (
    <div ref={box}>
      <WithDecision opened={opened} onClose={ordering && !question ? closeOrder : shown ? ideas.closeQuestion : onLeave}>
        {shown ? answerPage() : children(want && (atOnce || (busy && !question)) ? want : null)}
      </WithDecision>
    </div>
  );
}
