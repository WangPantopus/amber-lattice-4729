'use client';

// The one Pulse tab as it opens (Pulse, reinvented, phase 1, board B1; laid out again for PHASE-6 A, D and E), shown only
// while `pulse_reinvented` is on for the person (PulsePick); today's Pulse is untouched beside it. The map is the screen.
// Three things sit on it: one top line (the scope pill, Map | Atlas, the search lens), a rail of small round buttons at the
// right edge (Filters, When, Listen, My place), and the list as a sheet at the bottom with three rests (peek, half, full),
// moved by its header, and opened by a swipe up in the small list (PulseSheet). At 700 px wide or more the sheet is a
// floating panel at the left of the map. One request draws the first screen (GET /api/reinvented/list, coord/CONTRACT.md §6a).

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { BookOpen, ChevronDown, ChevronRight, LocateFixed, Map as MapGlyph, MapPin, Menu, Plus, Search, X, ShoppingBag } from 'lucide-react';
import * as api from '@pantopus/api';
import type { Post } from '@pantopus/api';
import type { Moment } from '@pantopus/api/endpoints/moments';
import { doorwayHref, listingMapHref } from '@/lib/doorway';
import { buildUserProfilePath } from '@pantopus/utils';
import { businessPagePath } from '@/components/business/public/publicEvents';
import { useMe } from '@/lib/me';
import NotificationBell from '@/components/NotificationBell';
import MessagesGlyph from '@/components/MessagesGlyph';
import { useBadges } from '@/contexts/BadgeContext';
import { myHomesQuery, useMyHomeCenter } from '@/lib/myHomes';
import { reactedPostPatch, serverReactionPatch } from '@/components/feed/PostReactions';
import { studioViewer } from '../viewer/studioViewer';
import { isSwitchedOff, retryOnce, useRereadSwitch } from '../switchOff';
import { useBackWhenMissing } from '../serverBehind';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import { useAllowedPlace } from './useAllowedPlace';
import { DEFAULT_TIME, MAP_TIME_WORDS, nearestDistance, readAtlasBox, readExplore, readList, readMap, readNearest, readStrip, type Box, type ExploreItem, type ExplorePage, type ListMoment, type Chip, type ListItem, type ListPage, type MapData, type MapTime, type Point, type Reach, type StripData } from './listApi';
import MomentRow from './MomentRow';
import { momentLooks, stackFadingBursts } from './tileLooks';
import PostRow from './PostRow';
import { ELSEWHERE_BAND, itemPoint, type FlyTarget, type MapView } from './PulseMap';
import PulseSheet, { type Rest } from './PulseSheet';
import PulseRail from './PulseRail';
import { explorePins, keptPins, pinsOf, roundBox, type Pin } from './pins';
import ExploreView from './ExploreView';
import AtlasView, { AtlasItem, dropFromAtlas } from './AtlasView';
import AliveStrip from './AliveStrip';
import UnsentMoments from './UnsentMoments';
import KeptCard from './KeptCard';
import SpotStack from './SpotStack';
import CreateChooser, { type CreateKind } from './CreateChooser';
import PostWindow from './PostWindow';
import PostPane, { type PaneRead } from './PostPane';
import MomentColumn from './MomentColumn';
import { openSideMenu } from './sideMenu';
import PostPicture, { postHasPicture } from './PostPicture';
import { mergePostPatch, useRepostToggle } from '@/components/feed/repost';
import { endedPiece, knownEnded, nextShown, pieceNow, readPieces } from '../pinboard/pieceState';
import { useLinkedMoment, useLinkedSky } from './momentLinks';
import { useHandBackToMoments } from '../handBack';
import { FEED_POST_CREATED_EVENT, PULSE_STUDIO_OPEN_EVENT, openFeedComposer, type FeedComposerDraft, type FeedPostCreatedDetail, type PulseStudioOpenDetail } from '@/lib/feedComposerEvents';
import { beginMaking, countLeft, countListOpened, countSent, switchMaking, touchVisit, type Making } from '@/lib/pulseCounts';
import { startHomeWait, whenPulseInFront } from '../HomePrompt';
import type { StudioPosted } from '../studio/Studio';
import { readBeams, readSounds } from './mapLight';
import AskTheMap, { askMap, litFor, pinKeys, type FoundPlace, type Lit, type PulseSuggestBusiness, type PulseSuggestPerson } from './AskTheMap';
import PulseAnswerCard, { type PulseCitation } from './PulseAnswerCard';
import FollowedPlaces, { useFollow } from './FollowedPlaces';
import Constellations from './Constellations';
import Echoes from '../echoes/Echoes';
import Windows from '../circles/Windows';
import ReachDial from './ReachDial';
import { FilterSheet, NO_FILTERS, filterCount, filterParams, filterWords, useKeptFilters, type Kind } from './filters';
import { DeckNav, deckOf } from '../deck/StepDeck';
// From a file of their own: read from the three views' files, those views (loaded on demand below) were in this script too.
import { convergenceOf, convergenceTitle, pinboardOf, retakeOf } from '../together';
import '@/components/moments/moments.css';
import './pulse.css';

const PulseMap = dynamic(() => import('./PulseMap'), { ssr: false, loading: () => <div className="rp-map" /> });
const MomentViewer = dynamic(() => import('@/components/moments/MomentViewer'), { ssr: false });
// One camera for everything (phase 1 piece 11): + opens the Studio, where a Moment or, with "+ Ask / Kind", a post is made.
const LeftOutPanel = dynamic(() => import('@/components/feed/FeedPreferencesPanel'), { ssr: false });
const Composer = dynamic(() => import('../MomentComposerEntry'), { ssr: false });
const Studio = dynamic(() => import('../studio/Studio'), { ssr: false });
const RetakeView = dynamic(() => import('../retake/RetakeView'), { ssr: false });
const ConvergenceView = dynamic(() => import('../sky/Convergence'), { ssr: false });
const PinboardView = dynamic(() => import('../pinboard/Pinboard'), { ssr: false });
// Tonight in <town> (CONTRACT 8k): the town's film of the day, from 8 pm, on Around me.
const TownFilm = dynamic(() => import('./TownFilm'), { ssr: false });
// Open Eyes-on Asks near where the reader is now (CONTRACT 8f), on Around me.
const EyesOnNear = dynamic(() => import('../eyeson/EyesOnNear'), { ssr: false });
// Place relics near where the reader is now (CONTRACT 8g), on Around me.
const RelicsNear = dynamic(() => import('../seal/RelicsNear'), { ssr: false });
// Today's Pulse's own dialogs, for Report and Edit in a post's menu here (they were missing from it).
const ReportModal = dynamic(() => import('@/components/ui/ReportModal'), { ssr: false });
const EditPostDialog = dynamic(() => import('@/components/feed/EditPostDialog'), { ssr: false });

/** The board's width from which the list is a floating panel at the left of the map (PHASE-6 E). */
const WIDE_PX = 700;
/** From this window width the list is a window that moves over the map (PHASE-6 M, the web from 1,024 px). */
const FLOAT_PX = 1024;
/** Where the sheet stops at full: under the top line (8 px from the top, 44 px high, 8 px of air); under the filter pill too. */
const TOP_LINE_PX = 60;
const PILL_PX = 34;
/** A pull down this far on the top line drops the Filters sheet (PHASE-6 A3). */
const PULL_PX = 40;

/**
 * Back from a post or a plan opened here (PHASE-6 G): the map's view, the sheet's rest and the row in view, kept for this tab
 * for half an hour and read once when the new Pulse opens again.
 */
const BACK_KEY = 'pantopus.pulse.back';
interface Back {
  at: number;
  /** Whose it is: the tab keeps it across a sign-out, and the next person to sign in opened on the last one's map and circle. */
  who?: string | null;
  view: MapView | null;
  rest: Rest;
  row: string | null;
  rowTop: number;
  /** The reach, its circle and its miles, so Back from the circles screen finds Close circle as it was (round 13). */
  reach?: Reach;
  circle?: { id: string; name: string } | null;
  miles?: number;
  /** A place searched in the lens (2026-11-29). */
  searched?: FoundPlace | null;
  /** The part of the map the list read last while the map was in view, and whether the person left it away from their own place. */
  keptBox?: Box | null;
  away?: boolean;
  /** The place the person's browser shared: without it, someone with no home came Back to "No place yet" on the open list. */
  point?: Point | null;
  /** Their own new post, first in its list until they ask for another one. */
  mine?: Mine | null;
  /** A When the wider first look widened for this visit only (never kept): Back finds it, not the kept When. */
  visitTime?: MapTime | null;
  /** The answer on screen ("Ask the map"): something it named was opened. */
  lit?: Lit | null;
}
/**
 * What a map pin opens in the viewer as part of a group's run (openPin): a person's Moments from their first unseen, someone's
 * kept Moment while it is live, an Explore Moment. Null for a pin that opens elsewhere.
 */
function runOf(pin: Pin): { start: string; ids: string[] } | null {
  if (pin.type === 'ring') {
    const ids = pin.ring.moments.map((m) => m.id);
    return ids.length ? { start: pin.ring.moments.find((m) => !m.seen)?.id || ids[0], ids } : null;
  }
  const m = pin.type === 'explore' || (pin.type === 'kept' && pin.others) ? pin.moment : null;
  return m && m.state === 'live' && Date.parse(m.expires_at) > Date.now() ? { start: m.id, ids: [m.id] } : null;
}
function readBack(account: string | null): Back | null {
  try {
    const b = JSON.parse(window.sessionStorage.getItem(BACK_KEY) || 'null') as Back | null;
    return b && typeof b.at === 'number' && Date.now() - b.at < 30 * 60_000 && !!account && b.who === account ? b : null;
  } catch {
    return null;
  }
}

// The size the person last chose for the list by hand, small or open, kept on this device for them (Pulse step 1, A2). A size
// the app chose (a pin, a search, Back, a post) is never kept, nor is the list lowered out of the way.
const SIZE_KEY = 'pantopus.pulse.size.';
/** How long the list waits out of sight to know whose size to open at. */
const SIZE_WAIT_MS = 1500;
function keptSize(account: string | null): Rest | null {
  if (!account) return null;
  try {
    const kept = window.localStorage.getItem(SIZE_KEY + account);
    return kept === 'full' || kept === 'half' ? kept : null;
  } catch {
    return null;
  }
}

/**
 * The person's own post or Moment made here last, and the list it went to: that list is read with it first (Pulse step 1, A6)
 * until they change the reach or the filters, or the app is closed. Kept here too, for Pulse left and opened again.
 */
interface Mine {
  who: string | null;
  id: string;
  reach: 'around' | 'close';
}
let lastMine: Mine | null = null;
/** How long its row stands out. */
const MINE_LIT_MS = 4000;

/** The rows in view, first to last, and how far each stands below the list's top edge. */
function rowsInView(list: HTMLElement | null): { key: string; top: number }[] {
  if (!list) return [];
  const { top: edge, bottom } = list.getBoundingClientRect();
  const rows: { key: string; top: number }[] = [];
  for (const row of list.querySelectorAll<HTMLElement>('[data-row]')) {
    const box = row.getBoundingClientRect();
    if (box.top > bottom) break;
    if (box.bottom > edge + 1) rows.push({ key: row.dataset.row!, top: box.top - edge });
  }
  return rows;
}
const firstRow = (list: HTMLElement | null) => rowsInView(list)[0] ?? null;

/** How many more pages are read to find a row: a pin's, or the one to keep in view as the list opens or the map moves. */
const SEEK_PAGES = 3;
/** How long the old area's rows may stay for that when the map moved. */
const SEEK_MS = 2000;

const REACH_NAMES: Record<Reach, string> = { close: 'Connections', around: 'Around me', explore: 'The world' };

