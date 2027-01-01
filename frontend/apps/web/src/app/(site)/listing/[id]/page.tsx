import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  buildListingAppUrl,
  buildListingPath,
  buildListingShareUrl,
} from '@pantopus/utils';
import {
  buildShareMetadata,
  formatMoney,
  getStoreDownloadCta,
  summarizeText,
} from '@/lib/publicShare';
import { LISTING_CATEGORIES, CONDITION_LABELS } from '@pantopus/ui-utils';
import { jsonLd } from '@/lib/site/jsonLd';
import { fetchListing, goneMetadata, listingLd, robotsFor } from '@/lib/site/publicListing';
import { shareImage } from '@/lib/site/pageMetadata';
import GonePage from '@/components/public-share/GonePage';
import OpenInAppButton from '@/components/public-share/OpenInAppButton';
import PublicShareMedia from '@/components/public-share/PublicShareMedia';

/** What somebody looking for something would pay at most, as on the page in the app. */
const budgetLine = (listing: { is_wanted?: boolean | null; budget_max?: number | string | null }) =>
  listing.is_wanted && Number(listing.budget_max) > 0 ? `Budget up to $${Number(listing.budget_max).toFixed(0)}` : null;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const { data: listing, gone } = await fetchListing(id);

  if (gone) return goneMetadata(gone.reason === 'sold' ? 'Sold' : 'No longer for sale', 'This listing on Pantopus is no longer for sale.');
  if (!listing) return goneMetadata('Listing Not Found', 'This Pantopus marketplace listing could not be found.');

  const budget = budgetLine(listing);
  const priceLine = listing.is_wanted
    ? `Wanted. ${budget ? `${budget}. ` : ''}`
    : listing.is_free
    ? 'Free. '
    : formatMoney(listing.price)
      ? `Price ${formatMoney(listing.price)}. `
      : '';
  const descriptionSource = `${priceLine}${listing.description || ''}`.trim();

  return {
    ...buildShareMetadata({
    title: listing.location_name ? `${listing.title} in ${listing.location_name}` : listing.title,
    description: summarizeText(
      descriptionSource,
      160,
      'See this marketplace listing on Pantopus.'
    ),
    path: buildListingPath(id),
    appArgument: buildListingAppUrl(id),
    images: listing.photos.length > 0 ? listing.photos : [shareImage('/marketplace').url],
    }),
    robots: robotsFor(listing.indexable),
  };
}

