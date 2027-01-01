'use client';

// What comes after an item search that finds little: a few real shops near there that may carry the thing, and "Watch for
// this". The shops are the business map's listings. What one of them has or asks for isn't known, so a row says who and
// where it is and leads to the map, its own website and directions; never to a price, a rating or a bag.

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellRing, ExternalLink, MapPin, Navigation, Phone } from 'lucide-react';
import { businesses, listings, type NearbyShop, type SavedSearch } from '@pantopus/api';
import MapsButton from '@/components/map/MapsMenu';
import { groupOf } from '@/components/businessMap/groups';
import { metresBetween, monthYear, phoneDisplay, websiteHref } from '@/components/businessMap/format';
import { sameText } from '@/components/saved/SaveSearchDialog';
import { savedChanged } from '@/components/saved/saved';
import { AllWatches, FULL, WATCH_DAYS, WATCHES_KEY } from './ShopWatches';
import { listingMapHref } from '@/lib/doorway';

export interface FewFoundAsk {
  words: string;
  point: { lat: number; lng: number } | null;
  radiusMiles?: number;
}

const DEFAULT_MILES = 10;
const DAY = 24 * 60 * 60 * 1000;
const METRES_A_MILE = 1609.344;
const milesOf = (radius?: number) => (radius ? Math.min(30, Math.max(1, Math.round(radius))) : DEFAULT_MILES);
const mi = (n: number) => `${n} ${n === 1 ? 'mile' : 'miles'}`;

/** The shops the server names for a search that found little. A read of its own, so what was found never waits for it. */
export function useNearbyShops({ words, point, radiusMiles }: FewFoundAsk, on: boolean) {
  const q = words.trim().slice(0, 80);
  const read = useQuery({
    queryKey: ['storefront', 'nearby-shops', q, point?.lat ?? null, point?.lng ?? null, milesOf(radiusMiles)],
    queryFn: ({ signal }) => businesses.searchItemsNearby({
      q, ...(point ? { lat: point.lat, lon: point.lng } : {}), radius_miles: milesOf(radiusMiles), page_size: 1, shops: 1,
    }, { signal }),
    enabled: on && q.length >= 2,
    staleTime: 60_000,
    retry: 1,
  });
  return {
    shops: on ? read.data?.shops ?? [] : [],
    reading: on && q.length >= 2 && read.isPending,
    /** Looked, and there is none; not the same as shops that couldn't be read, or the business map being off. */
    none: on && read.data?.shops?.length === 0,
    failed: on && (read.isError || read.data?.shops_unread === true),
    retry: () => void read.refetch(),
  };
}

const quiet = 'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-app-border px-3 text-xs font-semibold text-app-text hover:bg-app-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';

function ShopRow({ shop, words }: { shop: NearbyShop; words: string }) {
  const kind = groupOf(shop.group);
  const Icon = kind.icon;
  const site = shop.website ? websiteHref(shop.website) : null;
  // How old what is said here is: the shop may have changed since.
  const listed = monthYear(shop.listed_on);
  const facts = [shop.category, `${shop.distance_miles < 0.1 ? 'Under 0.1' : shop.distance_miles} mi`,
    shop.open_now === true ? 'Open now' : shop.open_now === false ? 'Closed now' : null].filter(Boolean).join(' · ');
  return (
    <li className="flex flex-col gap-2 border-b border-app-border-subtle p-3 sm:flex-row sm:items-center sm:gap-3" data-testid="nearby-shop">
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white" style={{ background: kind.color }} aria-hidden="true"><Icon size={20} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-app-text [overflow-wrap:anywhere]">{shop.name}</span>
          <span className="block text-xs text-app-text-secondary">{facts}</span>
          {listed && <span className="block text-xs text-app-text-secondary">Listing from {listed}</span>}
        </span>
      </span>
      <span className="flex shrink-0 flex-wrap gap-2">
        <Link href={listingMapHref(shop, { words })} className={quiet} aria-label={`${shop.name} on the map`}>
          <MapPin className="h-3.5 w-3.5" aria-hidden="true" /> Map
        </Link>
        {site && (
          <a href={site} target="_blank" rel="noopener noreferrer" className={quiet} aria-label={`${shop.name}’s website (opens in a new tab)`}>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Website
          </a>
        )}
        {/* Without a website, the one other way to ask them. */}
        {!site && shop.phone_e164 && (
          <a href={`tel:${shop.phone_e164}`} className={quiet} aria-label={`Call ${shop.name}, ${phoneDisplay(shop.phone_e164)}`}>
            <Phone className="h-3.5 w-3.5" aria-hidden="true" /> Call
          </a>
        )}
        <MapsButton place={{ latitude: shop.lat, longitude: shop.lng, name: shop.name }} className={quiet} label={`Directions to ${shop.name}`}>
          <Navigation className="h-3.5 w-3.5" aria-hidden="true" /> Directions
        </MapsButton>
      </span>
    </li>
  );
}

