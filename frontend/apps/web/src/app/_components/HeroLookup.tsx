'use client';

// ============================================================
// Area 2 · Six ways to start over the Retina Earth (Pantopus Homepage Blueprint v1, Ch. 02 & 03).
//
// One active task with one primary action at a time (no competing search boxes):
//   1. Check a home    Controlled AddressAutocomplete + live /api/public/place & /api/public/home-record + HeroMap3D → /start
//   2. Explore nearby  Supported town/ZIP resolution (/pickup-place) + live pickup items (/to-pick-up), published directory
//                      (/public/businesses/directory when enabled) & verified news hubs; real Today / This weekend / This week
//                      re-queries; explicit-tap location resolution; sessionStorage coarse-area continuity
//   3. Find help       Published service businesses (when business_directory is on) kept separate from explicit
//                      "Business name or license number" / "Check record" registry lookup; Post a task separate from Find work
//   4. Buy & sell      Shop local stores uses the real /pickup flow (POST /pickup/find + live /to-pick-up exact-item links,
//                      never /businesses?q=... or "Claim free"); Personal Marketplace & Sell something stay visually distinct
//   5. Make plans      Title + occasion chips → /plans?title=&occasion= (PublicPlanBuilder)
//   6. Send a card     Direct occasion links + live cardStamps → /cards (only while /cards is enabled; no discarded input)
//
// Plus an on-demand "Describe what you need" intent prompt that opens in place of the door input (still one input at a time),
// invalidates stale suggestions on every edit, prioritizes action before date modifiers, and never auto-executes.
// ============================================================

import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import AddressAutocomplete from '@/components/place/AddressAutocomplete';
import { lookupLimitMessage } from '@/components/place/lookupLimit';
import { MAP_PUBLIC_TOKEN } from '@/components/map/constants';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { searchFailedText } from '@/lib/searchText';
import type { DirectoryBusiness } from '@/lib/site/directory';
import type { HomePageData } from '@/lib/site/homePageData';
import type { OccasionPillId, SeasonalSpotlight } from './seasonalSpotlight';
import ScaleGlyph from './ScaleGlyph';
import { heroFacts, scaleWord } from './heroFacts';
import { focusGlobe, resetGlobe } from './globeFocus';
import {
  coarseGlobeTarget,
  directoryHref,
  discoverArea,
  fetchPickupItems,
  formatExploreWindowDate,
  loadSavedCoarseArea,
  pickupHref,
  resolveCoordsToCoarseArea,
  resolvePickupPlace,
  saveCoarseArea,
  splitCityState,
  type AreaDiscoveryResult,
  type ExploreWindow,
  type PickupSearchResponse,
} from './heroArea';
import {
  dayLabel,
  parseHeroIntent,
  sanitizePickupTerm,
  type IntentActionTarget,
  type ParsedIntent,
  type SupportedPickupDay,
} from './heroIntent';
import { announceSelectedArea, HERO_SELECT_EVENT, type HeroDoorKey, type HeroSelectDetail } from './homeHeroSelect';
import { stateCenter } from './stateCenters';
import home from './home.module.css';
import styles from './homeShell.module.css';

// Fetched only when someone asks for the 3D map.
const HeroMap3D = dynamic(() => import('./HeroMap3D'), {
  ssr: false,
  loading: () => <div className={styles.map3d} aria-hidden="true" />,
});

const LOOKUP_PATIENCE_MS = 2500;

/** Public buildings looked up live as samples (never a real person's home). */
const ADDRESS_SAMPLES = [
  { id: 'camas', pill: 'Camas, WA', name: 'Camas City Hall', address: '616 NE 4th Ave, Camas, WA 98607', lat: 45.5873, lon: -122.4012 },
  { id: 'austin', pill: 'Austin, TX', name: 'Texas State Capitol', address: '1100 Congress Ave, Austin, TX 78701', lat: 30.2747, lon: -97.7404 },
  { id: 'brooklyn', pill: 'Brooklyn, NY', name: 'Brooklyn Borough Hall', address: '209 Joralemon St, Brooklyn, NY 11201', lat: 40.6928, lon: -73.9903 },
] as const;
type AddressSample = (typeof ADDRESS_SAMPLES)[number];

const EXPLORE_TIMES: readonly ExploreWindow[] = ['Today', 'This weekend', 'This week'];

const SHOP_DAYS: ReadonlyArray<{ value: SupportedPickupDay; label: string }> = [
  { value: '', label: 'Next 7 days' },
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'weekend', label: 'This weekend' },
  { value: 'saturday', label: 'Saturday' },
  { value: 'sunday', label: 'Sunday' },
];

const HELP_SERVICE_CHIPS = [
  { label: 'Cleaning', q: 'cleaning' },
  { label: 'Yard help', q: 'landscaping' },
  { label: 'Moving', q: 'moving' },
] as const;

const HELP_TIMING_OPTIONS = ['', 'This week', 'This weekend', 'Recurring (optional)'] as const;

const PLAN_OCCASIONS = ['Dinner', 'Potluck', 'Birthday', 'Playdate', 'Watch party', 'Pickleball'] as const;
const CARD_QUICK_OCCASIONS = [
  { label: 'Birthday', href: '/cards/birthday' },
  { label: 'Thank you', href: '/cards/thank-you' },
  { label: 'Just because', href: '/cards' },
] as const;

interface SubmittedAddress {
  address: string;
  lat?: number;
  lon?: number;
  sample?: AddressSample;
  token: number;
}

interface RecordQuery {
  q: string;
  city?: string;
  state?: string;
  label: string;
}

interface ShopSearchState {
  status: 'idle' | 'loading' | 'ambiguous' | 'unknown' | 'unavailable' | 'done';
  near: string;
  q: string;
  day: SupportedPickupDay;
  ambiguous?: { city: string; choices: string[] };
  data?: PickupSearchResponse;
}

interface HelpServiceState {
  status: 'idle' | 'loading' | 'ambiguous' | 'unavailable' | 'done';
  scope: string;
  areaLabel: string;
  city?: string;
  state?: string;
  ambiguous?: { city: string; choices: string[] };
  businesses: DirectoryBusiness[];
  total: number;
}

function startHref(label: string): string {
  return `/start?address=${encodeURIComponent(label)}`;
}

function businessesHref(query: RecordQuery): string {
  const qs = new URLSearchParams();
  if (query.q) qs.set('q', query.q);
  if (query.city) qs.set('city', query.city);
  if (query.state) qs.set('state', query.state);
  const str = qs.toString();
  return str ? `/businesses?${str}` : '/businesses';
}

function claimHref(c: api.businesses.PublicBusinessSearchCandidate): string {
  if (c.already_claimed && c.claimed_username) return `/b/${encodeURIComponent(c.claimed_username)}`;
  const dest = c.claim_candidate_id
    ? `/app/business/new?claim_candidate_id=${encodeURIComponent(c.claim_candidate_id)}&name=${encodeURIComponent(c.name)}`
    : `/app/business/new?name=${encodeURIComponent(c.name)}`;
  return api.hasActiveSession() ? dest : `/register?redirectTo=${encodeURIComponent(dest)}`;
}

function postTaskHref(): string {
  const dest = '/app/gigs-v2/new';
  return api.hasActiveSession() ? dest : `/login?redirectTo=${encodeURIComponent(dest)}`;
}

function sellItemHref(): string {
  const dest = '/app/marketplace?create=true';
  return api.hasActiveSession() ? dest : `/login?redirectTo=${encodeURIComponent(dest)}`;
}

