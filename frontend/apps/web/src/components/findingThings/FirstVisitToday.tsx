'use client';

// Today for someone signed in with no address (`finding_things`): one question, four ways to answer it, and one answer.
// The open choice is in the address (`?find=eat`), so Back leaves it; the place never is.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { IdeaWant } from '@pantopus/types';
import { FirstVisit, OneAnswer, type Choice } from '@/components/dayHelp/FirstVisit';
import { LOOKS } from '@/components/dayHelp/looks';
import { FIELDS, KindPicture } from '@/components/dayHelp/pictures';
import WithDecision from '@/components/decision/WithDecision';
import { askAboutToday } from '@/components/hub/TodayAskBar';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { PageFrame, Row, RowList } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { choiceInAddress, eatLabel, WORDS } from '@/lib/findingThings';
import { ideaLook, Looking, MessageCard, stopAndStay, TroubleCard, TroubleLine, useIdeaButtons } from './parts';
import PlaceQuestion from './PlaceQuestion';
import { useIdeas } from './useIdeas';

const ANSWER = 'find-answer';

export const choicesNow = (): (Choice & { id: IdeaWant })[] => [
  { id: 'eat', look: LOOKS.food, label: eatLabel(new Date()) },
  { id: 'do', look: LOOKS.walk, label: 'Something to do' },
  { id: 'done', look: LOOKS.help, label: 'Get something done' },
  { id: 'friends', look: LOOKS.people, label: 'See friends' },
];

