'use client';

// What a customer can do with one service. Everything here is already public on the business's page: the server leaves a way out the moment
// its phone, address, hours or website is taken off.

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import type { InquirySource } from '@pantopus/api';
import type { BusinessHours, BusinessLocation, ServiceWay } from '@pantopus/types';
import BottomSheet from '@/components/ui/BottomSheet';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { AskForQuoteButton, bookPath, useAskForQuote, type ServiceItem } from './AskForQuote';
import type { SpecialDay } from './HolidayHours';
import LocationsHours from './LocationsHours';

export interface WalkInPlace { name: string; locations: BusinessLocation[]; hours: BusinessHours[]; specialHours: SpecialDay[] }

const books = (way: ServiceWay) => way.key === 'book' || way.key === 'request_time';
const bookingOf = (way: ServiceWay) => bookPath({ id: '', name: '', book_url: way.url });
const placesOf = (way: ServiceWay, locations: BusinessLocation[]) => locations.filter((at) => way.location_ids?.includes(at.id));

/** The ways this page knows and can really open, in the server's order. None: the service looks as it always has. */
export function shownWays(ways: ServiceWay[] | null | undefined, place: Pick<WalkInPlace, 'locations'>): ServiceWay[] {
  return (ways ?? []).filter((way) => (books(way) ? bookingOf(way)
    : way.key === 'walk_in' ? placesOf(way, place.locations).length
    : way.key === 'call' ? way.phone
    : way.key === 'provider_page' ? safeHttpUrl(way.url)
    : way.key === 'estimate'));
}

/** The words of a way, the same on the page and in the business's own preview. */
export function WayWords({ way, signedIn }: { way: ServiceWay; signedIn: boolean }) {
  const detail = [way.detail, way.needs_sign_in && !signedIn ? 'Sign in first' : null].filter(Boolean).join(' · ');
  return (
    <span className="min-w-0 break-words">
      <span className="block text-sm font-semibold">{way.label}</span>
      {detail && <span className="block text-xs font-normal opacity-90">{detail}</span>}
    </span>
  );
}

const ROW = 'flex min-h-11 w-full items-center rounded-lg px-3 py-1.5 text-left disabled:opacity-60';
const MAIN = `${ROW} bg-violet-600 text-white hover:bg-violet-700`;
const OTHER = `${ROW} border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100`;

/** Everything a customer can do with a service, one under the other. Without `businessId` an estimate starts on the business's page (`pageHref`). */
export function ServiceWayList({ service, itemId, ways, place, businessId, signedIn, confirm, getSource, back, pageHref }: {
  service: string;
  itemId?: string;
  ways: ServiceWay[];
  place: WalkInPlace;
  businessId?: string;
  signedIn: boolean;
  confirm?: () => Promise<boolean>;
  getSource?: () => InquirySource | null;
  /** Where signing in for an estimate comes back to. */
  back?: string;
  pageHref?: string;
}) {
  const quote = useAskForQuote({ businessId: businessId ?? '', signedIn, confirm, getSource });
  const [walkIn, setWalkIn] = useState<ServiceWay | null>(null);

  const draw = (way: ServiceWay): ReactNode => {
    const words = <WayWords way={way} signedIn={signedIn} />;
    const book = books(way) ? bookingOf(way) : null;
    const site = way.key === 'provider_page' ? safeHttpUrl(way.url) : null;
    if (book) return <Link href={book} className={MAIN} data-testid={`book-${itemId ?? 'service'}`}>{words}</Link>;
    if (site) return <a href={site} target="_blank" rel="noopener noreferrer" data-cta="cta_website" className={OTHER}>{words}<span className="sr-only"> (opens in a new tab)</span></a>;
    if (way.key === 'call') return <a href={`tel:${way.phone}`} className={OTHER}>{words}</a>;
    if (way.key === 'walk_in') return <button type="button" onClick={() => setWalkIn(way)} aria-haspopup="dialog" className={OTHER}>{words}</button>;
    if (way.key !== 'estimate') return null;
    if (!businessId) return pageHref ? <Link href={pageHref} className={OTHER}>{words}</Link> : null;
    return <button type="button" onClick={() => void quote.ask(itemId, back)} disabled={quote.busy} data-testid={`ask-quote-${itemId ?? 'service'}`} className={OTHER}>{words}</button>;
  };

  return (
    <div className="mt-3">
      <ul className="space-y-2" aria-label={`What you can do with ${service}`} data-testid="service-ways">
        {ways.map((way) => <li key={way.key}>{draw(way)}</li>)}
      </ul>
      {walkIn && (
        <BottomSheet open onClose={() => setWalkIn(null)} title={walkIn.label} subhead={service}>
          <p className="mb-4 text-sm text-app-text-secondary">{[walkIn.detail, 'This doesn’t hold a place for you.'].filter(Boolean).join('. ')}</p>
          <LocationsHours businessName={place.name} locations={placesOf(walkIn, place.locations)} hours={place.hours} specialHours={place.specialHours} />
        </BottomSheet>
      )}
    </div>
  );
}

/**
 * A service's one button: Book where it can be booked online, otherwise Ask for a quote, as the server says. Where the business chose more
 * ways for it, those in place of both.
 */
export function ServiceAction({ item, businessId, signedIn, canAskQuote, confirm, getSource, place }: {
  item: ServiceItem;
  businessId: string;
  signedIn: boolean;
  /** The business's own answer: a service's button needs both. */
  canAskQuote: boolean;
  confirm?: () => Promise<boolean>;
  getSource?: () => InquirySource | null;
  /** The business's name, places and hours as its page has them, for "Walk in". */
  place: WalkInPlace;
}) {
  const pathname = usePathname();
  const ways = shownWays(item.ways, place);
  if (ways.length) {
    return (
      <ServiceWayList service={item.name} itemId={item.id} ways={ways} place={place} businessId={businessId} signedIn={signedIn} confirm={confirm}
        getSource={getSource} back={`${pathname}?item=${encodeURIComponent(item.id)}`} />
    );
  }
  const book = bookPath(item);
  if (book) {
    return (
      <div className="mt-3">
        <Link href={book} className="flex h-10 items-center justify-center rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700"
          data-testid={`book-${item.id}`} aria-label={`Book ${item.name}`}>Book</Link>
        {item.booking?.pay_text && <p className="mt-1 text-center text-xs text-app-text-secondary">{item.booking.pay_text}</p>}
      </div>
    );
  }
  if (!item.can_ask_quote || !canAskQuote) return null;
  return (
    <AskForQuoteButton businessId={businessId} itemId={item.id} signedIn={signedIn} confirm={confirm} getSource={getSource}
      className="mt-3 flex h-10 w-full items-center justify-center rounded-lg border border-violet-200 bg-violet-50 text-sm font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-60" />
  );
}
