'use client';

// The business map (founder, December 9, 2026; docs/product/business-discovery-map): every business the catalog can place
// and every business on Pantopus, on one map, laid out as the Pulse map is ("basically we want the same, just here for
// businesses"). The map is the screen. On it: one top line (the search box, and one row of chips), the list as the Pulse
// sheet (a three-rest sheet on a phone, a panel at the left from 700 px, a window that moves from 1,024 px), the rail at
// the right edge (locate me, and the map's zoom), and the sources line. A chosen business's card opens in the list.
// Shown while the server switch `business_map` is on for the person (useBusinessMapOn); off, /app/discover is today's.

import '@/components/reinvented/pulse/pulse.css';
import './businessMap.css';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { List, MapPin, Menu, Search, Store, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { BusinessMapGroup, BusinessSuggestion, DiscoverySearchResult, MapBusinessMarker, MapBusinessesResponse, MapListing, SearchListing } from '@pantopus/api';
import { useMe } from '@/lib/me';
import { useMyHomeCenter } from '@/lib/myHomes';
import { shareBusinessInvite } from '@/lib/businessInvite';
import { DISCOVER_PATH, doorwayListHref, readMapOpening, type MapOpening } from '@/lib/doorway';
import { mayBePlace, placeMeant, readsAsAddress } from '@/lib/placeWords';
import { queryKeys } from '@/lib/query-keys';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import { categoryLabel, MAX_RADIUS_MILES } from '@/components/discover/constants';
import InquiryChatDrawer from '@/components/discover/InquiryChatDrawer';
import PulseSheet, { type Rest } from '@/components/reinvented/pulse/PulseSheet';
import PulseRail from '@/components/reinvented/pulse/PulseRail';
import { openSideMenu } from '@/components/reinvented/pulse/sideMenu';
import type { Box, Point } from '@/components/reinvented/pulse/listApi';
import type { MapEngine } from '@/components/reinvented/pulse/pulseMapEngine';
import { ListingCard, listingQuery, PantopusCard } from './BusinessCard';
import SuggestBusinessModal from './SuggestBusinessModal';
import { businessPagePath } from '@/components/business/public/publicEvents';
import ItemResults, { offerWord, ResultKinds } from '@/components/storefront/ItemResults';
import { FILTER_CHIPS, GROUP_CHIPS, groupOf, type FilterChip } from './groups';
import { closestNearLine, distanceLine, metresBetween, type Here } from './format';
import type { FlyTarget, MapState } from './BusinessMapView';
import BusinessSearchSuggest, { clearRecents, readRecents, saveRecent, type RecentSearch } from './BusinessSearchSuggest';

const BusinessMapView = dynamic(() => import('./BusinessMapView'), { ssr: false, loading: () => <div className="rp-map" /> });

/** The Pulse board's own widths: a panel from 700 px (the board), a window that moves from 1,024 px (the window). */
const WIDE_PX = 700;
const FLOAT_PX = 1024;
/** The top line's height: the search box, and on a phone the chips under it. */
const TOP_WIDE_PX = 64;
const TOP_PHONE_PX = 112;
/** Where the map opens with nothing kept and no home: the country, in bubbles. */
const COUNTRY: { center: Point; zoom: number; known: boolean } = { center: { latitude: 39.5, longitude: -98.35 }, zoom: 4, known: false };
const HOME_ZOOM = 14;
/** From this close the server sends the places themselves; further out, counts. */
const PLACES_ZOOM = 13;
/** A row chosen in the list flies to at least this zoom, where its pin has its icon. */
const ROW_ZOOM = 16;
/** A part of the map this many degrees across, or less, is a town and what is around it: small enough to search words in. */
const TOWN_DEGREES = 1;
const isTown = (box: Box) => box.north - box.south <= TOWN_DEGREES && box.east - box.west <= TOWN_DEGREES;
const LIST_PAGE = 30;
/** The search box moved this far (a share of the box) or the zoom this much: "Search this area". */
const MOVED_SHARE = 0.25;

type Filters = Record<FilterChip, boolean>;
const NO_FILTERS: Filters = { open_now: false, on_pantopus: false, verified: false };

type Chosen = { kind: 'listing'; id: string; at?: api.businesses.ListingPoint | null } | { kind: 'business'; marker: MapBusinessMarker };

/** Where a search that found nothing here took the map (the closest match), and the view it came to rest on there. */
interface Widened {
  key: string;
  to: Point;
  box: Box | null;
}

interface Kept {
  center: Point;
  zoom: number;
  groups: BusinessMapGroup[];
  filters: Filters;
  find: string;
  /** The part of the map those words were searched in; none while they wait for a town. */
  searchedIn: Box | null;
  /** Kept with them, so a reload stays where the map was left. */
  widened: Widened | null;
  chosen: Chosen | null;
  /** The list's own chip (Order, Book, Ask quote), which the map has no use for: its List button takes it back. */
  intent: string | null;
}

const KEPT = 'pantopus.businessMap.view.';
function readKept(account: string): Kept | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEPT + account) || 'null');
    if (!raw || typeof raw.zoom !== 'number' || typeof raw.center?.latitude !== 'number') return null;
    return {
      center: raw.center,
      zoom: raw.zoom,
      groups: Array.isArray(raw.groups) ? raw.groups.filter((g: string) => GROUP_CHIPS.some((c) => c.key === g)) : [],
      filters: { ...NO_FILTERS, ...(raw.filters || {}) },
      find: typeof raw.find === 'string' ? raw.find : '',
      searchedIn: ['south', 'west', 'north', 'east'].every((side) => typeof raw.searchedIn?.[side] === 'number') ? raw.searchedIn : null,
      widened: typeof raw.widened?.key === 'string' && typeof raw.widened.to?.latitude === 'number' ? raw.widened : null,
      chosen: raw.chosen && (raw.chosen.kind === 'listing' ? typeof raw.chosen.id === 'string' : typeof raw.chosen.marker?.business_user_id === 'string') ? raw.chosen : null,
      intent: typeof raw.intent === 'string' ? raw.intent : null,
    };
  } catch {
    return null;
  }
}
function keep(account: string, k: Kept) {
  try {
    window.localStorage.setItem(KEPT + account, JSON.stringify(k));
  } catch {
    // Storage refused: the map opens where it would anyway next time.
  }
}

const round = (n: number, by = 1e4) => Math.round(n * by) / by;
const boxKey = (b: Box) => [b.south, b.west, b.north, b.east].map((n) => round(n)).join(',');
/** The open part moved enough from where the words were searched to offer "Search this area". */
function movedFrom(a: Box, b: Box): boolean {
  const h = Math.max(1e-6, a.north - a.south),
    w = Math.max(1e-6, a.east - a.west);
  const dy = Math.abs((a.north + a.south) / 2 - (b.north + b.south) / 2) / h;
  const dx = Math.abs((a.east + a.west) / 2 - (b.east + b.west) / 2) / w;
  const scale = Math.abs(Math.log2((b.north - b.south) / h));
  return dx > MOVED_SHARE || dy > MOVED_SHARE || scale > 0.5;
}

