'use client';

import Link from 'next/link';
import type { ai } from '@pantopus/api';
import { NEEDS_YOU_PATH, TAKEN_CARE_OF_PATH } from '@/lib/takenCareOf';
import { AllSetCard, CouldNotCheckCard, NeedsYouCard, NeedsYouWaiting, TakingCareLine, UndoLine } from './NeedsYouCard';
import NeedsYouPlace from './NeedsYouPlace';
import { kindLook, restingLook } from './looks';
import { FOCUS, Row, RowList } from './parts';
import type { NeedsYou } from './useNeedsYou';
import { useTakingCare } from './useTakingCare';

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
        {rows.map((row) => <Row key={row.id} look={row.state === 'paused' ? restingLook(row.kind) : kindLook(row.kind)} title={row.title} line={row.line} tag={repeats[row.id]} href={`${path}/${encodeURIComponent(row.id)}`} />)}
        {page.coming_up.length > LISTED || page.paused ? <Row title={line} href={path} /> : null}
      </RowList>
    </section>
  );
}

/** Today's Needs you, and the one line under it. `wide`: the second column of a wide window. */
export default function TodayNeeds({ needs, wide }: { needs: NeedsYou; wide: boolean }) {
  const { lead, quiet, problem, elsewhere, takingCare, undoing } = needs;
  return (
    <NeedsYouPlace reading={needs.waiting} failed={!!problem} settling={needs.settling}>
      {undoing ? <UndoLine title={undoing.title} onUndo={needs.undo} /> : null}
      {needs.waiting ? <NeedsYouWaiting />
        : lead ? <NeedsYouCard lead={lead} others={needs.others} rows={wide ? 2 : 0} moreHref={NEEDS_YOU_PATH} moreLine={needs.moreLine} incomplete={needs.incomplete} trying={needs.trying} onRetry={needs.retry} />
          : problem ? <CouldNotCheckCard heading title={problem.title} body={problem.line} trying={needs.trying} onRetry={needs.retry} />
            : quiet && !undoing ? <AllSetCard title={quiet.title} body={quiet.line} />
              : elsewhere ? <section className="rounded-2xl border border-app-border bg-app-surface p-4 text-[15px] text-app-text" data-testid="needsYou.elsewhere">{elsewhere}</section>
                : null}
      {takingCare?.line ? (wide ? <TakingCareList line={takingCare.line} /> : <TakingCareLine label={takingCare.line} href={TAKEN_CARE_OF_PATH} />) : null}
    </NeedsYouPlace>
  );
}