function nextDaySlugFromIso(isoDate: string | null | undefined): SupportedPickupDay | null {
  if (!isoDate) return null;
  const week: SupportedPickupDay[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const idx = new Date(`${isoDate}T12:00:00Z`).getUTCDay();
  return Number.isNaN(idx) ? null : week[idx] ?? null;
}

function cardTiles(spotlight: SeasonalSpotlight, mailTime: string): Array<{ title: string; sub: string }> {
  const sub: Record<OccasionPillId, string> = {
    seasonal:
      spotlight.occasion === 'christmas'
        ? `Wax seal · opens at ${mailTime}`
        : spotlight.occasion === 'thank_you'
          ? 'Handwritten note on cream linen'
          : 'Sealed by hand · voice & photo inside',
    photo: 'Your own photo & voice inside',
    travelling: 'Collects town postmarks',
    any_day: 'Any day, any reason',
  };
  return spotlight.pills.slice(0, 3).map((pill) => ({ title: pill.id === 'seasonal' ? `${pill.label} cards` : pill.label, sub: sub[pill.id] }));
}

export interface HeroLookupProps {
  stats: HomePageData['stats'];
  spotlight: SeasonalSpotlight;
  cardStamps?: HomePageData['cardStamps'];
  foundingText?: string;
  intro: ReactNode;
  meta: ReactNode;
}

export default function HeroLookup({ stats, spotlight, cardStamps = [], foundingText, intro, meta }: HeroLookupProps) {
  const router = useRouter();
  const cardsOpen = !isLaunchCutPath('/cards');
  const marketplaceOpen = !isLaunchCutPath('/marketplace');
  const gigsOpen = !isLaunchCutPath('/gigs');
  const bizExploreOpen = !isLaunchCutPath('/businesses/explore');

  const doors = useMemo<Array<{ key: HeroDoorKey; label: string }>>(() => {
    const list: Array<{ key: HeroDoorKey; label: string }> = [
      { key: 'address', label: 'Check a home' },
      { key: 'explore', label: 'Explore nearby' },
      { key: 'help', label: 'Find help' },
      { key: 'shop', label: marketplaceOpen ? 'Buy & sell' : 'Shop nearby' },
      { key: 'plan', label: 'Make plans' },
    ];
    if (cardsOpen) list.push({ key: 'card', label: 'Send a card' });
    return list;
  }, [cardsOpen, marketplaceOpen]);

  const [door, setDoor] = useState<HeroDoorKey>('address');
  // Locally selectable comparison state (?compare=explore_first | ?compare=local_copy), ignored on ?address= campaigns.
  const [compareCopy, setCompareCopy] = useState<'baseline' | 'local_copy'>('baseline');
  const [promptOpen, setPromptOpen] = useState(false);

  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const intentInputRef = useRef<HTMLInputElement | null>(null);
  const baseId = useId();
  const tabId = (key: HeroDoorKey) => `${baseId}-tab-${key}`;
  const panelId = `${baseId}-panel`;

  // ---------- On-demand intent prompt ("Describe what you need") ----------
  const [intentText, setIntentText] = useState('');
  const [intentMatch, setIntentMatch] = useState<ParsedIntent | null>(null);

  // ---------- Door 1: Check a home (strictly controlled draft <-> submission sync) ----------
  const [addressDraft, setAddressDraft] = useState('');
  const [picked, setPicked] = useState<Omit<SubmittedAddress, 'token'> | null>(null);
  const [submitted, setSubmitted] = useState<SubmittedAddress | null>(null);
  const [map3d, setMap3d] = useState<'closed' | 'open' | 'unavailable'>('closed');
  const lookupSeqRef = useRef(0);
  const viewedTokensRef = useRef<Set<number>>(new Set());

  const activeAddressQuery =
    door === 'address' && !promptOpen && submitted !== null && submitted.address === addressDraft.trim() ? submitted : null;

  const preview = useQuery({
    queryKey: ['place', 'public-preview', activeAddressQuery?.address, activeAddressQuery?.token],
    queryFn: () => api.place.getPublicPlacePreview(activeAddressQuery!.address),
    enabled: Boolean(activeAddressQuery),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const looking = Boolean(activeAddressQuery) && preview.isFetching && !preview.data;
  const data = activeAddressQuery ? preview.data : undefined;
  const ready = Boolean(activeAddressQuery) && !!data && (data.status === 'ready' || data.status === 'partial');

  const record = useQuery({
    queryKey: ['home-record', 'public', activeAddressQuery?.address],
    queryFn: () => api.homeRecord.getPublicHomeRecord(activeAddressQuery!.address),
    enabled: ready,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const picture = record.data?.blocks.find((b): b is api.homeRecord.PictureBlock => b.kind === 'picture') ?? null;
  const lat = activeAddressQuery?.lat ?? picture?.street?.lat;
  const lon = activeAddressQuery?.lon ?? picture?.street?.lng;
  const cityLine = data?.place ? [data.place.city, data.place.state].filter(Boolean).join(', ') : '';

  // Slow-preview handoff: active ONLY while the user remains on the address door with the same active draft.
  useEffect(() => {
    if (!activeAddressQuery || !looking) return;
    const targetAddress = activeAddressQuery.address;
    const id = window.setTimeout(() => router.push(startHref(targetAddress)), LOOKUP_PATIENCE_MS);
    return () => window.clearTimeout(id);
  }, [activeAddressQuery, looking, router]);

  // Record t0_preview_viewed AT MOST ONCE only for an actual visible result on the address door (never raw addresses).
  const status = data?.status ?? null;
  useEffect(() => {
    if (!activeAddressQuery || !status) return;
    if (viewedTokensRef.current.has(activeAddressQuery.token)) return;
    viewedTokensRef.current.add(activeAddressQuery.token);
    if (!api.getFunnelRoute()) api.rememberFunnelRoute('home');
    api.recordFunnelEvent('t0_preview_viewed', { status, surface: 'home' });
  }, [activeAddressQuery, status]);

  useEffect(() => {
    if (!activeAddressQuery || lat == null || lon == null) return;
    focusGlobe({ lat, lon, zoom: 'region', label: activeAddressQuery.sample?.pill ?? (cityLine || 'This address') });
  }, [activeAddressQuery, lat, lon, cityLine]);

  const startAddressLookup = useCallback((next: Omit<SubmittedAddress, 'token'>) => {
    lookupSeqRef.current += 1;
    setMap3d('closed');
    setSubmitted({ ...next, token: lookupSeqRef.current });
  }, []);

  const closeAddress = useCallback(() => {
    setSubmitted(null);
    setMap3d('closed');
    resetGlobe();
  }, []);

  const handleAddressDraftChange = useCallback(
    (nextValue: string) => {
      setAddressDraft(nextValue);
      setPicked(null);
      setSubmitted(null);
      setMap3d('closed');
      if (!nextValue.trim()) resetGlobe();
    },
    [],
  );

  const goAddress = () => {
    const trimmed = addressDraft.trim();
    // Blank or cleared input must NEVER submit an old address or stale selection.
    if (!trimmed) {
      setPicked(null);
      setSubmitted(null);
      router.push('/start');
      return;
    }
    const matchedPick = picked && picked.address.trim() === trimmed ? picked : null;
    if (activeAddressQuery?.address === trimmed && data) {
      router.push(startHref(trimmed));
      return;
    }
    startAddressLookup(matchedPick ?? { address: trimmed });
  };

  const trySample = (sample: AddressSample) => {
    const next = { address: sample.address, lat: sample.lat, lon: sample.lon, sample };
    setAddressDraft(sample.address);
    setPicked(next);
    startAddressLookup(next);
  };

  // ---------- Door 2: Explore nearby (real supported area discovery) ----------
  const [areaInput, setAreaInput] = useState('');
  const [exploreTime, setExploreTime] = useState<ExploreWindow>('This weekend');
  const [exploreStatus, setExploreStatus] = useState<'idle' | 'loading' | 'ambiguous' | 'unknown' | 'unavailable' | 'done'>('idle');
  const [exploreAmbiguous, setExploreAmbiguous] = useState<{ city: string; choices: string[] } | null>(null);
  const [exploreResult, setExploreResult] = useState<AreaDiscoveryResult | null>(null);
  const [locStatus, setLocStatus] = useState<string | null>(null);
  const [locBusy, setLocBusy] = useState(false);
  const exploreAbortRef = useRef<AbortController | null>(null);

  // ---------- Door 3: Find help (published services vs explicit registry check) ----------
  const [helpMode, setHelpMode] = useState<'services' | 'record'>(bizExploreOpen ? 'services' : 'record');
  const [helpNeed, setHelpNeed] = useState('');
  const [helpArea, setHelpArea] = useState('');
  const [helpTiming, setHelpTiming] = useState('');
  const [helpRecurringNote, setHelpRecurringNote] = useState('');
  const [recordQuery, setRecordQuery] = useState<RecordQuery | null>(null);
  const [helpService, setHelpService] = useState<HelpServiceState>({
    status: 'idle',
    scope: '',
    areaLabel: '',
    businesses: [],
    total: 0,
  });
  const helpAbortRef = useRef<AbortController | null>(null);

  // ---------- Door 4: Buy & sell / Shop nearby (real /pickup flow) ----------
  const [shopMode, setShopMode] = useState<'stores' | 'personal' | 'sell'>('stores');
  const [shopArea, setShopArea] = useState('');
  const [shopItem, setShopItem] = useState('');
  const [shopDay, setShopDay] = useState<SupportedPickupDay>('');
  const [shopNotice, setShopNotice] = useState<string | null>(null);
  const [shopSearch, setShopSearch] = useState<ShopSearchState>({
    status: 'idle',
    near: '',
    q: '',
    day: '',
  });
  const shopAbortRef = useRef<AbortController | null>(null);

  // ---------- Door 5: Make plans ----------
  const [planTitle, setPlanTitle] = useState('');
  const [planOccasion, setPlanOccasion] = useState<string>('Dinner');

  // Abort pending area/shop/help requests on unmount.
  useEffect(() => {
    return () => {
      exploreAbortRef.current?.abort();
      shopAbortRef.current?.abort();
      helpAbortRef.current?.abort();
    };
  }, []);

  // Restore coarse area from sessionStorage & apply locally selectable comparison state (?compare=).
  useEffect(() => {
    const saved = loadSavedCoarseArea();
    if (saved) {
      setAreaInput(saved.areaLabel);
      setExploreTime(saved.window);
      setShopArea((prev) => prev || saved.areaLabel);
      setHelpArea((prev) => prev || saved.areaLabel);
      announceSelectedArea(saved.areaLabel);
    }
    const qs = new URLSearchParams(window.location.search);
    // Never switch to local-first comparison when an ?address= campaign parameter is present.
    if (!qs.has('address')) {
      const compare = qs.get('compare');
      if (compare === 'explore_first') {
        setDoor('explore');
      } else if (compare === 'local_copy') {
        setCompareCopy('local_copy');
        setDoor('explore');
      }
    }
  }, []);

  const runExploreDiscovery = useCallback(
    async (
      rawArea: string,
      targetWindow: ExploreWindow,
      opts?: { alreadyResolvedNear?: string; explicitDay?: SupportedPickupDay },
    ) => {
      const clean = rawArea.trim();
      if (!clean) {
        setLocStatus('Enter a town and state (like Camas, WA) or a 5-digit ZIP code.');
        return;
      }
      exploreAbortRef.current?.abort();
      const controller = new AbortController();
      exploreAbortRef.current = controller;

      setLocStatus(null);
      setExploreAmbiguous(null);
      setExploreStatus('loading');

      try {
        let canonicalNear = opts?.alreadyResolvedNear ?? '';
        if (!canonicalNear) {
          const resolved = await resolvePickupPlace(clean, controller.signal);
          if (controller.signal.aborted) return;
          if (resolved.status === 'ambiguous') {
            setExploreAmbiguous({ city: resolved.city, choices: resolved.choices });
            setExploreStatus('ambiguous');
            setExploreResult(null);
            return;
          }
          if (resolved.status === 'unknown') {
            setExploreStatus('unknown');
            setExploreResult(null);
            return;
          }
          if (resolved.status === 'unavailable') {
            setExploreStatus('unavailable');
            setExploreResult(null);
            return;
          }
          canonicalNear = resolved.near;
        }

        const result = await discoverArea(
          {
            near: canonicalNear,
            window: targetWindow,
            bizExploreOpen,
            explicitDay: opts?.explicitDay,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;

        setAreaInput(result.areaLabel);
        setShopArea((prev) => prev || result.areaLabel);
        setHelpArea((prev) => prev || result.areaLabel);
        setExploreResult(result);
        setExploreStatus('done');
        saveCoarseArea({ near: result.near, areaLabel: result.areaLabel, window: targetWindow });
        announceSelectedArea(result.areaLabel);
        const target = coarseGlobeTarget(result.areaLabel);
        if (target) focusGlobe({ ...target, zoom: 'region', label: result.areaLabel });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setExploreStatus('unavailable');
      }
    },
    [bizExploreOpen],
  );

  const submitExplore = (e?: FormEvent, explicitArea?: string) => {
    e?.preventDefault();
    void runExploreDiscovery(explicitArea ?? areaInput, exploreTime);
  };

  const selectExploreWindow = (nextWindow: ExploreWindow) => {
    setExploreTime(nextWindow);
    if (exploreResult) {
      void runExploreDiscovery(exploreResult.areaLabel, nextWindow, { alreadyResolvedNear: exploreResult.near });
    }
  };

  const askMyLocation = () => {
    if (locBusy) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocStatus('Location isn’t available in this browser. Enter a town or ZIP above.');
      return;
    }
    setLocBusy(true);
    setLocStatus('Checking your approximate area…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        focusGlobe({ lat: pos.coords.latitude, lon: pos.coords.longitude, zoom: 'region', label: 'Near you' });
        void resolveCoordsToCoarseArea(pos.coords.latitude, pos.coords.longitude, bizExploreOpen)
          .then((resolved) => {
            setLocBusy(false);
            if (resolved.status === 'resolved') {
              setAreaInput(resolved.near);
              setLocStatus(null);
              void runExploreDiscovery(resolved.near, exploreTime, { alreadyResolvedNear: resolved.near });
            } else {
              setLocStatus('Location received, but we couldn’t match a town automatically. Enter your town or ZIP above.');
            }
          })
          .catch(() => {
            setLocBusy(false);
            setLocStatus('Couldn’t match your location automatically. Enter your town or ZIP above.');
          });
      },
      (err) => {
        setLocBusy(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocStatus('Location permission was declined. Enter a town or ZIP above instead.');
        } else if (err.code === err.TIMEOUT) {
          setLocStatus('Location timed out. Enter a town or ZIP above instead.');
        } else {
          setLocStatus('Couldn’t read your location right now. Enter a town or ZIP above.');
        }
      },
      { enableHighAccuracy: false, timeout: 7000, maximumAge: 300_000 },
    );
  };

  // ---------- Door 3: Find help queries ----------
  const recordSearch = useQuery({
    queryKey: ['public', 'businesses', 'find', recordQuery?.q, recordQuery?.city, recordQuery?.state],
    queryFn: () =>
      api.businesses.findPublicBusinesses({
        q: recordQuery!.q,
        city: recordQuery!.city,
        state: recordQuery!.state,
      }),
    enabled: door === 'help' && !promptOpen && helpMode === 'record' && !!recordQuery && recordQuery.q.trim().length >= 2,
    staleTime: 60 * 1000,
    retry: false,
  });
  const recordSearching =
    door === 'help' && !promptOpen && helpMode === 'record' && !!recordQuery && recordSearch.isFetching && !recordSearch.data;
  const recordResults =
    door === 'help' && !promptOpen && helpMode === 'record' && recordQuery ? (recordSearch.data?.results ?? []).slice(0, 3) : [];
  const recordPhoneBlocked = door === 'help' && helpMode === 'record' && Boolean(recordSearch.data?.phone_requires_signin);

  const firstRecordPlace = recordResults.find((b) => stateCenter(b.state));
  useEffect(() => {
    if (door !== 'help' || helpMode !== 'record' || !firstRecordPlace) return;
    const center = stateCenter(firstRecordPlace.state);
    if (!center) return;
    focusGlobe({ ...center, zoom: 'region', label: [firstRecordPlace.city, firstRecordPlace.state].filter(Boolean).join(', ') });
  }, [door, helpMode, firstRecordPlace]);

  const runHelpServices = useCallback(async (rawScope: string, rawArea: string) => {
    const scope = rawScope.trim();
    const area = rawArea.trim();
    if (!scope && !area) {
      setHelpService({ status: 'idle', scope: '', areaLabel: '', businesses: [], total: 0 });
      return;
    }
    helpAbortRef.current?.abort();
    const controller = new AbortController();
    helpAbortRef.current = controller;

    setHelpService((prev) => ({ ...prev, status: 'loading', scope, areaLabel: area, ambiguous: undefined }));

    try {
      let city: string | undefined;
      let state: string | undefined;
      let areaLabel = area;
      if (area) {
        const resolved = await resolvePickupPlace(area, controller.signal);
        if (controller.signal.aborted) return;
        if (resolved.status === 'ambiguous') {
          setHelpService({
            status: 'ambiguous',
            scope,
            areaLabel: area,
            ambiguous: { city: resolved.city, choices: resolved.choices },
            businesses: [],
            total: 0,
          });
          return;
        }
        if (resolved.status === 'resolved') {
          areaLabel = resolved.near;
          city = resolved.city;
          state = resolved.state;
        } else {
          const parsed = splitCityState(area);
          city = parsed.city;
          state = parsed.state;
        }
      }

      const dir = await api.publicBusinesses.getDirectory({
        q: scope || undefined,
        city,
        state,
        page_size: 4,
      });
      if (controller.signal.aborted) return;
      const businesses = dir.businesses ?? [];
      setHelpService({
        status: 'done',
        scope,
        areaLabel,
        city,
        state,
        businesses,
        total: dir.total ?? businesses.length,
      });
      const target = areaLabel ? coarseGlobeTarget(areaLabel) : null;
      if (target) focusGlobe({ ...target, zoom: 'region', label: areaLabel });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setHelpService({ status: 'unavailable', scope, areaLabel: area, businesses: [], total: 0 });
    }
  }, []);

  const goHelp = (e: FormEvent) => {
    e.preventDefault();
    const q = helpNeed.trim();
    const area = helpArea.trim();
    if (helpMode === 'services' && bizExploreOpen) {
      if (!q && !area) {
        router.push('/businesses/explore');
        return;
      }
      void runHelpServices(q, area);
      return;
    }
    const loc = splitCityState(area);
    if (!q) {
      router.push('/businesses');
      return;
    }
    const label = area ? `${q} in ${area}` : q;
    if (recordQuery?.q === q && recordQuery.city === loc.city && recordQuery.state === loc.state && recordSearch.data) {
      router.push(businessesHref(recordQuery));
    } else {
      setRecordQuery({ q, city: loc.city, state: loc.state, label });
    }
  };

  // ---------- Door 4: Shop local stores (real /pickup flow) ----------
  const runShopPickup = useCallback(
    async (rawNear: string, rawItem: string, day: SupportedPickupDay, alreadyResolvedNear?: string) => {
      const cleanNear = rawNear.trim();
      const sanitizedItem = rawItem.trim() ? sanitizePickupTerm(rawItem) : '';
      if (rawItem.trim() && !sanitizedItem) {
        setShopNotice('Use a short item name (like sourdough, coffee or pastries) — personal addresses or notes are not sent.');
      } else {
        setShopNotice(null);
      }

      if (!cleanNear) {
        setShopNotice('Enter a town and state (like Camas, WA) or a 5-digit ZIP to see live local pickups.');
        return;
      }

      shopAbortRef.current?.abort();
      const controller = new AbortController();
      shopAbortRef.current = controller;
      setShopSearch({ status: 'loading', near: cleanNear, q: sanitizedItem, day });

      try {
        let canonicalNear = alreadyResolvedNear ?? '';
        if (!canonicalNear) {
          const resolved = await resolvePickupPlace(cleanNear, controller.signal);
          if (controller.signal.aborted) return;
          if (resolved.status === 'ambiguous') {
            setShopSearch({
              status: 'ambiguous',
              near: cleanNear,
              q: sanitizedItem,
              day,
              ambiguous: { city: resolved.city, choices: resolved.choices },
            });
            return;
          }
          if (resolved.status === 'unknown') {
            setShopSearch({ status: 'unknown', near: cleanNear, q: sanitizedItem, day });
            return;
          }
          if (resolved.status === 'unavailable') {
            setShopSearch({ status: 'unavailable', near: cleanNear, q: sanitizedItem, day });
            return;
          }
          canonicalNear = resolved.near;
        }

        const res = await fetchPickupItems({ near: canonicalNear, day, q: sanitizedItem || undefined }, controller.signal);
        if (controller.signal.aborted) return;
        if (res.status === 'unavailable') {
          setShopSearch({ status: 'unavailable', near: canonicalNear, q: sanitizedItem, day });
          return;
        }

        const areaLabel = res.data.area || canonicalNear;
        setShopArea(areaLabel);
        setAreaInput((prev) => prev || areaLabel);
        saveCoarseArea({ near: canonicalNear, areaLabel, window: exploreTime });
        announceSelectedArea(areaLabel);
        setShopSearch({ status: 'done', near: canonicalNear, q: sanitizedItem, day, data: res.data });
        const target = coarseGlobeTarget(areaLabel);
        if (target) focusGlobe({ ...target, zoom: 'region', label: areaLabel });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setShopSearch({ status: 'unavailable', near: cleanNear, q: sanitizedItem, day });
      }
    },
    [exploreTime],
  );

  const submitShopPickup = (e: FormEvent) => {
    e.preventDefault();
    void runShopPickup(shopArea, shopItem, shopDay);
  };

  // ---------- Door 5: Make plans ----------
  const goPlan = (e: FormEvent) => {
    e.preventDefault();
    const qs = new URLSearchParams();
    if (planTitle.trim()) qs.set('title', planTitle.trim());
    if (planOccasion) qs.set('occasion', planOccasion);
    router.push(`/plans?${qs.toString()}`);
  };

  // ---------- Switching doors (keeps drafts in memory; cancels active address preview & timers) ----------
  const choose = useCallback(
    (key: HeroDoorKey) => {
      setPromptOpen(false);
      setIntentMatch(null);
      if (key !== 'address') {
        setSubmitted(null);
        setMap3d('closed');
      }
      if (key === door) return;
      setDoor(key);
      resetGlobe();
    },
    [door],
  );

  // ---------- Listen for external section/nav hero-door selections ----------
  useEffect(() => {
    const onSelect = (e: Event) => {
      const detail = (e as CustomEvent<HeroSelectDetail>).detail;
      if (!detail) return;
      const validDoor = doors.some((d) => d.key === detail.door) ? detail.door : 'address';
      setPromptOpen(false);
      setIntentMatch(null);
      if (validDoor !== 'address') {
        setSubmitted(null);
        setMap3d('closed');
      }
      setDoor(validDoor);
      if (detail.prefill) {
        if (validDoor === 'help') {
          setHelpMode(bizExploreOpen ? 'services' : 'record');
          setHelpNeed(detail.prefill);
        } else if (validDoor === 'explore') {
          setAreaInput(detail.prefill);
        } else if (validDoor === 'plan') {
          setPlanTitle(detail.prefill);
        } else if (validDoor === 'shop') {
          setShopMode('stores');
          setShopItem(sanitizePickupTerm(detail.prefill));
        }
      }
      if (detail.focusInput) {
        window.setTimeout(() => {
          panelRef.current?.querySelector<HTMLElement>('input, a, button')?.focus({ preventScroll: true });
        }, 120);
      }
    };
    window.addEventListener(HERO_SELECT_EVENT, onSelect);
    return () => window.removeEventListener(HERO_SELECT_EVENT, onSelect);
  }, [doors, bizExploreOpen]);

  // ---------- Narrow screen result scroll ----------
  const slot = useRef<HTMLDivElement>(null);
  const shown =
    ready && activeAddressQuery
      ? activeAddressQuery.address
      : door === 'explore' && !promptOpen && exploreStatus === 'done' && exploreResult
        ? `${exploreResult.areaLabel}-${exploreResult.day}`
        : door === 'shop' && !promptOpen && shopMode === 'stores' && shopSearch.status === 'done'
          ? `${shopSearch.near}-${shopSearch.day}-${shopSearch.q}`
          : door === 'help' && !promptOpen && helpMode === 'services' && helpService.status === 'done'
            ? `${helpService.scope}-${helpService.areaLabel}`
            : door === 'help' && !promptOpen && helpMode === 'record' && recordQuery && recordResults.length > 0
              ? recordQuery.label
              : null;

  useEffect(() => {
    const el = slot.current;
    if (!shown || !el || window.matchMedia('(min-width: 960px)').matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.5) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  }, [shown]);

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = doors.length - 1;
    const to =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? index === last
          ? 0
          : index + 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? index === 0
            ? last
            : index - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : -1;
    if (to < 0) return;
    e.preventDefault();
    choose(doors[to].key);
    tabs.current[to]?.focus();
  };

  // ---------- Execute an explicitly chosen intent action (never auto-executed) ----------
  const executeIntentAction = (target: IntentActionTarget) => {
    setPromptOpen(false);
    setIntentMatch(null);
    setSubmitted(null);
    setMap3d('closed');

    switch (target.kind) {
      case 'pickup_door': {
        setDoor('shop');
        setShopMode('stores');
        setShopItem(target.itemTerm);
        setShopDay(target.day);
        setShopNotice(null);
        const near = (shopArea || areaInput).trim();
        if (near) {
          setShopArea(near);
          void runShopPickup(near, target.itemTerm, target.day);
        }
        return;
      }
      case 'pickup_page': {
        const near = (shopArea || areaInput).trim();
        router.push(pickupHref({ near: near || undefined, day: target.day, q: target.itemTerm || undefined }));
        return;
      }
      case 'help_door': {
        setDoor('help');
        setHelpMode(target.mode === 'record' || !bizExploreOpen ? 'record' : 'services');
        setHelpNeed(target.scope);
        setHelpTiming(target.timing ?? '');
        setHelpRecurringNote(target.recurringNote ?? '');
        return;
      }
      case 'explore_door': {
        setDoor('explore');
        setExploreTime(target.exploreWindow);
        if (target.prefillArea) {
          setAreaInput(target.prefillArea);
          if (/^\d{5}$/.test(target.prefillArea)) {
            void runExploreDiscovery(target.prefillArea, target.exploreWindow);
          }
        }
        return;
      }
      case 'shop_door': {
        setDoor('shop');
        setShopMode(target.mode);
        if (target.itemTerm !== undefined) setShopItem(target.itemTerm);
        if (target.day !== undefined) setShopDay(target.day);
        return;
      }
      case 'plan_door': {
        setDoor('plan');
        if (target.title) setPlanTitle(target.title);
        if (target.occasion) setPlanOccasion(target.occasion);
        return;
      }
      case 'card_door': {
        if (cardsOpen) setDoor('card');
        return;
      }
      case 'address_door': {
        setDoor('address');
        return;
      }
      case 'route': {
        router.push(target.href);
        return;
      }
    }
  };

  const runIntentMatch = (e?: FormEvent) => {
    e?.preventDefault();
    const match = parseHeroIntent(intentText, {
      cardsOpen,
      marketplaceOpen,
      gigsOpen,
      bizExploreOpen,
    });
    setIntentMatch(match);
  };

  const facts = ready && data ? heroFacts(data) : [];
  const placeLine = activeAddressQuery?.sample
    ? `${activeAddressQuery.sample.name} · ${activeAddressQuery.sample.pill}`
    : data?.place
      ? [data.place.address, data.place.city].filter(Boolean).join(', ')
      : activeAddressQuery?.address;
  const canMap = Boolean(MAP_PUBLIC_TOKEN) && lat != null && lon != null;

  const intentPlaceholder =
    cardsOpen && marketplaceOpen
      ? 'Try “sourdough pickup Saturday”, “cleaner Friday”, “buy a couch”, or “birthday card”'
      : cardsOpen
        ? 'Try “sourdough pickup Saturday”, “cleaner Friday”, “bakery”, or “birthday card”'
        : marketplaceOpen
          ? 'Try “sourdough pickup Saturday”, “cleaner Friday”, “buy a couch”, or “find work”'
          : 'Try “sourdough pickup Saturday”, “cleaner Friday”, “bakery”, or “check my house”';

  const cardsPrefix = stats.cardsCatalogDisplay ? `${stats.cardsCatalogDisplay} keepsake cards` : 'Keepsake cards';

  const activeIntro =
    compareCopy === 'local_copy' ? (
      <>
        <span className={home.eyebrow}>Real life, connected</span>
        <h1 className={home.h1}>
          What can you do
          <br />
          nearby <em>this week?</em>
        </h1>
        <p className={home.lede}>Pick up something local, find help or make a plan. A town or ZIP is enough to start.</p>
      </>
    ) : (
      intro
    );

  const exploreNextDay = nextDaySlugFromIso(exploreResult?.pickup?.next_day);
  const shopNextDay = nextDaySlugFromIso(shopSearch.data?.next_day);
  const exploreDateHint = formatExploreWindowDate(exploreTime);

  return (
    <div className={styles.heroGrid}>
      <div className={styles.heroCopy}>
        {activeIntro}
        <div className={styles.launcher} id="try-pantopus">
          <div className={styles.promptHead}>
            <span className={styles.promptTitle}>What would make today better?</span>
            <button
              type="button"
              className={styles.promptToggle}
              aria-expanded={promptOpen}
              onClick={() => {
                const next = !promptOpen;
                setPromptOpen(next);
                setIntentMatch(null);
                if (next) {
                  setSubmitted(null);
                  setMap3d('closed');
                  window.setTimeout(() => intentInputRef.current?.focus({ preventScroll: true }), 40);
                }
              }}
            >
              {promptOpen ? `Back to ${doors.length} choices` : 'Describe what you need'}
            </button>
          </div>

          <div
            className={styles.sixGrid}
            data-count={doors.length}
            role="tablist"
            aria-label={doors.length === 6 ? 'Six ways to start' : 'Ways to start'}
          >
            {doors.map((d, i) => {
              const selected = !promptOpen && door === d.key;
              return (
                <button
                  key={d.key}
                  ref={(el) => {
                    tabs.current[i] = el;
                  }}
                  id={tabId(d.key)}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={panelId}
                  tabIndex={selected || (promptOpen && i === 0) ? 0 : -1}
                  className={styles.choiceTile}
                  onClick={() => choose(d.key)}
                  onKeyDown={(e) => onTabKey(e, i)}
                >
                  <span>{d.label}</span>
                  <span className={styles.choiceCheck} aria-hidden="true">
                    {selected ? '✓' : ''}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            ref={panelRef}
            id={panelId}
            role={promptOpen ? 'region' : 'tabpanel'}
            aria-labelledby={promptOpen ? undefined : tabId(door)}
            aria-label={promptOpen ? 'Describe what you need' : undefined}
            className={styles.doorPanel}
          >
            {/* ON-DEMAND INTENT PROMPT (single active input box — replaces door form while open) */}
            {promptOpen ? (
              <div className={styles.doorForm}>
                <form onSubmit={runIntentMatch} className={styles.intentRow} role="search" aria-label="Describe what you need">
                  <div className={styles.intentInputWrap}>
                    <input
                      ref={intentInputRef}
                      id={`${baseId}-intent`}
                      type="text"
                      className={styles.intentInput}
                      value={intentText}
                      onChange={(e) => {
                        setIntentText(e.target.value);
                        // Invalidate stale suggestions immediately on every edit.
                        setIntentMatch(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          if (intentMatch) setIntentMatch(null);
                          else setPromptOpen(false);
                        }
                      }}
                      placeholder={intentPlaceholder}
                      aria-label="Describe what you need"
                      maxLength={120}
                    />
                    {intentText ? (
                      <button
                        type="button"
                        className={styles.intentClear}
                        aria-label="Clear search"
                        onClick={() => {
                          setIntentText('');
                          setIntentMatch(null);
                          intentInputRef.current?.focus();
                        }}
                      >
                        ✕
                      </button>
                    ) : null}
                  </div>
                  <button type="submit" className={styles.intentGo}>
                    Find options
                  </button>
                </form>

                {intentMatch ? (
                  <div className={styles.intentBox} role="status" aria-live="polite">
                    <div className={styles.intentBoxHead}>
                      <strong>{intentMatch.heading}</strong>
                      <button type="button" className={styles.intentDismiss} aria-label="Close suggestions" onClick={() => setIntentMatch(null)}>
                        ✕
                      </button>
                    </div>
                    <p>{intentMatch.note}</p>
                    <div className={styles.intentActions}>
                      {intentMatch.actions.map((a) => (
                        <button key={a.label} type="button" className={styles.sampleChip} onClick={() => executeIntentAction(a.target)}>
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className={styles.doorNote}>
                    Type what you’re looking for and choose the matching path — nothing is searched, shared, posted or booked automatically.
                  </p>
                )}
              </div>
            ) : null}

            {/* 1. CHECK A HOME */}
            {!promptOpen && door === 'address' && (
              <>
                <div className={styles.inputRow}>
                  <div className={home.field}>
                    <AddressAutocomplete
                      value={addressDraft}
                      onValueChange={handleAddressDraftChange}
                      showClear
                      ariaLabel="Start typing a U.S. address"
                      placeholder="Start typing a U.S. address"
                      onSelect={(place) => {
                        const next = { address: place.label, lat: place.latitude, lon: place.longitude };
                        setAddressDraft(place.label);
                        setPicked(next);
                        startAddressLookup(next);
                      }}
                      onClear={() => {
                        setPicked(null);
                        setSubmitted(null);
                        setMap3d('closed');
                      }}
                      onSubmit={goAddress}
                    />
                  </div>
                  <button type="button" className={styles.goBtn} onClick={goAddress}>
                    {looking ? 'Looking…' : 'See your place'}
                  </button>
                </div>
                <div className={styles.sampleRow}>
                  <span>Try a public building:</span>
                  {ADDRESS_SAMPLES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={styles.sampleChip}
                      aria-pressed={activeAddressQuery?.sample?.id === s.id}
                      onClick={() => trySample(s)}
                    >
                      {s.pill}
                    </button>
                  ))}
                </div>
                {activeAddressQuery ? (
                  <div className={home.scanTrack} aria-hidden="true">
                    <div key={`${activeAddressQuery.address}-${activeAddressQuery.token}`} className={looking || facts.length ? home.scanBarRunning : home.scanBar} />
                  </div>
                ) : null}
                <p className={styles.doorNote}>
                  {looking ? (
                    <span className={home.heroStatus} role="status">
                      Reading public records, values and risks for this address…
                    </span>
                  ) : preview.isError && activeAddressQuery ? (
                    <span role="alert">
                      {lookupLimitMessage(preview.error) ?? (
                        <>
                          We couldn’t load this address just now.{' '}
                          <button type="button" className={home.textBtn} onClick={() => preview.refetch()}>
                            Try again
                          </button>
                        </>
                      )}
                    </span>
                  ) : data?.status === 'could_not_place' ? (
                    <span role="alert">
                      We couldn’t match that property record. Check the address or{' '}
                      <button type="button" className={home.textBtn} onClick={() => choose('explore')}>
                        explore the area
                      </button>
                      .
                    </span>
                  ) : data?.status === 'unsupported_region' ? (
                    <span role="alert">Home records are U.S.-only for now. Facts and risks come from U.S. public sources.</span>
                  ) : (
                    <span>Free to look up · No account needed · A street address is only needed to check a specific home</span>
                  )}
                </p>
              </>
            )}

            {/* 2. EXPLORE NEARBY */}
            {!promptOpen && door === 'explore' && (
              <form onSubmit={(e) => submitExplore(e)} className={styles.doorForm}>
                <div className={styles.inputRow}>
                  <input
                    type="text"
                    className={home.doorInput}
                    value={areaInput}
                    onChange={(e) => {
                      setAreaInput(e.target.value);
                      if (exploreStatus === 'ambiguous' || exploreStatus === 'unknown') {
                        setExploreAmbiguous(null);
                        setExploreStatus(exploreResult ? 'done' : 'idle');
                      }
                    }}
                    placeholder="Town and state or ZIP (e.g. Camas, WA or 98607)"
                    aria-label="Town and state or ZIP code"
                    maxLength={80}
                  />
                  <button type="submit" className={styles.goBtn}>
                    {exploreStatus === 'loading' ? 'Checking…' : 'Explore this area'}
                  </button>
                </div>
                <div className={styles.sampleRow}>
                  {EXPLORE_TIMES.map((tw) => (
                    <button
                      key={tw}
                      type="button"
                      className={styles.sampleChip}
                      aria-pressed={exploreTime === tw}
                      onClick={() => selectExploreWindow(tw)}
                    >
                      {tw}
                    </button>
                  ))}
                  <button type="button" className={styles.sampleChip} disabled={locBusy} onClick={askMyLocation}>
                    {locBusy ? 'Checking location…' : 'Use my location'}
                  </button>
                </div>

                {exploreStatus === 'ambiguous' && exploreAmbiguous ? (
                  <div className={styles.intentBox} role="status" aria-live="polite">
                    <div className={styles.intentBoxHead}>
                      <strong>Which {exploreAmbiguous.city}?</strong>
                    </div>
                    <p>Choose a state so we show results for the right place.</p>
                    <div className={styles.intentActions}>
                      {exploreAmbiguous.choices.map((choice) => (
                        <button
                          key={choice}
                          type="button"
                          className={styles.sampleChip}
                          onClick={() => {
                            setAreaInput(choice);
                            void runExploreDiscovery(choice, exploreTime);
                          }}
                        >
                          {choice}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className={styles.exploreLinks}>
                  <Link href={pickupHref({ near: exploreResult?.near || undefined, day: exploreResult?.day })}>
                    Local pickup →
                  </Link>
                  <Link href="/pulse">Explore Pulse →</Link>
                  {bizExploreOpen ? (
                    <Link href={directoryHref({ city: exploreResult?.city, state: exploreResult?.state })}>
                      Local businesses →
                    </Link>
                  ) : null}
                  <Link href={exploreResult?.news?.href ?? '/news'}>Local news →</Link>
                </div>
                <p className={styles.doorNote} aria-live="polite">
                  {locStatus ? (
                    locStatus
                  ) : exploreStatus === 'unknown' ? (
                    'We don’t recognize a U.S. town or ZIP by that name. Try a town and state like Camas, WA, or a 5-digit ZIP.'
                  ) : exploreStatus === 'unavailable' ? (
                    <>
                      Area discovery is temporarily unavailable.{' '}
                      <button type="button" className={home.textBtn} onClick={() => void runExploreDiscovery(areaInput, exploreTime)}>
                        Try again
                      </button>
                    </>
                  ) : (
                    `Showing ${exploreTime.toLowerCase()} (${exploreDateHint}). A town or ZIP is enough — location is only checked if you tap Use my location.`
                  )}
                </p>
              </form>
            )}

            {/* 3. FIND HELP */}
            {!promptOpen && door === 'help' && (
              <form onSubmit={goHelp} className={styles.doorForm}>
                {bizExploreOpen ? (
                  <div className={styles.helpModeRow} role="group" aria-label="Find help mode">
                    <button
                      type="button"
                      className={styles.sampleChip}
                      aria-pressed={helpMode === 'services'}
                      onClick={() => setHelpMode('services')}
                    >
                      Find local services
                    </button>
                    <button
                      type="button"
                      className={styles.sampleChip}
                      aria-pressed={helpMode === 'record'}
                      onClick={() => setHelpMode('record')}
                    >
                      Check a business or license
                    </button>
                  </div>
                ) : null}

                <div className={styles.inputRow}>
                  <input
                    autoCorrect="off"
                    type="text"
                    className={home.doorInput}
                    value={helpNeed}
                    onChange={(e) => setHelpNeed(e.target.value)}
                    placeholder={
                      helpMode === 'services' && bizExploreOpen
                        ? 'What do you need help with? (e.g. cleaning, moving)'
                        : 'Business name or license number'
                    }
                    aria-label={
                      helpMode === 'services' && bizExploreOpen
                        ? 'What do you need help with?'
                        : 'Business name or license number'
                    }
                    maxLength={100}
                  />
                  <input
                    type="text"
                    className={styles.areaInputSmall}
                    value={helpArea}
                    onChange={(e) => setHelpArea(e.target.value)}
                    placeholder="Town or ZIP"
                    aria-label="Town or ZIP"
                    maxLength={60}
                  />
                  <button type="submit" className={styles.goBtn}>
                    {helpMode === 'services' && bizExploreOpen
                      ? helpService.status === 'loading'
                        ? 'Searching…'
                        : 'Find local options'
                      : recordSearching
                        ? 'Checking…'
                        : 'Check record'}
                  </button>
                </div>

                {helpMode === 'services' && bizExploreOpen ? (
                  <div className={styles.sampleRow}>
                    <span>Scope &amp; timing:</span>
                    {HELP_SERVICE_CHIPS.map((c) => (
                      <button
                        key={c.label}
                        type="button"
                        className={styles.sampleChip}
                        aria-pressed={helpNeed.toLowerCase() === c.q}
                        onClick={() => {
                          setHelpNeed(c.q);
                          void runHelpServices(c.q, helpArea);
                        }}
                      >
                        {c.label}
                      </button>
                    ))}
                    {HELP_TIMING_OPTIONS.filter(Boolean).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={styles.sampleChip}
                        aria-pressed={helpTiming === t}
                        onClick={() => setHelpTiming((prev) => (prev === t ? '' : t))}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className={styles.sampleRow}>
                    <span>Example license:</span>
                    <button
                      type="button"
                      className={styles.sampleChip}
                      aria-pressed={recordQuery?.q === 'SERVIFH928J4'}
                      onClick={() => {
                        setHelpNeed('SERVIFH928J4');
                        const loc = splitCityState(helpArea);
                        setRecordQuery({
                          q: 'SERVIFH928J4',
                          city: loc.city,
                          state: loc.state,
                          label: 'WA L&I license SERVIFH928J4',
                        });
                      }}
                    >
                      WA L&amp;I license #
                    </button>
                  </div>
                )}

                {helpService.status === 'ambiguous' && helpService.ambiguous ? (
                  <div className={styles.intentBox} role="status" aria-live="polite">
                    <div className={styles.intentBoxHead}>
                      <strong>Which {helpService.ambiguous.city}?</strong>
                    </div>
                    <div className={styles.intentActions}>
                      {helpService.ambiguous.choices.map((choice) => (
                        <button
                          key={choice}
                          type="button"
                          className={styles.sampleChip}
                          onClick={() => {
                            setHelpArea(choice);
                            void runHelpServices(helpNeed, choice);
                          }}
                        >
                          {choice}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {helpRecurringNote ? <p className={styles.doorNote}>{helpRecurringNote}</p> : null}

                <div className={styles.exploreLinks}>
                  <Link href="/businesses">Check a business or license →</Link>
                  {gigsOpen ? (
                    <>
                      <Link href={postTaskHref()}>Post a task →</Link>
                      <Link href="/gigs">Find work →</Link>
                    </>
                  ) : null}
                </div>

                <p className={styles.doorNote}>
                  {helpMode === 'services' && bizExploreOpen ? (
                    helpService.status === 'unavailable' ? (
                      <span role="alert">
                        We couldn’t search published businesses right now.{' '}
                        <button type="button" className={home.textBtn} onClick={() => void runHelpServices(helpNeed, helpArea)}>
                          Try again
                        </button>
                      </span>
                    ) : helpService.status === 'done' && helpService.businesses.length === 0 ? (
                      <span role="status">
                        No published local business matched{helpNeed ? ` “${helpNeed}”` : ''}
                        {helpService.areaLabel ? ` in ${helpService.areaLabel}` : ''}.{' '}
                        <button
                          type="button"
                          className={home.textBtn}
                          onClick={() => {
                            setHelpMode('record');
                            if (helpNeed.trim().length >= 2) {
                              setRecordQuery({
                                q: helpNeed.trim(),
                                city: helpService.city,
                                state: helpService.state,
                                label: helpNeed.trim(),
                              });
                            }
                          }}
                        >
                          Check public registry records
                        </button>
                        {gigsOpen ? (
                          <>
                            {' · '}
                            <Link href={postTaskHref()} className={home.textBtn}>
                              Post a private-address task →
                            </Link>
                          </>
                        ) : null}
                      </span>
                    ) : (
                      <span>
                        Published local businesses only — unclaimed registry rows are never presented as bookable openings.
                        {helpTiming ? ` Timing noted: ${helpTiming}.` : ''}
                      </span>
                    )
                  ) : recordSearching ? (
                    <span className={home.heroStatus} role="status">
                      Checking public business &amp; license records…
                    </span>
                  ) : recordPhoneBlocked ? (
                    <span role="status">Phone lookups require sign-in. Search by business name or license number instead.</span>
                  ) : recordSearch.isError ? (
                    <span role="alert">
                      {searchFailedText(recordSearch.error, 'We can’t check records right now.')}{' '}
                      <button type="button" className={home.textBtn} onClick={() => void recordSearch.refetch()}>
                        Try again
                      </button>
                    </span>
                  ) : recordQuery && recordSearch.data && recordResults.length === 0 ? (
                    <span role="status">
                      No public record matched “{recordQuery.label}”.{' '}
                      <Link href="/businesses" className={home.textBtn}>
                        Open business lookup →
                      </Link>
                    </span>
                  ) : (
                    <span>
                      Checks official license &amp; business records — searching never posts a Task or messages a provider without your review.
                      {foundingText ? ` ${foundingText}` : ''}
                    </span>
                  )}
                </p>
              </form>
            )}

            {/* 4. BUY & SELL / SHOP NEARBY (real /pickup flow — NEVER /businesses?q=...) */}
            {!promptOpen && door === 'shop' && (
              <div className={styles.doorForm}>
                <div className={styles.shopModeGrid} role="group" aria-label="Shopping paths">
                  <button
                    type="button"
                    className={styles.shopModeCard}
                    aria-pressed={shopMode === 'stores'}
                    onClick={() => setShopMode('stores')}
                  >
                    <strong>Shop local stores</strong>
                    <span>Live pickups &amp; branches</span>
                  </button>
                  {marketplaceOpen ? (
                    <button
                      type="button"
                      className={styles.shopModeCard}
                      aria-pressed={shopMode === 'personal'}
                      onClick={() => setShopMode('personal')}
                    >
                      <strong>Buy from people nearby</strong>
                      <span>Personal Marketplace · handoff terms</span>
                    </button>
                  ) : null}
                  {marketplaceOpen ? (
                    <button
                      type="button"
                      className={styles.shopModeCard}
                      aria-pressed={shopMode === 'sell'}
                      onClick={() => setShopMode('sell')}
                    >
                      <strong>Sell something</strong>
                      <span>Personal listing · sign in first</span>
                    </button>
                  ) : null}
                </div>

                {shopMode === 'stores' ? (
                  <form action="/pickup/find" method="post" className={styles.doorForm} onSubmit={submitShopPickup}>
                    <div className={styles.inputRow}>
                      <input
                        type="text"
                        name="near"
                        className={styles.areaInputSmall}
                        value={shopArea}
                        onChange={(e) => setShopArea(e.target.value)}
                        placeholder="Town or ZIP"
                        aria-label="Town or ZIP code for pickup"
                        maxLength={80}
                      />
                      <input
                        type="text"
                        name="q"
                        className={home.doorInput}
                        value={shopItem}
                        onChange={(e) => setShopItem(e.target.value)}
                        placeholder="Sourdough, coffee, pastries… or leave blank"
                        aria-label="Item to pick up (optional)"
                        maxLength={60}
                      />
                      {shopDay ? <input type="hidden" name="day" value={shopDay} /> : null}
                      <button type="submit" className={styles.goBtn}>
                        {shopSearch.status === 'loading' ? 'Checking…' : 'Check pickups'}
                      </button>
                    </div>
                    <div className={styles.sampleRow} role="group" aria-label="Pickup day">
                      {SHOP_DAYS.map((d) => (
                        <button
                          key={d.value || 'any'}
                          type="button"
                          className={styles.sampleChip}
                          aria-pressed={shopDay === d.value}
                          onClick={() => {
                            setShopDay(d.value);
                            if (shopSearch.status === 'done' && shopSearch.near) {
                              void runShopPickup(shopSearch.near, shopItem, d.value, shopSearch.near);
                            }
                          }}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>

                    {shopSearch.status === 'ambiguous' && shopSearch.ambiguous ? (
                      <div className={styles.intentBox} role="status" aria-live="polite">
                        <div className={styles.intentBoxHead}>
                          <strong>Which {shopSearch.ambiguous.city}?</strong>
                        </div>
                        <div className={styles.intentActions}>
                          {shopSearch.ambiguous.choices.map((choice) => (
                            <button
                              key={choice}
                              type="button"
                              className={styles.sampleChip}
                              onClick={() => {
                                setShopArea(choice);
                                void runShopPickup(choice, shopItem, shopDay);
                              }}
                            >
                              {choice}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <div className={styles.exploreLinks}>
                      <Link
                        href={pickupHref({
                          near: shopSearch.status === 'done' ? shopSearch.near : undefined,
                          day: shopDay,
                          q: sanitizePickupTerm(shopItem) || undefined,
                        })}
                      >
                        Open full pickup search (/pickup) →
                      </Link>
                      {bizExploreOpen ? (
                        <Link href={directoryHref({ q: sanitizePickupTerm(shopItem) || undefined })}>
                          Browse published local shops →
                        </Link>
                      ) : null}
                    </div>
                  </form>
                ) : shopMode === 'personal' ? (
                  <div className={styles.inputRow}>
                    <Link href="/marketplace" className={styles.goBtn}>
                      Browse personal Marketplace →
                    </Link>
                  </div>
                ) : (
                  <div className={styles.inputRow}>
                    <Link href={sellItemHref()} className={styles.goBtn}>
                      Sign in to sell something →
                    </Link>
                  </div>
                )}

                <p className={styles.doorNote} aria-live="polite">
                  {shopMode === 'stores' ? (
                    shopNotice ? (
                      shopNotice
                    ) : shopSearch.status === 'unknown' ? (
                      'We don’t recognize that town or ZIP. Try a town and state like Camas, WA, or a 5-digit ZIP.'
                    ) : shopSearch.status === 'unavailable' ? (
                      <>
                        Couldn’t check pickup stock right now.{' '}
                        <button type="button" className={home.textBtn} onClick={() => void runShopPickup(shopArea, shopItem, shopDay)}>
                          Try again
                        </button>
                      </>
                    ) : (
                      'Checks live items shops are accepting for pickup — exact branch, price, cutoff and stock are rechecked before checkout.'
                    )
                  ) : shopMode === 'personal' ? (
                    'Personal items show condition, approximate area and personal handoff terms — distinct from merchant shop orders.'
                  ) : (
                    'Sign in is required before opening the personal listing composer. Nothing publishes until you confirm.'
                  )}
                </p>
              </div>
            )}

            {/* 5. MAKE PLANS */}
            {!promptOpen && door === 'plan' && (
              <form onSubmit={goPlan} className={styles.doorForm}>
                <div className={styles.inputRow}>
                  <input
                    type="text"
                    className={home.doorInput}
                    value={planTitle}
                    onChange={(e) => setPlanTitle(e.target.value)}
                    placeholder="What are you planning?"
                    aria-label="What are you planning?"
                    maxLength={120}
                  />
                  <button type="submit" className={styles.goBtn}>
                    Draft an invite →
                  </button>
                </div>
                <div className={styles.sampleRow} role="group" aria-label="Examples">
                  <span>Examples:</span>
                  {PLAN_OCCASIONS.map((occ) => (
                    <button key={occ} type="button" className={styles.sampleChip} aria-pressed={planOccasion === occ} onClick={() => setPlanOccasion(occ)}>
                      {occ}
                    </button>
                  ))}
                </div>
                <p className={styles.doorNote}>Draft here. Choose who gets the link. Guests RSVP in any browser — no app needed.</p>
              </form>
            )}

            {/* 6. SEND A CARD (only when /cards is enabled; no discarded recipient input) */}
            {!promptOpen && door === 'card' && cardsOpen && (
              <div className={styles.doorForm}>
                <div className={styles.sampleRow}>
                  <span>Occasions:</span>
                  {CARD_QUICK_OCCASIONS.map((occ) => (
                    <Link key={occ.label} href={occ.href} className={styles.sampleChip}>
                      {occ.label}
                    </Link>
                  ))}
                  <Link href="/cards" className={styles.goBtn}>
                    Choose a card →
                  </Link>
                </div>
                <div className={styles.cardTiles}>
                  {cardStamps.map((one) => (
                    <Link
                      key={one.href}
                      href={one.href}
                      className={`${styles.cardTile} ${styles.stampTile}`}
                      data-testid={`heroStamp.${one.href.split('/').pop()}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/holiday-cards/table/${one.stamp}`} alt="" width={242} height={300} loading="lazy" />
                      <span>
                        <b>{one.title}</b>
                        {one.line}
                      </span>
                    </Link>
                  ))}
                  {cardStamps.length
                    ? null
                    : cardTiles(spotlight, stats.mailDeliveryTime).map((tile) => (
                        <Link key={tile.title} href="/cards" className={styles.cardTile}>
                          <b>{tile.title}</b>
                          <span>{tile.sub}</span>
                        </Link>
                      ))}
                </div>
                <p className={styles.doorNote}>
                  {cardsPrefix}, free to send by link. Opens on a real table in any browser — never a marketing audience.
                </p>
              </div>
            )}
          </div>
        </div>
        {meta}
      </div>

      {/* Where the stage brings a looked-up place to rest: open sky beside the headline. */}
      <span className={styles.globeSpot} data-globe-spot="" aria-hidden="true" />

      <div ref={slot} className={styles.resultSlot}>
        {/* 1. Address Preview Result */}
        {ready && activeAddressQuery ? (
          <section className={styles.result} aria-live="polite" aria-label={`Public preview of ${placeLine}`}>
            <div className={styles.resultHead}>
              <span>Live public preview</span>
              <button type="button" className={styles.resultClose} onClick={closeAddress} aria-label="Close the preview">
                ✕
              </button>
            </div>
            <span className={styles.resultTitle}>{placeLine}</span>
            {activeAddressQuery.sample ? <span className={styles.resultNote}>A public building, looked up live as a sample.</span> : null}

            <div className={styles.picture}>
              {map3d === 'open' && lat != null && lon != null ? (
                <HeroMap3D lat={lat} lon={lon} label={placeLine ?? 'this address'} onUnavailable={() => setMap3d('unavailable')} />
              ) : picture?.above ? (
                <figure className={styles.aerial}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={picture.above.image_url} alt={picture.caption || 'Photo from above of the block around this address'} />
                  {picture.above.chips.map((chip) => (
                    <span key={chip.at} className={chip.at === 'bl' ? styles.aerialChipLeft : styles.aerialChipRight}>
                      {chip.text}
                    </span>
                  ))}
                </figure>
              ) : null}
              {canMap && map3d !== 'unavailable' ? (
                <button type="button" className={styles.mapBtn} onClick={() => setMap3d(map3d === 'open' ? 'closed' : 'open')}>
                  {map3d === 'open' ? 'Back to the photo' : 'Explore on 3D map'}
                </button>
              ) : null}
            </div>
            {map3d === 'unavailable' ? <span className={styles.resultNote}>The 3D map can’t open on this device right now.</span> : null}

            {facts.map((f, i) => (
              <div key={f.key} className={home.fact} style={{ '--delay': `${i * 0.25}s` } as CSSProperties}>
                <ScaleGlyph scale={f.scale} size={24} />
                <div className={home.factText}>
                  <span className={home.factLabel}>
                    {f.label} · {scaleWord(f.scale)}
                  </span>
                  <span className={home.factValue}>{f.value}</span>
                  <span className={home.factSource}>{f.source}</span>
                </div>
              </div>
            ))}
            <div className={styles.resultActions}>
              <Link href={startHref(activeAddressQuery.address)} className={styles.goldBtn}>
                View the full record →
              </Link>
            </div>
          </section>
        ) : null}

        {/* 2. Explore Nearby Live Area Discovery Result */}
        {!promptOpen && door === 'explore' && exploreResult ? (
          <section className={styles.result} aria-live="polite" aria-label={`Live local results for ${exploreResult.areaLabel}`}>
            <div className={styles.resultHead}>
              <span>
                {exploreStatus === 'loading' ? `Updating for ${exploreTime}…` : `Live nearby · ${exploreTime} (${exploreDateHint})`}
              </span>
              <button
                type="button"
                className={styles.resultClose}
                onClick={() => {
                  exploreAbortRef.current?.abort();
                  setExploreResult(null);
                  setExploreStatus('idle');
                  saveCoarseArea(null);
                  announceSelectedArea(null);
                  resetGlobe();
                }}
                aria-label="Close area results"
              >
                ✕
              </button>
            </div>
            <span className={styles.resultTitle}>{exploreResult.areaLabel}</span>
            <span className={styles.resultNote}>
              {exploreResult.availability === 'partial'
                ? 'Showing live results from available sources — one local source couldn’t be reached just now.'
                : 'Coarse town scope only — live published availability, never unclaimed registry rows.'}
            </span>

            {/* Live orderable pickup items */}
            {exploreResult.pickup && exploreResult.pickup.items.length > 0 ? (
              exploreResult.pickup.items.slice(0, 3).map((item, i) => (
                <div key={item.id} className={home.fact} style={{ '--delay': `${i * 0.1}s` } as CSSProperties}>
                  <div className={home.factText}>
                    <span className={home.factLabel}>
                      Live pickup · {[item.business.name, item.business.town].filter(Boolean).join(' · ')}
                    </span>
                    <span className={home.factValue}>
                      {item.name}
                      {item.price_text ? ` · ${item.price_text}` : ''}
                    </span>
                    <span className={home.factSource}>
                      {[item.ready_text, item.order_by_text, item.low_stock ? 'Few left' : null].filter(Boolean).join(' · ')}
                    </span>
                    <Link
                      href={`/b/${encodeURIComponent(item.business.username)}?item=${encodeURIComponent(item.id)}&order=1`}
                      className={home.doorBizAction}
                    >
                      Review item &amp; pickup →
                    </Link>
                  </div>
                </div>
              ))
            ) : null}

            {/* Live published local businesses (when business_directory is on) */}
            {exploreResult.businesses.length > 0 ? (
              exploreResult.businesses.slice(0, 3).map((b, i) => {
                const metaBits = [
                  b.verified ? 'Verified' : 'Published business',
                  b.is_open_now ? 'Open now' : null,
                  b.booking_slug ? 'Bookable' : null,
                  [b.city, b.state].filter(Boolean).join(', '),
                ].filter(Boolean);
                return (
                  <div key={b.username} className={home.fact} style={{ '--delay': `${i * 0.1}s` } as CSSProperties}>
                    <div className={home.factText}>
                      <span className={home.factLabel}>{metaBits.join(' · ')}</span>
                      <span className={home.factValue}>{b.name}</span>
                      {b.categories?.[0] ? <span className={home.factSource}>{b.categories[0]}</span> : null}
                      <Link href={`/b/${encodeURIComponent(b.username)}`} className={home.doorBizAction}>
                        View business page →
                      </Link>
                    </div>
                  </div>
                );
              })
            ) : null}

            {/* Verified Around You news hub */}
            {exploreResult.news ? (
              <div className={home.fact}>
                <div className={home.factText}>
                  <span className={home.factLabel}>Local news · {exploreResult.news.storyCount} cited briefs</span>
                  <span className={home.factValue}>{exploreResult.news.topHeadline || exploreResult.news.placeLabel}</span>
                  <Link href={exploreResult.news.href} className={home.doorBizAction}>
                    Read {exploreResult.news.placeLabel} briefs →
                  </Link>
                </div>
              </div>
            ) : null}

            {/* Empty / Unavailable recovery states */}
            {exploreResult.availability === 'empty' ? (
              <div className={styles.resultRecovery}>
                <span className={styles.resultNote}>
                  No live pickup orders or published directory listings are open for {exploreResult.areaLabel} ({exploreTime.toLowerCase()}) yet.
                </span>
                {exploreNextDay ? (
                  <button
                    type="button"
                    className={styles.sampleChip}
                    onClick={() =>
                      void runExploreDiscovery(exploreResult.areaLabel, 'This week', {
                        alreadyResolvedNear: exploreResult.near,
                        explicitDay: exploreNextDay,
                      })
                    }
                  >
                    Next confirmed pickup: {dayLabel(exploreNextDay)} →
                  </button>
                ) : null}
                <div className={styles.intentActions}>
                  <button type="button" className={styles.sampleChip} onClick={() => choose('address')}>
                    Check a home record
                  </button>
                  <button type="button" className={styles.sampleChip} onClick={() => choose('plan')}>
                    Draft a private plan
                  </button>
                </div>
              </div>
            ) : null}

            {exploreResult.availability === 'unavailable' ? (
              <div className={styles.resultRecovery}>
                <span className={styles.resultNote}>Live local sources couldn’t be reached just now.</span>
                <button
                  type="button"
                  className={styles.sampleChip}
                  onClick={() => void runExploreDiscovery(exploreResult.areaLabel, exploreTime, { alreadyResolvedNear: exploreResult.near })}
                >
                  Try again
                </button>
              </div>
            ) : null}

            <div className={styles.resultActions}>
              <Link href={pickupHref({ near: exploreResult.near, day: exploreResult.day })} className={styles.goldBtn}>
                {exploreResult.pickup?.total ? `All ${exploreResult.pickup.total} pickups →` : 'Check pickups →'}
              </Link>
              {bizExploreOpen ? (
                <Link
                  href={directoryHref({
                    city: exploreResult.city,
                    state: exploreResult.state,
                    open: exploreTime === 'Today',
                  })}
                  className={styles.ghostBtn}
                >
                  Directory
                </Link>
              ) : (
                <Link href="/pulse" className={styles.ghostBtn}>
                  Pulse
                </Link>
              )}
            </div>
          </section>
        ) : null}

        {/* 3a. Find Help — Published Local Services Result */}
        {!promptOpen && door === 'help' && helpMode === 'services' && bizExploreOpen && helpService.status === 'done' && helpService.businesses.length > 0 ? (
          <section className={styles.result} aria-live="polite" aria-label="Published local service options">
            <div className={styles.resultHead}>
              <span>Published local services</span>
              <button
                type="button"
                className={styles.resultClose}
                onClick={() => {
                  setHelpService({ status: 'idle', scope: '', areaLabel: '', businesses: [], total: 0 });
                  resetGlobe();
                }}
                aria-label="Close service results"
              >
                ✕
              </button>
            </div>
            <span className={styles.resultTitle}>
              {[helpService.scope || 'Local services', helpService.areaLabel].filter(Boolean).join(' · ')}
            </span>
            <span className={styles.resultNote}>
              Published Pantopus businesses only{helpTiming ? ` · Timing noted: ${helpTiming}` : ''}. Message or review terms before booking.
            </span>
            {helpService.businesses.slice(0, 3).map((b, i) => (
              <div key={b.username} className={home.fact} style={{ '--delay': `${i * 0.12}s` } as CSSProperties}>
                <div className={home.factText}>
                  <span className={home.factLabel}>
                    {[b.verified ? 'Verified' : 'Published', b.booking_slug ? 'Online booking' : 'Direct inquiry', [b.city, b.state].filter(Boolean).join(', ')]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <span className={home.factValue}>{b.name}</span>
                  {b.categories?.length ? <span className={home.factSource}>{b.categories.slice(0, 2).join(' · ')}</span> : null}
                  <Link href={`/b/${encodeURIComponent(b.username)}`} className={home.doorBizAction}>
                    View business &amp; inquire →
                  </Link>
                </div>
              </div>
            ))}
            <div className={styles.resultActions}>
              <Link
                href={directoryHref({ q: helpService.scope || undefined, city: helpService.city, state: helpService.state })}
                className={styles.goldBtn}
              >
                See all matches ({helpService.total}) →
              </Link>
            </div>
          </section>
        ) : null}

        {/* 3b. Find Help — Explicit Public Business / License Record Lookup Result */}
        {!promptOpen && door === 'help' && helpMode === 'record' && recordQuery && recordResults.length > 0 ? (
          <section className={styles.result} aria-live="polite" aria-label={`Public record matches for ${recordQuery.label}`}>
            <div className={styles.resultHead}>
              <span>Public registry &amp; business records</span>
              <button
                type="button"
                className={styles.resultClose}
                onClick={() => {
                  setRecordQuery(null);
                  resetGlobe();
                }}
                aria-label="Close the record matches"
              >
                ✕
              </button>
            </div>
            <span className={styles.resultTitle}>{recordQuery.label}</span>
            <span className={styles.resultNote}>
              An unclaimed registry record is not a bookable opening. Ownership claims stay separate.
            </span>
            {recordResults.map((b, i) => {
              const place = [b.city, b.state].filter(Boolean).join(', ');
              const badgeLine = b.badges.map((x) => (x.status ? `${x.label} (${x.status})` : x.label)).join(' · ');
              return (
                <div key={b.candidate_id} className={home.fact} style={{ '--delay': `${i * 0.15}s` } as CSSProperties}>
                  <div className={home.factText}>
                    <span className={home.factLabel}>
                      {b.already_claimed ? 'On Pantopus · Claimed' : 'Registry record · Unclaimed (not bookable)'}
                      {place ? ` · ${place}` : ''}
                    </span>
                    <span className={home.factValue}>{b.name}</span>
                    {badgeLine ? <span className={home.factSource}>{badgeLine}</span> : null}
                    {b.already_claimed && b.claimed_username ? (
                      <Link href={`/b/${encodeURIComponent(b.claimed_username)}`} className={home.doorBizAction}>
                        View /b/{b.claimed_username} →
                      </Link>
                    ) : (
                      <Link href={claimHref(b)} className={home.doorBizAction}>
                        Own this business? Claim free →
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
            <div className={styles.resultActions}>
              <Link href={businessesHref(recordQuery)} className={styles.goldBtn}>
                See every record →
              </Link>
            </div>
          </section>
        ) : null}

        {/* 4. Shop Local Stores — Live /pickup Item Results */}
        {!promptOpen && door === 'shop' && shopMode === 'stores' && shopSearch.status === 'done' && shopSearch.data ? (
          <section className={styles.result} aria-live="polite" aria-label={`Live pickups near ${shopSearch.data.area}`}>
            <div className={styles.resultHead}>
              <span>
                Live local pickup · {dayLabel(shopSearch.day)}
              </span>
              <button
                type="button"
                className={styles.resultClose}
                onClick={() => {
                  shopAbortRef.current?.abort();
                  setShopSearch({ status: 'idle', near: '', q: '', day: '' });
                  resetGlobe();
                }}
                aria-label="Close pickup results"
              >
                ✕
              </button>
            </div>
            <span className={styles.resultTitle}>
              {shopSearch.q ? `“${shopSearch.q}” near ${shopSearch.data.area}` : `Pickups near ${shopSearch.data.area}`}
            </span>
            <span className={styles.resultNote}>
              Ordered directly from each shop — stock, cutoff and price are rechecked before checkout.
            </span>

            {shopSearch.data.items.length > 0 ? (
              shopSearch.data.items.slice(0, 3).map((item, i) => (
                <div key={item.id} className={home.fact} style={{ '--delay': `${i * 0.1}s` } as CSSProperties}>
                  <div className={home.factText}>
                    <span className={home.factLabel}>
                      {[item.business.name, item.business.town].filter(Boolean).join(' · ')}
                    </span>
                    <span className={home.factValue}>
                      {item.name}
                      {item.price_text ? ` · ${item.price_text}` : ''}
                    </span>
                    <span className={home.factSource}>
                      {[item.ready_text, item.order_by_text, item.low_stock ? 'Few left' : null].filter(Boolean).join(' · ')}
                    </span>
                    <Link
                      href={`/b/${encodeURIComponent(item.business.username)}?item=${encodeURIComponent(item.id)}&order=1`}
                      className={home.doorBizAction}
                    >
                      Review exact item →
                    </Link>
                  </div>
                </div>
              ))
            ) : (
              <div className={styles.resultRecovery}>
                <span className={styles.resultNote}>
                  {shopSearch.q
                    ? `No shop near ${shopSearch.data.area} is currently taking pickup orders for “${shopSearch.q}” (${dayLabel(shopSearch.day)}).`
                    : `No shop near ${shopSearch.data.area} is currently taking pickup orders (${dayLabel(shopSearch.day)}).`}
                </span>
                <div className={styles.intentActions}>
                  {shopNextDay ? (
                    <button
                      type="button"
                      className={styles.sampleChip}
                      onClick={() => {
                        setShopDay(shopNextDay);
                        void runShopPickup(shopSearch.near, shopSearch.q, shopNextDay, shopSearch.near);
                      }}
                    >
                      Check {dayLabel(shopNextDay)} →
                    </button>
                  ) : null}
                  {shopSearch.q ? (
                    <button
                      type="button"
                      className={styles.sampleChip}
                      onClick={() => {
                        setShopItem('');
                        void runShopPickup(shopSearch.near, '', shopSearch.day, shopSearch.near);
                      }}
                    >
                      See all pickups in {shopSearch.data.area}
                    </button>
                  ) : null}
                </div>
              </div>
            )}

            <div className={styles.resultActions}>
              <Link
                href={pickupHref({ near: shopSearch.near, day: shopSearch.day, q: shopSearch.q || undefined })}
                className={styles.goldBtn}
              >
                {shopSearch.data.total > 0 ? `Open all ${shopSearch.data.total} pickups →` : 'Open pickup search →'}
              </Link>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
