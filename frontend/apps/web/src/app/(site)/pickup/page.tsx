// ─────────────────────────────────────────────────────────────────────────────
// /pickup: what can still be ordered near a place and picked up on a day ("What can I still get near Camas on Saturday?"), for anybody, without an
// account, the app or a location. A town or ZIP, a day and a thing are the page's address, so it can be shared, and it works before any script. It is
// the item search the apps use (backend/routes/businessItemSearch.js, /items/to-pick-up). Not for search engines yet.
//
// What somebody typed is in no title or preview, no street gets into the address (find/route.ts), and no other site is told where a visit came from.
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Search, ShoppingBag } from 'lucide-react';
import type { ItemSearchResult } from '@pantopus/api/endpoints/businesses';
import { PantopusMark } from '@/components/brand/PantopusMark';
import SiteFooter from '@/components/site/SiteFooter';
import { fetchBizJson } from '@/lib/site/business';
import { pickupPlace } from '@/lib/site/pickupPlace';

type Found = ItemSearchResult & { low_stock?: boolean; ready_text?: string; order_by_text?: string; business: { town?: string | null } };
interface Answer { area: string; day: string | null; items: Found[]; total: number; next_day: string | null }
type Params = Record<string, string | string[] | undefined>;

const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAYS = ['today', 'tomorrow', 'weekend', ...WEEK];
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const DAY_WORDS: Record<string, string> = { today: 'today', tomorrow: 'tomorrow', weekend: 'this weekend' };
const dayWords = (day: string) => DAY_WORDS[day] ?? `on ${capital(day)}`;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value || '').trim().slice(0, 100);

function askedIn(params: Params) {
  const day = one(params.day).toLowerCase();
  return { near: one(params.near), day: DAYS.includes(day) ? day : '', q: one(params.q).slice(0, 60) };
}

function hrefOf(ask: { near: string; day: string; q: string }) {
  const query = new URLSearchParams(Object.entries(ask).filter(([, value]) => value)).toString();
  return query ? `/pickup?${query}` : '/pickup';
}

const DESCRIPTION = 'Things shops nearby have for pickup, with the price, when you can pick it up and until when you can order. No account needed to look.';
export const metadata: Metadata = {
  title: 'What you can pick up nearby · Pantopus',
  description: DESCRIPTION,
  openGraph: { title: 'What you can pick up nearby', description: DESCRIPTION, url: '/pickup' },
  twitter: { title: 'What you can pick up nearby', description: DESCRIPTION },
  alternates: { canonical: '/pickup' },
  robots: { index: false, follow: true },
  referrer: 'same-origin',
};

/** Why the page came back without a place (find/route.ts). */
const ASKS: Record<string, string> = {
  unknown: 'We don’t know a town or ZIP code by that name. Try a town and state, like Camas, WA, or a ZIP code. We don’t need a street.',
  later: 'We couldn’t look right now. Please try again in a moment.',
};

const chip = (on: boolean) => `inline-flex h-11 items-center whitespace-nowrap rounded-full border px-4 text-sm font-medium transition ${
  on ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`;
const FIELD = 'h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-2 focus:ring-violet-500 sm:text-sm';

function Thing({ item }: { item: Found }) {
  const shop = item.business;
  return (
    <li>
      <Link href={`/b/${encodeURIComponent(shop.username)}?item=${item.id}&order=1`} prefetch={false} data-testid="pickup-item"
        className="flex h-full items-start gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover">
        <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-violet-50 text-violet-700">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {item.image_url ? <img src={item.image_url} alt="" loading="lazy" className="h-full w-full object-cover" /> : <ShoppingBag className="h-6 w-6" />}
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex flex-wrap items-baseline gap-x-2 text-base font-semibold text-app-text"><span className="min-w-0 break-words">{item.name}</span><span>{item.price_text}</span></span>
          <span className="block break-words text-sm text-app-text-secondary">{[shop.name, shop.town].filter(Boolean).join(' · ')}</span>
          <span className="block text-sm font-medium text-app-text">{item.ready_text}</span>
          {item.order_by_text && <span className="block text-sm text-app-text-secondary">{item.order_by_text}</span>}
          {item.low_stock && <span className="block text-sm font-medium text-app-text">Few left</span>}
        </span>
      </Link>
    </li>
  );
}

const Note = ({ children, alert = false }: { children: React.ReactNode; alert?: boolean }) => (
  <div role={alert ? 'alert' : 'status'} className="rounded-2xl border border-app-border bg-app-surface p-8 text-center text-sm text-app-text" data-testid="pickup-note">{children}</div>
);

