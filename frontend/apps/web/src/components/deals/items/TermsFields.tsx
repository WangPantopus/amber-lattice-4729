'use client';

// The fields of an offer on an item (drawing 30): its price, how it changes hands, when, and who loads. The same for an offer
// that is sent and for one that is only discussed. A way that can't be chosen is gray, with the server's reason.

import { useState } from 'react';
import type { dealItems } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { TEXT_BUTTON } from '@/components/takenCareOf/parts';
import ClockNote from '../ClockNote';
import { Caption, Choice, FIELD, FIELDS, FieldRow, Note, OneOf } from '../parts';
import { rangeText } from '../times';
import { takeHours, timesOf, wayOf, type TermsDraft } from './terms';

/** Of the seller's next days, before "More days". */
const FIRST_DAYS = 3;
const HOUR = `min-w-0 flex-1 basis-24 max-sm:!px-2 max-sm:[&::-webkit-calendar-picker-indicator]:hidden ${FIELD}`;

export default function TermsFields({ choices, draft, onChange, free, asking, anyTime, buyer, testId = 'terms' }: {
  choices: dealItems.ItemChoices; draft: TermsDraft; onChange: (part: Partial<TermsDraft>) => void; free: boolean;
  /** "They ask $450." */ asking?: string | null; /** A pickup may leave the hour open. */ anyTime: boolean; buyer: boolean; testId?: string;
}) {
  const zone = choices.time_zone;
  const way = wayOf(choices, draft.way);
  const hours = way?.hours ?? [];
  const chosen = hours.findIndex((one) => one.starts_at === draft.when);
  const [all, setAll] = useState(false);
  const shown = all || chosen >= FIRST_DAYS ? hours : hours.slice(0, FIRST_DAYS);
  const theirs = chosen >= 0 ? hours[chosen] : null;
  const times = timesOf(draft, zone);
  const outside = theirs && times && (times.from.getTime() < Date.parse(theirs.starts_at) || times.to.getTime() > Date.parse(theirs.ends_at));
  const pick = (next: 'pickup' | 'delivery') => onChange({ way: next, when: null, day: '', from: '', to: '' });
  return (
    <>
      {free ? null : (
        <div className={FIELDS}>
          <FieldRow label="Price for the item" note={asking}>
            {(id) => <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} inputMode="decimal" autoComplete="off" value={draft.price} onChange={(event) => onChange({ price: event.target.value.replace(/[^\d.]/g, '').slice(0, 9) })} className={`w-28 min-w-0 text-right max-[260px]:w-20 ${FIELD}`} data-testid={`${testId}.price`} /></span>}
          </FieldRow>
        </div>
      )}
      <Caption>How</Caption>
      <div role="radiogroup" aria-label="How" className="space-y-2">
        {choices.ways.map((one) => (
          <Choice key={one.handoff} type="radio" name={`${testId}-way`} on={draft.way === one.handoff && one.enabled} disabled={!one.enabled} title={one.label} line={one.enabled ? (one.price_cents ? 'Comes on top of the price of the item.' : undefined) : one.why} onChange={() => pick(one.handoff)} testId={`${testId}.way.${one.handoff}`}
            under={!one.enabled && buyer && /^Add your home/.test(one.why ?? '') ? <Link href="/app/homes/new" className={TEXT_BUTTON}>Add your home</Link> : undefined} />
        ))}
      </div>
      <Caption>When</Caption>
      <div role="radiogroup" aria-label="When" className="space-y-2">
        {shown.map((one) => <Choice key={one.starts_at} type="radio" name={`${testId}-when`} on={draft.when === one.starts_at} title={one.label} onChange={() => onChange(takeHours(one, zone))} testId={`${testId}.hours`} />)}
        {hours.length > shown.length ? <button type="button" onClick={() => setAll(true)} className={TEXT_BUTTON} data-testid={`${testId}.moreDays`}>More days</button> : null}
        <Choice type="radio" name={`${testId}-when`} on={draft.when === 'other'} title={hours.length ? 'Another day or time' : 'A day and a time'} line={hours.length ? undefined : buyer ? 'They haven’t said when. Suggest a time.' : 'Suggest a time.'} onChange={() => onChange({ when: 'other' })} testId={`${testId}.other`} />
        {anyTime && draft.way === 'pickup' ? <Choice type="radio" name={`${testId}-when`} on={draft.when === 'any'} title="Any time" line="You settle the hour later, in Messages." onChange={() => onChange({ when: 'any' })} testId={`${testId}.any`} /> : null}
      </div>
      {draft.when && draft.when !== 'any' ? (
        <div className="rounded-xl border border-app-border bg-app-surface px-3.5 py-3">
          <div role="group" aria-label="Hours" className="flex flex-wrap items-center gap-2">
            {draft.when === 'other' ? <input type="date" aria-label="Day" value={draft.day} onChange={(event) => onChange({ day: event.target.value })} className={`w-full min-w-0 basis-full max-[260px]:!px-1.5 max-[260px]:!text-[14px] ${FIELD}`} data-testid={`${testId}.day`} /> : null}
            <input type="time" aria-label="From" value={draft.from} onChange={(event) => onChange({ from: event.target.value })} className={HOUR} data-testid={`${testId}.from`} /><span aria-hidden className="text-app-text-secondary">–</span>
            <input type="time" aria-label="Until" value={draft.to} onChange={(event) => onChange({ to: event.target.value })} className={HOUR} data-testid={`${testId}.to`} />
          </div>
          {theirs ? <p className={`pt-1.5 text-[14px] leading-5 ${outside ? 'font-semibold text-app-warning' : 'text-app-text-secondary'}`} data-testid={`${testId}.theirs`}>{outside ? `That’s outside ${buyer ? 'their' : 'your'} hours: ` : `${buyer ? 'Their' : 'Your'} hours: `}{rangeText(new Date(theirs.starts_at), new Date(theirs.ends_at), zone)}.</p> : null}
        </div>
      ) : null}
      <ClockNote zone={zone} at={times?.from} where="where it is" />
      {draft.way === 'pickup' && choices.loading ? (
        <div className={FIELDS}><OneOf label="Who loads it?" options={choices.loading.choices.map((one) => ({ value: (one.value ?? 'open') as TermsDraft['loading'], label: one.label }))} value={draft.loading} onChange={(loading) => onChange({ loading })} testId={`${testId}.loading`} /></div>
      ) : null}
      {draft.way === 'delivery' ? <Note>You settle where to bring it in Messages, after a yes. No address goes into an offer.</Note> : null}
    </>
  );
}