/** A phone types ’ where a computer types ': one watch, as it is to the server (watchPlaces.js). */
const plain = (words?: string | null) => sameText(words).replace(/[’‘ʼ`´]/g, "'");
const endsOn = (watch: SavedSearch) => (watch.ends_at ? Date.parse(watch.ends_at) : Date.parse(watch.created_at) + WATCH_DAYS * DAY);
const shortDay = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** "Watch for this": one tap, for 30 days, and only the person who asked ever sees it. */
export function WatchForThis({ words, point, radiusMiles }: FewFoundAsk) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; full: boolean } | null>(null);
  const q = words.trim().replace(/\s+/g, ' ').slice(0, 80);
  const watches = useQuery({ queryKey: WATCHES_KEY, queryFn: async () => (await listings.getSavedSearches({ shops: 1 })).searches, refetchOnMount: 'always' });
  // Without a point there is nothing to watch around.
  if (!point || q.length < 2) return null;
  const watch = watches.data?.find((one) => plain(one.query) === plain(q) && endsOn(one) > Date.now()) ?? null;
  // One around another area looks there, not here; watching here moves it.
  const elsewhere = watch?.latitude != null && watch.longitude != null && metresBetween(watch.latitude, watch.longitude, point.lat, point.lng) > METRES_A_MILE;
  const paused = watch !== null && !elsewhere && !watch.notify_new_matches;
  const change = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await run();
      await client.invalidateQueries({ queryKey: WATCHES_KEY });
      savedChanged(client);
    } catch (err) {
      const { statusCode, code } = err as { statusCode?: number; code?: string };
      setProblem({ full: code === 'WATCH_LIMIT', text: code === 'WATCH_LIMIT' ? FULL : statusCode === 400 && err instanceof Error ? err.message : paused ? 'That didn’t go on. Try again.' : watch ? 'That didn’t stop. Try again.' : 'That didn’t start. Try again.' });
    } finally {
      setBusy(false);
    }
  };
  const start = () => change(() => listings.createSavedSearch({
    query: q, filters: { shops: true }, latitude: point.lat, longitude: point.lng, radius_miles: milesOf(radiusMiles), notify: true,
  }));
  const Icon = watch ? BellRing : Bell;
  // Unread is not "none": somebody may be watching already.
  if (watches.isError && !watches.data) {
    return <p role="alert" className="p-3 text-xs text-app-text-secondary">We couldn’t check what you’re watching for. <button type="button" onClick={() => void watches.refetch()} className="font-semibold underline">Try again</button></p>;
  }
  return (
    <div className="p-3" data-testid="watch-for-this">
      {/* The button stands by its words: at the far side the page's own + lies over it. */}
      <div className="flex flex-col items-start gap-3 lg:flex-row lg:items-center">
        <p className="flex min-w-0 items-start gap-2 text-xs text-app-text-secondary" role="status">
          <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary-600" aria-hidden="true" />
          <span>
            {watch && elsewhere
              ? <><strong className="font-semibold text-app-text">Your watch for “{q}” is around another area{watch.notify_new_matches ? '' : ', and paused'}.</strong> Watch here to move it, for {WATCH_DAYS} days.</>
              : paused
              ? <><strong className="font-semibold text-app-text">Your watch for “{q}” is paused.</strong> It ends {shortDay(endsOn(watch))} either way.</>
              : watch
              ? <><strong className="font-semibold text-app-text">Watching for “{q}” until {shortDay(endsOn(watch))}.</strong> We’ll tell you when a shop or a person within {mi(Number(watch.radius_miles) || DEFAULT_MILES)} adds it.</>
              : <>We can tell you when a shop or a person within {mi(milesOf(radiusMiles))} adds “{q}”. It lasts {WATCH_DAYS} days, and only you see it.</>}
          </span>
        </p>
        <button type="button" disabled={busy || watches.isPending} onClick={() => void (paused ? change(() => listings.pauseShopWatch(watch.id, false)) : watch && !elsewhere ? change(() => listings.deleteSavedSearch(watch.id)) : start())}
          className={`min-h-[40px] shrink-0 rounded-xl px-4 text-sm font-semibold disabled:opacity-60 ${watch && !elsewhere ? 'border border-app-border text-app-text hover:bg-app-hover' : 'bg-primary-600 text-white hover:bg-primary-700'}`}>
          {elsewhere ? 'Watch here' : paused ? 'Go on' : watch ? 'Stop watching' : 'Watch for this'}
        </button>
        <AllWatches shown={Boolean(watch || problem?.full)} />
      </div>
      {problem && <p role="alert" className="mt-2 text-xs font-medium text-red-600">{problem.text}</p>}
    </div>
  );
}

/** "Camas, Camas, WA", as a picked town is kept, is "Camas, WA". */
export const areaName = (label: string) => [...new Set(label.split(', '))].join(', ');

/** Where the search looked, and the way to look somewhere else. */
export interface SearchedArea {
  label: string | null;
  change: () => void;
}

/** Both of them, in one card. `nearby`: useNearbyShops's answer, for a page that has to know what is in it. */
export default function FewFound({ nearby, area, found, inCard = false, ...ask }: FewFoundAsk & {
  nearby: ReturnType<typeof useNearbyShops>;
  area?: SearchedArea;
  /** Whether the search found something at all. */
  found: boolean;
  /** Inside a list's own card: no second border. */
  inCard?: boolean;
}) {
  const { shops, reading, none, failed, retry } = nearby;
  return (
    <section aria-label="Other ways to find it" className={inCard ? 'border-t border-app-border-subtle' : 'overflow-hidden rounded-2xl border border-app-border bg-app-surface'} data-testid="few-found">
      {shops.length > 0 && (
        <>
          <div className="border-b border-app-border-subtle px-3 py-2.5">
            <h2 className="text-sm font-semibold text-app-text">Shops you could try</h2>
            <p className="mt-0.5 text-xs text-app-text-secondary">They’re from a public directory. We don’t know what they have or what it costs, so check with them before you go.</p>
          </div>
          <ul>{shops.map((shop) => <ShopRow key={shop.id} shop={shop} words={ask.words.trim()} />)}</ul>
          <p className="border-b border-app-border-subtle px-3 py-2 text-[11px] text-app-text-secondary">Listings: Overture Maps Foundation, AllThePlaces, © OpenStreetMap contributors</p>
        </>
      )}
      {reading && <div className="space-y-2 border-b border-app-border-subtle p-3" role="status" aria-label="Looking for shops nearby">{[0, 1].map((n) => <div key={n} className="h-14 animate-pulse rounded-xl bg-app-surface-sunken" />)}</div>}
      {failed && !reading && <p role="alert" className="border-b border-app-border-subtle p-3 text-xs text-app-text-secondary">We couldn’t look for other shops just now. <button type="button" onClick={retry} className="font-semibold underline">Try again</button></p>}
      {none && <p className="border-b border-app-border-subtle p-3 text-xs text-app-text-secondary">{found ? 'We don’t know of other shops near there that sell it.' : 'We don’t know of a shop near there that sells it.'}</p>}
      {area && (
        <p className="border-b border-app-border-subtle px-3 py-2 text-xs text-app-text-secondary">
          Looked within {mi(milesOf(ask.radiusMiles))} of {area.label ? areaName(area.label) : 'your area'}.{' '}
          <button type="button" onClick={area.change} className="-my-2 inline-flex min-h-[44px] items-center font-semibold text-primary-600 hover:underline">Change area</button>
        </p>
      )}
      <WatchForThis {...ask} />
    </section>
  );
}