export default async function PickupPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const ask = askedIn(params);
  const { near, day, q } = ask;
  // Only the name of a town or a ZIP stays in the address, also of a link that somebody made by hand; anything else is neither kept nor shown.
  const place = near ? await pickupPlace(near) : null;
  if (typeof place === 'string') redirect(`/pickup?${new URLSearchParams({ ask: place, ...(day ? { day } : {}), ...(q ? { q } : {}) })}`);
  if (place && place.near !== near) redirect(hrefOf({ ...ask, near: place.near }));
  const why = near ? undefined : ASKS[one(params.ask)];
  const query = new URLSearchParams({ near, ...(day ? { day } : {}), ...(q ? { q } : {}) }).toString();
  const { data } = near.length > 1 ? await fetchBizJson<Answer>(`/api/businesses/items/to-pick-up?${query}`, 0) : { data: null };
  // The day it was found for is a date where the shops are; its name is what the page is asked with.
  const nextDay = data?.next_day ? WEEK[new Date(`${data.next_day}T12:00:00Z`).getUTCDay()] : null;
  const link = 'font-semibold text-violet-700 hover:underline';
  return (
    <div className="min-h-screen bg-app">
      <nav className="border-b border-app-border bg-app-surface">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Link href="/" prefetch={false} className="flex items-center gap-2 text-lg font-bold text-app-text"><PantopusMark size={28} /> Pantopus</Link>
          <Link prefetch={false} href={`/login?redirectTo=${encodeURIComponent(hrefOf(ask))}`} className="px-3 py-2 text-sm font-medium text-app-text-strong hover:text-primary-700">Sign in</Link>
        </div>
      </nav>
      <main className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6">
        <h1 className="m-0 text-3xl font-bold tracking-tight text-app-text">What can you still get nearby?</h1>
        <p className="m-0 mt-2 max-w-2xl text-base text-app-text-secondary">Things shops have for pickup, and until when you can order them. You order from the shop itself. Nobody pays to be listed first.</p>
        <form action="/pickup/find" method="post" role="search" className="mt-5 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <input name="near" required minLength={2} defaultValue={near} aria-label="Town or ZIP code" placeholder="Town or ZIP, like Camas, WA" maxLength={80} autoComplete="postal-code" className={FIELD} />
          <input name="q" defaultValue={q} aria-label="A thing, if you have one in mind" placeholder="Bread, cake… or leave it empty" maxLength={60} className={FIELD} />
          {day && <input type="hidden" name="day" value={day} />}
          <button type="submit" className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700"><Search className="h-4 w-4" aria-hidden /> Search</button>
        </form>
        <p className="m-0 mt-2 text-sm text-app-text-secondary" data-testid="pickup-how">A town or ZIP is enough. We don’t need a street, and we don’t ask where you are.</p>
        {near && (
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Day">
            {['', 'today', 'tomorrow', 'friday', 'saturday', 'sunday', ...(['', 'today', 'tomorrow', 'friday', 'saturday', 'sunday'].includes(day) ? [] : [day])].map((entry) => (
              <Link key={entry || 'any'} href={hrefOf({ ...ask, day: entry })} prefetch={false} rel="nofollow" aria-current={entry === day ? 'true' : undefined} className={chip(entry === day)}>
                {entry ? (entry === 'weekend' ? 'This weekend' : capital(entry)) : 'Next 7 days'}
              </Link>
            ))}
          </div>
        )}
        <div className="mt-6">
          {why ? <Note alert>{why}</Note> : !near ? <Note>Type a town or a ZIP code. You don’t need an account.</Note>
            : !data ? <Note alert>We couldn’t look right now. <a href={hrefOf(ask)} className={link}>Try again</a></Note>
                : !data.items.length ? (
                  <Note>
                    {/* The search knows what can be ordered at this moment: a shop with no order for later is missing from it while closed, not without the thing. */}
                    <p className="m-0">{q ? `No shop near ${data.area} is taking orders for “${q}” right now,` : `No shop near ${data.area} is taking orders right now`} for pickup {day ? dayWords(day) : 'in the next 7 days'}.</p>
                    <p className="m-0 mt-2 text-app-text-secondary">A shop where you can’t schedule a pickup is listed only while it’s open, for pickup the same day.</p>
                    {nextDay && <p className="m-0 mt-2">The next day there is something: <Link href={hrefOf({ ...ask, day: nextDay })} prefetch={false} className={link} data-testid="pickup-next">{capital(nextDay)}</Link></p>}
                    {!nextDay && q && <p className="m-0 mt-2"><Link href={hrefOf({ ...ask, q: '' })} prefetch={false} className={link}>See everything there is</Link></p>}
                  </Note>
                ) : (
                  <>
                    <p className="m-0 mb-3 text-sm text-app-text-secondary" role="status">{data.total === 1 ? '1 thing' : `${data.total} things`} for pickup near {data.area}{day ? ` ${dayWords(day)}` : ''}. The nearest shops first.</p>
                    <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3" data-testid="pickup-list">{data.items.map((item) => <Thing key={item.id} item={item} />)}</ul>
                  </>
                )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
