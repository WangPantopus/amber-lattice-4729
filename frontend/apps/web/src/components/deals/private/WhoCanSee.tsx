'use client';

// "Who can see it" on the listing form (drawings 38 and 79; contract 08, section 7). A public listing is chosen until somebody chooses otherwise. One that isn't
// offered keeps its line and says why, with a way to do something about it where there is one.

import { useEffect, useId } from 'react';
import type { privateItems } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, FOCUS, QUIET_BUTTON } from '@/components/takenCareOf/parts';
import WindowFields, { type DayWindow } from '../WindowFields';
import { ANOTHER } from '../items/draft';
import { Caption, Choice, FIELD, FIELDS, FieldRow, InfoCard, Note, OneOf, dollarsOf } from '../parts';
import { statusOf } from '../words';
import { useAudiences } from './usePrivate';

export const WAYS: Record<string, { label: string; href: string }> = { home: { label: 'Verify your home', href: '/app/homes' }, payouts: { label: 'Set them up', href: '/app/settings/payments' } };

/** The switch went off while somebody was choosing: the server has no word for it any more, so these are ours. */
const GONE: privateItems.AudienceBlocked = { title: 'Private matches are off right now', line: 'Nothing was posted, and it isn’t public.', note: 'Your photos and answers stay here.', buttons: [{ kind: 'public', label: 'Review as a public listing' }] };

/**
 * What stands under a choice that can't be had (17-founder-review.md, 1.1): the reason, that nothing went up, and what to do. "Private match" stays chosen; only
 * the last button here opens the form as a public one, and only that form's own button posts it.
 */
function StandsStill({ said, onCategory, onPublic }: { said: privateItems.AudienceBlocked; onCategory: () => void; onPublic: () => void }) {
  return (
    <div className="space-y-2">
      <InfoCard tone="warn" title={said.title} line={said.line} status testId="audience.blocked">
        <div className="mt-2.5 space-y-2">
        {said.buttons.map(({ kind, label }, i) => {
          // What keeps it private comes first and is filled (drawing 79).
          const look = `min-h-[44px] w-full ${i === 0 && kind !== 'public' ? FILLED_BUTTON : QUIET_BUTTON}`;
          if (kind === 'public') return <button key={kind} type="button" onClick={onPublic} className={look} data-testid="audience.asPublic">{label}</button>;
          if (kind === 'category') return <button key={kind} type="button" onClick={onCategory} className={look} data-testid="audience.category">{label}</button>;
          // In another tab: what was typed and the photos stay on this one.
          return WAYS[kind] ? <a key={kind} href={WAYS[kind].href} target="_blank" rel="noopener" className={look} data-testid={`audience.${kind}`}>{label}<span className="sr-only"> (opens a new tab)</span></a> : null;
        })}
        </div>
      </InfoCard>
      <Note>{said.note}</Note>
    </div>
  );
}

export default function WhoCanSee({ category, free, value, onChange, onStuck, onCategory }: {
  category: string; free: boolean; value: privateItems.Audience; onChange: (value: privateItems.Audience) => void;
  /** "Private match" is chosen and can't be had: nothing may be posted. It never becomes public by itself. */ onStuck: (stuck: boolean) => void; onCategory: () => void;
}) {
  const name = useId();
  const asked = useAudiences(category || null, free, true);
  const gone = asked.isError && statusOf(asked.error) === 404;
  const read = asked.data;
  const hidden = read?.audiences.find((one) => one.value === 'private');
  const said = value !== 'private' ? null : gone ? GONE : hidden && !hidden.offered ? hidden.blocked ?? { ...GONE, title: hidden.why ?? GONE.title } : null;
  const stuck = said !== null;
  useEffect(() => {
    onStuck(stuck);
    return () => onStuck(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each change
  }, [stuck]);
  const still = said ? <StandsStill said={said} onCategory={onCategory} onPublic={() => onChange('public')} /> : null;
  // Without the server's word there is nothing to choose: it is a public listing, as it always was.
  if (!read || gone) return still;
  return (
    <div className="space-y-2.5">
      <section role="radiogroup" aria-labelledby={name} className="space-y-2.5" data-testid="audience">
        <Caption id={name}>{read.title}</Caption>
        {read.audiences.map((one) => {
          const chosen = value === one.value;
          const way = one.offered || chosen || !one.needs ? undefined : WAYS[one.needs];
          return (
            <Choice key={one.value} type="radio" name={`${name}-who`} on={chosen} title={one.label} disabled={!one.offered && !chosen} onChange={() => onChange(one.value)} testId={`audience.${one.value}`}
              line={<>{one.line}{one.why && !chosen ? <span className="mt-0.5 block text-app-warning">{one.why}</span> : null}</>}
              under={way ? <Link href={way.href} className={`inline-flex min-h-[44px] items-center rounded-lg font-semibold text-primary-600 hover:underline ${FOCUS}`}>{way.label}<span aria-hidden>&nbsp;›</span></Link> : undefined} />
          );
        })}
      </section>
      {still ?? <Note>{read.note}</Note>}
    </div>
  );
}

export interface PrivateTerms { min: string; windows: DayWindow[]; access: 'porch_pickup' | 'person_present' }
export const NO_PRIVATE_TERMS: PrivateTerms = { min: '', windows: [{ days: [6, 7], from: '09:00', to: '12:00' }], access: 'porch_pickup' };

/** What only a private match asks: the least, when it can be collected, and how. */
export function PrivateTermsFields({ terms, onChange, priceCents, sum, settled, wrong }: { /** What is left of the least offer, in the server's words, and whether it is of what stands in the field now. */ sum: string | null; settled: boolean; wrong?: string; terms: PrivateTerms; onChange: (part: Partial<PrivateTerms>) => void; /** null: it is free, or no price yet. */ priceCents: number | null }) {
  return (
    <div className="space-y-2.5" data-testid="privateTerms">
      {priceCents ? (
        <div className={FIELDS}>
          <FieldRow label="Minimum after fees" hint={wrong} note={<>{sum && terms.min.trim() ? <span role="status" className={`mb-1 block font-semibold text-app-text ${settled ? '' : 'opacity-50'}`} data-testid="privateTerms.sum">{sum}</span> : null}{`Offers that leave you less are turned away. ${terms.min.trim() ? '' : `Left empty, that’s every offer under ${dollarsOf(priceCents)}. `}Only you see this.`}</>}>
            {(id) => <span className="flex min-w-0 max-w-full items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} inputMode="decimal" autoComplete="off" placeholder="None" value={terms.min} onChange={(event) => onChange({ min: event.target.value.replace(/[^\d.]/g, '').slice(0, 8) })} className={`w-28 min-w-0 shrink text-right ${FIELD}`} data-testid="privateTerms.min" /></span>}
          </FieldRow>
        </div>
      ) : null}
      <Caption>Pickup</Caption>
      <WindowFields windows={terms.windows} onChange={(windows) => onChange({ windows })} added={ANOTHER} testId="privateTerms.pickup" />
      <div className={FIELDS}><OneOf label="How do they get it?" options={[{ value: 'porch_pickup', label: 'Left on the porch' }, { value: 'person_present', label: 'I’ll hand it over' }]} value={terms.access} onChange={(access) => onChange({ access })} testId="privateTerms.access" /></div>
      <Note>A private match is collected. Delivery and loading aren’t part of it.</Note>
    </div>
  );
}
