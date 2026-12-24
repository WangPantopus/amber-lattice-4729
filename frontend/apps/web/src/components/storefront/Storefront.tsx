'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import * as api from '@pantopus/api';
import type { BusinessLocation, BusinessPageSource, PublicCatalogItem } from '@pantopus/api';
import type { OrderWayIn, StorefrontCommerce } from '@pantopus/api/endpoints/storefrontOrders';
import { toast } from '@/components/ui/toast-store';
import { addToBag, emptyBag, pickupPlaces, placeFor, setCoupon, setPickup, useBag, useShownLines, type Bag, type ShownLine } from './bag';
import BagBar from './BagBar';
import OptionsSheet from './OptionsSheet';
import { linesFromPrefill, pickupFromLink } from './prefill';

const BagSheet = dynamic(() => import('./BagSheet'), { ssr: false });

// Ordering on a business's page (Wave D). The page gives what the server said about ordering here and its catalog; every
// "+ Add" on the page, in a block or in the menu, works through this. Where the server says nothing about ordering (an
// older one), or the business hasn't turned it on, there is no storefront and the page is as it was.

interface StorefrontValue {
  businessId: string;
  businessName: string;
  username: string;
  signedIn: boolean;
  commerce: StorefrontCommerce;
  catalog: PublicCatalogItem[];
  /** Where orders can be picked up, the main location first; and where this bag is. */
  places: BusinessLocation[];
  place: BusinessLocation | null;
  bag: Bag;
  lines: ShownLine[];
  /** "+ Add", or its options first where it has some. */
  add: (item: PublicCatalogItem) => void;
  openItem: (item: PublicCatalogItem) => void;
  openBag: () => void;
  /** What is sold, and whether it can be ordered, read again (never counted as a visit). */
  refresh: () => Promise<void>;
}

const StorefrontContext = createContext<StorefrontValue | null>(null);
export const useStorefront = () => useContext(StorefrontContext);

/** A visit's `?source=` as an order says it. */
export function wayInOf(source: BusinessPageSource | null | undefined): OrderWayIn {
  return source && source !== 'direct_link' && source !== 'plan' ? source : 'business_page';
}

