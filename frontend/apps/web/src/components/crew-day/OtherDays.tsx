'use client';

import { useState } from 'react';
import type { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { Busy, Card, Problem, When, primaryButton, quietButton, secondaryButton } from './parts';

type Other = crewDays.CrewDayOtherDay;

/**
 * Other days this crew has open, for a home that has a visit: the same work at the same total. Nothing moves without its own yes, given
 * to exactly the day, the hours, the total and the words about its card that stood there when it opened the question.
 */
export default function OtherDays({ days, crewName, stands, busy, problem, onAsk, onMove, onHide }: {
  days: Other[]; crewName: string; /** Its own day still takes place. */ stands: boolean; busy: string; problem: string; /** The question opens or closes: what was said before is over. */ onAsk: () => void; onMove: (day: Other) => Promise<boolean>; onHide: (day: Other) => void;
}) {
  // As it was read. The page looks again by itself, and a yes must not be for something else.
  const [asked, setAsked] = useState<Other | null>(null);
  const close = () => { setAsked(null); onAsk(); };
  return (
    <>
      <Card title={`Other days ${crewName} comes`}>
        <p className="text-sm leading-5 text-app-text-secondary">{stands ? 'Your visit stays as it is unless you move it.' : 'You can take one of these in place of your visit.'}</p>
        <ul className="mt-1 divide-y divide-app-border-subtle">{days.map((day) => (
          <li key={day.code} className="space-y-2 py-3 last:pb-0">
            <When>{day.date_text}, {day.window_text}</When>
            <p className="text-sm leading-5 text-app-text-strong">{day.text}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" aria-label={`Move to this day: ${day.date_text}`} className={`${secondaryButton} !w-auto min-w-[min(10rem,100%)] flex-1`} disabled={Boolean(busy)} onClick={() => { onAsk(); setAsked(day); }}>Move to this day</button>
              <button type="button" aria-label={`Not this one: ${day.date_text}`} className={quietButton} disabled={Boolean(busy)} onClick={() => onHide(day)}><Busy on={busy === `hide_${day.code}`}>Not this one</Busy></button>
            </div>
          </li>))}</ul>
        {!asked && problem && <div className="mt-3"><Problem>{problem}</Problem></div>}
      </Card>
      <BottomSheet open={asked !== null} onClose={close} title={asked ? `Move your visit to ${asked.date_text}?` : ''}>
        {asked && (
          <div className="space-y-4 pb-4">
            <When>{asked.date_text}, {asked.window_text}</When>
            <p className="text-sm leading-5 text-app-text-strong">{asked.text} {asked.price_text}.</p>
            <p className="text-sm font-medium leading-5 text-app-text">{asked.card_text}</p>
            <Problem>{problem}</Problem>
            <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void onMove(asked).then((over) => { if (over) setAsked(null); })}><Busy on={busy === 'instead'}>Yes, move it</Busy></button>
            <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={close}>{stands ? 'Keep my day' : 'Not now'}</button>
          </div>
        )}
      </BottomSheet>
    </>
  );
}
