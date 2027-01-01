'use client';

import type { ai } from '@pantopus/api';
import { NEEDS_YOU_PATH, TAKEN_CARE_OF_PATH } from '@/lib/takenCareOf';
import { RightNow } from '@/components/dayHelp/RightNow';
import { ideaLook, useIdeaButtons } from '@/components/findingThings/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { AllSetCard, CouldNotCheckCard, NEEDS_YOU_TITLE, NeedsYouCard, NeedsYouWaiting, TakingCareLine, UndoLine } from './NeedsYouCard';
import NeedsYouPlace from './NeedsYouPlace';
import Link from './OnlineLink';
import { restingLook, rowLook } from './looks';
import { FOCUS, Row, RowList } from './parts';
import type { NeedsYou } from './useNeedsYou';
import { tablePage, useTakingCare } from './useTakingCare';
import AtHome from '@/components/homeAway/AtHome';
import HomeClock from '@/components/homeAway/HomeClock';
import TellGroup from '@/components/planMessages/TellGroup';

const LISTED = 4;

/** Beside the day, on a wide window: what Pantopus is taking care of, by name. */
function TakingCareList({ line }: { line: string }) {
  const page = useTakingCare(true, 60_000).data;
  if (!page || page.coming_up.length === 0) return <TakingCareLine label={line} href={TAKEN_CARE_OF_PATH} />;
  return <TakingCareRows page={page} line={line} />;
}

/** `path`: where the list is, with each thing under it. `repeats`: how often a row happens, by its id. */
export function TakingCareRows({ page, line, path = TAKEN_CARE_OF_PATH, repeats = {} }: { page: ai.TakenCareOf; line: string; path?: string; repeats?: Record<string, string> }) {
  const rows = page.coming_up.slice(0, LISTED);
  return (
    <section aria-labelledby="today-taking-care" className="pt-3" data-testid="today.takingCareList">
      <h2 id="today-taking-care" className="mb-2 px-1 text-[17px] font-bold text-app-text">
        <Link href={path} className={`rounded hover:underline ${FOCUS}`}>Taken care of</Link>
      </h2>
      <RowList>
        {rows.map((row) => <Row key={row.id} look={row.state === 'paused' ? restingLook(row) : rowLook(row)} title={row.title} line={row.line} tag={repeats[row.id]} href={tablePage(row) ?? `${path}/${encodeURIComponent(row.id)}`} />)}
        {page.coming_up.length > LISTED || page.paused ? <Row title={line} href={path} /> : null}
      </RowList>
    </section>
  );
}

/** Nothing needs them, and something good is on soon (`finding_things`): the same place, titled for what it is. */
function TodayIdea({ idea, onNotToday }: { idea: ai.Idea; onNotToday: () => void }) {
  const buttonsOf = useIdeaButtons({});
  // The card goes: the keyboard goes to what takes its place.
  const refuse = () => { onNotToday(); requestAnimationFrame(() => { if (document.activeElement === document.body) document.getElementById(NEEDS_YOU_TITLE)?.focus({ preventScroll: true }); }); };
  return (
    <RightNow headingId={NEEDS_YOU_TITLE} look={ideaLook(idea.look)} title={idea.title} lines={[idea.line]} facts={idea.facts} source={idea.source} href={webPathForAppLink(idea.link)}
      yes={buttonsOf(idea.actions)[0] ?? null} no={{ label: 'Not today', onPress: refuse }} />
  );
}

/** Today's Needs you, and the one line under it. `wide`: the second column of a wide window. */
export default function TodayNeeds({ needs, wide }: { needs: NeedsYou; wide: boolean }) {
  const { lead, quiet, problem, elsewhere, takingCare, undoing } = needs;
  return (
    <NeedsYouPlace reading={needs.waiting} failed={!!problem} settling={needs.settling}>
      {needs.homeClock ? <HomeClock clock={needs.homeClock} /> : null}
      {undoing ? <UndoLine title={undoing.title} onUndo={needs.undo} /> : null}
      {needs.waiting ? <NeedsYouWaiting />
        : lead ? <NeedsYouCard lead={lead} others={needs.others} rows={wide ? 2 : 0} moreHref={NEEDS_YOU_PATH} moreLine={needs.moreLine} incomplete={needs.incomplete} trying={needs.trying} onRetry={needs.retry} />
          : problem ? <CouldNotCheckCard heading title={problem.title} body={problem.line} trying={needs.trying} onRetry={needs.retry} />
            : needs.idea && !undoing ? <TodayIdea idea={needs.idea} onNotToday={needs.notToday} />
            : quiet && !undoing ? <AllSetCard title={quiet.title} body={quiet.line} />
              : elsewhere ? <section className="rounded-2xl border border-app-border bg-app-surface p-4 text-[15px] text-app-text" data-testid="needsYou.elsewhere">{elsewhere}</section>
                : null}
      {needs.away ? <AtHome away={needs.away} /> : null}
      {takingCare?.line ? (wide ? <TakingCareList line={takingCare.line} /> : <TakingCareLine label={takingCare.line} href={TAKEN_CARE_OF_PATH} />) : null}
      <TellGroup tell={needs.telling} onClose={needs.closeTelling} onSent={needs.told} />
    </NeedsYouPlace>
  );
}