/** Leaflet's scale at which this many miles either side of a point fit in the part of the map left open, no closer than a home. */
function zoomHolding(miles: number, lat: number): number {
  const wide = window.innerWidth >= WIDE_PX + 64;
  const open = wide ? Math.min(window.innerWidth - 480, window.innerHeight - 128) : Math.min(window.innerWidth, window.innerHeight / 2 - TOP_PHONE_PX);
  const metresAPixel = (2 * miles * 1609.344) / Math.max(200, open);
  return Math.min(HOME_ZOOM, Math.max(COUNTRY.zoom, Math.log2((156_543 * Math.cos((lat * Math.PI) / 180)) / metresAPixel)));
}

const holds = (b: Box, p: Point) => p.latitude >= b.south && p.latitude <= b.north && p.longitude >= b.west && p.longitude <= b.east;

/** One row of the list: a business on Pantopus or a listing. */
type Row =
  | { kind: 'business'; key: string; result: DiscoverySearchResult; marker: MapBusinessMarker | null }
  | { kind: 'marker'; key: string; marker: MapBusinessMarker }
  | { kind: 'listing'; key: string; listing: SearchListing };

/**
 * What another screen opens the map on (lib/doorway.ts): the list's words and chips, or one place. Read once and taken out of
 * the address, so a reload, or Back from a business's page, opens the map as it was left.
 */
function useOpening(): { on: MapOpening | null; serial: number } {
  const params = useSearchParams();
  const [opening, setOpening] = useState(() => ({ on: readMapOpening(params), serial: 0 }));
  const read = useRef(opening.on ? params.toString() : null);
  useEffect(() => {
    const on = readMapOpening(params);
    if (on && read.current !== params.toString()) setOpening((was) => ({ on, serial: was.serial + 1 }));
    read.current = on ? params.toString() : null;
    if (on) window.history.replaceState(null, '', DISCOVER_PATH);
  }, [params]);
  return opening;
}

export default function BusinessMapScreen() {
  const account = useMe().data?.id ?? null;
  const opening = useOpening();
  // The view kept on this device is the account's: the map is made once that is known (the board waits, empty, till then).
  if (!account) return <div className="rp-board bm-board" data-testid="business-map" />;
  return <BusinessMap key={`${account}:${opening.serial}`} account={account} opening={opening.on} />;
}

/** What the map starts with: as it was left. Opened on what a list shows (its words, a place, all its places), that, with no kind or filter of its own to hide it. */
function viewFor(account: string, opening: MapOpening | null) {
  const left = readKept(account);
  const groups = left?.groups ?? [];
  const filters = left?.filters ?? NO_FILTERS;
  if (!opening)
    return { left, groups, filters, find: left?.find ?? '', searchedIn: left?.searchedIn ?? null, widened: left?.widened ?? null, chosen: left?.chosen ?? null, intent: left?.intent ?? null };
  const own = !opening.words && !opening.place && !opening.miles;
  return {
    left,
    groups: own ? groups : [],
    filters: { ...(own ? filters : NO_FILTERS), open_now: !!opening.openNow },
    find: opening.words ?? '',
    searchedIn: null,
    widened: null,
    chosen: opening.place ? ({ kind: 'listing', id: opening.place, at: opening.at ?? null } as const) : null,
    intent: opening.intent ?? null,
  };
}

