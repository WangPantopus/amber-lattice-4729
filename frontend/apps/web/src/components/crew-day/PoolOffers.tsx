'use client';

import Link from 'next/link';
import { Check, Star } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { OfferTerms } from './Offers';
import { Busy, Card, Chip, CrewLine, StateCard, When, dollars, primaryButton, quietButton, secondaryButton } from './parts';

/** Said, and still a thing one can take back: calmer than a button that waits to be pressed. */
const saidButton = `${secondaryButton} !border-primary-600 !bg-app-info-bg`;

type Offered = crewDays.CrewDayOffered;

/**
 * The offers to a street that is one pool. Each home says for itself which ones work, as many as suit, and may star one.
 * A yes books nothing: when a crew opens its day, the home confirms the day, the work and the total there itself.
 */
export default function PoolOffers({ offers, reasons, busy, onWorks, onFirst }: { offers: Offered[]; reasons?: crewDays.CrewDayFitOrder['reasons']; busy: string; onWorks: (offer: Offered) => void; onFirst: (offer: Offered) => void }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {offers.map((offer) => {
        const { works } = offer;
        const reason = reasons?.find((one) => one.offer_id === offer.id)?.text;
        const name = offer.crew?.name ?? 'this crew';
        const which = `${name}, ${offer.date_text}`;
        const listed = offer.price_options.flatMap((o) => (o.price_cents === null ? [] : [o.price_cents]));
        const cents = works ? works.price_cents : listed.length ? Math.min(...listed) : null;
        const open = offer.open_day;
        return (
          <li key={offer.id}><Card className={`flex h-full flex-col gap-3 ${open ? 'border-2 !border-primary-600' : ''}`}>
            {offer.crew && <CrewLine crew={offer.crew} href={offer.crew.username ? `/b/${offer.crew.username}` : null} />}
            {(open || offer.recommended_text) && <div className="flex flex-wrap items-center gap-2">{open && <Chip tone="good">{open.booking_id ? 'Reserved' : 'Open for booking'}</Chip>}{offer.recommended_text && <Chip>Works for other homes too</Chip>}</div>}
            <div className="space-y-1">
              <p className="text-xl font-bold leading-7 tabular-nums text-app-text">{/* The server's words for this home, the same as in the comparison. An older server sends none. */}{offer.price_text ? offer.price_text : cents === null ? 'Private quote' : <>{!works && offer.price_options.length > 1 ? 'From ' : ''}{dollars(cents)}{offer.tax_included && <span className="ml-2 text-sm font-normal text-app-text-secondary">including tax</span>}</>}</p>
              {works?.option_label && <p className="text-sm leading-5 text-app-text-secondary">For a home like yours: {works.option_label}</p>}
              <When>{offer.date_text}, {offer.window_text}</When>
            </div>
            {reason && <p className="break-words text-sm leading-5 text-app-text">{reason}</p>}
            <OfferTerms offer={offer} />
            {offer.note && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{offer.note}”</p>}
            {!offer.fits_my_home && <StateCard tone="neutral" title="Your home is outside this day" body="Its area or day doesn't fit what you said about your home." />}
            <div className="mt-auto space-y-2 pt-1">
              {open?.booking_id ? <Link href={`/app/crew-days/bookings/${open.booking_id}`} className={primaryButton}>Open my visit</Link> : open ? <><p className="text-sm leading-5 text-app-text-strong">You confirm the day, the work and the total there, if you like.</p><Link href={`/crew-day/${open.code}?via=request`} className={primaryButton}>Check and reserve</Link></> : (
                <><p className="text-sm font-medium leading-5 text-app-text">{offer.expires_text}</p>
                  {offer.booking_open === false && offer.booking_text && <p className="text-sm leading-5 text-app-text-secondary">{offer.booking_text}</p>}
                  {works && <p className="text-sm leading-5 text-app-text-strong">{works.text}{works.price_state === 'asked' ? ' It counts for the crew once there is a price for you.' : ''}</p>}
                  {offer.can.works && <button type="button" aria-pressed={Boolean(works)} aria-label={`Works for me: ${which}`} className={works ? saidButton : secondaryButton} disabled={Boolean(busy)} onClick={() => onWorks(offer)}><Busy on={busy === `works${offer.id}`}>{works && <Check className="h-4 w-4 flex-none text-primary-600" aria-hidden />}Works for me</Busy></button>}
                  {offer.can.works && works && <button type="button" aria-pressed={works.first} aria-label={`My first choice: ${which}`} className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={() => onFirst(offer)}><Busy on={busy === `first${offer.id}`}><Star className={`h-4 w-4 flex-none ${works.first ? 'fill-current text-app-link' : ''}`} aria-hidden />My first choice</Busy></button>}</>)}
            </div>
          </Card></li>
        );
      })}
    </ul>
  );
}
