import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  buildGigAppUrl,
  buildGigPath,
  buildGigShareUrl,
} from '@pantopus/utils';
import {
  buildShareMetadata,
  formatMoney,
  getStoreDownloadCta,
  summarizeText,
} from '@/lib/publicShare';
import { jsonLd } from '@/lib/site/jsonLd';
import { fetchTask, goneMetadata, placeOf, robotsFor, taskLd, type PublicTask } from '@/lib/site/publicListing';
import { shareImage } from '@/lib/site/pageMetadata';
import GonePage from '@/components/public-share/GonePage';
import OpenInAppButton from '@/components/public-share/OpenInAppButton';
import PublicShareMedia from '@/components/public-share/PublicShareMedia';

/** "$85", "$25 an hour", or a budget people make offers on. */
function payLine(task: PublicTask): string | null {
  const money = formatMoney(task.price);
  if (!money) return null;
  return task.pay_type === 'hourly' ? `${money} an hour` : money;
}

/** The day it has to be done by, as it is in the app's own time zone. */
const dayOf = (at: string) => new Date(at).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Los_Angeles' });

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const { data: gig, gone } = await fetchTask(id);

  if (gone) return goneMetadata('This task is over', 'This task on Pantopus is done or was taken down.');
  if (!gig) return goneMetadata('Task Not Found', 'This Pantopus task could not be found.');

  const place = placeOf(gig);
  const pay = payLine(gig);
  const budgetLine = pay ? `Budget ${pay}. ` : '';
  const descriptionSource = `${budgetLine}${gig.description || ''}`.trim();

  return {
    ...buildShareMetadata({
    title: place ? `${gig.title} in ${place}` : gig.title,
    description: summarizeText(
      descriptionSource,
      160,
      'See this task on Pantopus.'
    ),
    path: buildGigPath(id),
    appArgument: buildGigAppUrl(id),
    images: gig.photos.length > 0 ? gig.photos : [shareImage('/gigs').url],
    }),
    robots: robotsFor(gig.indexable),
  };
}

export default async function PublicGigPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { data: gig, gone } = await fetchTask(id);

  const userAgent = (await headers()).get('user-agent') || '';
  const storeCta = getStoreDownloadCta(userAgent);
  const fallbackUrl = storeCta?.href ?? null;

  if (gone) {
    return (
      <GonePage
        title={gone.reason === 'done' ? 'This task is done' : 'This task isn’t open any more'}
        text={gone.reason === 'done' ? 'Somebody took it and finished it.' : 'It was taken down, or its time ran out.'}
        about={{ href: '/gigs', label: 'What Gigs is' }}
        app={{ appUrl: buildGigAppUrl(id), linkHref: buildGigShareUrl(id), fallbackUrl }}
      />
    );
  }
  if (!gig) {
    notFound();
  }

  const location = placeOf(gig);
  const { category } = gig;

  return (
    <main className="min-h-screen bg-app text-app">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(taskLd(gig, buildGigPath(id))) }} />
      <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-center justify-between gap-4">
          <Link href="/" className="text-sm font-semibold text-app hover:opacity-80">
            Pantopus
          </Link>
          <div className="flex items-center gap-3">
            <Link
              href="/gigs"
              className="text-sm text-app-text-secondary hover:text-app"
            >
              About Gigs
            </Link>
            <OpenInAppButton
              appUrl={buildGigAppUrl(id)}
              linkHref={buildGigShareUrl(id)}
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
              images={gig.photos}
              heroAlt={gig.title || 'Pantopus task'}
            />

            <div className="space-y-6 p-6 sm:p-8">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-app-text-secondary">
                <span className="rounded-full bg-primary-50 px-3 py-1 text-primary-700">
                  Task
                </span>
                {gig.status ? (
                  <span className="rounded-full bg-surface-muted px-3 py-1">
                    {String(gig.status).replace(/_/g, ' ')}
                  </span>
                ) : null}
                {category ? (
                  <span className="rounded-full bg-surface-muted px-3 py-1">
                    {category}
                  </span>
                ) : null}
              </div>

              <div className="space-y-3">
                <h1 className="text-3xl font-semibold tracking-tight text-app sm:text-4xl">
                  {gig.title || 'Task'}
                </h1>
                <p className="text-base leading-7 text-app-text-secondary">
                  {gig.description || 'No description provided.'}
                </p>
              </div>
            </div>
          </section>

          <aside className="space-y-4">
            <div className="rounded-3xl border border-app bg-surface p-6 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-app-text-secondary">
                Where
              </p>
              <p className="mt-2 text-xl font-semibold text-app">{location || 'On Pantopus'}</p>
              <p className="mt-2 text-sm text-app-text-secondary">
                Only whoever takes the task sees its address.{' '}
                <Link href={`/login?redirectTo=${encodeURIComponent(`/app/gigs/${id}`)}`} className="font-semibold text-primary-700 hover:underline">
                  Sign in
                </Link>{' '}
                to see who posted it.
              </p>
            </div>

            <div className="rounded-3xl border border-app bg-surface p-6 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-app-text-secondary">
                Budget
              </p>
              <p className="mt-2 text-2xl font-semibold text-app">
                {payLine(gig) || 'Budget on request'}
              </p>
              {gig.deadline ? (
                <p className="mt-3 text-sm text-app-text-secondary">
                  Done by {dayOf(gig.deadline)}
                </p>
              ) : null}
            </div>

            <div className="rounded-3xl border border-app bg-surface p-6 shadow-sm">
              <p className="text-sm leading-6 text-app-text-secondary">
                Want to bid, message the poster, or manage this task? Open it in Pantopus.
              </p>
              <div className="mt-4 flex flex-col gap-3">
                <OpenInAppButton
                  appUrl={buildGigAppUrl(id)}
                  linkHref={buildGigShareUrl(id)}
                  fallbackUrl={fallbackUrl}
                  className="rounded-full bg-primary-600 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-primary-700"
                >
                  Open Task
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
