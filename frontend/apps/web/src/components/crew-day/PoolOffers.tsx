'use client';

import Link from 'next/link';
import { Check, Star } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { OfferTerms } from './Offers';
import { Busy, Card, Chip, CrewLine, StateCard, When, OFFER_ESTIMATE, aboutPrice, dollars, isEstimate, primaryButton, quietButton, secondaryButton } from './parts';

/** Said, and still a thing one can take back: calmer than a button that waits to be pressed. */
const saidButton = `${secondaryButton} !border-primary-600 !bg-app-info-bg`;

type Offered = crewDays.CrewDayOffered;

/**
 * The offers to a street that is one pool. Each home says for itself which ones work, as many as suit, and may star one.
 * A yes books nothing: when a crew opens its day, the home confirms the day, the work and the total there itself.
 */
export default function PoolOffers({ offers, reasons, busy, onWorks, onFirst, onReserve, held = null }: { /** This home has a reservation: it waits, or a crew is checking it. */ held?: 'open' | 'assigned' | null; /** Where this home may reserve before the crew's yes. */ onReserve?: (offer: Offered) => void; offers: Offered[]; reasons?: crewDays.CrewDayFitOrder['reasons']; busy: string; onWorks: (offer: Offered) => void; onFirst: (offer: Offered) => void }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {offers.map((offer) => {
        const { works } = offer;
        const reason = reasons?.find((one) => one.offer_id === offer.id)?.text;
        const name = offer.crew?.name ?? 'this crew';
        const which = `${name}, ${offer.date_text}`;
        const listed = offer.price_options.flatMap((o) => (o.price_cents === null ? [] : [o.price_cents]));
        // Its own price when the server says one: "From $149" is somebody else's.
        const own = works ? works.price_cents : offer.price_for_me === undefined ? undefined : offer.price_for_me?.cents ?? null;
        const cents = own !== undefined ? own : listed.length ? Math.min(...listed) : null;
        const fits = works ? works.option_label : offer.price_for_me?.label;
        const open = offer.open_day;
        return (
          <li key={offer.id}><Card className={`flex h-full flex-col gap-3 ${open ? 'border-2 !border-primary-600' : ''}`}>
            {offer.crew && <CrewLine crew={offer.crew} href={offer.crew.username ? `/b/${offer.crew.username}` : null} />}
            {(open || offer.recommended_text) && <div className="flex flex-wrap items-center gap-2">{open && <Chip tone="good">{open.booking_id ? 'Reserved' : 'Open for booking'}</Chip>}{offer.recommended_text && <Chip>Works for other homes too</Chip>}</div>}
            <div className="space-y-1">
              {/* A visit may have extras: its own page says its total. */}
              {!open?.booking_id && <p className="text-xl font-bold leading-7 tabular-nums text-app-text">{/* The server's words for this home, the same as in the comparison. An older server sends none. */}{offer.price_text ? offer.price_text : cents === null ? 'Private quote' : isEstimate(own === undefined ? offer.price_options.find((o) => o.price_cents === cents) : works ?? offer.price_for_me) ? aboutPrice(cents, own === undefined && offer.price_options.length > 1) : <>{own === undefined && offer.price_options.length > 1 ? 'From ' : ''}{dollars(cents)}{offer.tax_included && <span className="ml-2 text-sm font-normal text-app-text-secondary">including tax</span>}</>}</p>}
              {!open?.booking_id && offer.price_options.some(isEstimate) && <p className="text-sm leading-5 text-app-text-strong">{OFFER_ESTIMATE}</p>}
              {fits && !open?.booking_id && <p className="text-sm leading-5 text-app-text-secondary">For a home like yours: {fits}</p>}
              <When>{offer.date_text}, {offer.window_text}</When>
            </div>
            {reason && <p className="break-words text-sm leading-5 text-app-text">{reason}</p>}
            <OfferTerms offer={offer} noPrices={Boolean(open?.booking_id)} />
            {offer.note && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{offer.note}”</p>}
            {!offer.fits_my_home && <StateCard tone="neutral" title="Your home is outside this day" body="Its area or day doesn't fit what you said about your home." />}
            <div className="mt-auto space-y-2 pt-1">
              {open?.booking_id ? <Link href={`/app/crew-days/bookings/${open.booking_id}`} className={primaryButton}>Open my visit</Link> : open ? <><p className="text-sm leading-5 text-app-text-strong">{held === 'assigned' ? 'This day is open already. A crew is checking your reservation, so to book this one you leave that first.' : held ? 'This day is open already. If you book it, your reservation ends.' : 'You confirm the day, the work and the total there, if you like.'}</p>{held !== 'assigned' && <Link href={`/crew-day/${open.code}?via=request`} className={held ? secondaryButton : primaryButton}>Check and reserve</Link>}</> : (
                <><p className="text-sm font-medium leading-5 text-app-text">{offer.status === 'chosen' ? `${offer.crew?.name ?? 'The crew'} is checking its calendar now.${onReserve && offer.can.reserve ? " There's still a place: reserve, and you're on the day if the crew says yes." : ''}` : offer.expires_text}</p>
                  {offer.booking_open === false && offer.booking_text && <p className="text-sm leading-5 text-app-text-secondary">{offer.booking_text}</p>}
                  {offer.can.works && <button type="button" aria-pressed={Boolean(works)} aria-label={`Works for me: ${which}`} className={works ? saidButton : secondaryButton} disabled={Boolean(busy)} onClick={() => onWorks(offer)}><Busy on={busy === `works${offer.id}`}>{works && <Check className="h-4 w-4 flex-none text-primary-600" aria-hidden />}Works for me</Busy></button>}
                  {/* Below its button: nothing moves under the finger that just pressed it. */}
                  {works && <p className="text-sm leading-5 text-app-text-strong">{works.text}{works.price_state === 'asked' ? ' It counts for the crew once there is a price for you.' : ''}</p>}
                  {offer.can.works && works && <button type="button" aria-pressed={works.first} aria-label={`My first choice: ${which}`} className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={() => onFirst(offer)}><Busy on={busy === `first${offer.id}`}><Star className={`h-4 w-4 flex-none ${works.first ? 'fill-current text-app-link' : ''}`} aria-hidden />My first choice</Busy></button>}
                  {onReserve && offer.can.reserve && <button type="button" aria-label={`Reserve: ${which}`} className={primaryButton} disabled={Boolean(busy)} onClick={() => onReserve(offer)}>Reserve</button>}</>)}
            </div>
          </Card></li>
        );
      })}
    </ul>
  );
}
