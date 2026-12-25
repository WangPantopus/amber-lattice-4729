'use client';

import { useState } from 'react';
import { CalendarPlus, Check, Landmark } from 'lucide-react';
import type { PlacePreview } from '@pantopus/api/endpoints/place';
import { downloadIcs } from '@/components/hub/around-you/calendar';

type TaxAppeal = NonNullable<PlacePreview['tax_appeal']>;

const DAY = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const at = (date: string) => new Date(`${date}T00:00:00Z`);

/** Two weeks before, at 9 in the morning on whatever clock the phone shows then. */
function reminderDay(date: string): string {
  const day = at(date);
  day.setUTCDate(day.getUTCDate() - 14);
  return day.toISOString().slice(0, 10);
}

/**
 * The property tax check: the next date the state prints for questioning a county's value, and a reminder in the
 * person's own calendar. Nothing is sent to us, and the event names no address.
 */
export default function TaxDeadlineCard({ appeal }: { appeal: TaxAppeal }) {
  const [added, setAdded] = useState(false);
  const by = DAY.format(at(appeal.date));
  const remind = () => {
    const day = reminderDay(appeal.date);
    downloadIcs({
      title: `Property tax: look at your county’s value, by ${by}`,
      detail: appeal.note,
      url: 'https://pantopus.com/guides/how-to-appeal-a-property-tax-value',
      local: `${day}T09:00`,
      remind: true,
      starts_at: `${day}T09:00:00Z`, ends_at: null, all_day: false, timezone: 'UTC',
    }, `property-tax-${appeal.date}`);
    setAdded(true);
  };
  return (
    <section aria-labelledby="tax-deadline-title" data-testid="tax-deadline" className="mt-4 rounded-2xl border border-app-border bg-app-surface p-5">
      <h2 id="tax-deadline-title" className="flex items-center gap-2 text-[17px] font-semibold text-app-text">
        <Landmark size={18} strokeWidth={2} className="shrink-0 text-app-text-secondary" aria-hidden />
        Next date to question your value: {by}
      </h2>
      <p className="mt-2 text-[14px] leading-[20px] text-app-text-secondary">{appeal.note}</p>
      <button
        type="button"
        onClick={remind}
        className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white transition-colors hover:bg-primary-700"
      >
        {added ? <Check size={17} strokeWidth={2.5} aria-hidden /> : <CalendarPlus size={17} strokeWidth={2.25} aria-hidden />}
        {added ? 'Open the file to add it' : `Remind me on ${DAY.format(at(reminderDay(appeal.date))).replace(/, \d{4}$/, '')}`}
      </button>
      <p className="mt-2.5 text-[12.5px] leading-[17px] text-app-text-secondary">
        It goes in your own calendar, without your address.{' '}
        <a href={appeal.source.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-app-link hover:underline">{appeal.source.name}</a>
      </p>
    </section>
  );
}