export default async function PublicListingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { data: listing, gone } = await fetchListing(id);

  const userAgent = (await headers()).get('user-agent') || '';
  const storeCta = getStoreDownloadCta(userAgent);
  const fallbackUrl = storeCta?.href ?? null;

  if (gone) {
    return (
      <GonePage
        title={gone.reason === 'sold' ? 'This has been sold' : 'This isn’t for sale any more'}
        text={gone.reason === 'sold' && gone.title ? `“${gone.title}” found a new home.` : 'It was taken down, or its time ran out.'}
        about={{ href: '/marketplace', label: 'What the Marketplace is' }}
        app={{ appUrl: buildListingAppUrl(id), linkHref: buildListingShareUrl(id), fallbackUrl }}
      />
    );
  }
  if (!listing) {
    notFound();
  }

  const price = listing.is_wanted ? 'WANTED' : listing.is_free ? 'Free' : formatMoney(listing.price) || 'Price on request';
  const category = LISTING_CATEGORIES.find((one) => one.key === listing.category)?.label ?? null;
  const condition = CONDITION_LABELS[listing.condition as keyof typeof CONDITION_LABELS] ?? null;

  return (
    <main className="min-h-screen bg-app text-app">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(listingLd(listing, buildListingPath(id))) }} />
      <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-center justify-between gap-4">
          <Link href="/" className="text-sm font-semibold text-app hover:opacity-80">
            Pantopus
          </Link>
          <div className="flex items-center gap-3">
            <Link
              href="/marketplace"
              className="text-sm text-app-text-secondary hover:text-app"
            >
              About the Marketplace
            </Link>
            <OpenInAppButton
              appUrl={buildListingAppUrl(id)}
              linkHref={buildListingShareUrl(id)}
              fallbackUrl={fallbackUrl}
              className="rounded-full bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
            >
              Open In App
            </OpenInAppButton>
          </div>
        </div>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.15fr)_360px]">
          <section className="overflow-hidden rounded-3xl border border-app bg-surface shadow-sm">
            <PublicShareMedia
              images={listing.photos}
              heroAlt={listing.title || 'Pantopus listing'}
            />

            <div className="space-y-6 p-6 sm:p-8">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-app-text-secondary">
                <span className="rounded-full bg-primary-50 px-3 py-1 text-primary-700">
                  Marketplace
                </span>
                {listing.status ? (
                  <span className="rounded-full bg-surface-muted px-3 py-1">
                    {String(listing.status).replace(/_/g, ' ')}
                  </span>
                ) : null}
                {category ? (
                  <span className="rounded-full bg-surface-muted px-3 py-1">
                    {category}
                  </span>
                ) : null}
                {condition ? (
                  <span className="rounded-full bg-surface-muted px-3 py-1">
                    {condition}
                  </span>
                ) : null}
              </div>

              <div className="space-y-3">
                <h1 className="text-3xl font-semibold tracking-tight text-app sm:text-4xl">
                  {listing.title || 'Marketplace Listing'}
                </h1>
                <p className="text-base leading-7 text-app-text-secondary">
                  {listing.description || 'No description provided.'}
                </p>
              </div>
            </div>
          </section>

          <aside className="space-y-4">
            <div className="rounded-3xl border border-app bg-surface p-6 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-app-text-secondary">
                Where
              </p>
              <p className="mt-2 text-xl font-semibold text-app">{listing.location_name || 'On Pantopus'}</p>
              <p className="mt-2 text-sm text-app-text-secondary">
                <Link href={`/login?redirectTo=${encodeURIComponent(`/app/marketplace/${id}`)}`} className="font-semibold text-primary-700 hover:underline">
                  Sign in
                </Link>{' '}
                {listing.is_wanted ? 'to see who is looking for it.' : 'to see who is selling it and to ask where to pick it up.'}
              </p>
            </div>

            <div className="rounded-3xl border border-app bg-surface p-6 shadow-sm">
              {listing.is_wanted ? null : <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-app-text-secondary">
                Price
              </p>}
              <p className="text-2xl font-semibold text-app">{price}</p>
              {budgetLine(listing) ? <p className="mt-1 text-lg text-app-text-secondary">{budgetLine(listing)}</p> : null}
              {listing.quantity != null ? (
                <p className="mt-3 text-sm text-app-text-secondary">
                  Quantity available: {listing.quantity}
                </p>
              ) : null}
            </div>

            <div className="rounded-3xl border border-app bg-surface p-6 shadow-sm">
              <p className="text-sm leading-6 text-app-text-secondary">
                Open this listing in Pantopus to message the seller, make an offer, or save it.
              </p>
              <div className="mt-4 flex flex-col gap-3">
                <OpenInAppButton
                  appUrl={buildListingAppUrl(id)}
                  linkHref={buildListingShareUrl(id)}
                  fallbackUrl={fallbackUrl}
                  className="rounded-full bg-primary-600 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-primary-700"
                >
                  Open Listing
                </OpenInAppButton>
                {storeCta ? (
                  <a
                    href={storeCta.href}
                    className="rounded-full border border-app px-4 py-2 text-center text-sm font-semibold text-app hover:bg-surface-muted"
                  >
                    {storeCta.label}
                  </a>
                ) : null}
                <Link
                  href="/"
                  className="rounded-full border border-app px-4 py-2 text-center text-sm font-semibold text-app hover:bg-surface-muted"
                >
                  Back To Pantopus
                </Link>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
