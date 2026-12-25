'use client';

// The parts of a listing's page that come with an item's facts (drawing 29; contract 07, sections 3.3 and 4). In the server's
// words. A listing without them draws nothing here, and looks as it did.

import { Check } from 'lucide-react';
import type { dealItems } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FOCUS } from '@/components/takenCareOf/parts';
import ClockNote from '../ClockNote';

const BOX = 'mb-6 rounded-xl border border-app-border bg-app-surface p-6 max-sm:p-4';
const TITLE = 'text-lg font-semibold text-app-text mb-3';
/** "Flexible" says nothing beside hours. */
const MEETUP: Record<string, string> = { porch_pickup: 'From the porch', public_meetup: 'In a public place' };
const OWN_LOADING = { buyer: 'The buyer loads it.', seller: 'You help load.', open: 'You left open who loads it.' };
export const editPath = (listingId: string, part: string) => `/app/marketplace/${encodeURIComponent(listingId)}/edit#${part}`;

/** What its seller confirmed; for the seller also what the listing doesn't say yet. */
export function FactsCard({ item, listingId, own }: { item: dealItems.ItemBlock; listingId: string; own: boolean }) {
  if (!item.facts.length && !(own && item.missing.length)) return null;
  return (
    <section aria-labelledby="item-facts" className={BOX} data-testid="item.facts">
      <h2 id="item-facts" className={TITLE}>{own ? 'What you confirmed' : 'About this item'}</h2>
      {item.facts.length ? (
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {item.facts.map((fact) => <li key={fact.key} className="flex items-start gap-2.5 text-[15px] leading-6 text-app-text"><Check aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-app-success" strokeWidth={2.5} /><span className="min-w-0 break-words">{fact.text}</span></li>)}
        </ul>
      ) : null}
      {item.facts_note && !own ? <p className="mt-2 text-[14px] leading-5 text-app-text-secondary">{item.facts_note}</p> : null}
      {own && item.missing.length ? (
        <>
          <h3 className={`${item.facts.length ? 'mt-4' : ''} mb-1 text-[14px] font-semibold text-app-text-secondary`}>What it doesn’t say</h3>
          <ul className="divide-y divide-app-border-subtle">
            {item.missing.map((one) => (
              <li key={one.key} className="flex flex-wrap items-center justify-between gap-x-4 py-1 text-[15px] text-app-text">
                <span className="min-w-0 break-words">{one.question}</span>
                <Link href={editPath(listingId, 'facts')} className={`inline-flex min-h-[44px] items-center rounded-lg px-2 text-[15px] font-semibold text-primary-600 hover:underline ${FOCUS}`} data-testid={`item.add.${one.key}`}>Add it<span className="sr-only">: {one.label}</span></Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** When it can be picked up, whether they bring it, who loads. The exact address is never here. */
export function HandoffCard({ item, listingId, own, meetup = null, shown = false }: { item: dealItems.ItemBlock; listingId: string; own: boolean; /** Where, as the seller chose it: "porch_pickup". */ meetup?: string | null; /** The seller chose to show the exact place to everybody. */ shown?: boolean }) {
  const { handoff } = item;
  const link = `inline-flex min-h-[44px] items-center rounded-lg text-[15px] font-semibold text-primary-600 hover:underline ${FOCUS}`;
  if (!handoff) return !own ? null : (
    <section aria-labelledby="item-handoff" className={BOX} data-testid="item.handoff">
      <h2 id="item-handoff" className={TITLE}>Pickup & delivery</h2>
      <p className="text-[15px] leading-6 text-app-text-secondary">You haven’t said when it can be picked up or delivered.</p>
      <Link href={editPath(listingId, 'handoff')} className={link}>Say when</Link>
    </section>
  );
  const { pickup, delivery } = handoff;
  return (
    <section aria-labelledby="item-handoff" className={BOX} data-testid="item.handoff">
      <h2 id="item-handoff" className={TITLE}>Pickup & delivery</h2>
      <div className="space-y-3 text-[15px] leading-6 text-app-text">
        {pickup ? <div><p className="font-semibold break-words">{pickup.line}</p>{MEETUP[meetup ?? ''] ? <p className="text-app-text-secondary">{MEETUP[meetup ?? '']}</p> : null}{handoff.loading_line ? <p className="text-app-text-secondary">{own ? OWN_LOADING[handoff.loading ?? 'open'] : handoff.loading_line}</p> : null}</div> : null}
        {delivery ? (
          <div>
            <p className="font-semibold break-words">{delivery.line}</p>
            <p className="break-words text-app-text-secondary">{delivery.when}</p>
            {delivery.reach_line ? <p className={delivery.reaches_you ? 'font-semibold text-app-success' : 'text-app-warning'} data-testid="item.reach">{delivery.reach_line}</p> : null}
          </div>
        ) : null}
      </div>
      <div className="mt-2 [&>p]:!px-0"><ClockNote zone={handoff.zone} where="where it is" /></div>
      <p className="mt-2 text-[14px] leading-5 text-app-text-secondary">{shown ? (own ? 'You chose to show the exact place on this listing.' : 'The seller shows the place on this listing.') : own ? 'Your exact address isn’t shown here. You share it yourself, after you say yes to an offer.' : 'The seller shares the exact address after saying yes to an offer.'}</p>
      {own ? <Link href={editPath(listingId, 'handoff')} className={link}>Change days and hours</Link> : null}
    </section>
  );
}
