'use client';

// "Your time": from when until when, on the clock at the task; the day only when it isn't one day. The end follows the start
// by the task's own length until it is changed. The same for a bid, an offer and an answer.

import { ENDS_FIRST, oneDay, timeState, type BidGig, type TypedTime } from './bid';
import { FIELD } from './parts';
import { fromField, otherClock, timeField } from './times';

const HOUR = `min-w-0 max-w-[8rem] flex-1 !px-2 [&::-webkit-calendar-picker-indicator]:hidden max-[260px]:max-w-none max-[260px]:basis-full max-[260px]:!px-1 max-[260px]:!text-[14px] ${FIELD}`;

export default function TimeFields({ gig, value, onChange, label = 'Your time', chose = 'The poster chose', testId = 'bid' }: {
  gig: BidGig; value: TypedTime; onChange: (part: Partial<TypedTime>) => void; label?: string; /** "You chose", for the poster themself. */ chose?: string; testId?: string;
}) {
  const { times, backwards, outside, chosen } = timeState(gig, value);
  const setFrom = (from: string) => {
    const at = value.day && from ? fromField(`${value.day}T${from}`, gig.zone) : null;
    onChange({ from, ...(at && gig.hours && !value.ownEnd ? { to: timeField(new Date(at.getTime() + gig.hours * 3600000), gig.zone) } : {}) });
  };
  const clock = otherClock(gig.zone, times?.from ?? new Date(gig.opens ?? Date.now()));
  return (
    <div className="px-3.5 py-2">
      <div role="group" aria-label={label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <span className="text-[15px] text-app-text">{label}</span>
        <span className="flex min-w-0 flex-1 basis-[14.5rem] flex-wrap items-center justify-end gap-1.5 max-[260px]:basis-full">
          {oneDay(gig) ? null : <input type="date" aria-label="Day" value={value.day} onChange={(event) => onChange({ day: event.target.value })} className={`basis-full ${FIELD}`} data-testid={`${testId}.day`} />}
          <input type="time" aria-label="From" value={value.from} onChange={(event) => setFrom(event.target.value)} className={HOUR} data-testid={`${testId}.from`} />
          <span aria-hidden className="text-app-text-secondary">–</span>
          <input type="time" aria-label="Until" value={value.to} onChange={(event) => onChange({ to: event.target.value, ownEnd: !!event.target.value })} className={HOUR} data-testid={`${testId}.to`} />
        </span>
      </div>
      {backwards ? <p className="pt-1 text-[14px] font-semibold leading-5 text-app-warning">{ENDS_FIRST}</p> : null}
      {chosen ? <p className={`pt-1 text-[14px] leading-5 ${outside ? 'font-semibold text-app-warning' : 'text-app-text-secondary'}`}>{outside ? `That’s outside the time ${chose === 'You chose' ? 'you' : 'the poster'} chose: ` : `${chose} `}{chosen}.</p> : null}
      {clock ? <p className="pt-1 text-[14px] leading-5 text-app-text-secondary" data-testid={`${testId}.clock`}>Times are at the task: {clock}.</p> : null}
    </div>
  );
}
