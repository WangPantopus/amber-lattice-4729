'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { BadgeCheck, ShoppingBag } from 'lucide-react';
import { businesses, type ItemSearchResult, type MatchedItem } from '@pantopus/api';
import type { BusinessPageSource } from '@pantopus/api';
import { businessPagePath } from '@/components/business/public/publicEvents';
import { searchFailedText } from '@/lib/searchText';
import FewFound, { useNearbyShops, type SearchedArea } from './FewFound';
import { keepOrigin } from './originMark';

// Finding the thing, not only the shop (Wave D): what a search matched on a business, and a list of things to buy or book
// nearby. Every order of results is the server's (the words, what can be ordered, how near); nothing in it is paid for.

type Offered = Pick<MatchedItem, 'id' | 'is_orderable' | 'in_stock' | 'bookable'> & { can_ask_quote?: boolean };

/** What can be done with it: "Order", "Sold out", "Book", "Ask for a quote", or nothing more than look. */
export function offerWord(item: Offered): string | null {
  if (item.is_orderable) return item.in_stock ? 'Order' : 'Sold out';
  if (item.bookable) return 'Book';
  return item.can_ask_quote ? 'Ask for a quote' : null;
}

/** The business's page at this item; where it can be ordered, with the item open to put in the bag. */
export const itemHref = (username: string, item: Offered, source: BusinessPageSource, location?: string) =>
  businessPagePath(username, source, { item: item.id, ...(item.is_orderable && item.in_stock ? { order: '1', ...(location ? { location } : {}) } : {}) });

/** The same for a shop named beside something sold out elsewhere: the link is worth nothing by itself (backend saleOrigin.js, shownElsewhere). */
export const elsewhereHref = (username: string, itemId: string) => `/b/${encodeURIComponent(username)}?${new URLSearchParams({ item: itemId, order: '1', source: 'elsewhere' }).toString()}`;

