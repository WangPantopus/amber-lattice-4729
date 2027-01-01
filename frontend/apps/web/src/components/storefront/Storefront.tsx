'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import * as api from '@pantopus/api';
import type { BusinessLocation, BusinessPageSource, PublicCatalogItem } from '@pantopus/api';
import type { OrderWayIn, StorefrontCommerce } from '@pantopus/api/endpoints/storefrontOrders';
import { confirmStore } from '@/components/ui/confirm-store';
import { placeName } from '@/components/business/shared/placeNames';
import { toast } from '@/components/ui/toast-store';
import { addToBag, bagOf, emptyBag, goneOf, holdsJust, pickupPlaces, placeFor, priceMoves, setChanged, setCoupon, setLocation, setPickup, setSeen, setWayIn, soldAt, takeAgain, useBag, useShownLines, type AgainLine, type Bag, type ShownLine } from './bag';
import { keepShown } from './originMark';
import { batchOf, whyNot } from './batch';
import { commerceAt, pausedNow } from './storeWords';
import BagBar from './BagBar';
import OptionsSheet from './OptionsSheet';
import ShopNotice from './ShopNotice';
import { idsInPrefill, linesFromPrefill, missingWords, pickupFromLink } from './prefill';

const BagSheet = dynamic(() => import('./BagSheet'), { ssr: false });

// Ordering on a business's page (Wave D). The page gives what the server said about ordering here and its catalog; every
// "+ Add" on the page, in a block or in the menu, works through this. Where the server says nothing about ordering (an
// older one), or the business hasn't turned it on, there is no storefront and the page is as it was.

export interface StorefrontValue {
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
  /** The server just refused this option as sold out: shown so at once, since the page may be a few minutes old. */
  optionOut: (itemId: string, optionId: string) => void;
}

const READ_PAGE = 'read the page again';
// A browser may keep the page's answer this long (its Cache-Control).
const PAGE_KEPT_MS = 3 * 60_000;

const StorefrontContext = createContext<StorefrontValue | null>(null);
export const useStorefront = () => useContext(StorefrontContext);

/** A visit's `?source=` as an order says it. */
export function wayInOf(source: BusinessPageSource | null | undefined): OrderWayIn {
  // A visit from an opened offer or a note is counted as one, and an order from it is the business's own page's, as always.
  return source && source !== 'direct_link' && source !== 'plan' && source !== 'mail_offer' && source !== 'mail_note' ? source : 'business_page';
}

// The location named in an item result is a pickup choice for that item only.
// A link must never move an existing bag or give an item to a location that no longer sells it.
// The business page takes source out of the URL before the ordering controls appear.
function searchPickup(params: URLSearchParams, source: BusinessPageSource | null) {
  return source === 'search' || source === 'global_search' || source === 'business_map' ? params.get('location') : null;
}

