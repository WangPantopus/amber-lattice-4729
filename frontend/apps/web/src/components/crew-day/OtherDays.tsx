'use client';

import type { RefObject } from 'react';
import type { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { Busy, Card, Problem, When, primaryButton, quietButton, secondaryButton } from './parts';

type Other = crewDays.CrewDayOtherDay;

export function otherDaysOf(visit: crewDays.CrewDayVisit) {
  const { agreement, day, instead, walk_up: walk } = visit;
  if (!agreement || walk || visit.paid_routes?.open === false || !['booked', 'new_dates'].includes(visit.status)) return [];
  // Moving a package would need another scope, tax check and price agreement.
  if (day.price_options.some((option) => 'package' in option && option.package != null)
    || agreement.items.some((item) => 'tax_basis' in item || 'scope' in item)) return [];
  return (instead ?? []).filter((item) => item.code && item.code !== day.code && item.same_price === true
    && item.total_cents === agreement.total_cents && item.total_cents > 0 && item.text && item.card_text && item.price_text
    && item.date && item.date_text && item.window_start && item.window_end && item.window_text
    && ['kept', 'again', 'now', 'later'].includes(item.hold)
    // Its yes has to be to the very sum and words that stand here.
    && Boolean(item.yes?.shown) && item.yes.total_cents === item.total_cents && item.yes.text === item.card_text);
}

/**
 * Other days this crew has open, for a home that has a visit: the same work at the same total. Nothing moves without its own yes.
 * `beside`: the crew named dates of its own for this home, so there are two ways to answer.
 */
export default function OtherDays({ days, crewName, stands, beside, busy, problem, box, onPick, onHide }: {
  days: Other[]; crewName: string; /** Its own day still takes place. */ stands: boolean; beside: boolean; busy: string; problem: string; box: RefObject<HTMLDivElement | null>; onPick: (day: Other) => void; onHide: (day: Other) => void;
}) {
  return (
    <div ref={box} tabIndex={-1} className="scroll-mt-20 outline-none"><Card title={`Other days ${crewName} comes`}>
      {problem && <div className="mb-3"><Problem>{problem}</Problem></div>}
      {days.length > 0 && <p className="text-sm leading-5 text-app-text-secondary">{stands ? 'Your visit stays as it is unless you move it. Review the date and any change to your card hold first.' : beside ? "Take one of these, or pick the crew's new date above. Hiding a day doesn't answer the crew." : 'You can take one of these in place of your visit.'}</p>}
      <ul className="mt-1 divide-y divide-app-border-subtle">{days.map((day) => (
        <li key={day.code} className="space-y-2 py-3 last:pb-0">
          <When>{day.date_text}, {day.window_text}</When>
          <p className="text-sm leading-5 text-app-text-strong">{day.text}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-label={`Move to this day: ${day.date_text}`} className={`${secondaryButton} !w-auto min-w-[min(10rem,100%)] flex-1`} disabled={Boolean(busy)} onClick={() => onPick(day)}>Move to this day</button>
            <button type="button" aria-label={`Not this one: ${day.date_text}`} className={quietButton} disabled={Boolean(busy)} onClick={() => onHide(day)}>Not this one</button>
          </div>
        </li>))}</ul>
    </Card></div>
  );
}

/** The question, for exactly the day, the hours, the total and the words about the card that stood there when it was opened. */
export function MoveQuestion({ day, stands, busy, onMove, onClose }: { day: Other | null; stands: boolean; busy: boolean; onMove: (day: Other) => void; onClose: () => void }) {
  // Once it is on its way, closing it wouldn't stop it.
  const close = () => { if (!busy) onClose(); };
  return (
    <BottomSheet open={day !== null} onClose={close} title={day ? `Move your visit to ${day.date_text}, ${day.window_text}?` : ''}>
      {day && (
        <div className="space-y-4 pb-4">
          <p className="text-sm leading-5 text-app-text-strong">{day.text} {day.price_text}.</p>
          <p className="text-sm font-medium leading-5 text-app-text">{day.card_text}</p>
          <button type="button" className={primaryButton} disabled={busy} onClick={() => onMove(day)}><Busy on={busy}>Yes, move it</Busy></button>
          <button type="button" className={secondaryButton} disabled={busy} onClick={close}>{stands ? 'Keep my day' : 'Not now'}</button>
        </div>
      )}
    </BottomSheet>
  );
}
