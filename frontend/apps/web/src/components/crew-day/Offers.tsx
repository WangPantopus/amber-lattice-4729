'use client';

import { ThumbsUp } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { Busy, Card, Chip, CrewLine, Rows, StateCard, When, OFFER_ESTIMATE, aboutPrice, dollars, isEstimate, primaryButton, quietButton, secondaryButton } from './parts';

type Offered = crewDays.CrewDayOffered;

/** A crew's terms, the same rows in every offer so two can be set beside each other. */
/** `noPrices`: this home has its visit on it, with a total of its own there. The list beside it would only name other sums. */
export function OfferTerms({ offer, noPrices = false }: { noPrices?: boolean; offer: Pick<crewDays.CrewDayOfferTerms, 'price_options' | 'add_ons' | 'needs_text' | 'included' | 'excluded' | 'outside_only' | 'prep_note' | 'rain_date'> }) {
  const line = (list: string[]) => list.join(', ');
  return (
    <Rows rows={[...(noPrices ? [] : offer.price_options).map((o) => ({ label: o.label, value: o.price_cents === null ? 'Private quote' : isEstimate(o) ? aboutPrice(o.price_cents) : dollars(o.price_cents) })), ...(noPrices ? [] : offer.add_ons).map((o) => ({ label: `Extra: ${o.label}`, value: o.price_cents === null ? 'Private quote' : `+${dollars(o.price_cents)}` })),
      { label: 'Trip', value: offer.needs_text }, { label: 'Included', value: line(offer.included) || 'Not said' }, ...(offer.excluded.length ? [{ label: 'Not included', value: line(offer.excluded) }] : []),
      ...(offer.outside_only ? [{ label: 'At home', value: "You don't need to be there" }] : []), ...(offer.prep_note ? [{ label: 'Before the visit', value: offer.prep_note }] : []), ...(offer.rain_date ? [{ label: 'Rain date', value: `${offer.rain_date.date_text}, ${offer.rain_date.window_text}` }] : [])]} />
  );
}

/**
 * The offers to one request, to compare. Asking a crew to confirm opens nothing and books nobody: that crew checks its
 * calendar first. The other offers stay until they run out on their own.
 */
export default function Offers({ offers, reasons, waiting = false, closed = false, busy, onChoose, onChangeMind, onRecommend, onAskAgain }: {
  offers: Offered[]; reasons?: crewDays.CrewDayFitOrder['reasons']; /** Paid routes are closed: no crew can be asked to confirm. */ closed?: boolean; /** One crew is checking its calendar, so nobody else can be asked yet. */ waiting?: boolean; busy: string; onChoose: (offer: Offered) => void; onChangeMind: (offer: Offered) => void; onRecommend: (offer: Offered) => void; onAskAgain: (offer: Offered) => void;
}) {
  const lowest = (offer: Offered) => { const prices = offer.price_options.flatMap((o) => (o.price_cents === null ? [] : [o.price_cents])); return prices.length ? Math.min(...prices) : null; };
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {offers.map((offer) => {
        const reason = reasons?.find((one) => one.offer_id === offer.id)?.text;
        const name = offer.crew?.name ?? 'This crew';
        const from = lowest(offer);
        const ended = offer.status === 'expired';
        return (
          <li key={offer.id}><Card className={`flex h-full flex-col gap-3 ${offer.status === 'chosen' ? 'border-2 !border-primary-600' : ''}`}>
            {offer.crew && <CrewLine crew={offer.crew} href={offer.crew.username ? `/b/${offer.crew.username}` : null} />}
            <div className="flex flex-wrap items-center gap-2">
              {offer.status === 'chosen' && <Chip tone="info">Checking its calendar</Chip>}{ended && <Chip>Ended</Chip>}{offer.recommended_text && <Chip tone="good">{offer.recommended_text}</Chip>}
            </div>
            <div className="space-y-1">
              <p className="text-xl font-bold leading-7 tabular-nums text-app-text">{/* The server's words for this home, the same as in the comparison. An older server sends none. */}{offer.price_text ? offer.price_text : from === null ? 'Private quote' : offer.price_options.some(isEstimate) ? aboutPrice(from, offer.price_options.length > 1) : <>{offer.price_options.length > 1 ? 'From ' : ''}{dollars(from)}{offer.tax_included && <span className="ml-2 text-sm font-normal text-app-text-secondary">including tax</span>}</>}</p>
              {offer.price_options.some(isEstimate) && <p className="text-sm leading-5 text-app-text-strong">{OFFER_ESTIMATE}</p>}
              <When>{offer.date_text}, {offer.window_text}</When>
            </div>
            {reason && <p className="break-words text-sm leading-5 text-app-text">{reason}</p>}
            <OfferTerms offer={offer} />
            {offer.note && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{offer.note}”</p>}
            {!offer.fits_my_home && <StateCard tone="neutral" title="Your home is outside this day" body="Its area or day doesn't fit what you said about your home." />}
            <div className="mt-auto space-y-2 pt-1">
              <p className="text-sm font-medium leading-5 text-app-text">{offer.status === 'chosen' && offer.confirm_by_text ? `They answer by ${offer.confirm_by_text}` : offer.waits_for_pantopus ? 'Pantopus still looks for somebody on duty that day' : offer.expires_text}</p>
              {offer.can.choose && !closed && <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => onChoose(offer)}>Ask {name} to confirm</button>}
              {offer.can.recommend && <button type="button" aria-pressed={offer.recommended_by_me} className={secondaryButton} disabled={Boolean(busy)} onClick={() => onRecommend(offer)}><Busy on={busy === `recommend${offer.id}`}><ThumbsUp className="h-4 w-4 flex-none" aria-hidden />{offer.recommended_by_me ? 'You recommend this' : `Recommend ${name}`}</Busy></button>}
              {waiting && offer.status === 'pending' && !offer.can.choose && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">This crew can be asked if the other one says no.</p>}
              {offer.choose_text && !waiting && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{offer.choose_text}</p>}
              {offer.can.change_mind && <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={() => onChangeMind(offer)}><Busy on={busy === `change${offer.id}`}>Change my mind</Busy></button>}
              {offer.can.ask_again && <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => onAskAgain(offer)}><Busy on={busy === `again${offer.id}`}>Ask {name} if they&apos;re still free</Busy></button>}
              {offer.asked_again && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">You asked if they&apos;re still free. A fresh offer would have its own price and end.</p>}
            </div>
          </Card></li>
        );
      })}
    </ul>
  );
}