/** Opens one of the four choices from elsewhere on Today. */
export function openChoice(base: string, want: IdeaWant): void {
  window.history.pushState({ pantopusFind: true }, '', `${base}?find=${want}`);
}
/** The choice the address has open, followed through Back and Forward. */
export function useOpenChoice(): [IdeaWant | null, (want: IdeaWant | null) => void] {
  const [want, setWant] = useState<IdeaWant | null>(null);
  // Closed: the keyboard goes back to the choice it came from.
  const was = useRef<IdeaWant | null>(null);
  useEffect(() => {
    const from = was.current;
    was.current = want;
    if (want || !from) return;
    const timer = setTimeout(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-testid="firstVisit.${from}"]`)?.focus({ preventScroll: true }); }, 60);
    return () => clearTimeout(timer);
  }, [want]);
  useEffect(() => {
    const read = () => setWant(choiceInAddress());
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  return [want, setWant];
}

/** The same four, for a Today that already shows the person's city: under its Ask bar, which asks the question. */
export function ChoiceRows({ onChoose }: { onChoose: (want: IdeaWant) => void }) {
  return <RowList>{choicesNow().map((choice) => <Row key={choice.id} look={choice.look} title={choice.label} onOpen={() => onChoose(choice.id)} testId={`firstVisit.${choice.id}`} />)}</RowList>;
}

export default function FirstVisitToday({ base, want, onWant, top, before, after }: {
  /** This page's own address. */
  base: string;
  want: IdeaWant | null; onWant: (want: IdeaWant | null) => void;
  /** Today's title; what comes before the question; what comes after it. */
  top: ReactNode; before: ReactNode; after: ReactNode;
}) {
  const { isOnline } = useOnlineStatus();
  const leave = useCallback(() => {
    if (window.history.state?.pantopusFind && window.history.length > 1) { window.history.back(); return; }
    window.history.replaceState(null, '', base);
    onWant(null);
  }, [base, onWant]);
  const ideas = useIdeas({ onOff: leave, onOver: leave });
  const { ask, close, answer, question, trouble, busy, slow } = ideas;
  const choices = choicesNow();

  // A choice opens (a tap, a reload, Forward) and closes (Back) with the address.
  const last = useRef<IdeaWant | null>(null);
  // Gone and back (as development does on purpose): the request went with it, so it is asked again.
  useEffect(() => () => { last.current = null; }, []);
  useEffect(() => {
    if (want === last.current) return;
    last.current = want;
    if (want) { ask(want); return; }
    close();
  }, [want, ask, close]);
  const choose = (id: string) => { if (busy) return; openChoice(base, id as IdeaWant); onWant(id as IdeaWant); };

  const shown = !!want && (!!answer || (!!trouble && !question));
  // The answer is a page of its own: the keyboard and a screen reader start at its name.
  const key = shown ? `${answer?.as_of ?? trouble?.kind}` : null;
  const lastKey = useRef<string | null>(null);
  useEffect(() => {
    const from = lastKey.current;
    lastKey.current = key;
    // "Another idea" stays where it was pressed: the new one is read out in place.
    if (!key || (from && document.activeElement !== document.body && !document.activeElement?.closest('[role="dialog"]'))) return;
    window.scrollTo({ top: 0 });
    const timer = setTimeout(() => document.getElementById(ANSWER)?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(timer);
  }, [key]);

  const buttonsOf = useIdeaButtons({ onChange: leave, onAgain: ideas.again, onLocate: ideas.locate, onType: ideas.askWhere });
  const label = choices.find((choice) => choice.id === want)?.label ?? '';
  const looking = busy && slow;
  const answerPage = () => {
    const idea = answer?.idea;
    const said = answer?.message;
    // "Use another place", once this answer used one.
    const elsewhere = answer?.near && want !== 'done' ? { label: WORDS.elsewhere, disabled: !isOnline, onPress: ideas.askWhere, filled: false } : null;
    return (
      <PageFrame title={answer?.heading || label} note={answer?.near?.label} back={base} onBack={leave} testId="ideas.answer">
        {idea ? <AgeLine readAt={ideas.readAt} updating={false} /> : null}
        {idea ? (
          <OneAnswer headingId={ANSWER} picture={<KindPicture look={idea.look} />} name={idea.title} line={idea.line} facts={idea.facts} source={idea.source} href={webPathForAppLink(idea.link)} busy={busy}
            go={buttonsOf(idea.actions)} another={ideas.canAnother ? { label: WORDS.another, disabled: !isOnline, onPress: ideas.another } : null} elsewhere={elsewhere}
            status={looking && !question ? <Looking onStop={() => stopAndStay(ideas, ANSWER)} /> : trouble && !question && isOnline ? <TroubleLine trouble={trouble} /> : null} />
        ) : trouble && !question ? <div id={ANSWER} tabIndex={-1} className="outline-none"><TroubleCard trouble={trouble} busy={busy} onAgain={ideas.again} /></div>
          : <MessageCard headingId={ANSWER} title={said?.title ?? WORDS.unavailable.title} line={said ? said.line : WORDS.unavailable.line} note={said?.note} nearest={answer?.nearest}
            status={looking && !question ? <Looking className="mt-3" onStop={() => stopAndStay(ideas, ANSWER)} /> : null}
            buttons={[...buttonsOf(answer?.nearest?.actions), ...(said ? buttonsOf(answer?.actions) : [{ label: WORDS.tryAgain, filled: false, onPress: ideas.again }]), ...(elsewhere ? [elsewhere] : [])]} />}
      </PageFrame>
    );
  };

  const opened = question ? { kind: 'other' as const, name: question.state, body: (heading: string) => <PlaceQuestion key={want} ideas={ideas} headingId={heading} /> }
    : looking && !shown ? { kind: 'other' as const, name: 'looking', body: (heading: string) => <div className="space-y-4"><h2 id={heading} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{label}</h2><Looking onStop={leave} /></div> } : null;
  return (
    <WithDecision opened={opened} onClose={shown ? ideas.closeQuestion : leave}>
      {shown ? answerPage() : (
        <div className="mx-auto min-h-screen max-w-2xl px-4 pb-16 pt-6">
          {top}
          <div className="space-y-4">
            {before}
            <FirstVisit picture={FIELDS} choices={choices} onChoose={choose} askHref={askAboutToday(null)} />
            {after}
          </div>
        </div>
      )}
    </WithDecision>
  );
}