/** What a link to a storefront asks for (a Moment's chip, a mail coupon, a search): read once and taken out of the address. */
function takeStorefrontLink() {
  const url = new URL(window.location.href);
  const order = url.searchParams.get('order') === '1';
  const bag = url.searchParams.get('bag') === '1';
  const offer = url.searchParams.get('offer_delivery_id');
  const itemId = url.searchParams.get('item');
  // A bag an outside AI assistant put together (./prefill.ts).
  const prefill = url.searchParams.get('prefill');
  const pickupAt = url.searchParams.get('pickup_at');
  if (!order && !bag && !offer && !prefill) return null;
  for (const key of ['order', 'bag', 'offer_delivery_id', 'prefill', 'pickup_at']) url.searchParams.delete(key);
  try {
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch { /* The address keeps it; asking twice does no harm. */ }
  return { order, bag, offer, itemId, prefill, pickupAt };
}

export default function StorefrontProvider({ business, username, commerce: seen, catalog: seenCatalog, catalogTotal = 0, locations: seenLocations, signedIn, isTeam, getSource, onOrderLink, children }: {
  business: { id: string; name: string };
  username: string;
  /** The server's word on ordering here; nothing from an older server. */
  commerce: StorefrontCommerce | null | undefined;
  catalog: PublicCatalogItem[];
  /** How many items it sells in all: a long catalog's page carries its first ones. */
  catalogTotal?: number;
  locations: BusinessLocation[];
  signedIn: boolean;
  /** The business's own account sees its storefront as it is and can't order from it. */
  isTeam: boolean;
  getSource: () => BusinessPageSource | null;
  /** A link asked to order: the page shows its menu. */
  onOrderLink: () => void;
  children: ReactNode;
}) {
  const businessId = String(business.id);
  // What was read here after the page's own answer: stock moves faster than a page.
  const [fresh, setFresh] = useState<{ commerce: StorefrontCommerce | null; catalog: PublicCatalogItem[]; locations: BusinessLocation[] } | null>(null);
  useEffect(() => setFresh(null), [seen, seenCatalog]);
  const commerce = fresh ? fresh.commerce : seen ?? null;
  const onPage = fresh ? fresh.catalog : seenCatalog;
  // What the bag holds from further down a catalog too long for its page.
  const [further, setFurther] = useState<PublicCatalogItem[]>([]);
  const catalog = useMemo(() => {
    const there = new Set(onPage.map((item) => item.id));
    const more = further.filter((item) => !there.has(item.id));
    return more.length ? [...onPage, ...more] : onPage;
  }, [onPage, further]);
  const locations = fresh?.locations ?? seenLocations;
  const open = commerce?.ordering_enabled === true;

  const bag = useBag(businessId);
  const places = useMemo(() => pickupPlaces(locations), [locations]);
  const place = useMemo(() => placeFor(bag, catalog, places), [bag, catalog, places]);
  const lines = useShownLines(bag, catalog, place?.id ?? null);
  const unseen = catalogTotal > onPage.length ? [...new Set(lines.filter((line) => !line.item).map((line) => line.itemId))].sort().join(',') : '';
  useEffect(() => {
    if (!unseen || !open) return undefined;
    let here = true;
    api.businesses.getPublicCatalogItems(username, 0, unseen.split(',')).then(({ items }) => { if (here) setFurther((now) => [...now, ...items]); })
      .catch(() => { /* The bag says they aren't on the menu; opening the page again asks again. */ });
    return () => { here = false; };
  }, [unseen, open, username]);
  const [choosing, setChoosing] = useState<PublicCatalogItem | null>(null);
  const [bagOpen, setBagOpen] = useState(false);

  const refresh = useCallback(async () => {
    const page = await api.businesses.getPublicBusinessPage(username, { countView: false });
    const first = page.catalog ?? [];
    const there = new Set(first.map((item) => item.id));
    // What was opened with "Show more" stays: the page answers its first items only.
    const opened = (page.catalog_total ?? 0) > first.length ? seenCatalog.slice(first.length).filter((item) => !there.has(item.id)) : [];
    setFresh({ commerce: page.commerce ?? null, catalog: [...first, ...opened], locations: page.locations ?? [] });
  }, [username, seenCatalog]);

  // A signed-out visitor's page was drawn by the web's server and may be a minute old, and a tab left open goes stale:
  // what is sold out is asked for again when the page opens and when it is looked at again.
  const lastRead = useRef(0);
  useEffect(() => {
    if (!open) return undefined;
    const again = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRead.current < 30_000) return;
      lastRead.current = Date.now();
      void refresh().catch(() => { /* What is on screen stays; the bag asks the server before anything is ordered. */ });
    };
    again();
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [open, refresh]);

  const put = useCallback((item: PublicCatalogItem, quantity: number, optionIds: string[], note: string) => {
    if (!addToBag(businessId, { itemId: item.id, name: item.name, quantity, optionIds, note }, wayInOf(getSource()))) {
      toast.error('Your bag is full. Place this order first, then start another.');
      return;
    }
    toast.success(`Added ${item.name} to your bag.`, undefined, { label: 'View bag', onClick: () => setBagOpen(true) });
  }, [businessId, getSource]);

  const add = useCallback((item: PublicCatalogItem) => {
    if (item.modifiers?.length) setChoosing(item);
    else put(item, 1, [], '');
  }, [put]);

  // A link that asks to order, once the menu is here. A coupon waits in the bag until something is in it.
  const linkRead = useRef(false);
  useEffect(() => {
    if (linkRead.current || !commerce) return;
    linkRead.current = true;
    // The business's own account can't order here: a link's bag, coupon and pickup time are left alone.
    if (isTeam) return;
    const link = takeStorefrontLink();
    if (!link) return;
    if (!open) {
      if (link.order || link.offer) toast.info(`${business.name} isn’t taking orders on Pantopus right now.`);
      return;
    }
    // A handed-over bag becomes the bag, as "Order again" does, when at least one of its things can be ordered now;
    // otherwise the bag stays as it was.
    const handed = linesFromPrefill(link.prefill, catalog);
    if (handed.length) {
      emptyBag(businessId);
      const wayIn = wayInOf(getSource());
      for (const line of handed) addToBag(businessId, line, wayIn);
      // With the pickup time it was put together for; the bag drops one the business doesn't offer.
      setPickup(businessId, pickupFromLink(link.pickupAt));
    } else if (link.prefill) {
      // Nothing of the handed-over bag can be ordered now (sold out, taken off the menu): say so, and show the menu
      // rather than a bag from another day.
      toast.info('The items from that link aren’t available right now. Here’s the menu.');
    }
    if (link.offer) setCoupon(businessId, link.offer);
    if (link.bag && (handed.length || !link.prefill)) { setBagOpen(true); return; }
    onOrderLink();
    const item = link.itemId ? catalog.find((candidate) => candidate.id === link.itemId) : null;
    if (item && item.is_orderable && item.in_stock !== false) setChoosing(item);
  }, [business.name, businessId, catalog, commerce, getSource, isTeam, onOrderLink, open]);

  const value = useMemo<StorefrontValue | null>(() => (open && commerce && !isTeam ? {
    businessId, businessName: business.name, username, signedIn, commerce, catalog, places, place, bag, lines, add,
    openItem: setChoosing, openBag: () => setBagOpen(true), refresh,
  } : null), [open, commerce, isTeam, businessId, business.name, username, signedIn, catalog, places, place, bag, lines, add, refresh]);

  return (
    <StorefrontContext.Provider value={value}>
      {children}
      {value && <BagBar hidden={bagOpen} />}
      {value && choosing && (
        <OptionsSheet key={choosing.id} item={choosing} onClose={() => setChoosing(null)}
          onAdd={(quantity, optionIds, note) => { put(choosing, quantity, optionIds, note); setChoosing(null); }} />
      )}
      {value && bagOpen && <BagSheet onClose={() => setBagOpen(false)} />}
    </StorefrontContext.Provider>
  );
}
