'use client';

import Link from 'next/link';
import { crewDays } from '@pantopus/api';
import { authPageHref } from '@/lib/auth-utils';
import { launchFeatures, webFeatureFlags } from '@/lib/featureFlags';
import { primaryButton } from './parts';

const textLink = 'inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold text-app-link hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500';

/** Both ways' totals in the server's own line. Nothing where there is nothing to compare: a home isn't told why. */
export function BothWays({ price, of = null }: { price: Pick<crewDays.CrewDayOption, 'compare'> | null; /** Which price it is, where there are several. */ of?: string | null }) {
  return price?.compare ? <p className="text-[0.9375rem] leading-6 text-app-text-strong">{of && `${of}: `}{price.compare.text}</p> : null;
}

/**
 * The same work without the street: the crew's own booking page, or a message to it that is written but not sent. A quiet
 * second way while the day takes homes, the main one (`main`) once it doesn't. It books nothing and changes no visit.
 */
export default function ByItself({ way, back, signedIn, main = false }: { way: crewDays.CrewDayByItself | null | undefined; /** Where the conversation leads back to. */ back: string; signedIn: boolean; main?: boolean }) {
  if (!way) return null;
  const books = way.kind === 'book' && way.path?.startsWith('/book/') && launchFeatures.publicScheduling && webFeatureFlags.scheduling;
  const talk = `/app/chat/conversation/${encodeURIComponent(way.business_user_id)}?${new URLSearchParams({ start: way.words, returnTo: back }).toString()}`;
  const href = books ? way.path as string : signedIn ? talk : authPageHref('/login', talk);
  // Where this website has no booking pages, the question stands in for them, in the server's words for nothing booked.
  const asksInstead = way.kind === 'book' && !books;
  return (
    <div className="text-center">
      <Link href={href} className={main ? primaryButton : textLink}>{asksInstead ? 'Ask about a visit by itself' : way.label}</Link>
      <p className={`${main ? 'mt-2' : ''} text-sm leading-5 text-app-text-secondary`}>{asksInstead ? 'You write to the crew. Nothing is booked yet.' : way.text}{!books && !signedIn ? ' You sign in first.' : ''}</p>
    </div>
  );
}

/** On a home's own page: both totals beside a price it hasn't accepted yet, and the way by itself. Always the quiet one there. */
export function VisitByItself({ visit }: { visit: crewDays.CrewDayVisit }) {
  if (!visit.quote?.compare && !visit.by_itself) return null;
  // Never the private link of a guest: it would go along into a sign-in.
  const back = visit.is_guest ? `/crew-day/${visit.day.code}` : `/app/crew-days/bookings/${visit.id}`;
  return <div className="space-y-1.5 text-center"><BothWays price={visit.quote ?? null} /><ByItself way={visit.by_itself} back={back} signedIn={!visit.is_guest} /></div>;
}
