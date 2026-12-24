'use client';

// "2 more, next by 7:40" opens this: everything that needs the person, by when. The order and the headings are the server's.

import { usePrimaryHome } from '@/lib/primaryHome';
import { NEEDS_YOU_PATH } from '@/lib/takenCareOf';
import AgeLine from './AgeLine';
import { AllSetCard, CouldNotCheckCard, NeedButtons, RowButton, UndoLine } from './NeedsYouCard';
import { PageFrame, Row, RowList, RowsWaiting, Section, TEXT_BUTTON, useSwitchedPage } from './parts';
import { useNeedsYou } from './useNeedsYou';

export default function NeedsYouPage() {
  const allowed = useSwitchedPage(NEEDS_YOU_PATH, '/app/today');
  // The same home as Today's, so both say the same.
  const home = usePrimaryHome({ enabled: allowed });
  const needs = useNeedsYou({ enabled: allowed && !home.isPending, homeId: home.data?.home?.id ?? null });
  return (
    <PageFrame title="Needs you" note={needs.pageLine} back="/app/today" testId="needsYou.screen">
      <AgeLine readAt={needs.readAt} updating={needs.updating} />
      <div {...needs.settling}>
        {!allowed || home.isPending || needs.waiting ? <RowsWaiting rows={4} label="Checking what needs you" />
          : needs.problem ? <CouldNotCheckCard title={needs.problem.title} body={needs.problem.line} trying={needs.trying} onRetry={needs.retry} />
            : needs.quiet && !needs.undoing ? <AllSetCard title={needs.quiet.title} body={needs.quiet.line} />
              : needs.elsewhere ? <p className="px-1 text-[15px] text-app-text">{needs.elsewhere}</p>
                : needs.groups.map((group) => (
                  <Section key={group.key} title={group.title}>
                    <RowList>
                      {group.needs.map((need) => {
                        const acts = need.buttons.filter((button) => button.moves && button.onPress !== need.onOpen);
                        return (
                          <Row key={need.id} look={need.look} title={need.title} line={need.line ?? need.subtitle} href={need.href} onOpen={need.onOpen} testId={`needsYou.row.${need.type}`}
                            trailing={acts.length === 1 ? <RowButton button={acts[0]} title={need.title} /> : null}
                            under={acts.length > 1 ? <NeedButtons buttons={acts.map((act) => ({ ...act, filled: false }))} title={need.title} /> : null} />
                        );
                      })}
                    </RowList>
                  </Section>
                ))}
        {needs.incomplete ? (
          <p role="status" className="flex flex-wrap items-center gap-x-2 px-1 text-[14px] text-app-text-secondary">We couldn’t check everything.
            <button type="button" onClick={needs.retry} disabled={needs.trying} className={TEXT_BUTTON}>Try again</button></p>
        ) : null}
        {/* In sight wherever on the list the task was. */}
        {needs.undoing ? <div className="sticky bottom-20 z-10 mt-2 rounded-2xl shadow-lg md:bottom-6"><UndoLine title={needs.undoing.title} onUndo={needs.undo} /></div> : null}
      </div>
    </PageFrame>
  );
}