/** "Country Sourdough Loaf · $9.00 · Order" under a business the search found by what it sells. */
export function MatchedItems({ username, items, className = '' }: { username: string; items: MatchedItem[] | undefined; className?: string }) {
  if (!items?.length) return null;
  return (
    <ul className={`space-y-1.5 ${className}`} data-testid="matched-items">
      {items.slice(0, 3).map((item) => {
        const word = offerWord(item);
        return (
          <li key={item.id}>
            <Link href={itemHref(username, item, 'search')} className="flex min-h-[36px] items-center justify-between gap-3 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs hover:border-violet-600">
              <span className="flex min-w-0 items-baseline gap-1.5 font-semibold text-app-text"><span className="min-w-0 truncate">{item.name}</span>{item.price_text && <span className="shrink-0 font-normal text-app-text-secondary">{item.price_text}</span>}</span>
              {word && <span className={`shrink-0 font-semibold ${word === 'Sold out' ? 'text-app-text-secondary' : 'text-violet-700'}`}>{word}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** One thing to buy or book: its picture, price, whose it is, how near, and what can be done with it. */
export function ItemResult({ item, source = 'search' }: { item: ItemSearchResult & { stock_unsure?: boolean; low_stock?: boolean; ready_text?: string; order_by_text?: string; says_so_text?: string }; source?: BusinessPageSource }) {
  const shop: ItemSearchResult['business'] & { origin_mark?: string | null } = item.business;
  const word = offerWord(item);
  const facts = [
    shop.review_count > 0 && shop.average_rating != null ? `${shop.average_rating.toFixed(1)}★` : null,
    shop.distance_miles != null ? `${shop.distance_miles < 0.1 ? 'Under 0.1' : shop.distance_miles} mi` : null,
    shop.open_now === true ? 'Open now' : shop.open_now === false ? 'Closed now' : null,
  ].filter(Boolean).join(' · ');
  return (
    <li>
      <Link href={itemHref(shop.username, item, source, shop.location?.id)} onClick={() => keepOrigin(shop.id, shop.origin_mark)} className="flex items-center gap-3 border-b border-app-border-subtle p-3 hover:bg-app-hover" data-testid={`item-result-${item.id}`}>
        <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-app-business-bg text-app-business" aria-hidden>
          {item.image_url || shop.logo_url
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={item.image_url || shop.logo_url || ''} alt="" loading="lazy" className="h-full w-full object-cover" />
            : <ShoppingBag className="h-5 w-5" />}
        </span>
        <span className="min-w-0 flex-1">
          {/* A long name gives way; the price never does. */}
          <span className="flex items-baseline gap-1.5 text-sm font-semibold text-app-text"><span className="min-w-0 truncate">{item.name}</span>{item.price_text && <span className="shrink-0 text-app-business">{item.price_text}</span>}</span>
          <span className="flex items-center gap-1 text-xs text-app-text-secondary"><span className="truncate">{[shop.name, shop.location?.name].filter(Boolean).join(' · ')}</span>{shop.verified && <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-label="Verified business" />}</span>
          {facts && <span className="block truncate text-xs text-app-text-secondary">{facts}</span>}
          {/* Searched with a time or a day ("quiche by 5 pm", "bread on Saturday"): when it can be picked up, and until when it can be ordered. */}
          {item.ready_text && <span className="block text-xs font-medium text-app-text" data-testid="item-result-ready">{item.ready_text}</span>}
          {item.order_by_text && <span className="block text-xs text-app-text-secondary" data-testid="item-result-order-by">{item.order_by_text}</span>}
          {item.low_stock && <span className="block text-xs font-medium text-app-text" data-testid="item-result-few">Few left</span>}
          {/* Asked for "gluten free" or "vegan": it is the shop that says so. */}
          {item.says_so_text && <span className="block text-xs text-app-text-secondary" data-testid="item-result-says-so">{item.says_so_text}</span>}
          {/* The shop counted it a while ago; its page says so too. */}
          {item.stock_unsure && <span className="block text-xs text-app-text-secondary" data-testid="item-result-unsure">May have run out</span>}
        </span>
        {word && <span className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold ${word === 'Sold out' ? 'bg-app-surface-sunken text-app-text-secondary' : item.is_orderable ? 'bg-violet-600 text-white' : 'border border-violet-200 text-violet-700'}`}>{word}</span>}
      </Link>
    </li>
  );
}

interface ItemsAsk {
  words: string;
  /** The middle of where to look; the person's home when there is none. */
  point: { lat: number; lng: number } | null;
  radiusMiles?: number;
}

/** Things to buy or book nearby that the words match, the nearest good match first, a page at a time. */
function useItemsNearby({ words, point, radiusMiles }: ItemsAsk, orderable = false, on = true) {
  const q = words.trim();
  return useInfiniteQuery({
    queryKey: ['storefront', 'items-nearby', q, point?.lat ?? null, point?.lng ?? null, radiusMiles ?? null, orderable],
    queryFn: ({ pageParam, signal }) => businesses.searchItemsNearby({
      q: q.slice(0, 80), ...(point ? { lat: point.lat, lon: point.lng } : {}),
      ...(radiusMiles ? { radius_miles: Math.min(30, Math.max(1, Math.round(radiusMiles))) } : {}),
      ...(orderable ? { orderable_only: true } : {}), page: pageParam, page_size: 20,
    }, { signal }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.has_more ?? last.page * last.page_size < last.total ? last.page + 1 : undefined),
    enabled: on && q.length >= 2,
    // The last words' things stay until the next ones are here.
    placeholderData: on && q.length >= 2 ? keepPreviousData : undefined,
    staleTime: 60_000,
    retry: 1,
  });
}

const SLOW_MS = 2000;

/**
 * The first of them, for over the businesses the same words found (Order, book & shop). Both are drawn together, so
 * [waiting] holds the businesses back a moment; things that take longer stay in their own tab, never pushing down what
 * is already being read.
 */
export function useFirstItems(ask: ItemsAsk, on: boolean): { items: ItemSearchResult[]; total: number; few: boolean; namesBusiness: boolean; waiting: boolean; unread: boolean; retry: () => void } {
  const list = useItemsNearby(ask, false, on);
  const key = JSON.stringify(ask);
  const [tooSlow, setTooSlow] = useState('');
  const waiting = list.isLoading && tooSlow !== key;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setTooSlow(key), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting, key]);
  // Not asked for: none, also of the ones an earlier look has kept.
  const first = on && tooSlow !== key ? list.data?.pages[0] : undefined;
  return { items: first?.items ?? [], total: first?.total ?? 0, few: first?.few === true && !list.isPlaceholderData, namesBusiness: first?.names_business === true, waiting,
    unread: on && list.isError && !list.isFetching, retry: () => { void list.refetch(); } };
}

/** What businesses sell couldn't be read: said over the businesses, so that nobody takes it for none. */
export function ItemsUnread({ retry }: { retry: () => void }) {
  return (
    <p className="mb-4 rounded-xl border border-app-border bg-app-surface px-4 py-3 text-sm text-app-text-secondary" role="status" data-testid="items-unread">
      We couldn’t look for items just now.{' '}
      <button type="button" onClick={retry} className="font-semibold text-primary-600 hover:underline">Try again</button>
    </p>
  );
}

/** "Items nearby": things to buy or book, the nearest good match first. */
export default function ItemResults({ words, point, radiusMiles, source, area, useMyLocation }: ItemsAsk & {
  /** Which search opened them, for the business's count of its visits. */
  source?: BusinessPageSource;
  /** Where it looks, for a page that can look elsewhere. */
  area?: SearchedArea;
  /** Asks the browser where the person is, on their tap. */
  useMyLocation?: () => void;
}) {
  const [orderable, setOrderable] = useState(false);
  const q = words.trim();
  const list = useItemsNearby({ words, point, radiusMiles }, orderable);
  const few = list.data?.pages[0].few === true && !list.isPlaceholderData;
  const nearby = useNearbyShops({ words, point, radiusMiles }, few);
  if (q.length < 2) return <p className="p-6 text-center text-sm text-app-text-secondary">Search for what you want to buy or book nearby, like sourdough, a haircut or an AC tune-up.</p>;
  const items = [...new Map((list.data?.pages ?? []).flatMap((page) => page.items).map((item) => [item.id, item])).values()];
  const code = (list.error as { code?: string } | null)?.code;
  return (
    <div data-testid="items-nearby">
      <div className="flex items-center justify-between gap-3 px-3 py-2">
        <p className="text-xs text-app-text-secondary" role="status">{list.data && !list.isPlaceholderData ? `${list.data.pages[0].total} nearby` : list.isError ? '' : 'Looking nearby…'}</p>
        <button type="button" aria-pressed={orderable} onClick={() => setOrderable(!orderable)}
          className={`h-8 rounded-full border px-3 text-xs font-semibold ${orderable ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>Order now</button>
      </div>
      {list.isError && !list.data ? (
        <div role="alert" className="p-6 text-center text-sm text-app-text-secondary">
          {code === 'LOCATION_REQUIRED' ? (
            <>
              <p>{area ? 'Choose an area, add your home or share where you are, to look nearby.' : 'Add your home, or share where you are, to look nearby.'}</p>
              {(area || useMyLocation) && (
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {area && <button type="button" onClick={area.change} className="h-10 rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700">Choose an area</button>}
                  {useMyLocation && <button type="button" onClick={useMyLocation} className="h-10 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Use my location</button>}
                </div>
              )}
            </>
          ) : <>{searchFailedText(list.error, 'This search didn’t load.')} <button type="button" onClick={() => void list.refetch()} className="font-semibold underline">Try again</button></>}
        </div>
      ) : list.isPending || (list.isPlaceholderData && items.length === 0) ? (
        <div className="space-y-2 p-3" aria-busy="true">{[0, 1, 2].map((n) => <div key={n} className="h-16 animate-pulse rounded-xl bg-app-surface-sunken" />)}</div>
      ) : items.length === 0 ? (
        <p className="p-6 text-center text-sm text-app-text-secondary">Nothing nearby matches “{q}”{orderable ? ' that you can order now' : ''} yet.{few ? '' : ' Try another word.'}</p>
      ) : (
        <>
          <ul>{items.map((item) => <ItemResult key={item.id} item={item} source={source} />)}</ul>
          {list.hasNextPage && <button type="button" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} className="m-3 h-10 w-[calc(100%-1.5rem)] rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover">{list.isFetchingNextPage ? 'Loading…' : 'Show more'}</button>}
        </>
      )}
      {few && <FewFound inCard words={words} point={point} radiusMiles={radiusMiles} nearby={nearby} area={area} found={items.length > 0} />}
    </div>
  );
}

/** "Businesses | Items nearby", over a search's results. */
export function ResultKinds({ items, onChange }: { items: boolean; onChange: (items: boolean) => void }) {
  return (
    <div role="tablist" aria-label="What to look for" className="m-3 grid grid-cols-2 gap-1 rounded-xl bg-app-surface-sunken p-1" data-testid="result-kinds">
      {([[false, 'Businesses'], [true, 'Items nearby']] as const).map(([key, label]) => (
        <button key={label} type="button" role="tab" aria-selected={items === key} onClick={() => onChange(key)}
          className={`h-9 rounded-lg text-sm font-semibold ${items === key ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>{label}</button>
      ))}
    </div>
  );
}