const rowKey = (it: ListItem) => `${it.type}:${it.id}`;
/** The row these rows show `key` in: its own, or the tile a person's Moments are stacked under. */
function rowShowing(rows: { items: ListItem[]; bursts: Map<string, string[]> }, key: string): string | null {
  const [type, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  const it = rows.items.find((x) => x.type === type && (x.id === id || (type === 'moment' && rows.bursts.get(x.id)?.includes(id))));
  return it ? rowKey(it) : null;
}

const POSTED_CLOSE = 'Posted to your connections. It’s here under Connections.';
const POSTED_AROUND = 'Posted for people near you. It’s here in Around me.';
/** Which list the person's own live Moment is in, and what is said of it: `movedLine` when that list had to be opened. */
function momentLines(msg: string, m: { no_location?: boolean | null }): { to: Mine['reach']; line: string; movedLine: string } {
  const to = m.no_location ? 'close' : 'around';
  // Only the first sentence gives way: a sound that couldn't be added is still said.
  return { to, line: msg, movedLine: msg.replace(/^[^.]*\./, `Your Moment is live. It’s here ${to === 'close' ? 'under' : 'in'} ${REACH_NAMES[to]}.`) };
}

type ListData = InfiniteData<ListPage, string | null>;
const madeAt = (it: ListItem) => Date.parse(it.type === 'post' ? it.post.created_at : it.moment.created_at);
const boxText = (b: Box) => `${b.south},${b.west},${b.north},${b.east}`;
const hasRows = (list: Pick<ListData, 'pages'>) => list.pages.some((p) => p.items.some((it) => it.band !== ELSEWHERE_BAND));
/** Whether everything within reach holds anything of the person's own area: a row under one of the distance headings. Their own
 *  new post put on top and a notice for everyone have no heading; posts without a place and Explore's shelf have their own. */
const inOwnArea = (list: Pick<ListData, 'pages'>) =>
  !list.pages[0]?.needs_place && list.pages.some((p) => p.items.some((it) => !!it.band && it.band !== 'no_place' && it.band !== ELSEWHERE_BAND));
type ExploreData = InfiniteData<ExplorePage, string | null>;

export default function ReinventedPulse() {
  const router = useRouter();
  const client = useQueryClient();
  const reread = useRereadSwitch();
  // The "+" Studio's words go to today's Moments if the switch is found off while it is open (handBack.ts).
  const handBack = useHandBackToMoments();
  const me = useMe();
  const account = me.data?.id ?? null;
  const home = useMyHomeCenter();
  // The home list has answered (the same read as `home`): "See what's near me" waits for it, never flashing for a home.
  const homesRead = useQuery({ ...myHomesQuery() }).isSuccess;
  // What Back to the new Pulse finds kept (saveBack): read once when it opens.
  const [back] = useState(() => readBack(account));
  // Where the person is, when their browser already shares it with this site (never asked for here). On a fresh open,
  // nothing to come Back to, the first view and the first read wait for it, 1.5 s at most (`placing`).
  const fresh = !back;
  const allowed = useAllowedPlace(fresh);
  // Held until the position, once it is here, has been taken as the place (`hereTaken`, set by the effect that hands it to
  // the map). In the render it arrived in the hold was already over: the map made its first view on home, a moment before
  // the page gave it the position, and then showed the position at once, with no glide in from the globe.
  const [hereTaken, setHereTaken] = useState(false);
  const placing = fresh && (allowed.waiting || (!!allowed.here && !hereTaken));
  const [reach, setReach] = useState<Reach>(back?.reach === 'close' ? 'close' : 'around');
  // Leaving Explore for Around me or Close circle brings the map back to where it was before Explore (home if that is not
  // known), so Around me lists where the person is, not where Explore flew (the last walk: it listed Kyoto). The view is kept
  // as Explore is entered, before its map flies.
  const beforeExplore = useRef<MapView | null>(null);
  const leaveExplore = useRef<MapView | null>(null);
  // Around me's own view, kept as it is left for Close circle or Explore: coming back to Around me from either brings the
  // map home to it (the last look: Close circle → Around me kept the circle's world view until a reload).
  const aroundView = useRef<MapView | null>(null);
  // Each move the person makes (a hand on the map, a search, a reach, a fly to a row): the wider first look drops its answer.
  const moved = useRef(0);
  /** Those of the hand on the map alone, and the app's own flights to the nearest posts (not a move of the person's). */
  const handMoves = useRef(0);
  const flights = useRef(0);
  // The map is on its way to another place, by itself or by a tap ("See what's near me", a search, "Back to where I am"): the
  // list there starts at its top. The row in view stays only for a move by hand; the flight to the nearest post left that
  // post out of sight, over the "Alive elsewhere" rows it was put before (2026-12-22). The part of the map it left, until the
  // list of another one is here (`goingToNewPlace`).
  const toNewPlace = useRef<string | null>(null);
  const changeReach = (r: Reach) => {
    moved.current += 1;
    if (r === reach) return setReach(r);
    keepMine(null);
    const home0 = point ?? (home ? { latitude: home.lat, longitude: home.lng } : null);
    const homeView: MapView | null = home0 ? { center: home0, zoom: 13, open: true } : null;
    if (reach === 'around') aroundView.current = mapView.current?.() ?? null;
    if (r === 'explore') beforeExplore.current = mapView.current?.() ?? null;
    if (r === 'around') leaveExplore.current = aroundView.current ?? homeView;
    else if (reach === 'explore') leaveExplore.current = beforeExplore.current ?? homeView;
    setReach(r);
  };
  const [mine, setMine] = useState<Mine | null>(() => (back ? back.mine ?? null : lastMine));
  const keepMine = useCallback((next: Mine | null) => {
    lastMine = next;
    setMine(next);
  }, []);
  // One of the person's circles inside Close circle (CONTRACT 8d); null is all their connections.
  const [circle, setCircle] = useState<{ id: string; name: string } | null>(back?.reach === 'close' ? back.circle ?? null : null);
  // The sheet's rest (phone width) and the panel's fold (wide); the sheet opens at half, as the list opened at its middle.
  useEffect(() => {
    try {
      window.sessionStorage.removeItem(BACK_KEY);
    } catch {
      /* storage blocked: nothing was kept */
    }
  }, []);
  const [rest, setRest] = useState<Rest>(() => back?.rest ?? keptSize(account) ?? 'half');
  // The page can start before it knows whose it is: the sheet waits out of sight until then, so nobody sees it change size.
  const [sized, setSized] = useState(!!account || !!back);
  useLayoutEffect(() => {
    if (sized || (!account && !me.isError)) return;
    setRest(keptSize(account) ?? 'half');
    setSized(true);
  }, [sized, account, me.isError]);
  // Not for long: with no answer (a slow network, or none) it comes up small, with its loading tiles and its +.
  useEffect(() => {
    if (sized) return undefined;
    const t = window.setTimeout(() => setSized(true), SIZE_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [sized]);
  const handMovedSheet = useRef(false);
  const onHand = useCallback(
    (to: Rest, by: 'swipe' | 'header') => {
      handMovedSheet.current = true;
      if (!account || to === 'peek') return;
      if (to === 'full' && rest !== 'full') countListOpened(account, by);
      try {
        window.localStorage.setItem(SIZE_KEY + account, to);
      } catch {
        /* storage blocked: small next time */
      }
    },
    [account, rest],
  );
  // The map shows the view it was left at until the person changes the scope (then it fits the list as always).
  const [restoreView, setRestoreView] = useState<MapView | null>(back?.view ?? null);
  const mapView = useRef<(() => MapView | null) | null>(null);
  const [folded, setFolded] = useState(false);
  const [lensOpen, setLensOpen] = useState(false);
  // Under 768 px wide the app's own top bar steps aside on the new Pulse (AppShell's pulseOwnsTop, the same width), so this
  // line holds what the design gives it there: the side menu first, then the bell (today's side menu has no way to the
  // notifications) and Messages last. The place pill then shows the town only (J: the top covers 52 px, not 108).
  const [phoneTop, setPhoneTop] = useState(false);
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 767px)');
    const read = () => setPhoneTop(narrow.matches);
    read();
    narrow.addEventListener('change', read);
    return () => narrow.removeEventListener('change', read);
  }, []);
  const { unreadMessages } = useBadges();
  const [point, setPoint] = useState<Point | null>(back?.point ?? null);
  const [locating, setLocating] = useState<'idle' | 'busy' | 'refused'>('idle');
  const [viewing, setViewing] = useState<{ id: string; ids: string[] } | null>(null);
  // Back from a post the first look's widened When comes back with the map (saveBack), and the kept When doesn't replace it.
  const [time, setTimeRaw] = useState<MapTime>(back?.visitTime ?? DEFAULT_TIME);
  const [persistTime, setPersistTime] = useState(!back?.visitTime);
  const applyTime = useCallback((next: MapTime) => {
    setPersistTime(true);
    setTimeRaw(next);
  }, []);
  const keptTime = useCallback(
    (next: MapTime) => {
      if (!back?.visitTime) applyTime(next);
    },
    [back, applyTime],
  );
  // Filters (PHASE-5 B, CONTRACT 10a): kept on this device for this person; the time row is their When.
  const { filters, setFilters: applyFilters, since, ready: filtersRead, used: kindsUsed, countKind } = useKeptFilters(account, time, keptTime, persistTime);
  // The person's own choices, not the ones kept from before: their new post is no longer held first.
  const setFilters = useCallback(
    (next: Parameters<typeof applyFilters>[0]) => {
      keepMine(null);
      applyFilters(next);
    },
    [keepMine, applyFilters],
  );
  const setTime = useCallback(
    (next: MapTime) => {
      keepMine(null);
      applyTime(next);
    },
    [keepMine, applyTime],
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const closeFilters = useCallback(() => setFiltersOpen(false), []);
  /** "What Pulse leaves out", from Filters, which goes as it comes. */
  const [leftOutOpen, setLeftOutOpen] = useState(false);
  const filtered = filterCount(filters, time) > 0;
  const listFilters = useMemo(() => filterParams(filters, time, since, 'list'), [filters, time, since]);
  const mapFilters = useMemo(() => filterParams(filters, time, since, 'map'), [filters, time, since]);
  const filterKey = JSON.stringify(listFilters);
  // A single kind on is today's chip for the rows that follow one (Eyes on, Relics…); several or none is All.
  const chip: Chip = filters.kinds.length === 1 ? filters.kinds[0] : 'all';
  const shows = (k: Kind) => !filters.kinds.length || filters.kinds.includes(k);
  const [box, setBox] = useState<Box | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // Pulse, or My Atlas (the switch's third choice): the person's own kept Moments in the list's place and on the map.
  const [view, setView] = useState<'pulse' | 'atlas'>('pulse');
  const [atlasItem, setAtlasItem] = useState<ListMoment | null>(null);
  // My Atlas shows Posts (published and saved) instead of kept Moments: the list's own line says so.
  const [atlasPosts, setAtlasPosts] = useState(false);
  // Someone's kept Moment that has ended, opened from its pin: shown as its list row (KeptCard), never the live viewer.
  const [keptCard, setKeptCard] = useState<ListMoment | null>(null);
  // Co-located posts/mixed items at one spot (e.g. sharing an approximate-area cell): pick any one from the stack.
  const [spotPins, setSpotPins] = useState<Pin[] | null>(null);
  // A Moment or Post just published by the viewer: kept standalone on top of clusters briefly so it never hides.
  const [spotlight, setSpotlight] = useState<string | null>(null);
  // Counts each time something is spotlighted, so the same id lit again (a checked Moment going live) gets its full time.
  const [spotlightTurn, setSpotlightTurn] = useState(0);
  // A photo/video Moment whose automatic picture check ran past the upload wait: drawn pulsing and polled until live.
  // One with no location is polled too, with nothing to draw. `own`: made from "+", so it leads its list once it is live.
  const [checkingPin, setCheckingPin] = useState<{ id: string; at: Point | null; own: boolean } | null>(null);
  const checkingAt = useMemo(() => (checkingPin?.at ? { id: checkingPin.id, ...checkingPin.at } : null), [checkingPin]);
  const [fly, setFly] = useState<FlyTarget | null>(null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const closeDial = useCallback(() => setScopeOpen(false), []);
  const [miles, setMilesRaw] = useState(typeof back?.miles === 'number' ? back.miles : 25);
  const setMiles = (next: number) => {
    if (next !== miles) keepMine(null);
    setMilesRaw(next);
  };
  const [toast, setToast] = useState<string | null>(null);
  /** The post just hidden, while its note offers Undo. */
  const [hiddenId, setHiddenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // "+" makes a Moment (it disappears in 24 h: the Studio) or a Post (it stays: the Pulse composer, up to 9 photos and
  // videos). It asks first (CreateChooser), on every window width, and each then shows one switch to the other.
  // `studioStart`: what the composer held when the person chose Moment.
  const [studioStart, setStudioStart] = useState<FeedComposerDraft | null>(null);
  // What becomes of the Moment begun from "+" is counted (lib/pulseCounts.ts), closing it without posting too, whichever way.
  const studioMaking = useRef<Making | null>(null);
  useEffect(() => (creating ? () => countLeft(studioMaking.current) : undefined), [creating]);
  // A post was just made: the list it is in opens with it at its top. One sent to connections only is in Close circle,
  // one sent to people nearby in Around me; on the other list it was missing, as if it hadn't posted. Moved, the toast
  // says where it went. Kept in a ref so the listener below reads this render's reach. True: a line here says it.
  const postedTo = useRef<(detail: FeedPostCreatedDetail | null) => boolean>(() => false);
  // The person's own post or Moment, made here: first in its list, at the top, standing out, and one line that says so.
  const showMine = useRef<
    (made: { id: string; to: Mine['reach']; latitude?: number | null; longitude?: number | null; line: string; movedLine: string }) => void
  >(() => {});
  const [mineLine, setMineLine] = useState<string | null>(null);
  /** It, until the list that holds it is here (`landing`), then its row while it stands out (`mineLit`). */
  const [landing, setLanding] = useState<string | null>(null);
  const [mineLit, setMineLit] = useState<string | null>(null);
  // "Set your Home once" (HomePrompt) waits from when that row shows; from when the Studio closes if no row is to come (a frame
  // added to a Retake, one held for a look, the rest of several pictures left).
  const rowToCome = useRef(false);
  const noMoreToCome = useCallback(() => {
    rowToCome.current = false;
    startHomeWait();
  }, []);
  const boxNow = useRef<{ box: Box | null; openBox: Box | null }>({ box: null, openBox: null });
  const flySerial = useRef(0);
  // `reachNow`: the reach the caller has just changed to in this same tick (this render's `reach` is the one before it).
  const spotlightAndFrame = useRef<
    (id: string | null | undefined, lat: number | null | undefined, lng: number | null | undefined, reachNow?: Reach) => void
  >(() => {});
  useEffect(() => {
    boxNow.current = { box, openBox };
  });
  useEffect(() => {
    spotlightAndFrame.current = (id, latitude, longitude, reachNow) => {
      if (id) {
        setSpotlight(id);
        setSpotlightTurn((n) => n + 1);
      }
      if (time === 'tonight' || time === 'weekend') setTimeRaw(DEFAULT_TIME);
      if (view === 'atlas') setView('pulse');
      if (typeof latitude !== 'number' || typeof longitude !== 'number' || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
      if ((reachNow ?? reach) === 'explore') changeReach('around');
      setRest((r) => (r === 'full' ? 'half' : r));
      const { box: curBox, openBox: curOpen } = boxNow.current;
      const inside =
        !!curOpen &&
        latitude >= curOpen.south &&
        latitude <= curOpen.north &&
        longitude >= curOpen.west &&
        longitude <= curOpen.east;
      const tooWide = !!curBox && (curBox.north - curBox.south > 0.35 || curBox.east - curBox.west > 0.35);
      if (!inside || tooWide) {
        moved.current += 1;
        flySerial.current += 1;
        setFly({ latitude, longitude, serial: flySerial.current, keepZoom: !tooWide });
      }
    };
  });
  useEffect(() => {
    if (!spotlight) return undefined;
    const t = window.setTimeout(() => setSpotlight(null), 20_000);
    return () => window.clearTimeout(t);
  }, [spotlight, spotlightTurn]);
  useEffect(() => {
    if (!checkingPin) return undefined;
    let active = true;
    let timer: number | undefined;
    const controller = new AbortController();
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, ms);
      });
    const poll = async () => {
      for (let attempt = 0; attempt < 30 && active; attempt += 1) {
        await wait(2000);
        if (!active) return;
        try {
          const res = await api.moments.read(checkingPin.id, controller.signal);
          if (!active) return;
          const m = res.moment;
          if (m.state === 'checking') continue;
          if (m.state === 'live') {
            const [latitude, longitude] = [m.latitude ?? checkingPin.at?.latitude, m.longitude ?? checkingPin.at?.longitude];
            if (checkingPin.own) showMine.current({ ...momentLines('Your Moment is live.', m), id: m.id, latitude, longitude });
            else {
              setToast('Your Moment is live.');
              spotlightAndFrame.current(m.id, latitude, longitude);
            }
            await client.invalidateQueries({ queryKey: ['reinvented'], refetchType: 'active' });
          } else {
            void client.invalidateQueries({ queryKey: ['reinvented'] });
            if (m.state === 'held') {
              setToast('Your Moment is waiting for a quick review before it shows.');
            }
            noMoreToCome();
          }
          if (active) setCheckingPin(null);
          return;
        } catch (err) {
          const status = (err as { status?: number; statusCode?: number; response?: { status?: number } })?.status
            ?? (err as { statusCode?: number })?.statusCode
            ?? (err as { response?: { status?: number } })?.response?.status;
          if (status === 404 || status === 410) {
            noMoreToCome();
            if (active) setCheckingPin(null);
            return;
          }
          // Transient error: keep polling until the 60s cap.
        }
      }
      if (!active) return;
      noMoreToCome();
      setCheckingPin(null);
    };
    void poll();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      controller.abort();
    };
  }, [checkingPin, client, noMoreToCome]);
  const onMomentPosted = useCallback(
    (msg: string, posted?: StudioPosted | null, own = false) => {
      void client.invalidateQueries({ queryKey: ['reinvented'] });
      // "+ Ask / Kind" made a post: it goes where a post goes, with a post's words.
      if (own && posted?.post) {
        if (!postedTo.current({ lists: posted.post.lists, postId: posted.id, latitude: posted.latitude, longitude: posted.longitude, own })) setToast(msg);
        return;
      }
      if (own && posted?.state === 'live') {
        showMine.current({ ...momentLines(msg, posted), id: posted.id, latitude: posted.latitude, longitude: posted.longitude });
        return;
      }
      setToast(msg);
      if (own && posted?.state === 'checking') rowToCome.current = true;
      if (own && posted?.state === 'checking' && posted.no_location) {
        setCheckingPin({ id: posted.id, at: null, own });
        return;
      }
      if (!posted || posted.no_location) return;
      if (typeof posted.latitude !== 'number' || typeof posted.longitude !== 'number') return;
      if (posted.state === 'checking') {
        setCheckingPin({ id: posted.id, at: { latitude: posted.latitude, longitude: posted.longitude }, own });
        spotlightAndFrame.current(posted.id, posted.latitude, posted.longitude);
      } else if (posted.state === 'live') {
        spotlightAndFrame.current(posted.id, posted.latitude, posted.longitude);
      }
    },
    [client],
  );
  useEffect(() => {
    postedTo.current = (detail) => {
      const lists = detail?.lists ?? null;
      if (detail?.own && detail.postId && lists) {
        showMine.current({
          id: detail.postId,
          to: lists,
          latitude: detail.latitude,
          longitude: detail.longitude,
          line: lists === 'close' ? POSTED_CLOSE : 'Posted. People near you can see it.',
          movedLine: lists === 'close' ? POSTED_CLOSE : POSTED_AROUND,
        });
        return true;
      }
      const movedTo = lists && lists !== reach ? lists : undefined;
      if (movedTo) {
        changeReach(movedTo);
        setToast(movedTo === 'close' ? POSTED_CLOSE : POSTED_AROUND);
      }
      spotlightAndFrame.current(detail?.postId, detail?.latitude, detail?.longitude, movedTo);
      return false;
    };
    showMine.current = ({ id, to, latitude, longitude, line, movedLine }) => {
      const moving = to !== reach;
      if (moving) changeReach(to);
      spotlightAndFrame.current(id, latitude, longitude, to);
      // Lowered, or folded away, the list comes back up to show it.
      setRest((r) => (r === 'peek' ? 'half' : r));
      setFolded(false);
      keepMine({ who: account, id, reach: to });
      setMineLine(moving ? movedLine : line);
      setMineLit(null);
      rowToCome.current = true;
      setLanding(id);
    };
  });
  const [choosing, setChoosing] = useState(false);
  const create = useCallback(() => setChoosing(true), []);
  const closeChooser = useCallback(() => setChoosing(false), []);
  const chooseCreate = useCallback((kind: CreateKind) => {
    setChoosing(false);
    if (kind === 'post') openFeedComposer({ momentSwitch: true, making: beginMaking('post', 'chooser') });
    else {
      studioMaking.current = beginMaking('moment', 'chooser');
      setCreating(true);
    }
  }, []);
  // "Post a Moment" in Create or ask, from another page (`?studio=1`): the Studio opens once, and the word leaves the address.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (query.get('studio') !== '1') return;
    query.delete('studio');
    const rest = query.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
    setStudioStart(null);
    studioMaking.current = null;
    setCreating(true);
  }, []);
  // "My old Moments" in a search (`?atlas=1`): My Atlas opens with the page, once.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (query.get('atlas') !== '1') return;
    query.delete('atlas');
    const rest = query.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
    setView('atlas');
  }, []);
  // The assistant's "Create Post", and "Ask on Pulse" (`?compose=1`): the Post opens with the words they left for it
  // (PostComposer reads `ai_post_draft`), and the word leaves the address. In two steps, so that it is asked for once the
  // window that shows it is listening, also when the page was opened at this address.
  const composeAsked = useSearchParams()?.get('compose') === '1';
  const [postAsked, setPostAsked] = useState(false);
  useEffect(() => {
    if (!composeAsked) return;
    const query = new URLSearchParams(window.location.search);
    query.delete('compose');
    const rest = query.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
    setPostAsked(true);
  }, [composeAsked]);
  useEffect(() => {
    if (!postAsked) return;
    setPostAsked(false);
    openFeedComposer({ momentSwitch: true });
  }, [postAsked]);
  useEffect(() => {
    const toStudio = (event: Event) => {
      const { draft, making } = (event as CustomEvent<PulseStudioOpenDetail>).detail;
      setStudioStart(draft);
      studioMaking.current = making;
      setCreating(true);
    };
    // A Post made in the composer is in the list and on the map at once, and the list it is in opens (postedTo).
    const posted = (event: Event) => {
      void client.invalidateQueries({ queryKey: ['reinvented'] });
      if (postedTo.current((event as CustomEvent<FeedPostCreatedDetail | null>).detail ?? null)) event.preventDefault();
    };
    window.addEventListener(PULSE_STUDIO_OPEN_EVENT, toStudio);
    window.addEventListener(FEED_POST_CREATED_EVENT, posted);
    return () => {
      window.removeEventListener(PULSE_STUDIO_OPEN_EVENT, toStudio);
      window.removeEventListener(FEED_POST_CREATED_EVENT, posted);
    };
  }, [client]);
  // A Retake opened from its row, and one being added to (CONTRACT 8e).
  const [retakeOpen, setRetakeOpen] = useState<string | null>(null);
  // A convergence (CONTRACT 8h) opened from its row.
  const [skyOpen, setSkyOpen] = useState<string | null>(null);
  // A pinboard (CONTRACT 8i) opened from its row, and one being added to.
  const [boardOpen, setBoardOpen] = useState<string | null>(null);
  // The board a piece was opened from: closing the viewer comes back to it.
  const boardBack = useRef<string | null>(null);
  // The board on screen now, so a piece's slow read never opens it over a board already closed.
  const boardShown = useRef<string | null>(null);
  useEffect(() => {
    boardShown.current = boardOpen;
  }, [boardOpen]);
  const [addingPiece, setAddingPiece] = useState<{ id: string; prompt: string } | null>(null);
  const [addingFrame, setAddingFrame] = useState<{ id: string; title: string; ghost: string | null } | null>(null);
  // Answering an Eyes-on Ask with a Live photo (CONTRACT 8f).
  const [answering, setAnswering] = useState<{ id: string; question: string } | null>(null);
  const studioOpen = creating || !!addingPiece || !!addingFrame || !!answering;
  useEffect(
    () =>
      studioOpen
        ? () => {
            if (!rowToCome.current) startHomeWait();
          }
        : undefined,
    [studioOpen],
  );
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  // Ask the map (CONTRACT 9b): the pins lit for the words asked; the rest dim. Cleared with a new reach, view or time.
  const [lit, setLit] = useState<Lit | null>(null);
  // Listen to the town (CONTRACT 9g): off until the reader turns it on; the map's place sounds for its box and time.
  const [listening, setListening] = useState(false);
  /** The answer about All time, kept over the change of time that shows it. */
  const allTimeLit = useRef<Lit | null>(null);
  const timeNow = useRef(time);
  timeNow.current = time;
  useEffect(() => {
    setLit(allTimeLit.current);
    allTimeLit.current = null;
  }, [reach, view, time]);
  // Back finds the answer again, once the kept When is there too (its change ends an answer, just above).
  const backLit = useRef(back?.lit ?? null);
  useEffect(() => {
    if (!filtersRead || !backLit.current) return;
    setLit(backLit.current);
    backLit.current = null;
  }, [filtersRead]);
  const litNow = useRef<Lit | null>(null);
  litNow.current = litFor(lit, box);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  // At 700 px wide or more (the board's own width, beside the app's side bar) the list is a floating panel at the left.
  const board = useRef<HTMLDivElement>(null);
  // Read from the window at once (this page renders in the browser only), so a Back on a wide screen never draws the phone's
  // sheet first while the board's width is measured (LEAD-8's look, 10:3x: the panel came after 1.5 s); 64 px is the app's
  // folded side bar.
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.innerWidth - 64 >= WIDE_PX);
  const [floatWide, setFloatWide] = useState(() => typeof window !== 'undefined' && window.innerWidth >= FLOAT_PX);
  // The list window moved, sized or put away: the map reads what it covers again (PHASE-6 M).
  const [coverKey, setCoverKey] = useState(0);
  const placed = useCallback(() => setCoverKey((k) => k + 1), []);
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
  // Counted (lib/pulseCounts.ts): the list open from the start at the size kept from last time. The visit then goes on for as
  // long as Pulse is on screen.
  const openedCounted = useRef(false);
  useEffect(() => {
    if (!account || !sized || openedCounted.current) return;
    openedCounted.current = true;
    if (rest === 'full' && !back && !wide) countListOpened(account, 'remembered');
  }, [account, sized, rest, back, wide]);
  useEffect(() => {
    if (account && document.visibilityState === 'visible') touchVisit(account);
  }, [account, now]);
  // The rail fades while the map moves: set on the board itself, so nothing is rendered again for it.
  const onMoving = useCallback((moving: boolean) => {
    const el = board.current;
    if (!el) return;
    if (moving) el.dataset.moving = '';
    else delete el.dataset.moving;
  }, []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => { setToast(null); setHiddenId(null); }, hiddenId ? 7000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const circleId = reach === 'close' ? circle?.id ?? null : null;
  // PHASE-6 B: at peek and half (and in the wide panel) the list is what is on the map now, the part not under the top line
  // or the list (CONTRACT 11a, Around me only); at full it is the reach's whole list as before (the map is covered).
  const [openBox, setOpenBox] = useState<Box | null>(null);
  // A place searched in the lens ("Seattle, WA"; founder, 2026-11-29): the map went there and the list lists it, at full too
  // (the map covered), from the part of the map the list last read for it. Kept for Back; a fresh open starts around the person.
  const [searched, setSearched] = useState<FoundPlace | null>(back?.reach !== 'close' ? back?.searched ?? null : null);
  // The part of the map the list read last while the map was in view: what the full list keeps listing.
  const [keptBox, setKeptBox] = useState<Box | null>(back?.keptBox ?? null);
  // The person moved the map and left it away from their own place (founder, 2026-12-04): the full list keeps listing
  // that part of the map, under "Back to where I am", instead of the reach's whole list around them.
  const [away, setAway] = useState(!!back?.away);
  // Opening never empties the list (Pulse step 1, A5; 2026-12-22: a swipe up took a newcomer's posts away, and a quiet town's).
  // When everything within reach holds nothing of the person's own area, the open list is the map's part (`keepsPart` below).
  // `partKept`: the question that was so for. Another distance, other filters or another shared place is asked anew, and so is
  // each opening.
  const question = `${account ?? ''}|${miles}|${point?.latitude ?? ''}|${point?.longitude ?? ''}|${filterKey}`;
  const [partKept, setPartKept] = useState<string | null>(null);
  const ownLat = point?.latitude ?? home?.lat ?? null;
  const ownLng = point?.longitude ?? home?.lng ?? null;
  // The map is in view (not under the sheet at full).
  const mapOpen = wide || rest !== 'full';
  // The list follows the map at peek and half, and beside the wide panel (PHASE-6 B); `following` once the map has its box.
  // At full it is the reach's whole list as before, unless a place was searched, the map was left away from the person's own
  // place, or the whole list has nothing: then it keeps listing that part of the map.
  // Nobody's own area yet (no home, no place shared or kept): Pulse holds what is new in other towns, by town only (founder,
  // 2026-12-25). It stays that list until the person moves the map or says where: the map that opens is the whole country,
  // and a list of all of it would say "Near you" over posts that aren't. `townsOnly`: the question that was so for.
  const [townsOnly, setTownsOnly] = useState<string | null>(null);
  const inOtherTowns = townsOnly === question && !searched && moved.current === 0;
  const followsMap = view === 'pulse' && reach === 'around' && !inOtherTowns && (mapOpen || !!searched || away || (partKept === question && !!keptBox));
  const followedBox = mapOpen ? openBox : keptBox ?? openBox;
  const following = followsMap && !!followedBox;
  const listBox = following ? followedBox : null;
  /** Their own place is known, and the part the open list keeps doesn't hold it. */
  const ownOutside = !!keptBox && ownLat !== null && ownLng !== null && !(ownLat >= keptBox.south && ownLat <= keptBox.north && ownLng >= keptBox.west && ownLng <= keptBox.east);
  // The part the open list keeps: where Around me's map stands, or was still going when the list opened over it (the hand's
  // own throw, the flight to the nearest posts, the way back from Explore). `partFrom`: the map and the moves it is from.
  const partFrom = useRef<{ box: Box | null; moves: number; hands: number }>({ box: null, moves: 0, hands: 0 });
  const landed = useRef(false);
  useEffect(() => {
    if (!box || !openBox) return;
    const was = partFrom.current;
    if (view !== 'pulse' || reach !== 'around') {
      partFrom.current = { ...was, box };
      return;
    }
    const moves = moved.current + flights.current;
    if (!mapOpen && (box === was.box || moves === was.moves)) return;
    partFrom.current = { box, moves, hands: handMoves.current };
    landed.current = !mapOpen;
    setKeptBox((then) => (then && boxText(then) === boxText(openBox) ? then : openBox));
    // Not the first view: it fits the list's own items, which need not hold their place. Only a map the person moved
    // themselves, in this visit or before the page they came Back from.
    const outside = ownLat !== null && ownLng !== null && !(ownLat >= openBox.south && ownLat <= openBox.north && ownLng >= openBox.west && ownLng <= openBox.east);
    const byHand = handMoves.current !== was.hands;
    setAway((then) => outside && (mapOpen ? moved.current > 0 || !!back?.away : byHand || then));
  }, [mapOpen, view, reach, box, openBox, ownLat, ownLng, back]);
  useEffect(() => {
    if (mapOpen) setPartKept(null);
  }, [mapOpen]);
  // Close circle or The world: the place searched goes (a search from there comes back to Around me with its own).
  useEffect(() => {
    if (reach !== 'around') setSearched(null);
  }, [reach]);
  // Whether the person's hand moved the map since the place was searched, and what the box check below reads.
  const handSince = useRef(false);
  const searchedNow = useRef({ searched, mapOpen });
  searchedNow.current = { searched, mapOpen };
  // Without a place (CONTRACT 11b): opened from the row at the list's end, they follow the placed ones. Closed at first.
  const [noPlace, setNoPlace] = useState(false);
  const leads = mine && mine.who === account && mine.reach === reach ? mine.id : null;
  const keyOf = useCallback(
    (area: Box | null) =>
      [
        'reinvented',
        'list',
        account,
        reach,
        reach === 'around' && !area ? miles : null,
        filterKey,
        point?.latitude ?? null,
        point?.longitude ?? null,
        circleId,
        area ? boxText(area) : null,
        reach === 'around' && noPlace,
        leads,
      ] as const,
    [account, reach, miles, filterKey, point, circleId, noPlace, leads],
  );
  const key = useMemo(() => keyOf(listBox), [keyOf, listBox]);
  // PHASE-6 H: the list is never blank because a read failed or was slow. The last rows shown stay; after 2 seconds without
  // an answer, or on a failure (offline included), they stop being dimmed and the sheet's header says "Couldn't refresh ·
  // Try again". Keyed by list identity (`listOf`) so switching lists never mutates refs during render.
  const lastGood = useRef<{ of: string; data: InfiniteData<ListPage, unknown> } | null>(null);
  // Kept for one list only (the account, the reach and the circle it is of): another list starts with none.
  const listOf = `${account ?? ''}|${reach}|${circleId ?? ''}`;
  const lastGoodForList = lastGood.current?.of === listOf ? lastGood.current.data : undefined;
  const list = useInfiniteQuery({
    queryKey: key,
    // The read for an area the map has left is dropped (its signal aborts once no one watches it).
    queryFn: ({ pageParam, signal }) =>
      readList({ reach, miles, chip: 'all', cursor: pageParam, point, circle: circleId, filters: listFilters, box: listBox, noPlace, first: leads }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: !!account && filtersRead && reach !== 'explore' && !placing,
    // The old rows stay, dimmed, until the new area's are there: no spinner and no empty flash between two areas. Each
    // area's answer is kept for the visit (the cache, by the rounded box; well over the last 20 areas): an area seen
    // before shows its kept rows at once and refreshes quietly behind them (PHASE-6 H).
    // Only rows of the same list: the same account, reach and circle (the key's places 2, 3 and 8). Moving the map or a
    // filter keeps the rows; changing who the list is of does not, or people's "Around me" posts stayed on screen
    // under a Close circle's name (and one account's under another's) while the new list loaded.
    placeholderData: (previous, previousQuery) => {
      const was = previousQuery?.queryKey;
      // The rows on the screen: the area read last can be one whose rows never were (`staying` below).
      return was && was[2] === account && was[3] === reach && was[8] === circleId
        ? ((lastGood.current?.of === listOf ? lastGood.current.data : undefined) as ListData | undefined) ?? keepPreviousData(previous)
        : undefined;
    },
    staleTime: 30_000,
    gcTime: 30 * 60_000,
    retry: retryOnce,
  });
  const ofOtherTowns = !following && reach === 'around' && !list.isPlaceholderData && !!list.data?.pages[0]?.needs_place && list.data.pages[0].items.length > 0;
  if (ofOtherTowns && townsOnly !== question) setTownsOnly(question);
  // The small list opens in place (Pulse step 1, A5). What the map shows and everything within reach are two lists, so the
  // small one stays drawn, as it is, until the row in view is found in the whole one; then they change places once, that row
  // where it was, with no finger down and the list at rest (`swapNow` below). `opening`: the small list's key meanwhile.
  const [opening, setOpening] = useState<typeof key | null>(null);
  const smallKey = useRef<typeof key | null>(null);
  const [prevOpen, setPrevOpen] = useState({ mapOpen, following });
  let openingNow = opening;
  if (prevOpen.mapOpen !== mapOpen || prevOpen.following !== following) {
    const small = prevOpen.mapOpen && prevOpen.following && !mapOpen && !following ? smallKey.current : null;
    setPrevOpen({ mapOpen, following });
    if (small && small[2] === account && small[3] === reach && small[5] === filterKey && small[10] === key[10]) setOpening((openingNow = small));
  }
  // Another list was asked for, or it is small again: nothing is left to open.
  if (opening && (mapOpen || following || view !== 'pulse' || opening[2] !== account || opening[3] !== reach || opening[5] !== filterKey)) setOpening((openingNow = null));
  // The small list as the cache holds it, so a heart or a reply on it still shows. Never read from here.
  const small = useInfiniteQuery({
    queryKey: opening ?? (['reinvented', 'list', 'none'] as const),
    queryFn: () => Promise.reject(new Error('The small list is only shown here.')),
    initialPageParam: null as string | null,
    getNextPageParam: (last: ListPage) => last.next_cursor ?? undefined,
    enabled: false,
  });
  const openingData = opening ? small.data : undefined;
  // What the open list shows, whatever led to it (a swipe, Back, another reach or My Atlas and back, a map that landed under
  // it): everything within reach, if that holds anything of the person's own area; else the map's part, unless that is known
  // to be empty too. Only once everything within reach has been on the screen (`wholeShown`), a distance or a filter chosen
  // there gets its own answer, be it nothing.
  const wholeShown = useRef(false);
  const wholeHere = view === 'pulse' && reach === 'around' && !mapOpen && !following && !!list.data && !list.isPlaceholderData;
  const keepsPart = ((): boolean => {
    if (!wholeHere || !keptBox || wholeShown.current || inOwnArea(list.data!)) return false;
    // (As it opens, an answer from a while ago is read again first.)
    if (openingNow && list.isFetching) return false;
    const part = client.getQueryData<ListData>(keyOf(keptBox));
    return !part || hasRows(part);
  })();
  useEffect(() => {
    if (view !== 'pulse' || reach !== 'around' || mapOpen) wholeShown.current = false;
    else if (wholeHere && !opening && inOwnArea(list.data!)) wholeShown.current = true;
  });
  // The rows stay where they are, or, when they are of the part before this one, as after any move of the map (both seen to
  // below, and over with the next commit).
  const samePart = useRef(false);
  const otherPart = useRef(false);
  if (keepsPart) {
    samePart.current = true;
    otherPart.current = !!openingNow && openingNow[9] !== boxText(keptBox!);
    setPartKept(question);
  }
  // The map moved, and the row to keep isn't on the new area's first page (A4): the old area's rows stay in the same way,
  // dimmed as they are, while its next pages are read for it (`swapNow` too). `readOn`: the list read on, and until when (0
  // once that is over). Any other list asked for (another move, a reach, a filter, the whole list) has another key: that ends it.
  const [readOn, setReadOn] = useState<{ key: typeof key; until: number } | null>(null);
  const staying = readOn?.key === key && readOn.until > 0;
  const held = opening ?? (staying ? key : null);

  // Those kept rows are a copy of their own, outside the cache: a change made on them (a heart, Save, a post deleted) goes
  // into the copy too. It never showed on them otherwise, and the next tap sent the same change again.
  const [, redrawKept] = useState(0);
  const patchKept = useCallback((change: (old: InfiniteData<ListPage, unknown>) => InfiniteData<ListPage, unknown>) => {
    if (!lastGood.current) return;
    lastGood.current = { of: lastGood.current.of, data: change(lastGood.current.data) };
    redrawKept((n) => n + 1);
  }, []);
  // A read of this area out (not the next page of it, which has its own "Loading more…").
  const waiting = (list.isFetching && !list.isFetchingNextPage) || list.isPaused;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) {
      setSlow(false);
      return undefined;
    }
    const t = window.setTimeout(() => setSlow(true), 2000);
    return () => window.clearTimeout(t);
  }, [waiting, key]);
  const failed = list.isError && !isSwitchedOff(list.error);
  const shownData = openingData ?? (staying ? lastGoodForList : null) ?? list.data ?? (failed || waiting ? lastGoodForList : undefined);
  const trouble = !!shownData && (failed || slow) && reach !== 'explore';
  const stale = !!shownData && !openingData && (staying || ((list.isPlaceholderData || (waiting && !list.data)) && !trouble));
  // Explore (CONTRACT §6f): its own read, a page at a time, pausing with "Keep exploring?" instead of running on.
  const explore = useInfiniteQuery({
    queryKey: ['reinvented', 'explore', account, point?.latitude ?? null, point?.longitude ?? null],
    queryFn: ({ pageParam, signal }) => readExplore({ cursor: pageParam, point }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: !!account && reach === 'explore',
    staleTime: 60_000,
    retry: retryOnce,
  });
  useEffect(() => {
    if (explore.error && isSwitchedOff(explore.error)) void reread();
  }, [explore.error, reread]);
  // A next page that failed is said in the toast, over the pages already there ("Keep exploring?" asks again). The whole of
  // Explore used to give way to "Explore couldn't load", and the person lost their place in it.
  useEffect(() => {
    if (explore.isFetchNextPageError && !isSwitchedOff(explore.error)) setToast('Couldn’t load more. Try again.');
  }, [explore.isFetchNextPageError, explore.error]);
  const explored = useMemo(() => {
    const pages = explore.data?.pages || [];
    return {
      followed: pages[0]?.followed || [],
      picked: pages[0]?.picked || [],
      items: pages.flatMap((p) => p.items),
      pause: pages[pages.length - 1]?.pause ?? null,
    };
  }, [explore.data]);
  const exploreAll = useMemo(() => [...explored.followed, ...explored.picked, ...explored.items], [explored]);
  const exploreMoments = useMemo(() => exploreAll.flatMap((i) => (i.type === 'moment' ? [i.moment] : [])), [exploreAll]);
  // What the map fits itself to in Explore: the Moments and posts listed, wherever in the world they are.
  const exploreListItems = useMemo<ListItem[]>(
    () =>
      exploreAll.map((i): ListItem => (i.type === 'moment' ? { type: 'moment', id: i.id, band: null, moment: i.moment } : { type: 'post', id: i.id, band: null, post: i.post })),
    [exploreAll],
  );
  // A later page can be refused because what it follows on from changed (the reader's place, or the order after a release):
  // the list is read again from its first page.
  const cursorGone = list.isFetchNextPageError && (list.error as { code?: string } | null)?.code === 'INVALID_CURSOR';
  const { refetch: rereadList } = list;
  useEffect(() => {
    if (cursorGone) void rereadList();
  }, [cursorGone, rereadList]);
  // The switch went off between two reads: read it again, and PulsePick puts today's Pulse back.
  useEffect(() => {
    if (list.error && isSwitchedOff(list.error)) void reread();
  }, [list.error, reread]);
  // The list's first page has come (or failed) once. The map's marks and the strip wait for it, so nothing goes out beside
  // what opens the tab (LEAD-2 09:22: they follow the first page, never precede it).
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (list.data || list.error) setOpened(true);
  }, [list.data, list.error]);

  // The map's own read for the box in view and the time row's choice (CONTRACT §6b); it follows the list's first page.
  const map = useQuery({
    queryKey: ['reinvented', 'map', account, time, box, mapFilters],
    queryFn: ({ signal }) => readMap(box!, time, signal, mapFilters),
    enabled: !!account && filtersRead && !!box && view === 'pulse' && reach !== 'explore' && opened,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retry: retryOnce,
  });
  useEffect(() => {
    if (map.error && isSwitchedOff(map.error)) void reread();
  }, [map.error, reread]);
  const sounds = useQuery({
    queryKey: ['reinvented', 'sounds', account, time, box],
    queryFn: ({ signal }) => readSounds(box!, time, signal),
    enabled: listening && !!account && !!box && view === 'pulse' && reach !== 'explore',
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: false,
  });
  // Live beams in the box (CONTRACT 9h), where the map holds every Moment still live: Live and All time (the default since
  // 2026-12-03; it was Live, so the beams went dark on the opening map without this). A server without the route draws none.
  const beamTime = time === 'live' || time === 'all';
  const beams = useQuery({
    queryKey: ['reinvented', 'beams', account, box],
    queryFn: ({ signal }) => readBeams(box!, signal),
    // Only after the list's first page has come, so nothing competes with what opens the tab (LEAD-3 11:05).
    enabled: !!account && !!box && view === 'pulse' && reach !== 'explore' && beamTime && !!list.data,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    refetchInterval: 2 * 60_000,
    retry: false,
  });
  const atlasMap = useQuery({
    queryKey: ['reinvented', 'atlas-box', account, box],
    queryFn: ({ signal }) => readAtlasBox(box!, signal),
    enabled: !!account && !!box && view === 'atlas',
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retry: retryOnce,
  });
  const pins = useMemo(
    () => (view === 'atlas' ? keptPins(atlasMap.data?.moments) : reach === 'explore' ? explorePins(exploreAll) : pinsOf(map.data)),
    [view, reach, atlasMap.data, exploreAll, map.data],
  );
  // Alive right now (CONTRACT §6c), over the list; it follows the list's first page like the map.
  const strip = useQuery({
    queryKey: ['reinvented', 'strip', account, point?.latitude ?? null, point?.longitude ?? null],
    queryFn: ({ signal }) => readStrip(point, signal),
    enabled: !!account && opened,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: retryOnce,
  });
  useEffect(() => {
    if (strip.error && isSwitchedOff(strip.error)) void reread();
  }, [strip.error, reread]);
  // A circle the person is no longer in answers 404 CIRCLE_NOT_FOUND: back to all their connections, not to today's Pulse.
  const circleGone = (list.error as { code?: string } | null)?.code === 'CIRCLE_NOT_FOUND';
  useEffect(() => {
    if (circleGone) setCircle(null);
  }, [circleGone]);
  // A server older than this website answers these reads 404: back to today's Pulse at once, as on the switch going off.
  useBackWhenMissing(circleGone ? null : list.error, map.error, strip.error, explore.error);
  // A box with no height (the map laid out before the sheet settles, at phone width) is never read: the server answers
  // 400 to it.
  const onBox = useCallback((b: Box, open: Box) => {
    const r = roundBox(b);
    // The same box again is the same value: a new object each time drew the whole page again for nothing.
    if (r.north > r.south && r.east > r.west) setBox((was) => (was && was.south === r.south && was.west === r.west && was.north === r.north && was.east === r.east ? was : r));
    const o = roundBox(open);
    // It was there already: no other list is coming.
    if (boxNow.current.openBox && boxText(boxNow.current.openBox) === boxText(o)) toNewPlace.current = null;
    if (o.north > o.south && o.east > o.west) setOpenBox((was) => (was && was.south === o.south && was.west === o.west && was.north === o.north && was.east === o.east ? was : o));
    // Panned by hand until the place searched is out of view: its pill goes (the list keeps following the map).
    const { searched: s, mapOpen: seen } = searchedNow.current;
    if (s && seen && handSince.current && o.north > o.south && !(s.latitude >= open.south && s.latitude <= open.north && s.longitude >= open.west && s.longitude <= open.east)) {
      setSearched(null);
    }
  }, []);

  const pages = shownData?.pages;
  const first = pages?.[0];
  const items = useMemo(() => pages?.flatMap((p) => p.items) ?? [], [pages]);
  // What is of the reader's own area: everything but Explore's "Alive elsewhere" shelf, which the server adds after a thin
  // Around me (2026-11-30). The empty words and the wider first look go by this.
  const localCount = useMemo(() => items.filter((it) => it.band !== ELSEWHERE_BAND).length, [items]);
  const last = pages?.[pages.length - 1];
  // Open from the start, at the size kept from last time: the first answer says, once, whether there is anything of their own
  // area to list. If not, it comes down to small, where the map shows what there is (2026-12-22). The size stays kept, and
  // once a hand has moved the sheet it stays where the hand left it.
  const starting = useRef(!back);
  useEffect(() => {
    if (!starting.current || !list.data || list.isPlaceholderData) return;
    // Where they are is still on its way (a slow position the browser already shares): the answer for it is the first one.
    if (list.data.pages[0]?.needs_place && (allowed.coming || (allowed.here && !hereTaken))) return;
    starting.current = false;
    if (!wide && rest === 'full' && view === 'pulse' && reach === 'around' && !handMovedSheet.current && !inOwnArea(list.data)) setRest('half');
  }, [wide, rest, view, reach, list.data, list.isPlaceholderData, allowed.coming, allowed.here, hereTaken]);
  const bandLabels = useMemo(() => new Map((first?.bands || []).map((b) => [b.band, b.label])), [first?.bands]);

  // More as the list nears its end.
  const scroller = useRef<HTMLDivElement>(null);
  // A row kept where it was while the list is read for a new area: the row the person came Back to, or the one whose tap
  // flew the map (PHASE-6 G: the list used to jump to its top and the row left the finger).
  // Coming Back, the row is put back on every settled list for 4 s, not once: on a wide screen the map's area settles and the
  // list is read again a moment after the first read, which sent the list to its top (LEAD-7's look, 08:39; LEAD-8's,
  // 09:36: 2 of 4). The person's own scroll, wheel, tap or key on the list ends that at once, and from then on nothing moves
  // the list for the rest of the window, not even the map's area settling (`held`; LEAD-8's look, 10:08: a wheel 0.55 s after
  // Back was thrown to the top).
  /** The map moved: the next area's list keeps the row that is in view as it comes (`inView`, read as it is about to). */
  const movedMap = useRef(false);
  const inView = useRef<{ key: string; top: number } | null>(null);
  /** The row a tapped pin stands for, being looked for in the pages not read yet. */
  const seek = useRef<{ pin: Pin; area: string; pages: number; until: number } | null>(null);
  const pendingRow = useRef<{ key: string; top: number; until: number; held?: boolean; pages?: number } | null>(
    back?.row ? { key: back.row, top: back.rowTop, until: Date.now() + 4000 } : null,
  );
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const mine = () => {
      seek.current = null;
      const keep = pendingRow.current;
      if (keep?.until && !keep.held) pendingRow.current = { ...keep, held: true };
    };
    const kinds = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;
    kinds.forEach((k) => el.addEventListener(k, mine, { passive: true }));
    return () => kinds.forEach((k) => el.removeEventListener(k, mine));
  }, []);
  // Held as state: the end marker is drawn again after a trip to My Atlas or Explore, and the watch moves to the new one.
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = list;
  useEffect(() => {
    const el = sentinel;
    // A next page that failed is not asked for again by itself: each failure set this watch up anew, the new watch saw the
    // marker at once and asked again, for as long as the list's end was in view. "Try again" in the header asks.
    // Rows that only stay until another list has their place (`held`) have their own count of pages.
    if (!el || !hasNextPage || isFetchNextPageError || held) return undefined;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
      },
      { root: scroller.current, rootMargin: '600px 0px' },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [sentinel, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, items.length, held]);

  // A new reach, circle or filters start the list from its top. When the map moved, the first row in view stays where it is on
  // the screen while the new area's list still holds it (looked for up to SEEK_PAGES pages past its first, `staying`); else the
  // list starts at its top (Pulse step 1, A4: every move sent it there). Opening the small list keeps its row its own way
  // (`swapNow`).
  const areaKey = listBox ? boxText(listBox) : '';
  const listScope = `${reach}|${circleId ?? ''}|${filterKey}|${noPlace}`;
  const scope = areaKey ? listScope : `${listScope}|whole`;
  const shownScope = useRef(listScope);
  const keeping = () => !!pendingRow.current && (!pendingRow.current.until || Date.now() < pendingRow.current.until);
  /** The row that keeps its place: the one being put back (Back's, a pin's) unless the person has moved the list since, else the
   *  first in view; none on the way to a new place. */
  const rowToKeep = () => (keeping() && !pendingRow.current!.held ? pendingRow.current : toNewPlace.current !== null ? null : firstRow(scroller.current));
  // Read as the area changes, while the old area's rows are still drawn.
  const wasArea = useRef({ scope, areaKey });
  /** The map sets out for another place: no row is kept, nor one still being put back (a pin's). */
  const goingToNewPlace = () => {
    toNewPlace.current = wasArea.current.areaKey;
    pendingRow.current = null;
  };
  if (wasArea.current.scope !== scope || wasArea.current.areaKey !== areaKey) {
    const landedOn = !!areaKey && landed.current && wasArea.current.scope === `${listScope}|whole`;
    if (landedOn) samePart.current = true;
    movedMap.current = wasArea.current.scope === scope || landedOn || (!!areaKey && otherPart.current);
    wasArea.current = { scope, areaKey };
    if (movedMap.current) {
      // One put back before has had its time.
      if (!keeping()) pendingRow.current = null;
      inView.current = rowToKeep();
    }
  }
  useEffect(() => {
    if ((samePart.current && shownScope.current === listScope) || keeping()) return;
    pendingRow.current = null;
    if (!opening) scroller.current?.scrollTo({ top: 0 });
  }, [scope]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    samePart.current = false;
    otherPart.current = false;
    shownScope.current = listScope;
  });

  // ── Posts: today's card, its answers patched into this list's pages ──
  // A post's window opened on a post these pages and Explore don't hold (a map mark in Close circle, My Atlas's Posts,
  // "Curious things near you") shows its own read: PostPane shares it here, so the card's answers act on it too.
  const paneRead = useRef<PaneRead | null>(null);
  const patchPost = useCallback(
    (id: string, patch: (p: Post) => Partial<Post>) => {
      const inList = <T extends { pages: ListPage[] }>(old: T): T => ({
        ...old,
        pages: old.pages.map((pg) => ({
          ...pg,
          items: pg.items.map((it) => (it.type === 'post' && it.post.id === id ? { ...it, post: { ...it.post, ...patch(it.post) } } : it)),
        })),
      });
      client.setQueriesData<ListData>({ queryKey: ['reinvented', 'list'] }, (old) => old && inList(old));
      patchKept(inList);
      // The same post in Explore (a Studio post shown anywhere): the same card, so the same answer.
      const inExplore = <T extends ExploreItem>(it: T): T => (it.type === 'post' && it.post.id === id ? { ...it, post: { ...it.post, ...patch(it.post) } } : it);
      client.setQueriesData<ExploreData>({ queryKey: ['reinvented', 'explore'] }, (old) =>
        // Every part of an Explore page: the picked, the rest, and "From places you follow" (left out before, so a
        // reaction or a save on one of its cards never showed).
        old && {
          ...old,
          pages: old.pages.map((pg) => ({
            ...pg,
            picked: pg.picked && pg.picked.map(inExplore),
            followed: pg.followed && pg.followed.map(inExplore),
            items: pg.items.map(inExplore),
          })),
        },
      );
      // The window's own read, when that is the copy it shows.
      const pane = paneRead.current;
      if (pane?.post.id === id) pane.patch(patch);
    },
    [client, patchKept],
  );
  // A Moment watched to the point of being seen: its ring on the map is no longer new, and the strip reads again.
  // Nothing was done here, so a ring kept its "new" look and count until the map was next read.
  const markSeen = useCallback(
    (seenId: string) => {
      client.setQueriesData<MapData>({ queryKey: ['reinvented', 'map'] }, (old) =>
        old && {
          ...old,
          rings: old.rings.map((ring) => {
            if (!ring.moments.some((m) => m.id === seenId)) return ring;
            const items = ring.moments.map((m) => (m.id === seenId ? { ...m, seen: true } : m));
            return { ...ring, moments: items, unseen_count: items.filter((m) => !m.seen).length };
          }),
        },
      );
      void client.invalidateQueries({ queryKey: ['reinvented', 'strip'] });
      void client.invalidateQueries({ queryKey: ['moments', 'unseen'] });
    },
    [client],
  );
  const dropItem = useCallback(
    (id: string) => {
      const inList = <T extends { pages: ListPage[] }>(old: T): T => {
        // The first page's count of what the map's part holds goes down with it (not for one "Without a place" or from
        // elsewhere, which that count never held): the header went on counting the row.
        const counted = old.pages.some((pg) => pg.items.some((it) => it.id === id && it.band !== 'no_place' && it.band !== ELSEWHERE_BAND));
        return {
          ...old,
          pages: old.pages.map((pg, at) => ({
            ...pg,
            items: pg.items.filter((it) => it.id !== id),
            ...(counted && at === 0 && typeof pg.count === 'number' ? { count: Math.max(0, pg.count - 1) } : {}),
          })),
        };
      };
      client.setQueriesData<ListData>({ queryKey: ['reinvented', 'list'] }, (old) => old && inList(old));
      patchKept(inList);
      client.setQueriesData<ExploreData>({ queryKey: ['reinvented', 'explore'] }, (old) =>
        old && {
          ...old,
          pages: old.pages.map((pg) => ({
            ...pg,
            picked: pg.picked && pg.picked.filter((it) => it.id !== id),
            followed: pg.followed && pg.followed.filter((it) => it.id !== id),
            items: pg.items.filter((it) => it.id !== id),
          })),
        },
      );
      // "Alive right now" too: one of the reader's own that shares later is deleted from there.
      client.setQueriesData<StripData>({ queryKey: ['reinvented', 'strip'] }, (old) =>
        old && {
          ...old,
          scheduled: old.scheduled?.filter((m) => m.id !== id),
          live_here: old.live_here.filter((live) => live.moment.id !== id),
        },
      );
      // The map's read too: a deleted post's mark, and a deleted or reported Moment's place in its ring, stayed on the map
      // until it was next read, and a tap there opened what was gone.
      client.setQueriesData<MapData>({ queryKey: ['reinvented', 'map'] }, (old) =>
        old && {
          ...old,
          marks: (old.marks || []).filter((mark) => mark.id !== id),
          rings: (old.rings || []).flatMap((ring) => {
            if (!ring.moments.some((m) => m.id === id)) return [ring];
            const left = ring.moments.filter((m) => m.id !== id);
            return left.length ? [{ ...ring, moments: left, unseen_count: left.filter((m) => !m.seen).length }] : [];
          }),
          ...(old.kept ? { kept: old.kept.filter((k) => k.id !== id) } : {}),
        },
      );
    },
    [client, patchKept],
  );
  // A person muted or blocked from the viewer: everything of theirs leaves the list and Explore at once, and the list,
  // the map and the strip are read again without them. (Only the one Moment left before; their other posts, Moments,
  // pins and rings stayed on screen until something else made the page read again.)
  const dropAuthor = useCallback(
    (author: string) => {
      const theirs = (it: { type: string; moment?: { author?: { id?: string } | null }; post?: unknown }) => {
        if (it.type === 'moment') return it.moment?.author?.id === author;
        const post = it.post as { user_id?: string; creator?: { id?: string } | null } | undefined;
        return it.type === 'post' && (post?.user_id === author || post?.creator?.id === author);
      };
      const inList = <T extends { pages: ListPage[] }>(old: T): T => ({
        ...old,
        pages: old.pages.map((pg) => ({ ...pg, items: pg.items.filter((it) => !theirs(it)) })),
      });
      client.setQueriesData<ListData>({ queryKey: ['reinvented', 'list'] }, (old) => old && inList(old));
      patchKept(inList);
      client.setQueriesData<ExploreData>({ queryKey: ['reinvented', 'explore'] }, (old) =>
        old && {
          ...old,
          pages: old.pages.map((pg) => ({
            ...pg,
            picked: pg.picked && pg.picked.filter((it) => !theirs(it)),
            followed: pg.followed && pg.followed.filter((it) => !theirs(it)),
            items: pg.items.filter((it) => !theirs(it)),
          })),
        },
      );
      void client.invalidateQueries({ queryKey: ['reinvented'] });
      void client.invalidateQueries({ queryKey: ['moments'] });
    },
    [client, patchKept],
  );
  const listedOf = useCallback(
    (id: string) =>
      items.find((it): it is Extract<ListItem, { type: 'post' }> => it.type === 'post' && it.post.id === id)?.post ||
      exploreAll.find((it): it is Extract<ExploreItem, { type: 'post' }> => it.type === 'post' && it.post.id === id)?.post,
    [items, exploreAll],
  );
  // What a card's answer acts on: the listed post, else the one the post's window read itself.
  const postOf = useCallback(
    (id: string) => {
      const pane = paneRead.current;
      return listedOf(id) || (pane?.post.id === id ? pane.post : undefined);
    },
    [listedOf],
  );
  const busyIdsRef = useRef(new Set<string>());
  const savingIdsRef = useRef(new Set<string>());
  const deletingIdsRef = useRef(new Set<string>());
  const hidingIdsRef = useRef(new Set<string>());
  const mutingIdsRef = useRef(new Set<string>());
  const allTimeAbortRef = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      allTimeAbortRef.current?.abort();
      allTimeAbortRef.current = null;
    },
    [],
  );
  const busy = useCallback(async (id: string, work: () => Promise<void>) => {
    busyIdsRef.current.add(id);
    setBusyIds(new Set(busyIdsRef.current));
    try {
      await work();
    } finally {
      busyIdsRef.current.delete(id);
      setBusyIds(new Set(busyIdsRef.current));
    }
  }, []);
  // Keep the place before opening another page: Back then finds the map, the sheet and the row as they were.
  const saveBack = useCallback(
    (hint?: string) => {
      if (view !== 'pulse' || (reach !== 'around' && reach !== 'close')) return;
      try {
        const list = scroller.current;
        const hinted = hint && list ? list.querySelector<HTMLElement>(`[data-row="${CSS.escape(hint)}"]`) : null;
        const kept0 = hinted ? { key: hint!, top: hinted.getBoundingClientRect().top - list!.getBoundingClientRect().top } : firstRow(list);
        const row = kept0?.key ?? null,
          rowTop = kept0?.top ?? 0;
        const visitTime = persistTime ? null : time;
        const kept: Back = { at: Date.now(), who: account, view: mapView.current?.() ?? null, rest, row, rowTop, reach, circle, miles, searched, keptBox, away, point, visitTime, mine, lit: litNow.current };
        window.sessionStorage.setItem(BACK_KEY, JSON.stringify(kept));
      } catch {
        /* storage blocked: Back opens the new Pulse as new */
      }
    },
    [account, view, reach, rest, circle, miles, searched, keptBox, away, point, persistTime, time, mine],
  );
  // From 1,024 px a post opens in a window on the map (PHASE-6 O); narrower, its own page as before.
  const [postWin, setPostWin] = useState<string | null>(null);
  const openPost = useCallback(
    (id: string) => {
      if (floating) {
        setViewing(null);
        setBoardOpen(null);
        setKeptCard(null);
        boardBack.current = null;
        setPostWin(id);
        return;
      }
      saveBack(`post:${id}`);
      router.push(`/app/feed/post/${encodeURIComponent(id)}`);
    },
    [router, saveBack, floating],
  );
  // One window at a time: a Moment, a board, a kept card or a spot stack opened closes a post's window.
  useEffect(() => {
    if (viewing || boardOpen || keptCard || spotPins) setPostWin(null);
  }, [viewing, boardOpen, keptCard, spotPins]);
  // A window keeps the kind it opened as, with its picture beside it or not. Whether the lists behind it hold the post
  // changes as the map moves or a filter is set: the window was then built again, back at its first place, and the
  // comment being written in it was lost.
  const [winPicture, setWinPicture] = useState<{ id: string; post: Post | null } | null>(null);
  if ((winPicture?.id ?? null) !== postWin) {
    const at = postWin ? listedOf(postWin) : undefined;
    setWinPicture(postWin ? { id: postWin, post: at && postHasPicture(at) ? at : null } : null);
  }
  // A post deleted or hidden: its row and its mark go, and so do its window and the read that window kept (the window
  // stayed open on the post from that read, as if nothing had happened). My Atlas's Posts lists it too, and reads again.
  const postGone = (id: string) => {
    dropItem(id);
    client.removeQueries({ queryKey: ['posts', 'detail', id] });
    setPostWin((open) => (open === id ? null : open));
    void client.invalidateQueries({ queryKey: ['reinvented', 'atlas-posts'] });
  };
  // Report and Edit in a post's menu open today's own dialogs.
  const [reportPostId, setReportPostId] = useState<string | null>(null);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const openPlan = useCallback(
    (id: string) => {
      saveBack();
      router.push(`/app/plans/${encodeURIComponent(id)}`);
    },
    [router, saveBack],
  );
  // Repost on today's card (the list and the post's window, PHASE-6 O), with today's toggle: in place, put back if refused.
  const { toggleRepost, repostingIds } = useRepostToggle({
    findPost: (id) => postOf(id),
    applyPatch: (id, patch) => patchPost(id, (p) => mergePostPatch(p, patch)),
    showToast: setToast,
  });
  const cardNow = {
    currentUserId: account ?? undefined,
    onRepost: (id: string, reposted: boolean) => void toggleRepost(id, reposted),
    surface: reach === 'close' ? 'connections' : 'place',
    showToast: setToast,
    onComment: openPost,
    onOpenDetail: openPost,
    onLike: (id: string) => {
      const before = postOf(id);
      if (!before || busyIdsRef.current.has(id)) return;
      const liked = !before.userHasLiked;
      patchPost(id, (p) => ({ userHasLiked: liked, like_count: Math.max(0, (p.like_count ?? 0) + (liked ? 1 : -1)) }));
      void busy(id, async () => {
        try {
          const res = await api.posts.toggleLike(id, liked);
          patchPost(id, () => ({ userHasLiked: res.liked, like_count: res.likeCount }));
        } catch {
          patchPost(id, () => ({ userHasLiked: before.userHasLiked, like_count: before.like_count }));
          setToast('Couldn’t save that. Try again.');
        }
      });
    },
    onReact: (id: string, reaction: string | null) => {
      const before = postOf(id);
      if (!before || busyIdsRef.current.has(id)) return;
      patchPost(id, (p) => reactedPostPatch(p, reaction));
      void busy(id, async () => {
        try {
          const res = await api.posts.setReaction(id, reaction);
          patchPost(id, (p) => serverReactionPatch(res, p.reactions));
        } catch {
          patchPost(id, () => ({ reactions: before.reactions, userReaction: before.userReaction, userHasLiked: before.userHasLiked, like_count: before.like_count }));
          setToast('Couldn’t update your reaction. Try again.');
        }
      });
    },
    onSave: (id: string) => {
      const before = postOf(id);
      if (!before || savingIdsRef.current.has(id)) return;
      savingIdsRef.current.add(id);
      const saved = !before.userHasSaved;
      patchPost(id, () => ({ userHasSaved: saved }));
      api.posts.toggleSave(id, saved).then(
        // My Atlas's Saved shelf, when it is open behind the post's window: it kept a post no longer saved.
        () => void client.invalidateQueries({ queryKey: ['reinvented', 'atlas-posts', 'saved'] }),
        () => {
          patchPost(id, () => ({ userHasSaved: before.userHasSaved }));
          setToast('Couldn’t save that. Try again.');
        },
      ).finally(() => {
        savingIdsRef.current.delete(id);
      });
    },
    onDelete: (id: string) => {
      if (deletingIdsRef.current.has(id)) return;
      deletingIdsRef.current.add(id);
      api.posts
        .deletePost(id)
        .then(() => postGone(id))
        .catch(() => setToast('Couldn’t delete the post. Try again.'))
        .finally(() => {
          deletingIdsRef.current.delete(id);
        });
    },
    onHide: (id: string) => {
      if (hidingIdsRef.current.has(id)) return;
      hidingIdsRef.current.add(id);
      api.posts
        .hidePost(id)
        .then(() => {
          postGone(id);
          setHiddenId(id);
          setToast('Post hidden.');
        })
        .catch(() => setToast('Couldn’t hide the post. Try again.'))
        .finally(() => {
          hidingIdsRef.current.delete(id);
        });
    },
    onReport: (id: string) => setReportPostId(id),
    // The whole post: beside its picture the window's card is drawn without its media.
    onEdit: (post: Post) => setEditingPost(postOf(post.id) ?? post),
    onMute: (target: Parameters<typeof api.posts.muteEntity>[0]) => {
      const muteKey = `${target.entityType}:${target.entityId}`;
      if (mutingIdsRef.current.has(muteKey)) return;
      mutingIdsRef.current.add(muteKey);
      api.posts
        .muteEntity(target)
        .then(() => {
          // Everything of theirs leaves at once, and the lists and the map are read again without them.
          dropAuthor(target.entityId);
          setToast('Muted. Their posts are hidden from your Pulse.');
        })
        .catch(() => setToast('Couldn’t mute them. Try again.'))
        .finally(() => {
          mutingIdsRef.current.delete(muteKey);
        });
    },
    onSolved: (id: string) => patchPost(id, () => ({ state: 'solved' }) as Partial<Post>),
  };
  const card = cardNow;
  // The card's handlers as a row gets them, made once for each post as it stands (the object the list holds: any change to
  // a post puts a new object in its place, so its card is still drawn again, as before). Today's card is drawn again only
  // when its post changed or one of its handlers is another function (PostCard's memo); made anew in every render, the
  // handlers drew every card again at each map rest, each poll's answer and each minute's tick. Each calls this render's
  // own, so none reads an old list.
  const cardLive = useRef(cardNow);
  cardLive.current = cardNow;
  const makeHands = () => ({
    onRepost: (id: string, reposted: boolean) => cardLive.current.onRepost(id, reposted),
    onComment: (id: string) => cardLive.current.onComment(id),
    onOpenDetail: (id: string) => cardLive.current.onOpenDetail(id),
    onLike: (id: string) => cardLive.current.onLike(id),
    onReact: (id: string, reaction: string | null) => cardLive.current.onReact(id, reaction),
    onSave: (id: string) => cardLive.current.onSave(id),
    onDelete: (id: string) => cardLive.current.onDelete(id),
    onHide: (id: string) => cardLive.current.onHide(id),
    onReport: (id: string) => cardLive.current.onReport(id),
    onEdit: (post: Post) => cardLive.current.onEdit(post),
    onMute: (target: Parameters<typeof api.posts.muteEntity>[0]) => cardLive.current.onMute(target),
    onSolved: (id: string) => cardLive.current.onSolved(id),
  });
  const hands = useRef(new WeakMap<Post, ReturnType<typeof makeHands>>());
  const handsOf = (post: Post) => {
    let made = hands.current.get(post);
    if (!made) {
      made = makeHands();
      hands.current.set(post, made);
    }
    return made;
  };

  // ── Moments ──
  // A step deck (§7g) is one row, its first step in the list, and the viewer goes through all its steps from there.
  // A Retake (CONTRACT 8e) is one row too: its first frame in the list opens the whole Retake. A person's fading Moments
  // side by side fold into one stacked tile so busy days stay clean (tileLooks.stackFadingBursts).
  const rowsOf = useCallback((from: ListItem[]) => {
    const seen = new Set<string>();
    const deduped = from.filter((it) => {
      if (it.type !== 'moment') return true;
      const deck = deckOf(it.moment);
      const retake = retakeOf(it.moment);
      const sky = convergenceOf(it.moment);
      const board = pinboardOf(it.moment);
      const key = deck
        ? `${it.moment.author?.id}:${deck.id}`
        : retake
          ? `retake:${retake.start_id}`
          : sky
            ? `sky:${sky.id}`
            : board
              ? `board:${board.start_id}`
              : null;
      if (!key) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return stackFadingBursts(deduped, {
      allowStack: reach !== 'explore',
      isSpecial: (it) =>
        it.type === 'moment' && !!(deckOf(it.moment) || retakeOf(it.moment) || convergenceOf(it.moment) || pinboardOf(it.moment)),
    });
  }, [reach]);
  const { items: shown, bursts: burstIds } = useMemo(() => rowsOf(items), [rowsOf, items]);
  /** Whether the new area's list can hold this one of `its` rows further down than it has been read: its place is in that area.
   *  Not the first of them: the person is at the top of the list, and stays there. */
  const canBeBelow = (row: { key: string }, its: ListItem[]) => {
    if (!listBox || !its.length || (row !== pendingRow.current && rowKey(its[0]) === row.key)) return false;
    const item = its.find((it) => rowKey(it) === row.key);
    const at = item ? itemPoint(item) : null;
    return !at || (at.latitude >= listBox.south && at.latitude <= listBox.north && at.longitude >= listBox.west && at.longitude <= listBox.east);
  };
  // Track committed rows and keep the last good list snapshot in a layout effect so render stays pure under StrictMode.
  const drawn = useRef(shown);
  useLayoutEffect(() => {
    const before = drawn.current;
    let startedStay = false;
    if (before !== shown) {
      drawn.current = shown;
      if (movedMap.current) {
        const row = (inView.current = rowToKeep());
        const mayRead = hasNextPage && readOn?.key !== key && !!lastGoodForList && !landing && (!searched || handSince.current);
        if (row && mayRead && canBeBelow(row, before) && !rowShowing({ items: shown, bursts: burstIds }, row.key)) {
          startedStay = true;
          setReadOn({ key, until: Date.now() + SEEK_MS });
        }
      }
    }
    if (list.data && !list.isPlaceholderData && !staying && !startedStay && !openingNow && !keepsPart) {
      lastGood.current = { of: listOf, data: list.data };
      if (following && mapOpen) smallKey.current = key;
    }
  });
  /** Scrolls the list so this row stands `top` below its top edge; false when the list doesn't hold it. */
  const putRow = (row: string, top: number): boolean => {
    const box = scroller.current,
      el = box?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row)}"]`);
    if (!box || !el) return false;
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - top;
    return true;
  };
  // Put the kept row back where it was once the list for the map's area is there (not the reach's first read, not the old
  // area's rows still shown); a row no longer in the list leaves the list where it is.
  useLayoutEffect(() => {
    if (!following || stale || !list.data || list.isPlaceholderData) return;
    // The map moved, and its new area's list is here.
    if (movedMap.current && scroller.current) {
      movedMap.current = false;
      const was = inView.current;
      inView.current = null;
      const row = was && rowShowing({ items: shown, bursts: burstIds }, was.key);
      // (One being put back that isn't here yet is seen to below.)
      if (!(row && putRow(row, was.top)) && !keeping()) scroller.current.scrollTop = 0;
    }
    if (toNewPlace.current !== null && toNewPlace.current !== areaKey) toNewPlace.current = null;
  }, [shown, following, stale, areaKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const keep = pendingRow.current,
      box = scroller.current;
    // Where the list follows the map it waits for the map's area; elsewhere (full, Close circle) the reach's list is the one.
    if (!keep || !box || (followsMap && !following) || stale || waiting || !list.data || list.isPlaceholderData) return;
    const early = !!keep.until && Date.now() < keep.until;
    const el = keep.held ? null : box.querySelector<HTMLElement>(`[data-row="${CSS.escape(keep.key)}"]`);
    if (el) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - keep.top;
    // Coming Back to a list read afresh that does not hold the kept row yet (round 18: a new read had page 1 only, and the
    // list stayed at its top): its next pages are asked, five at most, and the window waits for them.
    else if (keep.until && !keep.held && hasNextPage && (keep.pages ?? 0) < 5) {
      if (!isFetchingNextPage) {
        pendingRow.current = { ...keep, pages: (keep.pages ?? 0) + 1, until: Math.max(keep.until, Date.now() + 2500) };
        void fetchNextPage();
      }
      return;
    }
    // Coming Back it stays for the window (the list may be read again for the settled area); a flown row is put back once.
    if (!early) pendingRow.current = null;
  }, [shown, following, stale, waiting, areaKey, hasNextPage, isFetchingNextPage]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── The person's own new post, first in its list (A6) ──
  // Once that list is here it goes to its top, and the row stands out from when Pulse is what they see: the screen that made
  // it can still be over the list, and the browser on another tab.
  useLayoutEffect(() => {
    if (!landing) return;
    // They went on to another list, or chose filters, before it came: no row of theirs is to come.
    if (landing !== leads) {
      setLanding(null);
      return noMoreToCome();
    }
    if (view !== 'pulse' || opening || stale || !list.data || list.isPlaceholderData) return;
    const row = shown.find((it) => (it.type === 'post' ? it.post.id === landing : it.id === landing || burstIds.get(it.id)?.includes(landing)));
    // A list kept from before it was made is read again first.
    if (!row && waiting) return;
    setLanding(null);
    const box = scroller.current;
    if (!row || !box) return noMoreToCome();
    pendingRow.current = null;
    box.scrollTop = 0;
    // What stands over the rows (Alive right now, the evening's film) can leave it below the small list's part in view.
    const at = box.querySelector<HTMLElement>(`[data-row="${CSS.escape(rowKey(row))}"]`)?.getBoundingClientRect();
    const end = Math.min(box.getBoundingClientRect().bottom, window.innerHeight);
    if (at && at.top + Math.min(at.height, 140) > end) box.scrollTop = at.top - box.getBoundingClientRect().top - 8;
    setMineLit(rowKey(row));
  }, [landing, leads, view, opening, stale, waiting, list.data, list.isPlaceholderData, shown, burstIds, noMoreToCome]);
  useEffect(() => {
    if (!mineLit) return undefined;
    let timer: number | undefined;
    const stop = whenPulseInFront(() => {
      noMoreToCome();
      timer = window.setTimeout(() => setMineLit(null), MINE_LIT_MS);
    });
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, [mineLit, noMoreToCome]);
  useEffect(() => {
    if (!mineLine) return undefined;
    return whenPulseInFront(() => {
      setToast(mineLine);
      setMineLine(null);
    });
  }, [mineLine]);

  // ── The small list opens in place (A5), and a row further down stays when the map moves (A4) ──
  const swapTo = useRef<{ key: string; top: number } | 'top' | null>(null);
  const touching = useRef(false);
  const lastMove = useRef(0);
  const nextRows = useMemo(() => (held && list.data && !list.isPlaceholderData ? rowsOf(list.data.pages.flatMap((p) => p.items)) : null), [held, list.data, list.isPlaceholderData, rowsOf]);
  const swapNow = useRef<() => void>(() => {});
  swapNow.current = () => {
    // Release a held opening/staying transition if the underlying list request errored out or timed out so the sheet never wedges.
    if (list.isError && !list.isFetching) {
      if (opening) setOpening(null);
      if (staying) setReadOn({ key, until: 0 });
      return;
    }
    if (staying && readOn && Date.now() >= readOn.until) {
      setReadOn({ key, until: 0 });
      return;
    }
    const box = scroller.current;
    if (!nextRows || !box) return;
    // An answer from a while ago that held nothing of their own area is read again first: the new one says which list this is
    // (`keepsPart`). Taken as it was, a neighbour's new post never showed in a quiet town.
    if (opening && list.isFetching && !inOwnArea(list.data!)) return;
    // Read before one of these rows was made, the whole list is read again first, once at each opening: a post new at the top
    // of the small list was gone once it opened.
    if (opening && shown.some((it) => madeAt(it) > list.dataUpdatedAt)) {
      if (list.isFetching) return;
      if (!readAgain.current) {
        readAgain.current = true;
        void rereadList();
        return;
      }
    }
    // Avoid per-row getBoundingClientRect() DOM reflows at 16 Hz while the user is actively dragging/scrolling.
    const ranOut = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
    const scrollingNow = !ranOut && (touching.current || Date.now() - lastMove.current < 120);
    if (!staying && scrollingNow) return;
    const rows = rowsInView(box);
    const row = staying ? rowToKeep() : rows[0];
    // Not here yet. When the map moved: only while that area can still hold it, and not for long.
    if (row && !rowShowing(nextRows, row.key) && (!staying || (canBeBelow(row, shown) && Date.now() < readOn!.until))) {
      // A page is on its way, the last one too. A list read a while ago is read again first: asking it for its next page
      // instead ended that, and a post new to it since was gone once the list opened.
      if (list.isFetching) return;
      if (hasNextPage && !isFetchNextPageError && morePages.current < SEEK_PAGES) {
        morePages.current += 1;
        void fetchNextPage();
        return;
      }
    }
    if (scrollingNow) return;
    // The row is put in its place as after any move of the map.
    if (staying) return setReadOn({ key, until: 0 });
    // A row the whole list doesn't hold (a connection's post, which only the map shows): the next one in view that it does.
    const kept = rows.map(({ key: was, top }) => ({ key: rowShowing(nextRows, was), top })).find((there) => there.key);
    // Their own new post is on its way to the top of this list: that is what they are to see.
    swapTo.current = kept?.key && !landing ? { key: kept.key, top: kept.top } : 'top';
    setOpening(null);
  };
  const morePages = useRef(0);
  const readAgain = useRef(false);
  useEffect(() => {
    morePages.current = 0;
    readAgain.current = false;
    const box = scroller.current;
    if (!held || !box) return undefined;
    const down = () => (touching.current = true);
    const up = (e: TouchEvent) => (touching.current = e.touches.length > 0);
    const moves = () => (lastMove.current = Date.now());
    lastMove.current = Date.now();
    box.addEventListener('touchstart', down, { passive: true });
    window.addEventListener('touchend', up);
    window.addEventListener('touchcancel', up);
    box.addEventListener('scroll', moves, { passive: true });
    const look = window.setInterval(() => swapNow.current(), 60);
    return () => {
      touching.current = false;
      window.clearInterval(look);
      box.removeEventListener('touchstart', down);
      window.removeEventListener('touchend', up);
      window.removeEventListener('touchcancel', up);
      box.removeEventListener('scroll', moves);
    };
  }, [held]);
  useLayoutEffect(() => {
    const to = swapTo.current;
    swapTo.current = null;
    if (!to || opening) return;
    if (to === 'top' || !putRow(to.key, to.top)) scroller.current?.scrollTo({ top: 0 });
  }, [opening]); // eslint-disable-line react-hooks/exhaustive-deps

  const momentIds = useMemo(
    () =>
      [
        ...new Set(
          shown.flatMap((it) => {
            if (it.type !== 'moment') return [];
            const steps = deckOf(it.moment)?.steps;
            if (steps?.length) return steps;
            const stacked = burstIds.get(it.id);
            return stacked?.length ? stacked : [it.id];
          }),
        ),
      ],
    [shown, burstIds],
  );
  // Another step of a deck; a step opened alone (a link, a notice) gets the deck's steps as its run.
  const selectStep = useCallback(
    (id: string, steps: string[]) =>
      setViewing((v) => {
        if (!v) return v;
        const ids = v.ids.length > 1 && v.ids.includes(id) ? v.ids : steps;
        return v.id === id && ids === v.ids ? v : { id, ids };
      }),
    [],
  );
  const openMoment = useCallback(
    (id: string) => {
      // A deck's row opens at its first step; a Retake's row opens the Retake.
      const item = shown.find((it) => it.type === 'moment' && it.id === id);
      const retake = item?.type === 'moment' ? retakeOf(item.moment) : null;
      if (retake) {
        setRetakeOpen(retake.start_id);
        return;
      }
      const sky = item?.type === 'moment' ? convergenceOf(item.moment) : null;
      if (sky) {
        setSkyOpen(sky.id);
        return;
      }
      const board = item?.type === 'moment' ? pinboardOf(item.moment) : null;
      if (board) {
        setBoardOpen(board.start_id);
        return;
      }
      // A kept Moment that has ended opens as its kept card, as its pin does, never the viewer (round 20 k2: the run stepped
      // past it to other people's live Moments).
      if (item?.type === 'moment' && item.kept && !(item.moment.state === 'live' && Date.parse(item.moment.expires_at) > Date.now())) {
        setKeptCard(item.moment);
        return;
      }
      const steps = item?.type === 'moment' ? deckOf(item.moment)?.steps : undefined;
      const start = steps?.length ? steps[0] : id;
      setViewing({ id: start, ids: momentIds.includes(start) ? momentIds : [start] });
    },
    [momentIds, shown],
  );
  /** The list's kept Moment of this id, if the list holds one (its card stands for it once it has ended). */
  const keptInList = useCallback(
    (id: string): ListMoment | null => {
      const it = shown.find((x) => x.type === 'moment' && x.id === id && x.kept);
      return it?.type === 'moment' ? it.moment : null;
    },
    [shown],
  );
  // A Moment's link (`/app/moments/<id>`, a notice, a share) arrives here as `?moment=<id>` and opens in the viewer.
  const openLinked = useCallback((id: string) => setViewing({ id, ids: [id] }), []);
  useLinkedMoment(openLinked);
  useLinkedSky(setSkyOpen);
  const openExplored = useCallback(
    (id: string) => {
      const ids = exploreMoments.map((m) => m.id);
      setViewing({ id, ids: ids.includes(id) ? ids : [id] });
    },
    [exploreMoments],
  );
  // "Follow <place>" on an Explore item (CONTRACT 9c): its place as everyone sees it, named as the item names it.
  const follow = useFollow(account ?? '');
  const followOf = useCallback(
    (item: ExploreItem) => {
      const point = item.type === 'moment' ? (item.moment.no_location ? null : itemPoint({ type: 'moment', id: item.id, band: null, moment: item.moment })) : itemPoint({ type: 'post', id: item.id, band: null, post: item.post });
      // The town the server names ("New from Kyoto"), else the place the item shows.
      const town = /^New from (.+)$/.exec(item.why || '')?.[1];
      const label = (town || (item.type === 'moment' ? item.moment.place_label : (item.post as { location_name?: string | null }).location_name))?.trim();
      if (!account || !point || !label || label === 'Nearby') return null;
      return { label, run: () => follow({ label, latitude: point.latitude, longitude: point.longitude }) };
    },
    [account, follow],
  );
  // A place picked in the lens: lit words clear, Close circle or The world becomes Around me, and the map flies there at a
  // town's size (zoom 12); the list follows the map, so it lists that place.
  const pickPlace = (p: FoundPlace) => {
    moved.current += 1;
    goingToNewPlace();
    setLit(null);
    setLensOpen(false);
    const zoom = p.kind === 'address' ? 16 : 12;
    const there: MapView = { center: { latitude: p.latitude, longitude: p.longitude }, zoom, open: true, glide: true };
    if (reach !== 'around') {
      changeReach('around');
      setCircle(null);
      // Coming to Around me, the map goes to the place, not back to where Around me was.
      leaveExplore.current = there;
    } else setRestoreView(there);
    setSearched({ label: p.label, latitude: p.latitude, longitude: p.longitude });
    handSince.current = false;
    // The map was covered: the sheet steps down to half, so the place is in view.
    setRest((r) => (r === 'full' ? 'half' : r));
  };
  // ✕ on the place's pill, the locate button or a new search: the place goes. ✕ flies the map back to the person's own
  // place, and so does "Back to where I am" at the top of a full list left on another part of the map.
  function clearSearched(flyHome = false) {
    setSearched(null);
    if (!flyHome) return;
    const own = point ?? (home ? { latitude: home.lat, longitude: home.lng } : null);
    if (own) {
      goingToNewPlace();
      setRestoreView({ center: own, zoom: 12, open: true, glide: true });
    }
    setRest((r) => (r === 'full' ? 'half' : r));
  }
  // The person's own hand on the map (PulseMap.onTouched).
  const onTouched = useCallback(() => {
    moved.current += 1;
    handMoves.current += 1;
    handSince.current = true;
    toNewPlace.current = null;
  }, []);
  const flyTo = useCallback((p: Point) => {
    moved.current += 1;
    toNewPlace.current = null;
    setFly({ ...p, serial: Date.now() });
    // The map was covered: the sheet steps down to half, so the place is in view.
    setRest((r) => (r === 'full' ? 'half' : r));
  }, []);

  // ── The map's pins and the peek deck ──
  const openPin = useCallback(
    (pin: Pin, group?: Pin[]) => {
      // A group at one spot: if every pin is a playable live Moment, play them as one run; when the stack holds posts
      // or mixed types (e.g. sharing an approximate-area cell), open the spot stack so every item is reachable.
      if (group && group.length > 1) {
        const allMoments = group.every((p) => !!runOf(p));
        if (allMoments) {
          const lead = runOf(pin);
          if (lead) {
            setViewing({ id: lead.start, ids: [...new Set(group.flatMap((p) => runOf(p)?.ids ?? []))] });
            return;
          }
        } else {
          setSpotPins(group);
          return;
        }
      }
      // Someone's kept Moment on the map opens in the viewer; the reader's own (My Atlas) in Atlas's own card.
      if (pin.type === 'kept') {
        if (pin.others) {
          const m = pin.moment;
          if (m.state === 'live' && Date.parse(m.expires_at) > Date.now()) setViewing({ id: m.id, ids: [m.id] });
          else setKeptCard(m);
        } else setAtlasItem(pin.moment);
      }
      else if (pin.type === 'explore') openExplored(pin.moment.id);
      else if (pin.type === 'ring') {
        const ids = pin.ring.moments.map((m) => m.id);
        if (!ids.length) return;
        const start = pin.ring.moments.find((m) => !m.seen)?.id || ids[0];
        setViewing({ id: start, ids });
      } else if (pin.type === 'mark') openPost(pin.mark.post.id);
      else openPlan(pin.ticket.id);
    },
    [openPost, openPlan, openExplored],
  );
  // The row chosen from the map, or the map from a row (PHASE-6 B): its pin and its row are lit together.
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
  useEffect(() => {
    setSelectedRow(null);
    setSelected(null);
  }, [reach, filterKey, view]);
  const pinKeyOf = useCallback(
    (it: ListItem): string | null => {
      if (it.type === 'post') return pins.some((p) => p.key === `mark:${it.post.id}`) ? `mark:${it.post.id}` : null;
      const ring = pins.find((p) => p.type === 'ring' && p.ring.moments.some((m) => m.id === it.id));
      return ring?.key ?? (pins.some((p) => p.key === `kept:${it.id}`) ? `kept:${it.id}` : null);
    },
    [pins],
  );
  // The list's row for a pin: a post's own, one of a ring's Moments, a kept Moment.
  const rowFor = useRef<(pin: Pin) => ListItem | undefined>(() => undefined);
  rowFor.current = (pin) =>
    shown.find((it) =>
      pin.type === 'mark'
        ? it.type === 'post' && it.post.id === pin.mark.post.id
        : pin.type === 'ring'
          ? it.type === 'moment' && pin.ring.moments.some((m) => m.id === it.id || burstIds.get(it.id)?.includes(m.id))
          : pin.type === 'kept' && it.id === pin.moment.id,
    );
  // Only the list scrolls to the row: scrollIntoView also scrolled the board itself (LEAD-7's look, 05:26).
  const showRow = useCallback((key: string) => {
    requestAnimationFrame(() => {
      const list = scroller.current,
        el = list?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`);
      if (!list || !el) return;
      const r = el.getBoundingClientRect(),
        box = list.getBoundingClientRect();
      // The small list goes on below the screen: a row down there is not in view.
      const end = Math.min(box.bottom, board.current?.getBoundingClientRect().bottom ?? window.innerHeight);
      const off = r.top < box.top || r.bottom > end;
      if (off) list.scrollTo({ top: list.scrollTop + r.top - box.top - 8, behavior: 'smooth' });
      // If the map glides the pin into the clear, the list is read for the new area: the row stays where it lands.
      toNewPlace.current = null;
      pendingRow.current = { key, top: off ? 8 : r.top - box.top, until: Date.now() + 3000 };
    });
  }, []);
  // A pin tapped on the map: while the list follows the map, the list scrolls to its row (a second tap opens it). The row can
  // be further down than the pages read so far (the list is in the whole list's order): up to three more are read for it, and
  // not found, the list stays where it is with the pin lit. A plan's ticket has no row: it opens, as every pin does while the
  // list doesn't follow the map.
  const [seeking, setSeeking] = useState(0);
  const onPick = useCallback(
    (key: string, group?: string[]) => {
      const pin = pins.find((p) => p.key === key);
      if (!pin) return;
      const members = group?.flatMap((k) => pins.filter((p) => p.key === k));
      seek.current = null;
      const listed = following && (pin.type === 'mark' || pin.type === 'ring' || pin.type === 'kept');
      if (!listed || selected === key) return openPin(pin, members);
      const row = rowFor.current(pin);
      setSelected(key);
      setSelectedRow(row ? rowKey(row) : null);
      if (!wide && rest === 'peek') setRest('half');
      if (wide && folded) setFolded(false);
      // The pin stays where the second click can reach it: once the sheet or the panel has settled, the map glides it to the
      // open part's middle if it lies under the top line, the rail, the sheet or the list window, or within 44 px of an edge
      // (the last walk: at 375 it ended under "Filters", at 768 with 11 px showing). In the clear, the map does not move.
      setFly({ ...pin.point, serial: Date.now(), keepZoom: true, ifCovered: true });
      if (row) showRow(rowKey(row));
      else {
        seek.current = { pin, area: areaKey, pages: 0, until: Date.now() + 15_000 };
        setSeeking((n) => n + 1);
      }
    },
    [pins, openPin, showRow, following, selected, wide, rest, folded, areaKey],
  );
  useEffect(() => {
    const s = seek.current;
    if (!s || !following || stale || list.isPlaceholderData || isFetchingNextPage) return;
    if (Date.now() > s.until) {
      seek.current = null;
      return;
    }
    if (s.area !== areaKey) seek.current = { ...s, area: areaKey, pages: 0 };
    const row = rowFor.current(s.pin);
    if (row) {
      seek.current = null;
      setSelectedRow(rowKey(row));
      showRow(rowKey(row));
    } else if (hasNextPage && !isFetchNextPageError && seek.current!.pages < SEEK_PAGES) {
      seek.current!.pages += 1;
      void fetchNextPage();
      // Not in this area's list. A pin under the sheet or at an edge glides into the open part, and that area's list holds it:
      // looked for there too, for a moment.
    } else seek.current!.until = Math.min(s.until, Date.now() + 3000);
  }, [seeking, areaKey, shown, following, stale, list.isPlaceholderData, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, showRow]);
  // One tap opens a row, at every size and width, whichever list it is in (Pulse step 1, A3; it was so in the list window
  // since 2026-12-01, while elsewhere the first tap only flew the map). Its pin lights up where it is: the map doesn't move.
  // The row's own controls (reactions, replies, "On the map", the author, "Pass it on" while it is open) stay theirs, and so
  // does what it opens over the page: a tap beside a made-up name's card comes through here too, though it isn't in the row.
  const onRowTap = (e: ReactMouseEvent<HTMLElement>, it: ListItem) => {
    const at = e.target as HTMLElement;
    if (!e.currentTarget.contains(at)) return;
    if (at.closest('button, a, input, textarea, select, label, video[controls], [role="menu"], [role="menuitem"], [role="slider"], .po-panel')) return;
    setSelectedRow(rowKey(it));
    setSelected(pinKeyOf(it));
    // A Moment's own picture opens it (a kept video plays in place there); its words open it here.
    if (it.type === 'moment') {
      if (at.closest('.rp-moment-window')) return;
      e.preventDefault();
      e.stopPropagation();
      // The picture takes the focus, so the window gives it back to this row when it closes.
      e.currentTarget.querySelector<HTMLElement>('.rp-moment-window')?.focus({ preventScroll: true });
      openMoment(it.id);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    // The click lands on the card's body, which takes no focus: the row's own first control takes it, so the post's
    // window gives the focus back to this row when it closes (the last walk: it went to the list's "No place").
    const own = e.currentTarget.querySelector<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])');
    if (own && !own.contains(document.activeElement)) own.focus({ preventScroll: true });
    openPost(it.post.id);
  };

  // Map | Atlas (the List button is gone: the list is the sheet).
  const toView = (v: 'pulse' | 'atlas') => {
    setSelected(null);
    setLensOpen(false);
    setView(v);
  };

  const locate = (then?: (p: Point) => void) => {
    // Said in the page's own toast as well: the words under the buttons are in Around me's list only, and My place on the
    // rail (in Close circle, Explore or My Atlas, or with the list put away) did nothing, with no word why.
    const refused = () => {
      setLocating('refused');
      setToast('Your browser didn’t share your location. You can allow it in its settings.');
    };
    if (!navigator.geolocation) return refused();
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating('idle');
        const p = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        setPoint(p);
        then?.(p);
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) return refused();
        // No answer in time, or no position to give: nothing was refused, so nothing about the browser's settings.
        setLocating('idle');
        setToast('Couldn’t find where you are. Try again.');
      },
      { maximumAge: 60_000, timeout: 15_000 },
    );
  };
  // A place just shared ("See what's near me", or My place with none yet): the map glides there and stays, as for a place
  // searched. Sharing it changes what the map fits, and a fit to the list read before it (a newcomer's far-away items) undid
  // the fly. Given again as that change is seen, as pickPlace does; a second answer for the same place changes nothing.
  const heldPlace = useRef<Point | null>(null);
  // `opening`: where Pulse opens (below), at a town's size as home is shown, not the close view a tap on the button asks for.
  const holdPlace = (p: Point, opening = false) => {
    const was = heldPlace.current;
    if (was && was.latitude === p.latitude && was.longitude === p.longitude) return;
    heldPlace.current = p;
    goingToNewPlace();
    const there: MapView = opening ? { center: p, zoom: 12, open: true, glide: true, opening: true } : { center: p, zoom: 15, open: true, glide: true };
    leaveExplore.current = there;
    setRestoreView(there);
  };
  // The browser already shares where the person is (useAllowedPlace; nothing is asked): a fresh open of Around me opens
  // there instead of on their home. The map glides in from the far view to that place and the list is of it, as after "See
  // what's near me". Never over a view come Back to (that is no fresh open), a place searched, another reach or My Atlas,
  // nor once the person has moved the map or shared a place themselves: then only "Eyes on" and "Relics" use it, as before.
  const openedHere = useRef(false);
  useEffect(() => {
    const p = allowed.here;
    if (!p || openedHere.current) return;
    openedHere.current = true;
    setHereTaken(true);
    if (!fresh || moved.current > 0 || reach !== 'around' || view !== 'pulse' || searched || point) return;
    setPoint(p);
    holdPlace(p, true);
    // A position that came late: the look for the nearest posts was spent on their home, or on having no place.
    firstLook.current = 'wait';
  }, [allowed.here]); // eslint-disable-line react-hooks/exhaustive-deps
  // My place (the rail): back to where the person shared they are, else their home, else ask the browser where.
  const myPlace = () => {
    moved.current += 1;
    clearSearched();
    const at = point ?? (home ? { latitude: home.lat, longitude: home.lng } : null);
    if (at) {
      goingToNewPlace();
      setFly({ ...at, serial: Date.now() });
    } else locate(holdPlace);
  };

  // A pull down on the top line drops the Filters sheet (the gesture the founder asked for). A tap on its buttons stays theirs.
  // The press is followed on the window from the moment it lands, so a mouse that leaves the 44 px line still pulls (LEAD-7's
  // look, 04:50); the click that ends a pull is not a tap on the button it started on.
  const canFilter = view === 'pulse' && reach !== 'explore';
  // From 1,024 px (PHASE-6 N): L puts the list window away and brings it back; F brings the Filters card in and puts it away.
  // Never while someone types, and L not while a card or dialog is open (F still closes its own card).
  useEffect(() => {
    if (!floating) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'l' && key !== 'f') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      const open = document.querySelector('[role="dialog"], dialog[open]');
      if (key === 'f') {
        if (!canFilter || (open && !open.classList.contains('rp-filter-sheet'))) return;
        e.preventDefault();
        setFiltersOpen((o) => !o);
        return;
      }
      if (open) return;
      e.preventDefault();
      setFolded((f) => !f);
      window.setTimeout(placed, 0);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [floating, placed, canFilter]);
  const endPull = useRef<(() => void) | null>(null);
  const pulled = useRef(false);
  useEffect(() => () => endPull.current?.(), []);
  const onTopDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!canFilter || (e.pointerType === 'mouse' && e.button !== 0)) return;
    // The reach dial and the lens's card open from the top line: a drag inside them is theirs.
    if ((e.target as HTMLElement).closest('.rp-dial, .rp-lens-card')) return;
    endPull.current?.();
    const id = e.pointerId, y0 = e.clientY, x0 = e.clientX;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const dy = ev.clientY - y0, dx = Math.abs(ev.clientX - x0);
      if (dy > PULL_PX && dy > dx * 1.5) {
        stop();
        pulled.current = true;
        window.setTimeout(() => (pulled.current = false), 300);
        setScopeOpen(false);
        setLensOpen(false);
        setFiltersOpen(true);
      }
    };
    const end = (ev: PointerEvent) => ev.pointerId === id && stop();
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      endPull.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    endPull.current = stop;
  };
  // Escape, or a press anywhere outside the top line, closes the lens's card (PHASE-6 G: Escape closes the topmost card).
  useEffect(() => {
    if (!lensOpen) return undefined;
    // Opened, the focus goes into its field, so typed words land there (the last walk: they went nowhere); Escape gives it
    // back to the lens button.
    const field = window.setTimeout(() => {
      const input = board.current?.querySelector<HTMLInputElement>('.rp-lens-card input');
      input?.focus({ preventScroll: true });
      // The words asked last are still there: typing takes their place.
      input?.select();
    }, 0);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setLensOpen(false);
      window.setTimeout(() => board.current?.querySelector<HTMLElement>('.rp-lens[aria-label="Search the map"]')?.focus({ preventScroll: true }), 0);
    };
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest?.('.rp-top') && setLensOpen(false);
    window.addEventListener('keydown', key);
    document.addEventListener('pointerdown', away, true);
    return () => {
      window.clearTimeout(field);
      window.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', away, true);
    };
  }, [lensOpen]);
  const onTopClick = (e: ReactMouseEvent) => {
    if (!pulled.current) return;
    pulled.current = false;
    e.stopPropagation();
    e.preventDefault();
  };

  // A map moved by somebody whose own place isn't known shows what is on it, not what is near them.
  const placeName =
    reach === 'explore' ? 'Explore' : reach === 'close' ? circle?.name || 'Your circle' : first?.place?.label || (first?.needs_place ? 'No place yet' : townsOnly === question ? 'On the map' : 'Near you');
  // The map fits what is listed once: when the page first has something to show for this reach (and the place the person
  // shared), never because the list was read again for another area (LEAD-7's look, 05:26: a fit on each read undid every
  // pan, zoom and fly). Around me follows the map, so its filters don't move the map; Close circle fits again on new filters.
  const fitBase = `${reach}|${reach === 'around' ? '' : filterKey}|${point?.latitude ?? ''}|${point?.longitude ?? ''}`;
  // The view the person came Back to holds until they change the scope; then the map fits the list as always.
  const backBase = useRef(fitBase);
  // The scope without its filters, and whether the filters kept on this device had been read when the scope was last looked
  // at. Outside Around me the filters are part of the scope, and the kept ones arrive just after the page opens: that is not
  // the person changing the scope (it dropped the view come Back to in Close circle whenever a filter or a When was kept).
  const whoBase = `${reach}|${point?.latitude ?? ''}|${point?.longitude ?? ''}`;
  const backWho = useRef(whoBase);
  const filtersWereRead = useRef(false);
  // The person moved the map (a hand on it, a search, a fly) between this scope's start and its list's first answer: the
  // fit for that answer leaves the map where they put it (PulseMap). `scopeMoves`: their moves when the scope began.
  const scopeMoves = useRef(0);
  const [fitMoved, setFitMoved] = useState(false);
  useEffect(() => {
    const keptArrived = filtersRead && !filtersWereRead.current && whoBase === backWho.current;
    filtersWereRead.current = filtersRead;
    backWho.current = whoBase;
    if (fitBase === backBase.current) return;
    // Every change of scope is remembered (the last look: entering Explore left this at Around me, so coming back to Around
    // me looked like no change and the view kept before Explore was never given back).
    backBase.current = fitBase;
    scopeMoves.current = moved.current;
    setFitMoved(false);
    if (keptArrived) return;
    // Leaving Explore: the map goes back to where it was before it (changeReach); any other change of scope fits the list.
    if (leaveExplore.current) {
      setRestoreView(leaveExplore.current);
      leaveExplore.current = null;
    } else setRestoreView(null);
  }, [fitBase, whoBase, filtersRead]);
  const firstShown = reach === 'explore' ? !!explore.data : !!list.data && !list.isPlaceholderData;
  const [fitFor, setFitFor] = useState<string | null>(null);
  useEffect(() => {
    if (!firstShown || fitFor === fitBase) return;
    setFitMoved(moved.current !== scopeMoves.current);
    setFitFor(fitBase);
  }, [firstShown, fitBase, fitFor]);
  const fitKey = `${fitBase}|${fitFor === fitBase ? 'read' : ''}`;

  // The wider first look (2026-11-29). Only Around me's first view of this visit (never a view come Back to, Close circle or
  // The world): when the list's first page and the map's own answer for the view it settled on are both empty, the server is
  // asked once where the nearest things are (within 25 miles, else 100). The map flies there with a note; with nothing within
  // 100 miles it stays and a note says so. Any move of the person's before the answer drops it.
  const firstLook = useRef<'wait' | 'done'>(back?.view || back?.reach === 'close' ? 'done' : 'wait');
  const [lookNote, setLookNote] = useState<{ text: string; ms: number } | null>(null);
  // What the answer is asked for besides the place: Map or Atlas, the When and the filters. Changed before it comes, the
  // answer is for another view (it flew the map and put its note over My Atlas, or over a Tonight that has nothing there).
  const lookOf = useRef('');
  lookOf.current = `${view}|${filterKey}`;
  useEffect(() => {
    if (firstLook.current !== 'wait' || !account) return;
    if (reach !== 'around' || view !== 'pulse' || searched || moved.current > 0 || (firstShown && first?.needs_place)) {
      firstLook.current = 'done';
      return;
    }
    // (Nor while the map is on its way to where they are: what is listed is still of the part it left.)
    if (!firstShown || fitFor !== fitBase || (followsMap && (!listBox || toNewPlace.current !== null)) || !map.data || map.isPlaceholderData || map.isFetching) return;
    firstLook.current = 'done';
    const d = map.data;
    // Check only pins inside the visible open part of the map (never pins hidden behind the sheet or panel).
    const inOpen = (lat: number | null | undefined, lng: number | null | undefined) => {
      if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
      return !listBox || (lat >= listBox.south && lat <= listBox.north && lng >= listBox.west && lng <= listBox.east);
    };
    const hasVisiblePin =
      d.rings.some((r) => !r.no_location && inOpen(r.latitude, r.longitude)) ||
      d.marks.some((m) => inOpen(m.latitude, m.longitude)) ||
      (d.kept || []).some((k) => inOpen(k.latitude, k.longitude)) ||
      d.tickets.some((t) => inOpen(t.latitude, t.longitude));
    if (localCount || hasVisiblePin) return;
    const asked = moved.current;
    const askedOf = lookOf.current;
    void readNearest(point, time, mapFilters)
      .then((answer) => {
        if (moved.current !== asked || lookOf.current !== askedOf) return;
        if (answer.box) {
          const b = answer.box;
          if (answer.time && answer.time !== time) {
            setPersistTime(false);
            setTimeRaw(answer.time);
          }
          flights.current += 1;
          goingToNewPlace();
          setRestoreView({ center: { latitude: (b.south + b.north) / 2, longitude: (b.west + b.east) / 2 }, zoom: 12, open: true, glide: true, box: b });
          const away = nearestDistance(answer.miles ?? 0);
          const line =
            answer.time === 'week'
              ? `Quiet in the last 24h. Showing posts from this week, ${away}.`
              : answer.time === 'all'
                ? `Quiet right now. Showing earlier posts, ${away}.`
                : `Nothing nearby yet. Showing the closest posts, ${away}.`;
          setLookNote({ text: line, ms: 4000 });
        } else if (!mapFilters && (time === 'live' || time === 'all')) {
          // Nothing within 100 miles at all (All time, or Live that widened to All time): true to say. With filters on, or a
          // narrower When, the filters' own empty words stay and say it.
          setLookNote({ text: 'No posts here yet. Be the first.', ms: 3000 });
        }
      })
      // An older server (404) or a failed read: the map stays where it opened, as before.
      .catch(() => {});
  }, [account, reach, view, searched, first?.needs_place, firstShown, fitFor, fitBase, followsMap, listBox, map.data, map.isPlaceholderData, map.isFetching, localCount, point, time, mapFilters]);
  useEffect(() => {
    if (!lookNote) return undefined;
    const t = window.setTimeout(() => setLookNote(null), lookNote.ms);
    return () => window.clearTimeout(t);
  }, [lookNote]);
  const fallback = point ?? (home ? { latitude: home.lat, longitude: home.lng } : null);
  // The band's label over each listed item where the band changes, and how each fading Moment is drawn: two tiles to a row,
  // the odd one of a run with a row to itself (tileLooks.ts). A band's label ends a run.
  const bandLines = shown.map((item, at) => {
    if (reach !== 'around' || !item.band || item.band === (at > 0 ? shown[at - 1].band : null)) return null;
    // With no place the list is that one band, and the sheet's own line says it.
    if (at === 0 && first?.needs_place) return null;
    return bandLabels.get(item.band) || (item.band === 'no_place' ? 'Without a place' : null);
  });
  // Rows that stay while the new area is read on end as they did (`hasNextPage` is that area's).
  const moreBelow = !!hasNextPage && !staying;
  const looks = momentLooks(
    shown.length,
    (at) => {
      const item = shown[at];
      return item.type === 'moment' && !item.kept;
    },
    (at) => !!bandLines[at],
    moreBelow,
  );

  // Posts and Moments without a place (CONTRACT 11b; 2026-11-29): one row at the end of Around me, and in its empty state,
  // with how many the reader's people have; it opens them in place under "Without a place", read with `no_place=1` paging.
  // No row when there are none (or a server that doesn't count them); opened, it stays open for the visit.
  const noPlaceCount = first?.no_place_count ?? 0;
  const noPlaceRow =
    view === 'pulse' && reach === 'around' && !noPlace && noPlaceCount > 0 ? (
      <button type="button" className="rp-noplace-row" onClick={() => setNoPlace(true)}>
        <span>{`${noPlaceCount}${first?.no_place_count_more ? '+' : ''} from your people, without a place`}</span>
        <ChevronRight size={18} aria-hidden />
      </button>
    ) : null;

  const whenWord = time === 'live' ? 'Now' : MAP_TIME_WORDS[time];
  // The plans' tickets on the part of the map the list follows: the list holds posts and Moments, so its count and its
  // empty words name them, never "nothing here" beside a ticket on the map.
  const mapPart = openingData ? keptBox : following ? listBox : null;
  const plansHere =
    mapPart && map.data
      ? map.data.tickets.filter(
          (t) => t.latitude >= mapPart.south && t.latitude <= mapPart.north && t.longitude >= mapPart.west && t.longitude <= mapPart.east,
        ).length
      : 0;
  // The sheet's one line: how many are listed here, and when.
  // The put-away list window's tab shows the count (PHASE-6 N).
  // Their own new post leads the list even where the filters leave it out, and the server's count then doesn't hold it.
  const hereCount = Math.max(first?.count ?? 0, leads && shown[0]?.id === leads ? 1 : 0);
  const tabCount =
    following && typeof first?.count === 'number'
      ? `${hereCount + plansHere}${first.count_more ? '+' : ''}`
      : `${shown.length}${hasNextPage ? '+' : ''}`;
  const sheetLine =
    view === 'atlas'
      ? atlasPosts
        ? 'My Atlas · your posts'
        : 'My Atlas · your kept Moments'
      : reach === 'explore'
        ? 'Explore · from elsewhere'
        : !pages && (list.isPending || waiting)
          ? 'Loading…'
          : !pages && failed
            ? 'Pulse couldn’t load'
            : first?.needs_place
              ? bandLabels.get(ELSEWHERE_BAND) ?? 'No place yet'
              : (
                  // The count is dimmed while a read is out, so an old number never reads as new (PHASE-6 H).
                  <span className="rp-count" data-dim={(!openingData && (waiting || failed || staying)) || undefined}>
                    {(following || openingData) && typeof first?.count === 'number'
                      ? `${hereCount + plansHere ? `${hereCount + plansHere}${first.count_more ? '+' : ''}` : 'Nothing'} here · ${whenWord}`
                      : `${shown.length ? `${shown.length}${hasNextPage ? '+' : ''}` : 'Nothing'} here · ${whenWord}`}
                  </span>
                );
  const words = canFilter ? filterWords(filters, time) : '';
  const topInset = TOP_LINE_PX + (words ? PILL_PX : 0);
  const clearFilters = () => {
    setFilters(NO_FILTERS);
    setTime(DEFAULT_TIME);
  };

  // The place searched, as a pill with ✕: in the top line by the scope pill, and at the top of the list.
  const placeHere = view === 'pulse' && reach === 'around' ? searched : null;
  const placeTown = placeHere?.label.split(',')[0];
  const putPlaceAway = placeHere && (
    <button type="button" className="rp-place-x" aria-label={`Stop showing ${placeHere.label}`} onClick={() => clearSearched(true)}>
      <X size={13} aria-hidden />
    </button>
  );
  const placePill = (className: string) =>
    placeHere ? (
      <p className={className} role="status">
        <MapPin size={13} aria-hidden />
        <span>{placeTown}</span>
        {putPlaceAway}
      </p>
    ) : null;
  // At a phone's width the line has room for one pill: the place's, whose pin and name open the dial.
  const onePill = phoneTop && !!placeHere;

  // From the lens or an answer to another page: Back finds the map, the list and the answer as they were.
  const leaveFor = (href: string) => {
    saveBack();
    router.push(href);
  };
  // A business found by the lens or named in an answer: its page, or a listing's card on the business map.
  const openBusiness = (b: PulseSuggestBusiness | PulseCitation) => {
    const page = b.username || b.business_user_id;
    if (page) leaveFor(businessPagePath(page, 'search'));
    else if (b.listing_id) leaveFor(listingMapHref({ id: b.listing_id, lat: b.lat ?? null, lng: b.lng ?? null }));
  };
  // The lit pins while the map still shows the part that was asked about (AskTheMap): what the map lights and the lens counts.
  const litHere = useMemo(() => {
    const here = litFor(lit, box);
    return here && { ...here, pins: pinKeys(here.matches, map.data) };
  }, [lit, box, map.data]);
  const topLine = (
    <div className="rp-top" data-phone={phoneTop || undefined} onPointerDown={onTopDown} onClickCapture={onTopClick}>
      {phoneTop && (
        <button
          type="button"
          className="rp-lens"
          aria-label="Menu"
          title="Menu"
          onClick={(e) => openSideMenu(e.currentTarget)}
        >
          <Menu size={18} aria-hidden />
        </button>
      )}
      <div className="rp-scope-wrap" data-place={onePill || undefined}>
        <button
          type="button"
          className="rp-scope"
          aria-haspopup="dialog"
          aria-expanded={scopeOpen}
          onClick={() => {
            setLensOpen(false);
            setScopeOpen((o) => !o);
          }}
        >
          {onePill ? <MapPin size={13} aria-hidden /> : <span className="rp-scope-dot" data-reach={reach} aria-hidden />}
          <strong>{onePill ? placeTown : placeName}</strong>
          {!phoneTop && (
            <span className="rp-scope-reach">{reach === 'around' && miles < 25 ? `${REACH_NAMES.around} · ${miles} mi` : REACH_NAMES[reach]}</span>
          )}
          {!onePill && <ChevronDown size={phoneTop ? 12 : 14} aria-hidden />}
        </button>
        {onePill && putPlaceAway}
        {scopeOpen && (
          <ReachDial
            reach={reach}
            miles={miles}
            place={first?.place?.label ?? null}
            onReach={(r) => {
              changeReach(r);
              if (r !== 'close') setCircle(null);
            }}
            circle={circle?.id ?? null}
            onCircle={(c) => {
              changeReach('close');
              setCircle(c);
            }}
            onMiles={setMiles}
            onClose={closeDial}
            onLeave={() => saveBack()}
          />
        )}
      </div>
      {!onePill && placePill('rp-place-pill')}

      {/* At a phone's width the line also holds the menu, the bell and Messages: Map | Atlas draws as two small icons there so
          the place pill keeps the town's name readable (LEAD-7's look, 08:39). */}
      <div className="rp-switch" role="group" aria-label="Map or Atlas">
        <button
          type="button"
          aria-pressed={view === 'pulse'}
          aria-label={phoneTop ? 'Map' : undefined}
          title={phoneTop ? 'Map' : undefined}
          data-lit={view === 'pulse' || undefined}
          onClick={() => toView('pulse')}
        >
          {phoneTop ? <MapGlyph size={16} aria-hidden /> : 'Map'}
        </button>
        <button
          type="button"
          aria-pressed={view === 'atlas'}
          aria-label={phoneTop ? 'Atlas' : undefined}
          title={phoneTop ? 'Atlas' : undefined}
          data-lit={view === 'atlas' || undefined}
          onClick={() => toView('atlas')}
        >
          {phoneTop ? <BookOpen size={16} aria-hidden /> : 'Atlas'}
        </button>
      </div>

      {/* In The world too: there the lens finds places only (a place picked comes back to Around me). */}
      {view === 'pulse' && (
        <button
          type="button"
          className="rp-lens"
          aria-label="Search the map"
          title="Search the map"
          aria-expanded={lensOpen}
          data-on={lensOpen || !!lit || undefined}
          onClick={() => {
            setScopeOpen(false);
            setLensOpen((o) => !o);
          }}
        >
          <Search size={18} aria-hidden />
        </button>
      )}
      {view === 'pulse' && lensOpen && (
        // The lens is one field: the words typed ask the map ("Ask the map: …"); the pins that match light up.
        <div className="rp-lens-card">
          {/* One field for both jobs: the typed words ask the map, or search people and places in today's Discover (as the
              app's own search does); at a phone's width, where that search stepped aside, it is offered with no words too. */}
          <AskTheMap
            account={account}
            box={canFilter ? box : null}
            time={time}
            lit={lit}
            shown={litHere ? pins.filter((p) => litHere.pins.has(p.key)).length : 0}
            onLit={(next) => {
              setLit(next);
              if (next?.answer && rest === 'peek') setRest('half');
            }}
            onSearch={(words) => leaveFor(doorwayHref(words))}
            searchAlways={phoneTop}
            near={fallback ? { lat: fallback.latitude, lng: fallback.longitude } : null}
            onPlace={view === 'pulse' ? pickPlace : undefined}
            onFollow={account ? follow : undefined}
            onOpenPost={openPost}
            onOpenMoment={(id) => setViewing({ id, ids: [id] })}
            onOpenPlan={openPlan}
            onOpenBusiness={openBusiness}
            onOpenPerson={(person: PulseSuggestPerson) => leaveFor(buildUserProfilePath(person.username))}
            onCloseLens={() => setLensOpen(false)}
            placesOnly={!canFilter}
            scope={reach}
          />
        </div>
      )}
      {phoneTop && (
        <span className="rp-bell">
          <NotificationBell mode="all" />
        </span>
      )}
      {/* Order, book & shop (navigation simplification, lead's ruling on Q5): one doorway button beside 💬, drawn as a
          shopping bag so it is never taken for the map's own lens; the lens and the + stay as they are. Below 340 px it
          steps aside so the town's name stays readable (pulse.css); the lens's search and ☰ → Order, book & shop remain. */}
      {phoneTop && (
        <button
          type="button"
          className="rp-lens rp-shop"
          aria-label="Order, book & shop"
          title="Order, book & shop"
          data-testid="pulse-order-book-shop"
          onClick={() => router.push(doorwayHref())}
        >
          <ShoppingBag size={18} aria-hidden />
        </button>
      )}
      {phoneTop && (
        <button
          type="button"
          className="rp-lens rp-messages"
          aria-label={unreadMessages ? `Messages, ${unreadMessages} unread` : 'Messages'}
          title="Messages"
          onClick={() => router.push('/app/chat')}
        >
          <MessagesGlyph unread={unreadMessages > 0} className="w-[18px] h-[18px]" />
          {unreadMessages > 0 && (
            <span className="rp-rail-dot" aria-hidden>
              {unreadMessages > 99 ? '99+' : unreadMessages}
            </span>
          )}
        </button>
      )}
    </div>
  );

  // The viewer closes: a board's piece goes back to its board.
  const closeViewer = () => {
    setViewing(null);
    if (boardBack.current) setBoardOpen(boardBack.current);
    boardBack.current = null;
  };
  // In the window (PHASE-6 O) a run's end rests on its last Moment, paused (LEAD-10, 17:41, point 7): the viewer asks to close
  // when its timer or its video runs out, or on Next at the last one; the person's own close (its ✕, Escape, a swipe down)
  // still closes. Reason is passed explicitly by MomentViewer (never via deprecated window.event).
  const restOrClose = (reason?: 'auto' | 'next' | 'user') => {
    const runOut = reason === 'auto' || reason === 'next';
    if (!runOut) return closeViewer();
    document.querySelector<HTMLButtonElement>('.rp-postwin .mo-watch-by [aria-label="Pause Moment"]')?.click();
  };
  const closeKept = () => {
    setKeptCard(null);
    if (boardBack.current) setBoardOpen(boardBack.current);
    boardBack.current = null;
  };
  // In the window a step keeps the pause and the focus (round 21: a pager step un-paused the run and dropped the focus).
  // Today's viewer is drawn anew for each Moment, so what it showed is read before the step and given to the next one: its
  // own Pause button, and the control of the same name.
  const carry = useRef<{ paused: boolean; label: string | null; at: number } | null>(null);
  const carryStep = () => {
    if (!floating) return;
    const w = document.querySelector('.rp-postwin[data-kind="moment"]');
    if (!w) return;
    const a = document.activeElement;
    carry.current = {
      paused: !!w.querySelector('.mo-watch-by [aria-label="Play Moment"]'),
      label: a instanceof HTMLElement && w.contains(a) && !a.closest('.rp-postwin-col') ? a.getAttribute('aria-label') : null,
      at: Date.now(),
    };
  };
  useEffect(() => {
    if (!viewing || !carry.current) return undefined;
    let tries = 0;
    const timer = window.setInterval(() => {
      const c = carry.current;
      const w = document.querySelector('.rp-postwin[data-kind="moment"]');
      if (!c || !w || Date.now() - c.at > 4000) {
        carry.current = null;
        return window.clearInterval(timer);
      }
      // The next Moment's own controls are there once it has loaded.
      const pause = w.querySelector<HTMLButtonElement>('.mo-watch-by [aria-label="Pause Moment"]');
      const play = w.querySelector<HTMLButtonElement>('.mo-watch-by [aria-label="Play Moment"]');
      if (!pause && !play && ++tries < 30) return;
      if (c.paused && pause) pause.click();
      if (c.label) {
        const el = w.querySelector<HTMLElement>(`[aria-label="${CSS.escape(c.label)}"]`);
        (el && !(el as HTMLButtonElement).disabled ? el : w.querySelector<HTMLElement>('.mo-viewer-dock'))?.focus({ preventScroll: true });
      }
      carry.current = null;
      window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, [viewing?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- once per Moment shown
  // Whose a Moment is, from what this page already holds: the viewer's own read, the list, the map's rings, Explore.
  const authorOf = (id: string): string | null => {
    const read = client.getQueryData<{ moment?: { author?: { id?: string } } }>(['moments', 'watch', account, id]);
    if (read?.moment?.author?.id) return read.moment.author.id;
    const it = shown.find((x) => x.type === 'moment' && x.id === id);
    if (it?.type === 'moment') return it.moment.author?.id ?? null;
    for (const p of pins) {
      if (p.type === 'ring' && p.ring.moments.some((m) => m.id === id)) return p.ring.author?.id ?? null;
      // A kept or Explore Moment's pin, which a group's run can hold (openPin).
      if ((p.type === 'kept' || p.type === 'explore') && p.moment.id === id) return p.moment.author?.id ?? null;
    }
    return exploreMoments.find((m) => m.id === id)?.author?.id ?? null;
  };
  /** Another person's Moment (unknown counts as the same: a deck's steps and runs this page cannot place move on as before). */
  const otherPerson = (from: string, to: string) => {
    const a = authorOf(from),
      b = authorOf(to);
    return !!a && !!b && a !== b;
  };
  // A run whose Moments have all ended by the time they are read: the window closes and says so.
  const endedRun = () => {
    closeViewer();
    setToast('That Moment has ended.');
  };

  return (
    <div
      ref={board}
      className="rp-board"
      data-wide={wide || undefined}
      data-rest={wide ? undefined : rest}
      // PHASE-6 G: in the viewer opened from here, a mouse swipe across the picture is the viewer's swipe, not the browser
      // dragging the image away (the drag cancelled the swipe's pointer). Today's viewer file is untouched: its drag
      // events reach this board through React, a portal included.
      onDragStart={(e) => {
        // Also a picture in the list under the sheet's header: a long drag of the header is the sheet's (PHASE-6 G, e1).
        if ((e.target as HTMLElement).closest?.('.mo-watch-media, .rp-sheet img')) e.preventDefault();
      }}
    >

      {/* The map's layer comes last in the page (it is drawn behind everything by its z-index), so Tab reaches the top line,
          the rail and the list before the map's own stops (LEAD-8's look, 10:3x: 95 map stops came first). */}
      {topLine}
      {/* The wider first look's note, under the top line and clear of the rail; it fades by itself. */}
      {lookNote && (
        <p className="rp-first-look" role="status" aria-live="polite" style={{ top: topInset + 10, ['--rp-look-ms' as string]: `${lookNote.ms}ms` }}>
          {lookNote.text}
        </p>
      )}
      {words && (
        <p className="rp-filter-pill" role="status">
          <span>{words}</span>
          <button type="button" aria-label="Clear the filters" onClick={clearFilters}>
            <X size={14} aria-hidden />
          </button>
        </p>
      )}

      <PulseRail
        count={canFilter ? filterCount(filters, time) : 0}
        time={time}
        onTime={setTime}
        onFilters={canFilter ? () => setFiltersOpen((o) => (floating ? !o : true)) : undefined}
        showWhen={canFilter}
        listen={
          canFilter
            ? {
                on: listening,
                toggle: () => setListening((on) => !on),
                note: sounds.data?.sounds.length
                  ? 'Put on headphones and move across the map, or tap a ♪: you hear the sounds people kept here.'
                  : sounds.isFetching
                    ? 'Finding sounds…'
                    : 'No sounds kept here. Move the map.',
              }
            : undefined
        }
        onMyPlace={myPlace}
        locating={locating === 'busy'}
      />

      <PulseSheet
        rest={rest}
        onRest={setRest}
        listOpens
        onHand={onHand}
        hold={!sized}
        wide={wide}
        folded={folded}
        onFold={setFolded}
        float={floating}
        storeKey={account ?? undefined}
        onPlaced={placed}
        count={tabCount}
        aside={floating && filtersOpen}
        topInset={topInset}
        line={sheetLine}
        tools={
          view === 'pulse' && reach !== 'explore' && trouble ? (
            <button type="button" className="rp-retry" onClick={() => void list.refetch()}>
              <span>Couldn’t refresh · Try again</span>
            </button>
          ) : undefined
        }
        create={
          !creating && (
            <button type="button" className="rp-create" aria-label="Create" aria-haspopup="dialog" title="Create" onClick={create}>
              <Plus size={22} strokeWidth={2.6} aria-hidden />
            </button>
          )
        }
        scrollerRef={scroller}
        busy={list.isFetching}
      >
          {/* "Back to where I am" (2026-12-04): the full list kept a part of the map away from the person's own place. It
              stays at the top of the list as the rows scroll under it. */}
          {view === 'pulse' && reach === 'around' && !mapOpen && following && !searched && ownOutside && (
            <div className="rp-near-me rp-own-place">
              <button type="button" className="rp-button" data-testid="reinvented-own-place" onClick={() => clearSearched(true)}>
                <LocateFixed size={16} aria-hidden />
                Back to where I am
              </button>
            </div>
          )}
          {view === 'atlas' && account ? (
            <AtlasView
              account={account}
              constellations={
                <Constellations
                  account={account}
                  place={fallback}
                  onRetake={setRetakeOpen}
                  onSky={setSkyOpen}
                  // A kept Moment that has ended opens as its kept card, as its pin does: the viewer's own read of it
                  // answers "ended". Asked first, as a pinboard's piece is; anything else goes to the viewer as before.
                  onMoment={(id) => void pieceNow(id).then((k) => (endedPiece(k) ? setKeptCard(k.moment) : setViewing({ id, ids: [id] })))}
                  onPost={openPost}
                  onPlace={flyTo}
                />
              }
              onOpen={setAtlasItem}
              // Someone's kept Moment that has ended: its kept card, never the viewer's "Moment ended" (as its pin opens).
              onFound={(m) => {
                if (m.author?.id === account) setAtlasItem(m);
                else if (m.state === 'live' && Date.parse(m.expires_at) > Date.now()) setViewing({ id: m.id, ids: [m.id] });
                else setKeptCard(m);
              }}
              onPlace={flyTo}
              onPost={openPost}
              onShelf={setAtlasPosts}
              onRetake={setRetakeOpen}
            />
          ) : reach === 'explore' ? (
            // Only with nothing of Explore to show: a failed next page keeps the pages already read (said in the toast).
            explore.isError && !isSwitchedOff(explore.error) && !explore.data ? (
              <div className="rp-empty">
                <p>Explore couldn’t load.</p>
                <button type="button" className="rp-button" onClick={() => void explore.refetch()}>
                  Try again
                </button>
              </div>
            ) : (
              <ExploreView
                followed={explored.followed}
                places={account ? <FollowedPlaces account={account} near={home ? { lat: home.lat, lng: home.lng } : null} /> : null}
                followOf={followOf}
                picked={explored.picked}
                items={explored.items}
                pause={explored.pause}
                loading={explore.isPending || explore.isFetchingNextPage}
                more={!!explore.hasNextPage}
                now={now}
                onMore={() => void explore.fetchNextPage()}
                onOpen={openExplored}
                onPlace={flyTo}
                renderPost={(post) => (
                  <PostRow post={post} point={itemPoint({ type: 'post', id: post.id, band: null, post })} onPlace={flyTo} card={{ ...card, ...handsOf(post), isLiking: busyIds.has(post.id), isReposting: repostingIds.has(post.id) }} />
                )}
              />
            )
          ) : !pages && ((!account && me.isError) || list.isPaused) ? (
            // The account's own read failed (the list is never asked without it), or the device is offline as Pulse
            // opens: said, with a way to ask again. Both used to be loading tiles with no end.
            <div className="rp-empty">
              <p>Pulse couldn’t load.</p>
              <button type="button" className="rp-button" onClick={() => void (account ? list.refetch() : me.refetch())}>
                Try again
              </button>
            </div>
          ) : !pages && (list.isPending || waiting) ? (
            <div className="rp-skeleton rp-skeleton-tiles" role="status" aria-label="Loading Pulse">
              <span />
              <span />
              <span />
              <span />
            </div>
          ) : !pages && failed ? (
            <div className="rp-empty">
              <p>Pulse couldn’t load.</p>
              <button type="button" className="rp-button" onClick={() => void list.refetch()}>
                Try again
              </button>
            </div>
          ) : first?.needs_place && items.length === 0 ? (
            <div className="rp-empty">
              <p>Pulse shows what’s around a place. Share where you are, or add your home on Place.</p>
              <div className="rp-empty-actions">
                <button type="button" className="rp-button" onClick={() => locate()} disabled={locating === 'busy'}>
                  <LocateFixed size={16} aria-hidden />
                  {locating === 'busy' ? 'Finding you…' : 'Use my location'}
                </button>
                <button type="button" className="rp-button rp-button-quiet" onClick={() => router.push('/app/place')}>
                  Go to Place
                </button>
              </div>
              {locating === 'refused' && <p className="rp-muted">Your browser didn’t share your location. You can allow it in its settings.</p>}
            </div>
          ) : (
            <>
              {/* Grounded Ask-the-map answer card at the top of the sheet when active. */}
              {litHere?.answer && (
                <PulseAnswerCard
                  query={litHere.q}
                  answer={litHere.answer}
                  fallbackTime={litHere.fallbackTime}
                  fallbackCount={litHere.fallbackCount}
                  onCitation={(c: PulseCitation) => {
                    if (c.kind === 'post') openPost(c.id);
                    else if (c.kind === 'moment') setViewing({ id: c.id, ids: [c.id] });
                    else if (c.kind === 'plan') openPlan(c.id);
                    else openBusiness(c);
                  }}
                  onAllTime={async () => {
                    if (!box) return false;
                    allTimeAbortRef.current?.abort();
                    const controller = new AbortController();
                    allTimeAbortRef.current = controller;
                    const requestedQuery = litHere.q;
                    const requestedBox = box;
                    const next = await askMap(requestedQuery, requestedBox, 'all', controller.signal).catch(() => null);
                    if (allTimeAbortRef.current === controller) allTimeAbortRef.current = null;
                    if (!next || controller.signal.aborted) return false;
                    if (litNow.current?.q !== requestedQuery) return false;
                    // Set to All time meanwhile: nothing changes any more to bring it in.
                    if (timeNow.current === 'all') setLit(next);
                    else {
                      allTimeLit.current = next;
                      setTime('all');
                    }
                    return true;
                  }}
                  onClear={() => setLit(null)}
                />
              )}
              {account && (
                <UnsentMoments
                  account={account}
                  making={creating}
                  onContinue={() => {
                    setStudioStart(null);
                    studioMaking.current = null;
                    setCreating(true);
                  }}
                />
              )}
              {/* Homes talk to homes (CONTRACT 9f): the circles' windows, at the top of Close circle. */}
              {reach === 'close' && account && <Windows account={account} />}
              {/* Echoes (CONTRACT 9e): nothing is pushed; in the evening, by the reader's own clock, they show here too. */}
              {reach === 'around' && account && !!first && !filters.kinds.length && new Date(now).getHours() >= 18 && (
                <Echoes account={account} onOpen={(id) => setViewing({ id, ids: [id] })} />
              )}
              {reach === 'around' && account && shows('live') && (
                <TownFilm account={account} place={fallback} ready={!!first} now={now} onPlay={(ids, start) => setViewing({ id: start, ids })} />
              )}
              {strip.data && shows('live') && (
                <AliveStrip
                  strip={strip.data}
                  bandLabel={(b) => (b ? bandLabels.get(b) || null : null)}
                  now={now}
                  onMoments={(ids, start) => setViewing({ id: start, ids })}
                  onPlan={(t) => openPlan(t.id)}
                />
              )}
              {reach === 'around' && account && shows('ask') && (
                <EyesOnNear account={account} point={point ?? allowed.here} ownRead={false} offer={chip === 'ask'} now={now} onAnswer={setAnswering} />
              )}
              {reach === 'around' && account && shows('spots') && (
                <RelicsNear account={account} point={point ?? allowed.here} ownRead={false} offer={chip === 'spots'} />
              )}
              {/* "See what's near me" (2026-11-30): no home and no place shared yet; the browser is asked on a click. */}
              {reach === 'around' && homesRead && !point && !home && !searched && (
                <div className="rp-near-me">
                  <button
                    type="button"
                    className="rp-button"
                    data-testid="reinvented-near-me"
                    disabled={locating === 'busy'}
                    onClick={() =>
                      locate((p) => {
                        moved.current += 1;
                        holdPlace(p);
                      })
                    }
                  >
                    <LocateFixed size={16} aria-hidden />
                    {locating === 'busy' ? 'Finding where you are…' : 'See what’s near me'}
                  </button>
                  {locating === 'refused' && <p className="rp-muted">Your browser didn’t share your location. You can allow it in its settings.</p>}
                </div>
              )}
              {placePill('rp-place-pill rp-place-row')}
              {localCount === 0 && !(first?.needs_place && items.length > 0) && (
                <div className="rp-empty">
                  <p>
                    {following && plansHere > 0
                      ? `No posts or Moments here right now. ${plansHere === 1 ? 'The plan on the map opens from its ticket.' : `The ${plansHere} plans on the map open from their tickets.`}`
                      : filtered
                      ? `Nothing matches these filters ${following ? 'on this part of the map' : reach === 'close' ? 'under Connections' : 'around you'} right now.`
                      : following
                        ? 'Nothing on this part of the map right now. Move the map, or search for a place.'
                        : reach === 'close'
                        ? 'Nothing from your connections right now. Their Moments and posts show here as they share them.'
                        : 'Nothing around you right now. Post the first Moment, or ask something.'}
                  </p>
                  {(filtered || reach === 'around') && (
                    <div className="rp-empty-actions">
                      {reach === 'around' && following && (
                        <button
                          type="button"
                          className="rp-button"
                          onClick={() => {
                            const current = mapView.current?.();
                            if (!current) return;
                            moved.current += 1;
                            // Under an open list the map zoomed out unseen, and the list stayed as it was.
                            setRest((r) => (r === 'full' ? 'half' : r));
                            setRestoreView({ ...current, zoom: Math.max(2, current.zoom - 1.5), glide: true });
                          }}
                        >
                          Zoom out
                        </button>
                      )}
                      {reach === 'around' && (time === 'live' || time === 'today' || time === 'week') && (
                        <button
                          type="button"
                          className={following ? 'rp-button rp-button-quiet' : 'rp-button'}
                          onClick={() => setTime(time === 'week' ? 'all' : 'week')}
                        >
                          {time === 'week' ? 'All time' : 'This week'}
                        </button>
                      )}
                      {filtered ? (
                        <>
                          <button
                            type="button"
                            className="rp-button rp-button-quiet"
                            onClick={() => {
                              setFilters(NO_FILTERS);
                              setTime(DEFAULT_TIME);
                            }}
                          >
                            Clear filters
                          </button>
                          {(reach === 'close' || (!following && reach === 'around' && miles < 25)) && (
                            <button
                              type="button"
                              className="rp-button rp-button-quiet"
                              onClick={() => (reach === 'close' ? (changeReach('around'), setCircle(null)) : setMiles(25))}
                            >
                              Look wider
                            </button>
                          )}
                        </>
                      ) : (
                        reach === 'around' && (
                          <button type="button" className="rp-button rp-button-quiet" onClick={create}>
                            Post here
                          </button>
                        )
                      )}
                    </div>
                  )}
                  {localCount === 0 && noPlaceRow}
                </div>
              )}
              <ol className="rp-items" data-stale={stale || undefined}>
                {shown.map((item, at) => {
                  const line = bandLines[at];
                  const look = looks[at];
                  return (
                    <Fragment key={`${item.type}:${item.id}`}>
                      {line && (
                        <li className="rp-band-row">
                          <p className="rp-band" role="separator">
                            {line}
                          </p>
                        </li>
                      )}
                      <li
                        className={look && look !== 'lead' ? 'rp-tile' : undefined}
                        data-row={rowKey(item)}
                        data-selected={selectedRow === rowKey(item) || undefined}
                        data-mine={mineLit === rowKey(item) || undefined}
                        onClickCapture={(e) => onRowTap(e, item)}
                      >
                        {item.type === 'moment' && item.kept ? (
                          // A Moment its author kept ("Keep this?", CONTRACT 6d): a post that stays, so the bordered look.
                          <div className="rp-post rp-kept">
                            <div className="rp-post-status">
                              <span className="rp-status" data-tone="kept">
                                Kept · stays
                              </span>
                            </div>
                            <MomentRow
                              moment={item.moment}
                              look="lead"
                              now={now}
                              onOpen={openMoment}
                              onPlace={flyTo}
                              from={point}
                              kept
                              steps={deckOf(item.moment)?.count}
                              tag={
                                retakeOf(item.moment)
                                ? `Retake · ${retakeOf(item.moment)!.frames} ${retakeOf(item.moment)!.frames === 1 ? 'frame' : 'frames'}`
                                : convergenceOf(item.moment)
                                  ? convergenceTitle(convergenceOf(item.moment)!)
                                  : pinboardOf(item.moment)
                                    ? `Pinboard · ${pinboardOf(item.moment)!.pieces} ${pinboardOf(item.moment)!.pieces === 1 ? 'piece' : 'pieces'}`
                                    : undefined
                              }
                            />
                          </div>
                        ) : item.type === 'moment' ? (
                          <MomentRow
                            moment={item.moment}
                            look={look === 'lead' ? 'lead' : 'tile'}
                            now={now}
                            onOpen={openMoment}
                            onPlace={flyTo}
                            from={point}
                            steps={deckOf(item.moment)?.count}
                            stackCount={burstIds.get(item.id)?.length}
                            tag={
                              retakeOf(item.moment)
                              ? `Retake · ${retakeOf(item.moment)!.frames} ${retakeOf(item.moment)!.frames === 1 ? 'frame' : 'frames'}`
                              : convergenceOf(item.moment)
                                ? convergenceTitle(convergenceOf(item.moment)!)
                                : pinboardOf(item.moment)
                                  ? `Pinboard · ${pinboardOf(item.moment)!.pieces} ${pinboardOf(item.moment)!.pieces === 1 ? 'piece' : 'pieces'}`
                                  : undefined
                            }
                          />
                        ) : (
                          <PostRow
                            post={item.post}
                            point={itemPoint(item)}
                            onPlace={flyTo}
                            card={{ ...card, ...handsOf(item.post), isLiking: busyIds.has(item.post.id), isReposting: repostingIds.has(item.post.id) }}
                            onAnswer={setAnswering}
                          />
                        )}
                      </li>
                      {/* The odd one at the end while more is coming: a placeholder holds its partner's place. */}
                      {look === 'waiting' && <li className="rp-tile rp-tile-wait" aria-hidden />}
                    </Fragment>
                  );
                })}
              </ol>
              <div ref={setSentinel} className="rp-sentinel" />
              {isFetchingNextPage && !staying && <p className="rp-muted rp-center">Loading more…</p>}
              {/* After the last placed item: the reader's people's posts and Moments without a place, opened in place. */}
              {(localCount > 0 || (first?.needs_place && items.length > 0)) && !moreBelow && noPlaceRow}
              {/* The end of the list, the reach's ("… Keep exploring?", CONTRACT 6a) or the map's ("That's everything on the map
                  here."), offers the way to Explore (round 7, g7). Hidden when the list is empty so it never repeats the empty state. */}
              {items.length > 0 && !moreBelow && last?.end && (
                <p className="rp-end">
                  {last.end.replace(/\s*Keep exploring\?$/, '')}{' '}
                  <button
                    type="button"
                    className="rp-end-more"
                    onClick={() => {
                      changeReach('explore');
                      setCircle(null);
                    }}
                  >
                    Keep exploring?
                  </button>
                </p>
              )}
            </>
          )}
      </PulseSheet>

      {wide && !creating && (
        <button type="button" className="rp-create" aria-label="Create" aria-haspopup="dialog" title="Create" onClick={create}>
          <Plus size={22} strokeWidth={2.6} aria-hidden />
        </button>
      )}
      <div className="rp-map-layer" aria-hidden={(!wide && rest === 'full') || undefined}>
        {/* A fault in the map (a pin drawn from an odd answer, its script failing to load) leaves the list, not the app's error page. */}
        <ErrorBoundary fallback={<div className="rp-map" />}>
        <PulseMap
          pins={pins}
          listItems={reach === 'explore' ? exploreListItems : first?.items ?? []}
          fitKey={fitKey}
          answered={fitFor === fitBase || (reach === 'explore' ? explore.isError : failed)}
          hold={placing}
          movedBefore={fitFor === fitBase && fitMoved}
          fallback={fallback}
          layoutKey={`${wide}|${floating}|${wide ? folded : rest}|${topInset}`}
          coverKey={floating ? String(coverKey) : undefined}
          flyTo={fly}
          selected={selected}
          spotlight={spotlight}
          checkingPin={checkingAt}
          onBox={onBox}
          onPick={onPick}
          onMoving={onMoving}
          restore={restoreView}
          view={mapView}
          onTouched={onTouched}
          float={view === 'pulse' && reach !== 'explore' && !!map.data?.heights_on && !!map.data?.float_on}
          lit={view === 'pulse' && reach !== 'explore' ? litHere : null}
          sounds={listening && view === 'pulse' && reach !== 'explore' ? sounds.data?.sounds ?? null : null}
          beams={view === 'pulse' && reach !== 'explore' && beamTime ? beams.data?.beams : undefined}
        />
        </ErrorBoundary>
      </div>
      {skyOpen && <ConvergenceView id={skyOpen} onClose={() => setSkyOpen(null)} />}
      {boardOpen && (
        <CardFrame floating={floating} topInset={topInset} label="Pinboard" onClose={() => setBoardOpen(null)}>
        <PinboardView
          id={boardOpen}
          framed={floating}
          onClose={() => setBoardOpen(null)}
          onAdd={(start) => {
            setBoardOpen(null);
            setAddingPiece(start);
          }}
          onPiece={(piece, pieces) => {
            // An ended piece opens as kept (KeptCard), never the live viewer's "Moment ended" (LEAD-9, 13:45).
            const board = boardOpen;
            // The other pieces are read meanwhile, so the viewer's row drops the ended ones and its steps never wait.
            const rest = readPieces(pieces);
            void pieceNow(piece).then((k) => {
              if (boardShown.current !== board) return;
              boardBack.current = board;
              setBoardOpen(null);
              if (endedPiece(k)) return setKeptCard(k.moment);
              setViewing({ id: piece, ids: pieces.filter((x) => x === piece || !knownEnded(x)) });
              void rest.then(() =>
                setViewing((v) => (v && v.ids.every((x) => pieces.includes(x)) ? { ...v, ids: v.ids.filter((x) => x === v.id || !knownEnded(x)) } : v)),
              );
            });
          }}
        />
        </CardFrame>
      )}
      {addingPiece && account && (
        <Studio
          account={account}
          pinboardOf={addingPiece}
          onClose={() => setAddingPiece(null)}
          onDone={(msg, posted) => {
            setAddingPiece(null);
            onMomentPosted(msg, posted);
          }}
        />
      )}
      {retakeOpen && (
        <RetakeView
          id={retakeOpen}
          onClose={() => setRetakeOpen(null)}
          onAdd={(start) => {
            setRetakeOpen(null);
            setAddingFrame(start);
          }}
        />
      )}
      {answering && account && (
        <Studio
          account={account}
          eyesOnFor={answering}
          onClose={() => setAnswering(null)}
          onDone={(msg, posted) => {
            setAnswering(null);
            onMomentPosted(msg, posted);
          }}
        />
      )}
      {addingFrame && account && (
        <Studio
          account={account}
          retakeOf={addingFrame}
          onClose={() => setAddingFrame(null)}
          onDone={(msg, posted) => {
            setAddingFrame(null);
            onMomentPosted(msg, posted);
          }}
        />
      )}
      {filtersOpen && (
        <FilterSheet
          filters={filters}
          time={time}
          since={since}
          onFilters={setFilters}
          onTime={setTime}
          onClose={closeFilters}
          onLeftOut={() => {
            closeFilters();
            setLeftOutOpen(true);
          }}
          used={kindsUsed}
          onKindOn={countKind}
          floating={floating}
        />
      )}
      {leftOutOpen && (
        <LeftOutPanel onClose={() => setLeftOutOpen(false)} onChanged={() => void client.invalidateQueries({ queryKey: ['reinvented'] })} />
      )}
      <CreateChooser open={choosing} onClose={closeChooser} onChoose={chooseCreate} />
      {creating && account && (
        <Composer
          account={account}
          onHandBack={(words) => {
            if (studioMaking.current) studioMaking.current.over = true;
            return handBack(words);
          }}
          startWith={studioStart}
          making={studioMaking.current}
          onPost={(draft, several) => {
            const making = switchMaking(studioMaking.current, 'post', several ? 'several' : 'switch');
            setCreating(false);
            setStudioStart(null);
            openFeedComposer({ draft, momentSwitch: true, making });
          }}
          onClose={() => {
            setCreating(false);
            setStudioStart(null);
            // "Close without posting" gives the focus back to the "+" (the last walk: it went to the page).
            setTimeout(() => board.current?.querySelector<HTMLElement>('.rp-create')?.focus({ preventScroll: true }), 0);
          }}
          onDone={(msg, posted) => {
            // A Business Moment is made in its own composer, which counts nothing itself.
            countSent(studioMaking.current);
            setCreating(false);
            setStudioStart(null);
            onMomentPosted(msg, posted, true);
          }}
        />
      )}

      {editingPost && (
        <EditPostDialog
          post={editingPost}
          user={me.data ?? null}
          onClose={() => setEditingPost(null)}
          onSaved={(id, changes) => {
            patchPost(id, () => changes);
            setEditingPost(null);
            setToast('Post updated.');
          }}
          onGone={(id) => {
            postGone(id);
            setEditingPost(null);
            setToast('This post was deleted, so it can’t be edited.');
          }}
        />
      )}
      {reportPostId && (
        <ReportModal
          open
          onClose={() => setReportPostId(null)}
          onSubmit={async (reason, details) => {
            try {
              await api.posts.reportPost(reportPostId, { reason: reason as Parameters<typeof api.posts.reportPost>[1]['reason'], details });
              setToast('Post reported. We’ll review it.');
            } catch (error) {
              setToast('Couldn’t report the post. Try again.');
              throw error;
            }
          }}
          entityType="post"
        />
      )}

      {toast && (
        <div className="rp-toast" role="status">
          {toast}
          {hiddenId && toast === 'Post hidden.' && (
            <button
              type="button"
              className="ml-3 font-bold underline"
              onClick={() => {
                const id = hiddenId;
                setHiddenId(null);
                api.posts
                  .unhidePost(id)
                  .then(() => {
                    setToast('It’s back.');
                    void client.invalidateQueries({ queryKey: ['reinvented'] });
                  })
                  .catch(() => setToast('Couldn’t bring it back. Try again.'));
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}

      {spotPins && (
        <CardFrame floating={floating} topInset={topInset} label={`${spotPins.length} at this spot`} onClose={() => setSpotPins(null)}>
          <SpotStack
            pins={spotPins}
            now={now}
            framed={floating}
            momentRunCount={new Set(spotPins.flatMap((p) => runOf(p)?.ids ?? [])).size}
            onWatchMoments={() => {
              const ids = [...new Set(spotPins.flatMap((p) => runOf(p)?.ids ?? []))];
              const firstRun = spotPins.map(runOf).find(Boolean);
              setSpotPins(null);
              if (firstRun && ids.length) setViewing({ id: firstRun.start, ids });
            }}
            onSelect={(picked) => {
              setSpotPins(null);
              openPin(picked);
            }}
            onClose={() => setSpotPins(null)}
          />
        </CardFrame>
      )}
      {keptCard && (
        <CardFrame floating={floating} topInset={topInset} label={`${keptCard.author?.name || 'Someone'}’s kept Moment`} onClose={closeKept}>
          <KeptCard
            moment={keptCard}
            now={now}
            framed={floating}
            onClose={closeKept}
            onPlace={(p) => {
              setBoardOpen(null);
              flyTo(p);
            }}
          />
        </CardFrame>
      )}
      {atlasItem && account && (
        <AtlasItem
          moment={atlasItem}
          account={account}
          onClose={() => setAtlasItem(null)}
          onDeleted={(id) => {
            setAtlasItem(null);
            dropFromAtlas(client, id);
            dropItem(id);
            setToast('Deleted for good.');
          }}
        />
      )}
      {postWin &&
        floating &&
        (() => {
          const listed = listedOf(postWin) ?? null;
          // Its picture as the list holds it now, else as it was when the window opened.
          const picture = winPicture?.id === postWin && winPicture.post ? listed ?? winPicture.post : null;
          const pane = (bare: boolean) => (
            <PostPane
              key={postWin}
              id={postWin}
              listed={listed}
              shared={paneRead}
              card={{ ...card, isLiking: busyIds.has(postWin), isReposting: repostingIds.has(postWin) }}
              account={account}
              onPlace={flyTo}
              showToast={setToast}
              bare={bare}
              patchListed={patchPost}
              // Gone or no longer readable: its row, its mark and its picture go, and the window says so.
              onGone={(gone) => {
                dropItem(gone);
                setWinPicture((w) => (w?.id === gone && w.post ? { id: gone, post: null } : w));
              }}
            />
          );
          // A picture or video post: its picture at 9:16 with today's card and thread in the column beside it (PHASE-6 8 O).
          return picture ? (
            <PostWindow key="picture" kind="picture" label="Post" topInset={topInset} onClose={() => setPostWin(null)} column={pane(true)}>
              <PostPicture post={picture} />
            </PostWindow>
          ) : (
            <PostWindow key="post" kind="post" label="Post" topInset={topInset} onClose={() => setPostWin(null)}>
              {pane(false)}
            </PostWindow>
          );
        })()}
      {viewing && account && (
        <DeckNav.Provider value={selectStep}>
          <ViewerFrame
            floating={floating}
            topInset={topInset}
            onClose={closeViewer}
            column={
              <MomentColumn
                id={viewing.id}
                account={account}
                onPlace={flyTo}
                onMore={() => document.querySelector<HTMLButtonElement>('.rp-postwin .mo-watch-by [aria-label="More options"]')?.click()}
              />
            }
          >
          {floating && (
            <SkipEnded
              account={account}
              viewing={viewing}
              onTo={(v) => {
                carryStep();
                setViewing(v);
              }}
              onNone={endedRun}
              keptOf={keptInList}
              onKept={(m) => {
                setViewing(null);
                setKeptCard(m);
              }}
            />
          )}
          <MomentViewer
            key={viewing.id}
            id={viewing.id}
            account={account}
            ids={viewing.ids}
            wide={floating}
            onClose={floating ? restOrClose : closeViewer}
            onSelect={(to, reason) => {
              // In the window the run's own timer (or a video's end) never moves on to another person: it rests on the opened
              // person's last Moment; the next person comes only by the reader (the arrows, a swipe, a tap, a row). LEAD-11
              // 22:55, the three apps. The phone's full-screen viewer keeps today's behaviour.
              if (floating && reason === 'auto' && otherPerson(viewing.id, to)) {
                document.querySelector<HTMLButtonElement>('.rp-postwin .mo-watch-by [aria-label="Pause Moment"]')?.click();
                return;
              }
              carryStep();
              if (!boardBack.current) return setViewing((v) => (v ? { ...v, id: to } : v));
              // From a pinboard: step over pieces that have ended (they open as kept from the board), and drop them here.
              const from = viewing.id;
              const ids = viewing.ids;
              const dir = ids.indexOf(to) < ids.indexOf(from) ? -1 : 1;
              const { id, ended } = nextShown(ids, ids.indexOf(to), dir);
              if (id) setViewing({ id, ids: ids.filter((x) => !ended.has(x)) });
              else if (dir > 0) {
                setViewing(null);
                if (boardBack.current) setBoardOpen(boardBack.current);
                boardBack.current = null;
              } else setViewing({ id: from, ids: ids.filter((x) => !ended.has(x)) });
            }}
            onSeen={markSeen}
            onWatchedPlace={() => undefined}
            onRemove={(id, author) => {
              setViewing(null);
              dropItem(id);
              // Muted or blocked (not a delete): the rest of that person's goes too.
              if (author) dropAuthor(author);
              if (boardBack.current) setBoardOpen(boardBack.current);
              boardBack.current = null;
            }}
            onPlace={(p) => {
              setViewing(null);
              boardBack.current = null;
              flyTo(p);
            }}
            studio={studioViewer}
          />
          </ViewerFrame>
        </DeckNav.Provider>
      )}
    </div>
  );
}

/** From 1,024 px a Moment opens in a window on the map with its column (PHASE-6 O); narrower, today's full-screen viewer as before. */
function ViewerFrame({
  floating,
  topInset,
  onClose,
  column,
  children,
}: {
  floating: boolean;
  topInset: number;
  onClose(): void;
  column: ReactNode;
  children: ReactNode;
}) {
  return floating ? (
    <PostWindow label="Moment" topInset={topInset} onClose={onClose} column={column}>
      {children}
    </PostWindow>
  ) : (
    <>{children}</>
  );
}

/** A board or a kept card: in the same floating frame as a post from 1,024 px (PHASE-6 O); narrower, as before. */
function CardFrame({
  floating,
  topInset,
  label,
  onClose,
  children,
}: {
  floating: boolean;
  topInset: number;
  label: string;
  onClose(): void;
  children: ReactNode;
}) {
  return floating ? (
    <PostWindow kind="post" label={label} topInset={topInset} onClose={onClose}>
      {children}
    </PostWindow>
  ) : (
    <>{children}</>
  );
}

/**
 * In the window, a run never shows "Moment ended / Try again" (LEAD-10, 17:41, point 7): a Moment of the run that has ended
 * (or is gone) by the time it is read is stepped over, to the next one or back to the one before; with none left the window
 * closes. It watches today's viewer's own read (the same key; no request of its own).
 */
function SkipEnded({
  account,
  viewing,
  onTo,
  onNone,
  keptOf,
  onKept,
}: {
  account: string;
  viewing: { id: string; ids: string[] };
  onTo(v: { id: string; ids: string[] }): void;
  onNone(): void;
  /** A kept Moment the list holds: once ended it opens as its kept card instead of being stepped over (round 20 k2). */
  keptOf(id: string): ListMoment | null;
  onKept(m: ListMoment): void;
}) {
  const read = useQuery({
    queryKey: ['moments', 'watch', account, viewing.id],
    queryFn: ({ signal }) => api.moments.read(viewing.id, signal),
    enabled: false,
    gcTime: 0,
  });
  const status = (read.error as { statusCode?: number } | null)?.statusCode;
  const m = read.isError ? undefined : read.data?.moment;
  const gone = status === 410 || status === 404 || (!!m && (m.state === 'ended' || Date.parse(m.expires_at) <= Date.now()));
  const latest = useRef({ viewing, onTo, onNone, keptOf, onKept });
  latest.current = { viewing, onTo, onNone, keptOf, onKept };
  useEffect(() => {
    if (!gone) return;
    const { viewing: v, onTo: to, onNone: none, keptOf: kept, onKept: toKept } = latest.current;
    const k = kept(v.id);
    if (k) return toKept(k);
    const i = v.ids.indexOf(v.id);
    const ids = v.ids.filter((x) => x !== v.id);
    const next = i >= 0 ? (v.ids[i + 1] ?? v.ids[i - 1]) : undefined;
    if (next) to({ id: next, ids });
    else none();
  }, [gone, viewing.id]);
  return null;
}
