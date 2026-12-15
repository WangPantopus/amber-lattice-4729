import Link from 'next/link';
import { BadgeCheck, CalendarDays, CreditCard, MapPin } from 'lucide-react';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { businessPath, formatCategoryLabel } from '@/lib/site/business';
import type { DirectoryBusiness } from '@/lib/site/directory';

/** Where it is, in words: a storefront is in its city; one that goes to customers, or works from home, serves it. */
export function whereLine(business: Pick<DirectoryBusiness, 'city' | 'state' | 'kind'>): string {
  const place = [business.city, business.state].filter(Boolean).join(', ');
  return business.kind === 'storefront' ? place : `Serves ${place}`;
}

/** Links from the directory say so (?source=search): the business's Insights counts them as found by search. */
export const fromDirectory = (username: string) => `${businessPath(username)}?source=search`;

const SMALL = 'relative z-10 inline-flex h-9 items-center gap-1.5 rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover';

/** One business in the directory. The whole card opens its page; Book and Pay go straight there. */
export default function ExploreCard({ business }: { business: DirectoryBusiness }) {
  const logo = safeHttpUrl(business.logo_url);
  return (
    <li className="relative rounded-2xl border border-app-border bg-app-surface p-4 transition hover:border-app-border-strong" data-testid={`explore-${business.username}`}>
      <div className="flex items-start gap-3">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-violet-100" aria-hidden="true">
          {logo
            /* eslint-disable-next-line @next/next/no-img-element */
            ? <img src={logo} alt="" className="h-full w-full object-cover" loading="lazy" />
            : <span className="text-xl font-bold text-violet-700">{(business.name.trim()[0] || '?').toUpperCase()}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="m-0 flex items-center gap-1.5 text-base font-semibold text-app-text">
            <Link href={fromDirectory(business.username)} prefetch={false} className="truncate after:absolute after:inset-0 after:rounded-2xl focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-violet-500">
              {business.name}
            </Link>
            {business.verified && <BadgeCheck className="h-4 w-4 shrink-0 text-blue-600" aria-label="Verified" role="img" />}
          </h2>
          <p className="m-0 mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm text-app-text-secondary">
            {business.categories.length > 0 && <span>{business.categories.slice(0, 2).map(formatCategoryLabel).join(', ')}</span>}
            {business.categories.length > 0 && <span aria-hidden="true">·</span>}
            <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" aria-hidden="true" />{whereLine(business)}</span>
          </p>
          <p className="m-0 mt-1 flex flex-wrap items-center gap-x-2 text-sm text-app-text-secondary">
            {business.average_rating != null && business.review_count > 0 ? (
              <span>
                <span className="font-semibold text-app-text">{Number(business.average_rating).toFixed(1)}</span> <span className="text-amber-500" aria-hidden="true">★</span>
                <span className="sr-only"> stars</span> ({business.review_count.toLocaleString('en-US')}{business.paid_review_count > 0 ? `, ${business.paid_review_count.toLocaleString('en-US')} from paying customers` : ''})
              </span>
            ) : business.is_new ? <span>New on Pantopus</span> : null}
            {/* Nothing is said when its hours aren't known. */}
            {business.is_open_now === true && <span className="font-semibold text-green-700 dark:text-green-400">Open now</span>}
            {business.is_open_now === false && <span>Closed now</span>}
          </p>
          {business.tagline && <p className="m-0 mt-1.5 line-clamp-2 text-sm text-app-text">{business.tagline}</p>}
        </div>
      </div>
      {(business.booking_slug || business.pay_here) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {business.booking_slug && (
            <Link href={`/book/${encodeURIComponent(business.booking_slug)}`} prefetch={false} className={SMALL} aria-label={`Book with ${business.name}`}>
              <CalendarDays className="h-4 w-4 text-app-text-secondary" aria-hidden="true" /> Book
            </Link>
          )}
          {business.pay_here && (
            <Link href={`/pay/b/${encodeURIComponent(business.username)}`} prefetch={false} rel="nofollow" className={SMALL} aria-label={`Pay ${business.name}`}>
              <CreditCard className="h-4 w-4 text-app-text-secondary" aria-hidden="true" /> Pay
            </Link>
          )}
        </div>
      )}
    </li>
  );
}
