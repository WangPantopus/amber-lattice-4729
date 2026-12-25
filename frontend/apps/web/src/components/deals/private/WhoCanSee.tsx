'use client';

// "Who can see it" on the listing form (drawing 38; contract 08, section 7). A public listing is chosen until somebody chooses otherwise. One that isn't
// offered keeps its line and says why, with a way to do something about it where there is one.

import { useEffect, useId } from 'react';
import type { privateItems } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FOCUS } from '@/components/takenCareOf/parts';
import WindowFields, { type DayWindow } from '../WindowFields';
import { ANOTHER } from '../items/draft';
import { Caption, Choice, FIELD, FIELDS, FieldRow, Note, OneOf, dollarsOf } from '../parts';
import { useAudiences } from './usePrivate';

export const WAYS: Record<string, { label: string; href: string }> = { home: { label: 'Verify your home', href: '/app/homes' }, payouts: { label: 'Set them up', href: '/app/settings/payments' } };

export default function WhoCanSee({ category, free, value, onChange, onBlocked }: { category: string; free: boolean; value: privateItems.Audience; onChange: (value: privateItems.Audience) => void; /** "Private match" is chosen and isn't offered any more: why, or null. It never becomes public by itself. */ onBlocked: (why: string | null) => void }) {
  const name = useId();
  const read = useAudiences(category || null, free, true).data;
  const hidden = read?.audiences.find((one) => one.value === 'private');
  const lost = value === 'private' && hidden && !hidden.offered ? hidden.why ?? '' : null;
  useEffect(() => {
    onBlocked(lost);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each reason
  }, [lost]);
  // Without the server's word there is nothing to choose: it is a public listing, as it always was.
  if (!read) return null;
  return (
    <section role="radiogroup" aria-labelledby={name} className="space-y-2.5" data-testid="audience">
      <Caption id={name}>{read.title}</Caption>
      {read.audiences.map((one) => {
        const way = one.offered || !one.needs ? undefined : WAYS[one.needs];
        return (
          <Choice key={one.value} type="radio" name={`${name}-who`} on={value === one.value} title={one.label} disabled={!one.offered} onChange={() => onChange(one.value)} testId={`audience.${one.value}`}
            line={<>{one.line}{one.why ? <span className="mt-0.5 block text-app-warning">{one.why}</span> : null}</>}
            under={way ? <Link href={way.href} className={`inline-flex min-h-[44px] items-center rounded-lg font-semibold text-primary-600 hover:underline ${FOCUS}`}>{way.label}<span aria-hidden>&nbsp;›</span></Link> : undefined} />
        );
      })}
      <Note>{read.note}</Note>
    </section>
  );
}

export interface PrivateTerms { min: string; windows: DayWindow[]; access: 'porch_pickup' | 'person_present' }
export const NO_PRIVATE_TERMS: PrivateTerms = { min: '', windows: [{ days: [6, 7], from: '09:00', to: '12:00' }], access: 'porch_pickup' };

/** What only a private match asks: the least, when it can be collected, and how. */
export function PrivateTermsFields({ terms, onChange, priceCents }: { terms: PrivateTerms; onChange: (part: Partial<PrivateTerms>) => void; /** null: it is free, or no price yet. */ priceCents: number | null }) {
  return (
    <div className="space-y-2.5" data-testid="privateTerms">
      {priceCents ? (
        <div className={FIELDS}>
          <FieldRow label="Minimum after fees" note={`Offers that leave you less are turned away. Left empty, that’s every offer under ${dollarsOf(priceCents)}. Only you see this.`}>
            {(id) => <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} inputMode="decimal" autoComplete="off" placeholder="None" value={terms.min} onChange={(event) => onChange({ min: event.target.value.replace(/[^\d.]/g, '').slice(0, 8) })} className={`w-28 text-right ${FIELD}`} data-testid="privateTerms.min" /></span>}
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