function BusinessMap({ account, opening }: { account: string; opening: MapOpening | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const home = useMyHomeCenter();
  const [view] = useState(() => viewFor(account, opening));

  // ── The board's shape (as the Pulse board reads it) ──
  const board = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.innerWidth - 64 >= WIDE_PX);
  const [floatWide, setFloatWide] = useState(() => typeof window !== 'undefined' && window.innerWidth >= FLOAT_PX);
  useLayoutEffect(() => {
    const el = board.current;
    if (!el) return undefined;
    const read = () => {
      setWide(el.clientWidth >= WIDE_PX);
      setFloatWide(window.innerWidth >= FLOAT_PX);
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    window.addEventListener('resize', read);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', read);
    };
  }, []);
  const floating = wide && floatWide;
  const [rest, setRest] = useState<Rest>('half');
  const [folded, setFolded] = useState(false);
  const [coverKey, setCoverKey] = useState(0);
  const placed = useCallback(() => setCoverKey((k) => k + 1), []);
  const topInset = wide ? TOP_WIDE_PX : TOP_PHONE_PX;
  const onMoving = useCallback((moving: boolean) => {
    const el = board.current;
    if (!el) return;
    if (moving) el.dataset.moving = '';
    else delete el.dataset.moving;
  }, []);

  // The map opens on the place, or around where the list looked (for its words, or for all of its nearby places); else where it
  // was left, at home, where the list looks, or on the country.
  const start = useMemo(
    () => {
      const at = (point: { lat: number; lng: number }, zoom: number) => ({ center: { latitude: point.lat, longitude: point.lng }, zoom, known: true });
      const looked = opening && client.getQueryData<{ lat: number; lng: number }>(queryKeys.discoverCenter());
      if (opening?.at) return at(opening.at, ROW_ZOOM);
      if (looked && (opening.words || opening.miles || opening.place)) {
        // No wider than the list itself looks: with nothing that near, the server looks farther and the map glides to the closest.
        const holding = opening.miles ? zoomHolding(Math.min(opening.miles, MAX_RADIUS_MILES), looked.lat) : HOME_ZOOM;
        return at(looked, opening.words ? holding : Math.max(PLACES_ZOOM, holding));
      }
      if (view.left) return { center: view.left.center, zoom: view.left.zoom, known: false };
      return home || looked ? at((home || looked)!, HOME_ZOOM) : COUNTRY;
    },
    // Only the first answer counts: the map is made once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // ── What is asked for ──
  const [groups, setGroups] = useState<BusinessMapGroup[]>(view.groups);
  const [filters, setFilters] = useState<Filters>(view.filters);
  const [typed, setTyped] = useState(view.find);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [activeSuggest, setActiveSuggest] = useState(-1);
  const [liveSuggestions, setLiveSuggestions] = useState<BusinessSuggestion[]>([]);
  /** The words the suggestions answer; null while that answer is on its way. */
  const [suggestedFor, setSuggestedFor] = useState<string | null>(null);
  const onSuggestions = useCallback((items: BusinessSuggestion[], answered: string | null) => {
    setLiveSuggestions(items);
    setSuggestedFor(answered);
  }, []);
  /** The words Return was pressed on before their suggestions were here: gone to, or searched, once they are. */
  const [entered, setEntered] = useState<string | null>(null);
  const [recents, setRecents] = useState<RecentSearch[]>(() => readRecents(account));
  /** Street address or city/ZIP chosen from autocomplete: flies map there with a clearable pin & pill. */
  const [searchedAddress, setSearchedAddress] = useState<{ label: string; shortLabel: string; latitude: number; longitude: number; isAddress: boolean } | null>(null);
  const searchWrap = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [widened, setWidened] = useState<Widened | null>(view.widened);
  /** Words the map opens on with no place known for them: they wait in the search box until the map is on a town, so the whole country isn't searched. */
  const [waitingWords, setWaitingWords] = useState(start.known || view.searchedIn ? '' : view.find);
  /** The words searched, and the part of the map they were searched in. */
  const [searched, setSearched] = useState<{ q: string; box: Box | null } | null>(view.find && !waitingWords ? { q: view.find, box: view.searchedIn } : null);
  const stillWaiting = !searched && typed.trim() === waitingWords ? waitingWords : '';
  const [chosen, setChosen] = useState<Chosen | null>(view.chosen);
  /** Wave D: with words searched, things to buy or book nearby instead of the businesses. */
  const [asItems, setAsItems] = useState(false);
  /** A listing chosen from the list, kept so its pin is drawn even where the map's last read didn't hold it. */
  const [chosenPin, setChosenPin] = useState<MapListing | null>(null);
  const [chatWith, setChatWith] = useState<{ id: string; name: string } | null>(null);
  const [missingModalOpen, setMissingModalOpen] = useState(false);
  const [map, setMap] = useState<MapState | null>(null);
  const onMapState = useCallback((state: MapState) => {
    setMap(state);
    setWidened((w) => (w && !w.box && holds(state.open, w.to) ? { ...w, box: state.open } : w));
  }, []);
  const [fly, setFly] = useState<FlyTarget | null>(null);
  const engine = useRef<MapEngine | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // A home that arrives after the map was made on the country (a first visit): the map goes there once.
  const wentHome = useRef(start !== COUNTRY);
  useEffect(() => {
    if (wentHome.current || !home) return;
    wentHome.current = true;
    setFly({ latitude: home.lat, longitude: home.lng, zoom: HOME_ZOOM, serial: Date.now() });
  }, [home]);

  // Where distances are measured from: chosen address when active, else home, else device.
  const [device, setDevice] = useState<Point | null>(null);
  const here: Here | null = searchedAddress
    ? { lat: searchedAddress.latitude, lng: searchedAddress.longitude, from: 'here' }
    : home
    ? { lat: home.lat, lng: home.lng, from: 'home' }
    : device
    ? { lat: device.latitude, lng: device.longitude, from: 'you' }
    : null;

  // Kept on the device, so a reload opens the same view, chips, words and card.
  useEffect(() => {
    if (!map) return;
    keep(account, { center: map.openCenter, zoom: map.zoom, groups, filters, find: searched?.q ?? stillWaiting, searchedIn: searched?.box ?? null, widened: searched ? widened : null, chosen, intent: view.intent });
  }, [account, map, groups, filters, searched, stillWaiting, widened, chosen, view]);

  // ── The map's read: listings (pins, or count bubbles) and the businesses on Pantopus in the whole view ──
  const groupsParam = groups.length ? [...groups].sort().join(',') : undefined;
  const zoomParam = map ? Math.round(map.zoom * 10) / 10 : 0;
  const mapRead = useQuery({
    queryKey: ['businessMap', 'map', map ? boxKey(map.box) : '', zoomParam, groupsParam ?? '', filters.open_now, filters.on_pantopus, filters.verified],
    queryFn: ({ signal }) =>
      api.businesses.getBusinessesForMap(
        {
          ...map!.box,
          listings: 1,
          zoom: zoomParam,
          ...(groupsParam ? { groups: groupsParam } : {}),
          ...(filters.open_now ? { open_now: true } : {}),
          ...(filters.on_pantopus ? { on_pantopus: true } : {}),
          ...(filters.verified ? { verified: true } : {}),
          limit: 200,
        },
        { signal },
      ),
    enabled: !!map,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
    // The first look at a place: some of its shops were still being read. Asked for again in a moment, twice at most.
    refetchInterval: ({ state }) => (state.data?.listings_pending && state.dataUpdateCount + state.errorUpdateCount < 3 ? 1_500 : false),
    retry: 1,
  });
  const answer: MapBusinessesResponse | undefined = mapRead.data;
  const mode = answer?.listings_mode ?? (answer ? 'pins' : null);
  const markers = useMemo(() => answer?.markers ?? [], [answer]);

  // ── The list: the search answer for the open part of the map (or the part the words were searched in) ──
  const words = searched?.q.trim() ?? '';
  const listBox = words ? searched?.box ?? map?.open ?? null : map?.open ?? null;
  // A search typed before the map had its box (a reload) takes the box it first gets.
  useEffect(() => {
    if (searched && !searched.box && map) setSearched({ q: searched.q, box: map.open });
  }, [searched, map]);
  // The words that waited are searched on the first town the map comes to, unless the search box says something else by then.
  useEffect(() => {
    if (!waitingWords || !map || !isTown(map.open)) return;
    setWaitingWords('');
    if (stillWaiting) setSearched({ q: stillWaiting, box: map.open });
  }, [waitingWords, stillWaiting, map]);
  // While words wait for a town the list says so instead: nothing is read for it.
  const listing = !!listBox && (!!words || (mode === 'pins' && !stillWaiting));
  // The box alone says where (CONTRACT §7): the businesses on Pantopus and the listings both from the part in view, nearest
  // its middle first. Distances are worked out here, from the home or the device.
  const list = useInfiniteQuery({
    queryKey: ['businessMap', 'list', listBox ? boxKey(listBox) : '', words, groupsParam ?? '', filters.open_now, filters.on_pantopus, filters.verified],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api.businesses.searchBusinessMap(
        {
          ...(words ? { q: words } : {}),
          ...listBox!,
          listings: 1,
          ...(groupsParam ? { groups: groupsParam } : {}),
          ...(filters.open_now ? { open_now: true } : {}),
          // Without words, the places around are read for a town, never for the whole country.
          ...(filters.on_pantopus || (!words && !isTown(listBox!)) ? { on_pantopus: true } : {}),
          ...(filters.verified ? { verified: true, verified_only: true } : {}),
          page: pageParam,
          listings_page: pageParam,
          page_size: LIST_PAGE,
        },
        { signal },
      ),
    getNextPageParam: (last, pages) => (last.listings_has_more || last.pagination?.has_more ? pages.length + 1 : undefined),
    enabled: listing,
    placeholderData: keepPreviousData,
    staleTime: 2 * 60_000,
    // As the map's own, while the first page is all there is.
    refetchInterval: ({ state }) =>
      state.data?.pages.length === 1 && state.data.pages[0].listings_pending && state.dataUpdateCount + state.errorUpdateCount < 3 ? 1_500 : false,
    retry: 1,
  });

  const markerById = useMemo(() => new Map(markers.map((m) => [m.business_user_id, m])), [markers]);
  const rows: Row[] = useMemo(() => {
    const pages = list.data?.pages ?? [];
    const out: Row[] = [];
    const seen = new Set<string>();
    // Businesses on Pantopus first (CONTRACT §7), then listings in the server's order.
    for (const p of pages)
      for (const r of p.results || []) {
        if (seen.has(`b:${r.business_user_id}`)) continue;
        seen.add(`b:${r.business_user_id}`);
        out.push({ kind: 'business', key: `b:${r.business_user_id}`, result: r, marker: markerById.get(r.business_user_id) ?? null });
      }
    // The three filter chips hold for the listings too (On Pantopus and Verified: none; Open now: only those known open).
    const noListings = filters.on_pantopus || filters.verified;
    for (const p of noListings ? [] : pages)
      for (const l of p.listings || []) {
        if (filters.open_now && l.open_now !== true) continue;
        if (seen.has(`l:${l.id}`)) continue;
        seen.add(`l:${l.id}`);
        out.push({ kind: 'listing', key: `l:${l.id}`, listing: l });
      }
    return out;
  }, [list.data, markerById, filters]);
  const firstPage = list.data?.pages?.[0];
  // Nothing in the box holds the words, so the server answered with the closest that do. The last search's answer, kept on
  // screen while this one is read, says nothing about these words.
  const expandedSearch = Boolean(firstPage?.expanded_search) && !list.isPlaceholderData;
  const near = expandedSearch ? firstPage?.expanded_near ?? null : null;
  const searchKey = [words, listBox ? boxKey(listBox) : '', groupsParam ?? '', filters.open_now, filters.on_pantopus, filters.verified].join('|');
  // The map glides to the closest match, once for a search.
  useEffect(() => {
    if (!words || !expandedSearch || !rows.length || widened?.key === searchKey) return;
    // The closest may have no point to show (its address is private): then to the first in the same town that has one.
    const shown = rows.find((r): r is Extract<Row, { kind: 'listing' }> =>
      r.kind === 'listing' && !r.listing.serves_area && r.listing.lat != null && r.listing.lng != null && (!near?.city || r.listing.city === near.city));
    const to = near?.lat != null && near.lng != null
      ? { latitude: near.lat, longitude: near.lng }
      : shown ? { latitude: shown.listing.lat!, longitude: shown.listing.lng! } : null;
    if (!to) return;
    setWidened({ key: searchKey, to, box: null });
    setFly({ ...to, zoom: HOME_ZOOM, serial: Date.now() });
  }, [words, expandedSearch, rows, near, searchKey, widened]);
  // A server that searches items says on every business it found which of its items matched; one that doesn't is older.
  // Where it found none on Pantopus, there are no items of theirs either.
  const itemsKnown = words.length >= 2 && (firstPage?.results ?? []).some((r) => Array.isArray(r.matched_items));
  const showItems = asItems && itemsKnown;
  const matchedBy = useMemo(() => new Map(rows.flatMap((r) => (r.kind === 'business' ? [[r.result.business_user_id, r.result.matched_items ?? []] as const] : []))), [rows]);
  const pantopusTotal = firstPage?.pagination?.total_count ?? 0;
  const listingsTotal = filters.on_pantopus || filters.verified ? 0 : firstPage?.listings_total ?? 0;

  // ── What the map draws ──
  // The chosen listing's pin: the row's own, else (a place the map was opened on, a card kept over a reload) its card's read.
  const chosenListing = chosen?.kind === 'listing' ? chosen.id : null;
  const chosenAt = chosen?.kind === 'listing' ? chosen.at ?? null : null;
  const card = useQuery({ ...listingQuery(chosenListing ?? '', chosenAt), enabled: !!chosenListing }).data?.listing;
  const pin = useMemo<MapListing | null>(() => {
    if (!chosenListing || chosenPin?.id === chosenListing) return chosenListing ? chosenPin : null;
    if (!card || card.serves_area || card.lat == null || card.lng == null) return null;
    return { id: card.id, name: card.name, group: card.group, category: card.category, lat: card.lat, lng: card.lng, open_now: card.open_now, brand: card.brand };
  }, [chosenListing, chosenPin, card]);
  // Opened on a place without being told where it is: the map goes there once its card is read.
  const sought = useRef(opening?.place && !opening.at ? opening.place : null);
  useEffect(() => {
    if (!card || sought.current !== card.id) return;
    sought.current = null;
    if (pin) setFly({ latitude: pin.lat, longitude: pin.lng, zoom: ROW_ZOOM, serial: Date.now() });
  }, [card, pin]);
  // With words searched, the map shows what they found: the listings the search gave, and the businesses it named.
  const drawnListings = useMemo(() => {
    const drawn: MapListing[] = !words
      ? mode === 'pins'
        ? answer?.listings ?? []
        : []
      : rows
      .filter((r): r is Extract<Row, { kind: 'listing' }> => r.kind === 'listing' && r.listing.lat != null && r.listing.lng != null && !r.listing.serves_area)
      .map((r) => ({ id: r.listing.id, name: r.listing.name, group: r.listing.group, category: r.listing.category, lat: r.listing.lat!, lng: r.listing.lng!, open_now: r.listing.open_now, brand: null }));
    // The chosen one stays on the map.
    return pin && !drawn.some((l) => l.id === pin.id) ? [...drawn, pin] : drawn;
  }, [words, mode, answer, rows, pin]);
  const drawnMarkers = useMemo(() => {
    let drawn = markers;
    if (words) {
      const named = new Set(rows.filter((r) => r.kind === 'business').map((r) => (r as Extract<Row, { kind: 'business' }>).result.business_user_id));
      drawn = markers.filter((m) => named.has(m.business_user_id));
    }
    // The chosen business stays on the map.
    if (chosen?.kind === 'business' && !drawn.some((m) => m.business_user_id === chosen.marker.business_user_id)) return [...drawn, chosen.marker];
    return drawn;
  }, [words, markers, rows, chosen]);
  const chosenBusiness = chosen?.kind === 'business' ? chosen.marker.business_user_id : null;
  const layer = useMemo(
    () => ({ listings: drawnListings, cells: !words && mode === 'cells' ? answer?.cells ?? [] : [], chosen: chosenListing }),
    [drawnListings, words, mode, answer, chosenListing],
  );

  // ── Choosing ──
  const choose = useCallback(
    (next: Chosen | null, point?: Point | null) => {
      setChosen(next);
      if (!wide && next && rest === 'peek') setRest('half');
      if (wide && folded && next) setFolded(false);
      if (next && point) setFly({ ...point, zoom: Math.max(ROW_ZOOM, map?.zoom ?? ROW_ZOOM), ifCovered: true, serial: Date.now() });
      scroller.current?.scrollTo({ top: 0 });
    },
    [wide, rest, folded, map],
  );
  /** The name picked from the suggestions stands in the search box while its card is open, and leaves with it. */
  const pickedName = useRef('');
  const forgetPicked = useCallback((opened?: string) => {
    const name = pickedName.current;
    if (!name || name === opened) return;
    pickedName.current = '';
    setTyped((now) => (now === name ? '' : now));
  }, []);
  const pins = useRef(drawnListings);
  pins.current = drawnListings;
  const onPickListing = useCallback((id: string) => {
    const at = pins.current.find((l) => l.id === id);
    forgetPicked(at?.name);
    choose({ kind: 'listing', id, at: at ? { lat: at.lat, lng: at.lng } : null });
  }, [choose, forgetPicked]);
  const onPickBusiness = useCallback((marker: MapBusinessMarker) => {
    forgetPicked(marker.name);
    choose({ kind: 'business', marker });
  }, [choose, forgetPicked]);
  const closeCard = useCallback(() => {
    setChosen(null);
    forgetPicked();
  }, [forgetPicked]);
  // Escape puts the card away.
  useEffect(() => {
    if (!chosen) return undefined;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      closeCard();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [chosen, closeCard]);

  // Close autocomplete popover on outside click.
  useEffect(() => {
    if (!suggestOpen) return undefined;
    const down = (e: MouseEvent) => {
      if (searchWrap.current && !searchWrap.current.contains(e.target as Node)) setSuggestOpen(false);
    };
    window.addEventListener('mousedown', down);
    return () => window.removeEventListener('mousedown', down);
  }, [suggestOpen]);

  // ── Search ──
  const submit = (override?: string) => {
    const q = (override ?? typed).trim();
    // Searched for now, so the words stay in the box when a card closes.
    pickedName.current = '';
    setSuggestOpen(false);
    setActiveSuggest(-1);
    searchInput.current?.blur();
    setChosen(null);
    if (q) {
      setTyped(q);
      setRecents(saveRecent(account, { id: `q:${q.toLowerCase()}`, label: q, kind: 'query' }));
    }
    setSearched(q ? { q, box: map?.open ?? null } : null);
    if (!wide && rest === 'peek') setRest('half');
  };
  const clearSearch = () => {
    setTyped('');
    setSearched(null);
    setSuggestOpen(false);
    setActiveSuggest(-1);
  };
  const flyToAddress = (label: string, shortLabel: string, latitude: number, longitude: number, isAddress: boolean) => {
    setSuggestOpen(false);
    setActiveSuggest(-1);
    searchInput.current?.blur();
    setTyped('');
    setSearched(null);
    setChosen(null);
    setSearchedAddress({ label, shortLabel, latitude, longitude, isAddress });
    setRecents(saveRecent(account, { id: `${isAddress ? 'addr' : 'place'}:${label.toLowerCase()}`, label, kind: isAddress ? 'address' : 'place', latitude, longitude }));
    setFly({ latitude, longitude, zoom: isAddress ? 16 : 13, serial: Date.now() });
    if (!wide && rest === 'full') setRest('half');
  };
  const pickSuggestion = (s: BusinessSuggestion) => {
    if (s.kind === 'address' || s.kind === 'place') {
      if (s.lat != null && s.lng != null) {
        const full = s.subtitle ? `${s.title}, ${s.subtitle}` : s.title;
        flyToAddress(full, s.title, s.lat, s.lng, s.kind === 'address');
      }
      return;
    }
    if (s.kind === 'category') {
      setSuggestOpen(false);
      setActiveSuggest(-1);
      searchInput.current?.blur();
      setChosen(null);
      if (s.group && GROUP_CHIPS.some((c) => c.key === s.group)) {
        setGroups([s.group]);
      }
      const q = (s.query_text || s.title).trim();
      setTyped(q);
      setSearched({ q, box: map?.open ?? null });
      setRecents(saveRecent(account, { id: `q:${q.toLowerCase()}`, label: q, kind: 'query' }));
      if (!wide && rest === 'peek') setRest('half');
      return;
    }
    if (s.kind === 'listing' && s.listing_id) {
      setSuggestOpen(false);
      setActiveSuggest(-1);
      searchInput.current?.blur();
      setSearched(null);
      setTyped(s.title);
      pickedName.current = s.title;
      setRecents(saveRecent(account, { id: `q:${s.title.toLowerCase()}`, label: s.title, kind: 'query' }));
      const point = !s.serves_area && s.lat != null && s.lng != null ? { latitude: s.lat, longitude: s.lng } : null;
      setChosenPin(
        point
          ? { id: s.listing_id, name: s.title, group: s.group ?? 'other', category: s.category, lat: point.latitude, lng: point.longitude, open_now: s.open_now, brand: null }
          : null,
      );
      choose({ kind: 'listing', id: s.listing_id, at: point && { lat: point.latitude, lng: point.longitude } }, point);
      return;
    }
    if (s.kind === 'business' && s.business_user_id) {
      setSuggestOpen(false);
      setActiveSuggest(-1);
      searchInput.current?.blur();
      setSearched(null);
      setTyped(s.title);
      pickedName.current = s.title;
      setRecents(saveRecent(account, { id: `q:${s.title.toLowerCase()}`, label: s.title, kind: 'query' }));
      const existing = markerById.get(s.business_user_id);
      if (existing) {
        choose({ kind: 'business', marker: existing }, { latitude: existing.latitude, longitude: existing.longitude });
      } else if (s.lat != null && s.lng != null) {
        const synthetic: MapBusinessMarker = {
          business_user_id: s.business_user_id,
          username: s.username || '',
          name: s.title,
          profile_picture_url: undefined,
          latitude: s.lat,
          longitude: s.lng,
          categories: s.category ? [s.category] : [],
          business_type: '',
          average_rating: null,
          review_count: 0,
          completed_gigs: 0,
          is_open_now: s.open_now,
          is_new_business: false,
          pin_tier: 'small',
          verified: s.verified,
          group: s.group ?? 'other',
        };
        choose({ kind: 'business', marker: synthetic }, { latitude: s.lat, longitude: s.lng });
      } else if (s.username) {
        router.push(businessPagePath(s.username, 'business_map'));
      }
    }
  };
  /** Return: to the place the words name (an address, a ZIP code, a town in the list), else the businesses they find. */
  const enter = () => {
    const words = typed.trim();
    if (suggestOpen && suggestedFor !== words && words.length >= 2 && mayBePlace(words)) {
      setEntered(words);
      return;
    }
    const meant = suggestedFor === words
      ? placeMeant(words, liveSuggestions.filter((s) => s.kind === 'address' || s.kind === 'place'), (s) => ({ title: s.title, region: s.subtitle, address: s.kind === 'address' })) : undefined;
    if (meant) pickSuggestion(meant);
    else submit();
  };
  const enterNow = useRef(enter);
  enterNow.current = enter;
  useEffect(() => {
    if (entered === null || (entered === typed.trim() && suggestOpen && suggestedFor !== entered)) return;
    setEntered(null);
    if (entered === typed.trim() && suggestOpen) enterNow.current();
  }, [entered, typed, suggestOpen, suggestedFor]);
  const pickRecent = (item: RecentSearch) => {
    if ((item.kind === 'address' || item.kind === 'place') && item.latitude != null && item.longitude != null) {
      flyToAddress(item.label, item.label.split(',')[0] || item.label, item.latitude, item.longitude, item.kind === 'address');
    } else {
      submit(item.label);
    }
  };
  // Counted from where a widened search came to rest: the map moved there by itself.
  const searchedFrom = widened?.key === searchKey && widened.box ? widened.box : searched?.box;
  const searchArea = words && searchedFrom && map && movedFrom(searchedFrom, map.open);
  // "Nearby" is there too.
  const itemsBox = (words && searchedFrom) || listBox;

  // ── Locate me ──
  const [locating, setLocating] = useState(false);
  const locate = () => {
    if (!navigator.geolocation) {
      if (home) setFly({ latitude: home.lat, longitude: home.lng, zoom: HOME_ZOOM, serial: Date.now() });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        const point = { latitude: p.coords.latitude, longitude: p.coords.longitude };
        setDevice(point);
        setFly({ ...point, zoom: Math.max(HOME_ZOOM + 1, engine.current?.zoom() ?? 0), serial: Date.now() });
      },
      () => {
        setLocating(false);
        // Location refused or unknown: home, where there is one.
        if (home) setFly({ latitude: home.lat, longitude: home.lng, zoom: HOME_ZOOM, serial: Date.now() });
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  };

  // ── Chips ──
  /** The card closes; and once a widened search took the map to the closest match, the chips look there: the first area is out of sight. */
  const beforeChips = () => {
    setChosen(null);
    forgetPicked();
    if (map && widened?.key === searchKey && widened.box) setSearched((s) => s && { ...s, box: map.open });
  };
  const toggleGroup = (key: BusinessMapGroup) => {
    beforeChips();
    // One group at a time, as on the phones; a second tap clears it.
    setGroups((gs) => (gs.includes(key) ? [] : [key]));
  };
  const toggleFilter = (key: FilterChip) => {
    beforeChips();
    setFilters((f) => ({ ...f, [key]: !f[key] }));
  };
  const anyFilter = groups.length > 0 || filters.open_now || filters.on_pantopus || filters.verified;
  const clearAll = () => {
    beforeChips();
    setGroups([]);
    setFilters(NO_FILTERS);
  };

  // ── The sheet's line ──
  const cellsTotal = (answer?.cells ?? []).reduce((s, c) => s + c.count, 0);
  const viewTotal = answer?.listings_total ?? cellsTotal;
  // The list counts what it has read, less than there is where businesses stand close together; the pins count them all,
  // the ones under the panel too: where every pin came, only those in the open part.
  const pinned = answer?.listings ?? [];
  const pinsHere = map && pinned.length && pinned.length >= (answer?.listings_total ?? 0)
    ? pinned.filter((l) => holds(map.open, { latitude: l.lat, longitude: l.lng })).length
    : answer?.listings_total ?? 0;
  const foundTotal = Math.max(listingsTotal, words ? 0 : pinsHere) + pantopusTotal;
  // Asking again for the shops that were still being read says nothing: what is shown stands.
  const askingAgain = mapRead.isFetching && !mapRead.isPlaceholderData && !!answer?.listings_pending;
  const listingAgain = list.isFetching && !list.isPlaceholderData && !!list.data?.pages[0].listings_pending;
  const waiting = (listing && list.isFetching && !list.isFetchingNextPage && !listingAgain) || (mapRead.isFetching && !askingAgain);
  // The map's own read failed, and there are no words whose list could still answer.
  const mapFailed = mapRead.isError && !answer && !listing;
  /** The words that wait, while the map isn't on a town. */
  const zoomInFor = map && !isTown(map.open) ? stillWaiting : '';
  let line: string;
  let sub: string | null = null;
  if (zoomInFor) line = `Zoom in to look for “${zoomInFor}”`;
  else if (!answer && !mapRead.isError) line = 'Finding businesses…';
  else if (mapFailed || (list.isError && !list.data)) line = 'Couldn’t load businesses';
  else if (!words && mode === 'zoom_in') line = 'Zoom in to see businesses';
  else if (!words && mode === 'cells') {
    line = `${viewTotal.toLocaleString('en-US')} businesses in view`;
    sub = markers.length ? `${markers.length} on Pantopus` : null;
  } else {
    const total = foundTotal;
    line = list.data ? (total ? `${total.toLocaleString('en-US')} business${total === 1 ? '' : 'es'} ${expandedSearch ? 'farther away' : 'here'}` : 'No businesses here') : 'Finding businesses…';
    sub = list.data && total
      ? `${pantopusTotal} on Pantopus · ${words ? `“${words}”` : 'nearest first'}`
      : null;
  }
  const tabCount = !words && mode === 'cells' ? viewTotal.toLocaleString('en-US') : list.data ? foundTotal.toLocaleString('en-US') : undefined;

  // ── More of the list as it scrolls ──
  const onScroll = (top: number) => {
    const el = scroller.current;
    if (!el || !list.hasNextPage || list.isFetchingNextPage) return;
    if (top + el.clientHeight > el.scrollHeight - 400) void list.fetchNextPage();
  };

  const attribution = answer?.attribution ?? null;

  const rowsFor = () => {
    // The line above says what for.
    if (zoomInFor) return <Empty title="Move in on a town" body="Or search a city or an address." />;
    if (!words && mode === 'zoom_in')
      return (
        <Empty title="Zoom in to see businesses" body="Move in on a town, or search for a kind of business or a name." />
      );
    if (!words && mode === 'cells')
      return (
        <>
          <p className="bm-hint">Tap a circle to move in, or search for a kind or a name.</p>
          {markers.length > 0 && (
            <ul className="bm-rows" aria-label="Businesses on Pantopus in view">
              {markers.slice(0, 50).map((m) => (
                <li key={m.business_user_id}>
                  <MarkerRow marker={m} here={here} onPick={() => choose({ kind: 'business', marker: m }, { latitude: m.latitude, longitude: m.longitude })} />
                </li>
              ))}
            </ul>
          )}
        </>
      );
    if (mapFailed || (list.isError && !list.data))
      return (
        <Empty title="Couldn’t load the list" body="Check your connection.">
          <button
            type="button"
            className="bm-action"
            data-first
            onClick={() => {
              if (mapRead.isError) void mapRead.refetch();
              if (list.isError) void list.refetch();
            }}
          >
            Try again
          </button>
        </Empty>
      );
    if (!list.data) return <div className="bm-rows-skeleton" aria-busy="true" />;
    if (!rows.length) {
      if (filters.on_pantopus || filters.verified)
        return (
          <Empty
            title={filters.verified ? 'No verified businesses on Pantopus here yet' : 'No businesses on Pantopus here yet'}
            body="Know one nearby? Send them a link to make their free page."
          >
            <button type="button" className="bm-action" data-first onClick={() => void shareBusinessInvite('')}>
              Invite a business
            </button>
          </Empty>
        );
      if (words)
        return (
          <Empty
            title={readsAsAddress(words) ? `No address found for “${words}”` : `Nothing found for “${words}” here`}
            body={readsAsAddress(words) ? 'Check the spelling, or add the city and state.' : 'Try another word, or move the map and search this area.'}
          >
            <button type="button" className="bm-action" onClick={clearSearch}>
              Clear the search
            </button>
            <button type="button" className="bm-missing-link" onClick={() => setMissingModalOpen(true)}>
              Suggest a missing business
            </button>
          </Empty>
        );
      return (
        <Empty title="No businesses in view" body={anyFilter ? 'Nothing here matches these chips.' : 'Move the map or zoom out.'}>
          {anyFilter && (
            <button type="button" className="bm-action" onClick={clearAll}>
              Clear the chips
            </button>
          )}
          <button type="button" className="bm-missing-link" onClick={() => setMissingModalOpen(true)}>
            Suggest a missing business
          </button>
        </Empty>
      );
    }
    return (
      <>
        {expandedSearch && (
          <p className="bm-closest" role="status" data-testid="business-map-closest">
            <MapPin size={16} aria-hidden />
            {closestNearLine(near)}
          </p>
        )}
        <ul className="bm-rows" aria-label="Businesses">
          {rows.map((r) => (
            <li key={r.key}>
              {r.kind === 'listing' ? (
                <ListingRow
                  listing={r.listing}
                  here={here}
                  onPick={() => {
                    const l = r.listing;
                    const point = !l.serves_area && l.lat != null && l.lng != null ? { latitude: l.lat, longitude: l.lng } : null;
                    setChosenPin(point ? { id: l.id, name: l.name, group: l.group, category: l.category, lat: point.latitude, lng: point.longitude, open_now: l.open_now, brand: null } : null);
                    choose({ kind: 'listing', id: l.id, at: point && { lat: point.latitude, lng: point.longitude } }, point);
                  }}
                />
              ) : r.kind === 'business' ? (
                <BusinessRow
                  result={r.result}
                  marker={r.marker}
                  here={here}
                  onPick={() => {
                    if (r.marker) choose({ kind: 'business', marker: r.marker }, { latitude: r.marker.latitude, longitude: r.marker.longitude });
                    else router.push(businessPagePath(r.result.username, 'search'));
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
        {list.isFetchingNextPage && <p className="bm-hint">Loading more…</p>}
        <div className="bm-missing-footer">
          <button type="button" className="bm-missing-link" onClick={() => setMissingModalOpen(true)}>
            Missing a local business? Suggest it
          </button>
        </div>
      </>
    );
  };

  const sheetBody = chosen ? (
    chosen.kind === 'listing' ? (
      <ListingCard
        id={chosen.id}
        at={chosen.at}
        here={here}
        onBack={closeCard}
        onClaimed={(username) => {
          setChosen(null);
          router.push(businessPagePath(username, 'business_map'));
        }}
      />
    ) : (
      <PantopusCard
        // The map's own marker when it has read one: a card kept over a reload shows today's facts (its Verified word).
        marker={markers.find((m) => m.business_user_id === chosen.marker.business_user_id) ?? chosen.marker}
        here={here}
        onBack={closeCard}
        matched={words ? matchedBy.get(chosen.marker.business_user_id) : undefined}
        onMessage={() => setChatWith({ id: chosen.marker.business_user_id, name: chosen.marker.name })}
      />
    )
  ) : (
    <>
      {itemsKnown && <ResultKinds items={showItems} onChange={setAsItems} />}
      {showItems ? (
        <ItemResults words={words} point={itemsBox ? { lat: (itemsBox.north + itemsBox.south) / 2, lng: (itemsBox.east + itemsBox.west) / 2 } : null}
          radiusMiles={listBox ? metresBetween(listBox.south, listBox.west, listBox.north, listBox.east) / 2 / 1609.344 : undefined} />
      ) : rowsFor()}
    </>
  );

  const chips = (
    <div className="bm-chips" role="toolbar" aria-label="Kinds of business">
      {GROUP_CHIPS.map((g) => (
        <button key={g.key} type="button" className="bm-chip" aria-pressed={groups.includes(g.key)} onClick={() => toggleGroup(g.key)}>
          {g.label}
        </button>
      ))}
      {FILTER_CHIPS.map((f) => (
        <button key={f.key} type="button" className="bm-chip" aria-pressed={filters[f.key]} onClick={() => toggleFilter(f.key)}>
          {f.label}
        </button>
      ))}
    </div>
  );

  return (
    <div
      ref={board}
      className="rp-board bm-board"
      data-wide={wide || undefined}
      data-rest={wide ? undefined : rest}
      data-testid="business-map"
    >
      <div className="bm-top" data-phone={!wide || undefined}>
        <div className="bm-top-row">
          {!wide && (
            <button type="button" className="bm-menu" aria-label="Menu" title="Menu" onClick={(e) => openSideMenu(e.currentTarget)}>
              <Menu size={20} aria-hidden />
            </button>
          )}
          <div className="bm-search-wrap" ref={searchWrap}>
            <form
              className="bm-search"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                if (suggestOpen && activeSuggest >= 0 && liveSuggestions[activeSuggest]) {
                  pickSuggestion(liveSuggestions[activeSuggest]);
                } else {
                  enter();
                }
              }}
            >
              <Search size={18} aria-hidden />
              <input
                autoCorrect="off"
                ref={searchInput}
                type="search"
                role="combobox"
                aria-controls="bm-suggest-listbox"
                value={typed}
                placeholder="Search businesses, services, or addresses…"
                aria-label="Search businesses or addresses"
                aria-expanded={suggestOpen}
                aria-autocomplete="list"
                enterKeyHint="search"
                autoComplete="off"
                onFocus={() => setSuggestOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSuggestOpen(false);
                    setActiveSuggest(-1);
                  } else if (e.key === 'ArrowDown' && liveSuggestions.length) {
                    e.preventDefault();
                    setSuggestOpen(true);
                    setActiveSuggest((i) => (i + 1) % liveSuggestions.length);
                  } else if (e.key === 'ArrowUp' && liveSuggestions.length) {
                    e.preventDefault();
                    setSuggestOpen(true);
                    setActiveSuggest((i) => (i <= 0 ? liveSuggestions.length - 1 : i - 1));
                  }
                }}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setSuggestOpen(true);
                  setActiveSuggest(-1);
                  if (!e.target.value && searched) setSearched(null);
                }}
              />
              {typed && (
                <button type="button" className="bm-search-clear" aria-label="Clear the search" onClick={clearSearch}>
                  <X size={16} aria-hidden />
                </button>
              )}
            </form>
            <BusinessSearchSuggest
              account={account}
              open={suggestOpen}
              typed={typed}
              center={map?.openCenter ?? (here ? { latitude: here.lat, longitude: here.lng } : null)}
              box={map?.open ?? null}
              groups={groups}
              filters={filters}
              recents={recents}
              activeIndex={activeSuggest}
              onActiveIndex={setActiveSuggest}
              onPickSuggestion={pickSuggestion}
              onPickRecent={pickRecent}
              onClearRecents={() => {
                clearRecents(account);
                setRecents([]);
              }}
              onSubmitQuery={(q) => submit(q)}
              onSuggestionsChange={onSuggestions}
            />
          </div>
          {/* Back to Order, book & shop's list, with the words searched here and its chips (its Map button opens this map). */}
          <button type="button" className="bm-list" onClick={() => router.push(doorwayListHref(words || stillWaiting, { intent: view.intent, openNow: filters.open_now }))} data-testid="business-map-list">
            <List size={18} aria-hidden />
            List
          </button>
          {wide && chips}
        </div>
        {!wide && chips}
        {searchedAddress && (
          <div className="bm-address-pill" role="status" data-testid="business-map-address-pill">
            <MapPin size={14} aria-hidden />
            <span>{`Near ${searchedAddress.shortLabel}`}</span>
            <button
              type="button"
              className="bm-address-pill-clear"
              aria-label={`Clear ${searchedAddress.label}`}
              onClick={() => setSearchedAddress(null)}
            >
              <X size={13} aria-hidden />
            </button>
          </div>
        )}
      </div>

      {searchArea && (
        <button
          type="button"
          className="bm-search-area"
          style={{ top: topInset + (wide ? 4 : 8) }}
          onClick={() => setSearched({ q: words, box: map!.open })}
        >
          <Search size={15} aria-hidden />
          Search this area
        </button>
      )}

      <PulseRail count={0} time="all" onTime={() => {}} showWhen={false} onMyPlace={locate} locating={locating} />

      <PulseSheet
        rest={rest}
        onRest={setRest}
        wide={wide}
        folded={folded}
        onFold={setFolded}
        float={floating}
        storeKey={`business.${account}`}
        onPlaced={placed}
        count={tabCount}
        topInset={topInset}
        label="Businesses"
        line={
          <span className="bm-sheet-line" data-dim={waiting || undefined}>
            <strong>{line}</strong>
            {sub && <span>{sub}</span>}
          </span>
        }
        scrollerRef={scroller}
        onScroll={onScroll}
        busy={waiting}
      >
        {sheetBody}
        {!wide && attribution && <p className="bm-sources-inline">{attribution}</p>}
      </PulseSheet>

      {wide && attribution && <p className="bm-sources">{attribution}</p>}

      <div className="rp-map-layer" aria-hidden={(!wide && rest === 'full') || undefined}>
        <ErrorBoundary fallback={<div className="rp-map" />}>
          <BusinessMapView
            start={start}
            markers={drawnMarkers}
            layer={layer}
            chosenBusiness={chosenBusiness}
            gather={!words && mode !== 'pins'}
            searchedPin={searchedAddress?.isAddress ? searchedAddress : null}
            flyTo={fly}
            layoutKey={`${wide}|${floating}|${wide ? folded : rest}|${topInset}|${coverKey}`}
            onState={onMapState}
            onPickListing={onPickListing}
            onPickBusiness={onPickBusiness}
            onMoving={onMoving}
            engine={engine}
          />
        </ErrorBoundary>
      </div>

      {chatWith && <InquiryChatDrawer businessUserId={chatWith.id} businessName={chatWith.name} source="business_map" onClose={() => setChatWith(null)} />}

      {missingModalOpen && (
        <SuggestBusinessModal
          initialName={words}
          near={map?.openCenter ? { lat: map.openCenter.latitude, lng: map.openCenter.longitude } : null}
          onClose={() => setMissingModalOpen(false)}
        />
      )}
    </div>
  );
}

function Empty({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <div className="bm-empty">
      <Store size={28} aria-hidden />
      <p className="bm-empty-title">{title}</p>
      {body && <p className="bm-empty-body">{body}</p>}
      {children && <div className="bm-empty-actions">{children}</div>}
    </div>
  );
}

function OpenWord({ open }: { open: boolean | null | undefined }) {
  if (open === true) return <span className="bm-row-open" data-open>Open now</span>;
  if (open === false) return <span className="bm-row-open">Closed now</span>;
  return null;
}

function ListingRow({ listing: l, here, onPick }: { listing: SearchListing; here: Here | null; onPick(): void }) {
  const g = groupOf(l.group);
  const Icon = g.icon;
  const where = l.serves_area ? (l.city ? `Serves ${l.city}` : 'Serves this area') : distanceLine(here, l.lat, l.lng)?.replace(/ from .*/, '') ?? l.city;
  return (
    <button type="button" className="bm-row" onClick={onPick}>
      <span className="bm-tile" style={{ background: g.color }} aria-hidden="true">
        <Icon size={20} />
      </span>
      <span className="bm-row-words">
        <span className="bm-row-name">{l.name}</span>
        {(l.category || where) && <span className="bm-row-sub">{[l.category, where].filter(Boolean).join(' · ')}</span>}
        <OpenWord open={l.open_now} />
      </span>
      <span className="bm-tag">Listing</span>
    </button>
  );
}

function BusinessRow({ result: r, marker, here, onPick }: { result: DiscoverySearchResult; marker: MapBusinessMarker | null; here: Here | null; onPick(): void }) {
  const dist = marker ? distanceLine(here, marker.latitude, marker.longitude)?.replace(/ from .*/, '') : null;
  const kind = r.categories?.[0] ? categoryLabel(r.categories[0]) : null;
  return (
    <button type="button" className="bm-row" onClick={onPick}>
      <span className="bm-tile bm-tile-pantopus" aria-hidden="true">
        {r.profile_picture_url ? <img src={r.profile_picture_url} alt="" draggable={false} /> : (r.name.trim()[0] || '?').toUpperCase()}
      </span>
      <span className="bm-row-words">
        <span className="bm-row-name">{r.name}</span>
        {(kind || dist) && <span className="bm-row-sub">{[kind, dist].filter(Boolean).join(' · ')}</span>}
        <OpenWord open={r.is_open_now} />
        {(r.matched_items ?? []).slice(0, 2).map((item) => (
          <span key={item.id} className="bm-row-item" data-testid="map-matched-item">
            <span>{item.name}</span>
            {(item.price_text || offerWord(item)) && <span>{[item.price_text, offerWord(item)].filter(Boolean).join(' · ')}</span>}
          </span>
        ))}
        {(marker?.active_moment_count ?? 0) > 0 && <span className="bm-tag bm-tag-pantopus bm-row-live">Live Moment</span>}
      </span>
      <span className="bm-tag bm-tag-pantopus">{r.verification_badge ? 'Verified' : 'On Pantopus'}</span>
    </button>
  );
}

function MarkerRow({ marker: m, here, onPick }: { marker: MapBusinessMarker; here: Here | null; onPick(): void }) {
  const dist = distanceLine(here, m.latitude, m.longitude)?.replace(/ from .*/, '') ?? null;
  const kind = m.categories?.[0] ? categoryLabel(m.categories[0]) : null;
  return (
    <button type="button" className="bm-row" onClick={onPick}>
      <span className="bm-tile bm-tile-pantopus" aria-hidden="true">
        {m.profile_picture_url ? <img src={m.profile_picture_url} alt="" draggable={false} /> : (m.name.trim()[0] || '?').toUpperCase()}
      </span>
      <span className="bm-row-words">
        <span className="bm-row-name">{m.name}</span>
        {(kind || dist) && <span className="bm-row-sub">{[kind, dist].filter(Boolean).join(' · ')}</span>}
        <OpenWord open={m.is_open_now} />
        {(m.active_moment_count ?? 0) > 0 && <span className="bm-tag bm-tag-pantopus bm-row-live">Live Moment</span>}
      </span>
      <span className="bm-tag bm-tag-pantopus">{m.verified ? 'Verified' : 'On Pantopus'}</span>
    </button>
  );
}