/** What a link to a storefront asks for (a Moment's chip, a mail coupon, a search): read once and taken out of the address. */
function takeStorefrontLink(source: BusinessPageSource | null) {
  const url = new URL(window.location.href);
  const order = url.searchParams.get('order') === '1';
  const bag = url.searchParams.get('bag') === '1';
  const offer = url.searchParams.get('offer_delivery_id');
  const itemId = url.searchParams.get('item');
  // A bag an outside AI assistant put together (./prefill.ts).
  const prefill = url.searchParams.get('prefill');
  const pickupAt = url.searchParams.get('pickup_at');
  // The place it is for, and the price that was shown: of Pantopus's own suggestion (docs/product/autopilot-v2/14-ordering-contract.md,
  // section 5), and of a bag that was put together outside. Only to go to that place and to say that the price is another one now.
  const told = { location: url.searchParams.get('location'), seen: /^\d{1,7}$/.test(url.searchParams.get('seen') ?? '') ? Number(url.searchParams.get('seen')) : null };
  const suggested = url.searchParams.get('source') === 'assistant' ? told : null;
  const handed = suggested ?? (prefill ? told : null);
  const searchAt = order && !handed ? searchPickup(url.searchParams, source) : null;
  // Named beside something sold out at another shop (./Elsewhere.tsx).
  const elsewhere = url.searchParams.get('source') === 'elsewhere';
  if (!order && !bag && !offer && !prefill) return null;
  for (const key of ['order', 'bag', 'offer_delivery_id', 'prefill', 'pickup_at', ...(suggested || elsewhere ? ['source'] : []), ...(handed ? ['location', 'seen'] : searchAt ? ['location'] : [])]) url.searchParams.delete(key);
  try {
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch { /* The address keeps it; asking twice does no harm. */ }
  return { order, bag, offer, itemId, prefill, pickupAt, suggested, handed, elsewhere, searchAt };
}

type StorefrontLink = NonNullable<ReturnType<typeof takeStorefrontLink>>;

// One timer for the whole shop. A new catalog at the cutoff also rechecks the memoized bag
// lines, even if the customer has left the bag open without touching it.
function useBatchCutoffs(items: PublicCatalogItem[]) {
  const [through, setThrough] = useState(0);
  useEffect(() => {
    let next = Infinity;
    for (const item of items) {
      const batch = batchOf(item);
      if (batch?.state !== 'open') continue;
      const end = Date.parse(batch.order_until);
      if (end > through && end < next) next = end;
    }
    if (!Number.isFinite(next)) return;
    // Recheck distant dates before the browser's maximum timeout.
    const delay = Math.min(2_147_483_647, Math.max(0, next - Date.now()));
    const timer = setTimeout(() => setThrough(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [items, through]);

  return useMemo(() => through === 0 ? items : items.map((item) => {
    const batch = batchOf(item);
    return batch?.state === 'open' && Date.parse(batch.order_until) <= through
      ? { ...item, batch: { ...batch, state: 'closed' as const } }
      : item;
  }), [items, through]);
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
  // Options refused as sold out while the page still offered them.
  const [refused, setRefused] = useState<{ itemId: string; optionId: string; at: number }[]>([]);
  const optionOut = useCallback((itemId: string, optionId: string) => setRefused((now) => [...now.filter((one) => one.itemId !== itemId || one.optionId !== optionId), { itemId, optionId, at: Date.now() }]), []);
  const items = useMemo(() => {
    const there = new Set(onPage.map((item) => item.id));
    const more = further.filter((item) => !there.has(item.id));
    const all = more.length ? [...onPage, ...more] : onPage;
    if (!refused.length) return all;
    const out = (itemId: string, optionId: string) => refused.some((one) => one.itemId === itemId && one.optionId === optionId);
    return all.map((item) => (refused.some((one) => one.itemId === item.id)
      ? { ...item, modifiers: item.modifiers?.map((group) => ({ ...group, options: group.options.map((option) => (out(item.id, option.id) ? { ...option, sold_out: true } : option)) })) } : item));
  }, [onPage, further, refused]);
  const catalog = useBatchCutoffs(items);
  const locations = fresh?.locations ?? seenLocations;
  // What can be ordered couldn't be read: the web's server may keep such a page for a minute, so it is asked for again here.
  const unread = commerce?.catalog_unread === true;
  const open = commerce?.ordering_enabled === true && !unread;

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
  const [picked, setChoosing] = useState<(PublicCatalogItem & { searchAt?: string | null }) | null>(null);
  // As it is by now: it can sell out while its sheet is open, or have sold out since the page was drawn.
  const choosing = picked && (catalog.find((item) => item.id === picked.id) ?? picked);
  const searchAt = picked?.searchAt;
  const resultPlace = searchAt && choosing?.is_orderable && !whyNot(choosing) && soldAt(choosing, searchAt)
    ? places.find((one) => one.id === searchAt) : null;
  // Older answers omit unknown hours. Keep that branch orderable on the same terms as an explicit null.
  const foundPlace = resultPlace && { ...resultPlace, is_open_now: resultPlace.is_open_now ?? null };
  const pickup = foundPlace && commerce ? commerceAt(commerce, foundPlace) : null;
  const unavailable = searchAt && (!pickup || pausedNow(pickup)
    || (!pickup.open_for_orders_now && !pickup.scheduled_pickup_enabled && !(choosing && batchOf(choosing))));
  const anotherPlace = foundPlace && bag.lines.length > 0 && (bag.locationId ?? place?.id) !== foundPlace.id;
  const [bagOpen, setBagOpen] = useState(false);

  const refresh = useCallback(async () => {
    const page = await api.businesses.getPublicBusinessPage(username, { countView: false });
    // What can be ordered couldn't be read this time: what is on screen stays, and the server checks every order anyway.
    if ((page.commerce as StorefrontCommerce | undefined)?.catalog_unread) throw new Error('The menu couldn’t be read.');
    const first = page.catalog ?? [];
    // Drawn without its items, which are here now. Where nobody orders, only the page itself can show them.
    const wasEmpty = seen?.catalog_unread === true && !seenCatalog.length && first.length > 0;
    if (wasEmpty && !page.commerce?.ordering_enabled) throw new Error(READ_PAGE);
    const there = new Set(first.map((item) => item.id));
    // What was opened with "Show more" stays: the page answers its first items only.
    const opened = (page.catalog_total ?? 0) > first.length ? seenCatalog.slice(first.length).filter((item) => !there.has(item.id)) : [];
    setFresh({ commerce: page.commerce ?? null, catalog: [...first, ...opened], locations: page.locations ?? [] });
    // By then the page knows it itself, and whether it is back.
    setRefused((now) => (now.length ? now.filter((one) => Date.now() - one.at < PAGE_KEPT_MS) : now));
    if (wasEmpty) onOrderLink();
  }, [username, seen, seenCatalog, onOrderLink]);

  // A signed-out visitor's page was drawn by the web's server and may be a minute old, and a tab left open goes stale:
  // what is sold out is asked for again when the page opens and when it is looked at again.
  const lastRead = useRef(0);
  useEffect(() => {
    if (!open && !unread) return undefined;
    const again = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRead.current < 30_000) return;
      lastRead.current = Date.now();
      void refresh().catch(() => { /* What is on screen stays; the bag asks the server before anything is ordered. */ });
    };
    again();
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [open, unread, refresh]);

  const [trying, setTrying] = useState(false);
  const tryAgain = async () => {
    setTrying(true);
    lastRead.current = Date.now();
    await refresh().catch((error: unknown) => {
      // Only on a tap: the web's server may give the same page for a minute, and a page must not reload itself in a circle.
      if (error instanceof Error && error.message === READ_PAGE) window.location.reload();
      else toast.error('It still didn’t load. Please try again in a minute.');
    });
    setTrying(false);
  };

  // Pantopus suggested ordering here: a bag started on this visit says so, and the thing it suggested goes on to the bag.
  // (`at`: the place it was suggested at, for a bag that begins with it. An empty bag keeps nothing.)
  const suggested = useRef<{ itemId: string | null; at?: string | null } | null>(null);
  const elsewhere = useRef(false);
  const wayIn = useCallback((): OrderWayIn => (suggested.current ? 'assistant' : elsewhere.current ? 'elsewhere' : wayInOf(getSource())), [getSource]);
  // From here on, also if this page is loaded anew (somebody signs in first): the server's word that it showed them this shop.
  useEffect(() => keepShown(businessId, wayInOf(getSource())), [businessId, getSource]);
  const put = useCallback((item: PublicCatalogItem, quantity: number, optionIds: string[], note: string, foundAt?: string) => {
    const before = bagOf(businessId);
    // Another tab may have started a bag after the sheet opened.
    if (foundAt && before.lines.length && (before.locationId ?? placeFor(before, catalog, places)?.id) !== foundAt) {
      toast.error('Your bag is for a different pickup location. Review it before adding this item.');
      setBagOpen(true);
      return;
    }
    const at = before.lines.length ? null : foundAt ?? suggested.current?.at;
    if (!addToBag(businessId, { itemId: item.id, name: item.name, quantity, optionIds, note }, wayIn())) {
      toast.error('Your bag is full. Place this order first, then start another.');
      return;
    }
    if (at) {
      if (suggested.current) suggested.current.at = null;
      if (soldAt(item, at)) setLocation(businessId, at);
    }
    // A batch is sold at one place: when the bag moves there, the time that was chosen was another place's.
    const now = batchOf(item) && before.lines.length ? placeFor(bagOf(businessId), catalog, places) : null;
    const moved = now && now.id !== placeFor(before, catalog, places)?.id ? now : null;
    if (moved) setPickup(businessId, goneOf(bagOf(businessId).pickup));
    if (suggested.current?.itemId === item.id) {
      suggested.current = { itemId: null };
      setBagOpen(true);
      return;
    }
    toast.success(`Added ${item.name} to your bag.${moved ? ` Pickup is at ${placeName(moved)} now.` : ''}`, undefined, { label: 'View bag', onClick: () => setBagOpen(true) });
  }, [businessId, catalog, places, wayIn]);

  const add = useCallback((item: PublicCatalogItem) => {
    if (item.modifiers?.length) setChoosing(item);
    else put(item, 1, [], '');
  }, [put]);

  /**
   * What a link brings to order, Pantopus's own suggestion or a bag an outside assistant put together, or an earlier order
   * again (`again`), under the person's own eyes: what they had in their bag stays unless they say so.
   */
  const openHanded = useCallback(async function openIt(link: StorefrontLink, again: AgainLine[] | null = null): Promise<void> {
    const { prefill, itemId, pickupAt, offer, suggested: suggestion } = link;
    const { location, seen } = link.handed ?? { location: null, seen: null };
    const from = again ? 'reorder' : suggestion ? 'assistant' : wayInOf(getSource());
    const asked = [...new Set(again ? again.map((line) => line.itemId.toLowerCase()) : prefill ? idsInPrefill(prefill) : itemId ? [itemId.toLowerCase()] : [])];
    const missing = asked.filter((id) => !catalog.some((item) => item.id.toLowerCase() === id));
    // Always asked for: the page may have been drawn a while ago, and a catalog too long for it goes on.
    const now = asked.length ? await api.businesses.getPublicCatalogItems(username, 0, asked).then(({ items }) => items, () => null) : [];
    if (!now && missing.length && catalogTotal > catalog.length) {
      onOrderLink();
      toast.info('We couldn’t check the menu just now.', 12_000, { label: 'Try again', onClick: () => void openIt(link, again) });
      return;
    }
    if (now?.length) setFurther((had) => [...had, ...now]);
    // What the answer leaves out is off the menu, whatever the page still shows.
    const sold = now ? [...now, ...catalog.filter((item) => !now.some((one) => one.id === item.id)).map((item) => (asked.includes(item.id.toLowerCase()) ? { ...item, is_orderable: false } : item))] : catalog;
    const here = Boolean(location) && places.some((one) => one.id === location);
    // Only a suggestion makes what is chosen next a suggested order.
    const next = (id: string | null) => { if (suggestion) suggested.current = { itemId: id, at: here ? location : null }; };
    if (!prefill && !again) {
      // Something that needs a choice first: its options, then the bag. At the place it was found at, unless a bag was already begun.
      onOrderLink();
      // "Order from them": nothing is chosen yet, only the place it was suggested at.
      if (!asked.length) {
        next(null);
        return;
      }
      const item = sold.find((one) => one.id.toLowerCase() === asked[0]);
      if (!item?.is_orderable) {
        toast.info(`${item?.name ?? 'That'} isn’t available any more.`);
        next(null);
        return;
      }
      // Sold out, its own sheet says so, and what can be done.
      next(item.in_stock === false ? null : item.id);
      setChoosing(item);
      return;
    }
    // An earlier order's thing with other choices now stays: the bag says so, with "Choose again".
    const lines = again ? again.filter((line) => sold.some((item) => item.id === line.itemId && item.is_orderable && item.in_stock !== false)) : linesFromPrefill(prefill, sold);
    // Off the menu it still has the name it was ordered by.
    const known = again ? [...sold, ...again.filter((line) => !sold.some((item) => item.id === line.itemId)).map((line) => ({ id: line.itemId, name: line.name, is_orderable: false }) as PublicCatalogItem)] : sold;
    const gone = asked.filter((id) => !lines.some((line) => line.itemId.toLowerCase() === id));
    const lost = gone.length === 1 ? sold.find((item) => item.id.toLowerCase() === gone[0]) : undefined;
    // Still sold, only its choices changed: the person chooses, and what they had in the bag stays.
    if (!lines.length && lost?.is_orderable && lost.in_stock !== false && lost.modifiers?.length) {
      onOrderLink();
      next(lost.id);
      setChoosing(lost);
      return;
    }
    // All they ordered was this, and it is sold out: its own sheet says so and what can be done, not a word that fades.
    if (!lines.length && lost?.is_orderable && lost.in_stock === false) {
      onOrderLink();
      next(null);
      if (offer) setCoupon(businessId, offer);
      setChoosing(lost);
      return;
    }
    if (gone.length || !lines.length) toast.info(missingWords(gone, known), 8_000);
    if (!lines.length) {
      next(null);
      // The coupon of the link waits in the bag until something is in it.
      if (offer) setCoupon(businessId, offer);
      onOrderLink();
      return;
    }
    const mine = bagOf(businessId);
    const same = holdsJust(mine, lines);
    if (mine.lines.length && !same) {
      const count = mine.lines.reduce((sum, line) => sum + line.quantity, 0);
      const replace = await confirmStore.open({
        title: 'Replace your bag?', description: `You have ${count} ${count === 1 ? 'thing' : 'things'} from ${business.name} in it.`,
        confirmLabel: 'Replace', cancelLabel: 'Keep mine',
      });
      if (!replace) {
        // Theirs as it was; a coupon of the link's goes on where it had none.
        if (offer && !mine.offerDeliveryId) setCoupon(businessId, offer);
        setBagOpen(true);
        return;
      }
    }
    if (!same) {
      emptyBag(businessId);
      for (const line of lines) addToBag(businessId, line, from);
    }
    // The link's coupon, else the one they brought here: it is theirs, whatever is in the bag.
    const coupon = offer ?? mine.offerDeliveryId;
    if (coupon && coupon !== bagOf(businessId).offerDeliveryId) setCoupon(businessId, coupon);
    setWayIn(businessId, from);
    // The same bag, opened again: the time they chose stays, unless the link brings another time or another place.
    const moves = here && (!same || location !== placeFor(mine, sold, places)?.id);
    if (moves) setLocation(businessId, location!);
    // (Another place: setLocation says that their time is to be chosen again.)
    if (!same || pickupAt) setPickup(businessId, pickupFromLink(pickupAt));
    // The price was for all of it.
    setSeen(businessId, gone.length ? null : seen);
    setChanged(businessId, again ? priceMoves(again, sold) : null);
    setBagOpen(true);
  }, [business.name, businessId, catalog, catalogTotal, getSource, onOrderLink, places, username]);

  // A link to one item (?item=) that isn't on this page: from further down a long catalog it opens as any other; off the menu
  // for good, or for now, the page says so instead of nothing. (Pantopus's own suggestions and a handed-over bag say theirs below.)
  // Its name, where it is on the page and only can't be ordered; else true.
  const [gone, setGone] = useState<string | boolean>(false);
  useEffect(() => {
    // Taken off the menu while its sheet was open, or since the page was drawn.
    if (!picked || !fresh || catalog.some((item) => item.id === picked.id)) return;
    setChoosing(null);
    setGone(true);
  }, [picked, fresh, catalog]);
  const itemLinkRead = useRef(false);
  useEffect(() => {
    if (itemLinkRead.current || unread) return;
    itemLinkRead.current = true;
    const asked = new URLSearchParams(window.location.search);
    const itemId = asked.get('item');
    if (!itemId || asked.get('prefill') || asked.get('source') === 'assistant' || catalog.some((item) => item.id === itemId)) return;
    const orders = asked.get('order') === '1';
    api.businesses.getPublicCatalogItems(username, 0, [itemId]).then(({ items }) => {
      if (!items[0]) { setGone(true); return; }
      setFurther((now) => [...now, ...items]);
      if (orders && items[0].is_orderable) setChoosing({ ...items[0], searchAt: searchPickup(asked, getSource()) });
      else if (orders) setGone(items[0].name);
    }).catch(() => { /* Not known to be gone; the page is there. */ });
  }, [catalog, getSource, unread, username]);

  // A link asked to order where nobody can right now.
  const [wantedToOrder, setWantedToOrder] = useState(false);
  // A link that asks to order, once the menu is here. A coupon waits in the bag until something is in it.
  const linkRead = useRef(false);
  useEffect(() => {
    // A link waits until it is known what can be ordered.
    if (linkRead.current || !commerce || unread) return;
    linkRead.current = true;
    // The business's own account can't order here: a link's bag, coupon and pickup time are left alone. A link to one item
    // shows its team what a customer gets.
    if (isTeam) {
      const asked = new URLSearchParams(window.location.search);
      const own = asked.get('order') === '1' && open ? catalog.find((item) => item.id === asked.get('item')) : null;
      if (own?.is_orderable) setChoosing(own);
      return;
    }
    const link = takeStorefrontLink(getSource());
    if (!link) return;
    const again = link.bag && !link.prefill ? takeAgain(businessId) : null;
    if (!open) {
      if (link.order || link.offer || again) setWantedToOrder(true);
      return;
    }
    if (link.suggested) suggested.current = { itemId: null };
    elsewhere.current = link.elsewhere;
    if (link.suggested || link.prefill || again) {
      void openHanded(link, again);
      return;
    }
    if (link.offer) setCoupon(businessId, link.offer);
    if (link.bag) { setBagOpen(true); return; }
    if (catalog.length) onOrderLink();
    const item = link.itemId ? catalog.find((candidate) => candidate.id === link.itemId) : null;
    if (item?.is_orderable) setChoosing({ ...item, searchAt: link.searchAt });
    else if (item && link.order) setGone(item.name);
  }, [businessId, catalog, commerce, getSource, isTeam, onOrderLink, open, openHanded, unread]);

  // Closed or not, what has a pickup time of its own can still be ordered for it: the page's line says so (storeWords).
  const batchOpen = catalog.some((item) => item.is_orderable && batchOf(item) && !whyNot(item));
  const shop = useMemo<StorefrontValue | null>(() => (open && commerce ? {
    businessId, businessName: business.name, username, signedIn, commerce: batchOpen ? { ...commerce, batch_open: true } : commerce, catalog, places, place, bag, lines, add,
    openItem: setChoosing, openBag: () => setBagOpen(true), refresh, optionOut,
  } : null), [open, commerce, batchOpen, businessId, business.name, username, signedIn, catalog, places, place, bag, lines, add, refresh, optionOut]);

  const value = isTeam ? null : shop;
  // Said here for a page drawn while it still took orders.
  const stopped = !open && !unread && (wantedToOrder || (seen?.ordering_enabled === true && fresh !== null));

  return (
    <StorefrontContext.Provider value={value}>
      {unread && (
        <ShopNotice testId="menu-unread" action={{ label: trying ? 'Trying…' : 'Try again', onClick: () => { if (!trying) void tryAgain(); } }}>
          {seenCatalog.length ? `We couldn’t check what ${business.name} has in stock, so nothing can be ordered at the moment.` : `We couldn’t load what ${business.name} sells.`}
        </ShopNotice>
      )}
      {stopped && <ShopNotice testId="orders-stopped">{business.name} isn’t taking orders on Pantopus right now.</ShopNotice>}
      {gone && (
        <ShopNotice testId="item-gone" onClose={() => setGone(false)}>
          {typeof gone === 'string' ? `${gone} can’t be ordered right now.` : 'That item isn’t for sale right now.'} {catalog.length ? `Here’s what ${business.name} has now.` : `${business.name} has nothing else for sale here at the moment.`}
        </ShopNotice>
      )}
      {children}
      {!signedIn && !isTeam && seen && (
        <p className="bg-app-surface-raised px-4 pb-8 pt-2 text-center text-sm text-app-text-secondary" data-testid="find-my-order">
          Ordered here without an account? <Link href="/order" className="font-semibold text-violet-700 hover:underline">Find your order</Link>
        </p>
      )}
      {shop && choosing && (
        unavailable ? (
          <ShopNotice testId="pickup-unavailable" onClose={() => setChoosing(null)}>
            Pickup for {choosing.name} is unavailable there. Choose another location or item.
          </ShopNotice>
        ) : foundPlace && anotherPlace ? (
          <ShopNotice testId="pickup-conflict" onClose={() => setChoosing(null)}
            action={{ label: 'View bag', onClick: () => { setChoosing(null); setBagOpen(true); } }}>
            This item was listed at {placeName(foundPlace)}. Your bag is for a different pickup location.
          </ShopNotice>
        ) : (
          <OptionsSheet key={choosing.id} item={choosing} store={foundPlace ? { ...shop, place: foundPlace } : shop}
            pickupFromSearch={!!foundPlace} preview={isTeam} onClose={() => setChoosing(null)}
            onAdd={(quantity, optionIds, note) => { put(choosing, quantity, optionIds, note, foundPlace?.id); setChoosing(null); }} />
        )
      )}
      {value && <BagBar hidden={bagOpen} />}
      {value && bagOpen && <BagSheet onClose={() => setBagOpen(false)} />}
    </StorefrontContext.Provider>
  );
}
