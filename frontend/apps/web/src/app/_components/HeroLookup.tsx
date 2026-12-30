'use client';

// ============================================================
// Area 2 · Six ways to start over the Retina Earth (Pantopus Homepage Blueprint v1, Ch. 02 & 03).
//
// Preserves all live backend lookups & analytics from the previous 4-door launcher while expanding to
// six plain-language starting points plus an explicit, non-auto-executing intent prompt ("What would make today better?"):
//   1. Check a home    AddressAutocomplete + live /api/public/place & /api/public/home-record + HeroMap3D → /start
//   2. Explore nearby  City or ZIP + time window + explicit-tap location + live area business lookup & Pulse/News routes
//   3. Find help       Service/business lookup (claimed vs unclaimed clearly separated) + Post a task + Find work
//   4. Buy & sell      Visually distinct Merchant shops vs Personal Marketplace vs Sell something (launch-flag aware)
//   5. Make plans      Title + occasion chips → /plans?title=&occasion= (PublicPlanBuilder)
//   6. Send a card     Recipient prompt + live cardStamps (data-testid="heroStamp.*") → /cards
//
// Unfinished text stays in memory when switching choices; pending slow-preview timers cancel immediately on switch.
// ============================================================

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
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
import type { HomePageData } from '@/lib/site/homePageData';
import type { OccasionPillId, SeasonalSpotlight } from './seasonalSpotlight';
import ScaleGlyph from './ScaleGlyph';
import { heroFacts, scaleWord } from './heroFacts';
import { focusGlobe, resetGlobe } from './globeFocus';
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

const EXPLORE_TIMES = ['Today', 'This weekend', 'This week'] as const;
type ExploreTime = (typeof EXPLORE_TIMES)[number];

interface BusinessQuery {
  q: string;
  city?: string;
  state?: string;
  label: string;
}

const HELP_QUICK_CHIPS: Array<{ label: string; q: string; city?: string; state?: string; queryLabel: string }> = [
  { label: 'Cleaning', q: 'cleaning', queryLabel: 'Home cleaning' },
  { label: 'Yard help', q: 'landscaping', queryLabel: 'Yard help' },
  { label: 'Moving', q: 'moving', queryLabel: 'Moving help' },
  { label: 'State license #', q: 'SERVIFH928J4', queryLabel: 'WA L&I license SERVIFH928J4' },
];

const PLAN_OCCASIONS = ['Dinner', 'Potluck', 'Birthday', 'Playdate', 'Watch party', 'Pickleball'] as const;
const CARD_QUICK_OCCASIONS = ['Birthday', 'Thank you', 'Just because'] as const;

interface Submitted {
  address: string;
  lat?: number;
  lon?: number;
  sample?: AddressSample;
}

interface IntentSuggestion {
  title: string;
  note: string;
  actions: Array<{ label: string; run: () => void }>;
}

function startHref(label: string): string {
  return `/start?address=${encodeURIComponent(label)}`;
}

function businessesHref(query: BusinessQuery): string {
  const qs = new URLSearchParams();
  if (query.q) qs.set('q', query.q);
  if (query.city) qs.set('city', query.city);
  if (query.state) qs.set('state', query.state);
  const str = qs.toString();
  return str ? `/businesses?${str}` : '/businesses';
}

function parseCityState(raw: string): { city?: string; state?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  const comma = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  if (comma.length >= 2) {
    const st = comma[1].replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 2);
    return { city: comma[0], state: st.length === 2 ? st : undefined };
  }
  const trailingState = /^(.+?)\s+([a-zA-Z]{2})(?:\s+\d{5})?$/.exec(trimmed);
  if (trailingState) return { city: trailingState[1].trim(), state: trailingState[2].toUpperCase() };
  if (/^\d{5}$/.test(trimmed)) return { city: trimmed };
  return { city: trimmed };
}

function claimHref(c: api.businesses.PublicBusinessSearchCandidate): string {
  if (c.already_claimed && c.claimed_username) return `/b/${encodeURIComponent(c.claimed_username)}`;
  const dest = c.claim_candidate_id
    ? `/app/business/new?claim_candidate_id=${encodeURIComponent(c.claim_candidate_id)}&name=${encodeURIComponent(c.name)}`
    : `/app/business/new?name=${encodeURIComponent(c.name)}`;
  return api.hasActiveSession() ? dest : `/register?redirectTo=${encodeURIComponent(dest)}`;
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
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const baseId = useId();
  const tabId = (key: HeroDoorKey) => `${baseId}-tab-${key}`;
  const panelId = `${baseId}-panel`;

  // ---------- Working prompt ("What would make today better?") ----------
  const [intentText, setIntentText] = useState('');
  const [intentMatch, setIntentMatch] = useState<IntentSuggestion | null>(null);

  // ---------- Door 1: Check a home ----------
  const [picked, setPicked] = useState<Submitted | null>(null);
  const [fallbackAddress, setFallbackAddress] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<Submitted | null>(null);
  const [fieldKey, setFieldKey] = useState('typed');
  const [map3d, setMap3d] = useState<'closed' | 'open' | 'unavailable'>('closed');

  const preview = useQuery({
    queryKey: ['place', 'public-preview', submitted?.address],
    queryFn: () => api.place.getPublicPlacePreview(submitted!.address),
    enabled: door === 'address' && !!submitted,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const looking = door === 'address' && !!submitted && preview.isFetching && !preview.data;
  const data = preview.data;
  const ready = door === 'address' && !!submitted && !!data && (data.status === 'ready' || data.status === 'partial');

  const record = useQuery({
    queryKey: ['home-record', 'public', submitted?.address],
    queryFn: () => api.homeRecord.getPublicHomeRecord(submitted!.address),
    enabled: ready,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const picture = record.data?.blocks.find((b): b is api.homeRecord.PictureBlock => b.kind === 'picture') ?? null;
  const lat = submitted?.lat ?? picture?.street?.lat;
  const lon = submitted?.lon ?? picture?.street?.lng;
  const cityLine = data?.place ? [data.place.city, data.place.state].filter(Boolean).join(', ') : '';

  // Slow-preview handoff: active ONLY while the user stays on the address door.
  useEffect(() => {
    if (door !== 'address' || !submitted || !looking) return;
    const id = window.setTimeout(() => router.push(startHref(submitted.address)), LOOKUP_PATIENCE_MS);
    return () => window.clearTimeout(id);
  }, [door, submitted, looking, router]);

  const status = data?.status ?? null;
  useEffect(() => {
    if (!submitted || !status) return;
    if (!api.getFunnelRoute()) api.rememberFunnelRoute('home');
    api.recordFunnelEvent('t0_preview_viewed', { status, surface: 'home' });
  }, [submitted, status]);

  useEffect(() => {
    if (door !== 'address' || !submitted || lat == null || lon == null) return;
    focusGlobe({ lat, lon, zoom: 'region', label: submitted.sample?.pill ?? (cityLine || 'This address') });
  }, [door, submitted, lat, lon, cityLine]);

  const lookUp = (next: Submitted) => {
    setMap3d('closed');
    setSubmitted(next);
  };
  const goAddress = () => {
    const address = picked?.address ?? fallbackAddress;
    if (!address) {
      router.push('/start');
    } else if (submitted?.address === address && data) {
      router.push(startHref(address));
    } else {
      lookUp(picked?.address === address ? picked : { address });
    }
  };
  const trySample = (sample: AddressSample) => {
    const next: Submitted = { address: sample.address, lat: sample.lat, lon: sample.lon, sample };
    setFieldKey(sample.id);
    setPicked(next);
    setFallbackAddress(null);
    lookUp(next);
  };
  const closeAddress = () => {
    setSubmitted(null);
    setMap3d('closed');
    resetGlobe();
  };

  // ---------- Door 2: Explore nearby ----------
  const [areaInput, setAreaInput] = useState('');
  const [areaSubmitted, setAreaSubmitted] = useState<string | null>(null);
  const [exploreTime, setExploreTime] = useState<ExploreTime>('This weekend');
  const [locStatus, setLocStatus] = useState<string | null>(null);
  const parsedArea = useMemo(() => (areaSubmitted ? parseCityState(areaSubmitted) : {}), [areaSubmitted]);

  const areaBizSearch = useQuery({
    queryKey: ['public', 'businesses', 'area', parsedArea.city, parsedArea.state],
    queryFn: () =>
      api.businesses.findPublicBusinesses({
        q: parsedArea.city || areaSubmitted || '',
        city: parsedArea.city,
        state: parsedArea.state,
      }),
    enabled: door === 'explore' && !!areaSubmitted && areaSubmitted.trim().length >= 2,
    staleTime: 60 * 1000,
    retry: false,
  });
  const areaMatches = door === 'explore' && areaSubmitted ? (areaBizSearch.data?.results ?? []).slice(0, 3) : [];

  const submitExplore = (e?: FormEvent, explicitArea?: string) => {
    e?.preventDefault();
    const area = (explicitArea ?? areaInput).trim();
    if (!area) {
      setLocStatus('Choose a city or ZIP to see what’s nearby.');
      return;
    }
    setLocStatus(null);
    setAreaInput(area);
    setAreaSubmitted(area);
    announceSelectedArea(area);
    const parsed = parseCityState(area);
    const stCenter = parsed.state ? stateCenter(parsed.state) : null;
    if (stCenter) focusGlobe({ ...stCenter, zoom: 'region', label: area });
  };

  const askMyLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocStatus('You can still search by city or ZIP.');
      return;
    }
    setLocStatus('Checking your approximate area…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        focusGlobe({ lat: pos.coords.latitude, lon: pos.coords.longitude, zoom: 'region', label: 'Near you' });
        setLocStatus('Location ready — type your city or ZIP to see local listings and Pulse.');
      },
      () => {
        setLocStatus('You can still search by city or ZIP.');
      },
      { enableHighAccuracy: false, timeout: 6000 },
    );
  };

  // ---------- Door 3: Find help (service & live business/license lookup) ----------
  const [helpNeed, setHelpNeed] = useState('');
  const [helpArea, setHelpArea] = useState('');
  const [bizQuery, setBizQuery] = useState<BusinessQuery | null>(null);

  const bizSearch = useQuery({
    queryKey: ['public', 'businesses', 'find', bizQuery?.q, bizQuery?.city, bizQuery?.state],
    queryFn: () => api.businesses.findPublicBusinesses({ q: bizQuery!.q, city: bizQuery!.city, state: bizQuery!.state }),
    enabled: door === 'help' && !!bizQuery && bizQuery.q.trim().length >= 2,
    staleTime: 60 * 1000,
    retry: false,
  });
  const bizSearching = door === 'help' && !!bizQuery && bizSearch.isFetching && !bizSearch.data;
  const bizResults = door === 'help' && bizQuery ? (bizSearch.data?.results ?? []).slice(0, 3) : [];
  const bizPhoneBlocked = door === 'help' && Boolean(bizSearch.data?.phone_requires_signin);

  const firstPlace = bizResults.find((b) => stateCenter(b.state));
  useEffect(() => {
    if (door !== 'help' || !firstPlace) return;
    const center = stateCenter(firstPlace.state);
    if (!center) return;
    focusGlobe({ ...center, zoom: 'region', label: [firstPlace.city, firstPlace.state].filter(Boolean).join(', ') });
  }, [door, firstPlace]);

  const goHelp = (e: FormEvent) => {
    e.preventDefault();
    const q = helpNeed.trim();
    const loc = parseCityState(helpArea);
    if (!q) {
      router.push('/businesses');
      return;
    }
    const label = helpArea.trim() ? `${q} in ${helpArea.trim()}` : q;
    if (bizQuery?.q === q && bizQuery.city === loc.city && bizQuery.state === loc.state && bizSearch.data) {
      router.push(businessesHref(bizQuery));
    } else {
      setBizQuery({ q, city: loc.city, state: loc.state, label });
    }
  };
  const closeBusiness = () => {
    setBizQuery(null);
    resetGlobe();
  };

  // ---------- Door 4: Buy & sell (merchant shops vs personal marketplace) ----------
  const [shopMode, setShopMode] = useState<'stores' | 'personal' | 'sell'>('stores');
  const [shopSearchText, setShopSearchText] = useState('');

  // ---------- Door 5: Make plans ----------
  const [planTitle, setPlanTitle] = useState('');
  const [planOccasion, setPlanOccasion] = useState<string>('Dinner');
  const goPlan = (e: FormEvent) => {
    e.preventDefault();
    const qs = new URLSearchParams();
    if (planTitle.trim()) qs.set('title', planTitle.trim());
    if (planOccasion) qs.set('occasion', planOccasion);
    router.push(`/plans?${qs.toString()}`);
  };

  // ---------- Door 6: Send a card ----------
  const [cardWho, setCardWho] = useState('');

  // ---------- Listen for external section/nav hero-door selections ----------
  useEffect(() => {
    const onSelect = (e: Event) => {
      const detail = (e as CustomEvent<HeroSelectDetail>).detail;
      if (!detail) return;
      const validDoor = doors.some((d) => d.key === detail.door) ? detail.door : 'address';
      setDoor(validDoor);
      setIntentMatch(null);
      if (detail.prefill) {
        if (validDoor === 'help') setHelpNeed(detail.prefill);
        else if (validDoor === 'explore') setAreaInput(detail.prefill);
        else if (validDoor === 'plan') setPlanTitle(detail.prefill);
        else if (validDoor === 'card') setCardWho(detail.prefill);
      }
      if (detail.focusInput) {
        window.setTimeout(() => {
          panelRef.current?.querySelector<HTMLElement>('input, a, button')?.focus({ preventScroll: true });
        }, 120);
      }
    };
    window.addEventListener(HERO_SELECT_EVENT, onSelect);
    return () => window.removeEventListener(HERO_SELECT_EVENT, onSelect);
  }, [doors]);

  // ---------- Narrow screen result scroll ----------
  const slot = useRef<HTMLDivElement>(null);
  const shown =
    ready && submitted
      ? submitted.address
      : door === 'help' && bizQuery && bizResults.length > 0
        ? bizQuery.label
        : door === 'explore' && areaSubmitted
          ? areaSubmitted
          : null;
  useEffect(() => {
    const el = slot.current;
    if (!shown || !el || window.matchMedia('(min-width: 960px)').matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.5) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  }, [shown]);

  // ---------- Switching doors (keeps unfinished drafts in memory) ----------
  const choose = (key: HeroDoorKey) => {
    if (key === door) return;
    setDoor(key);
    setIntentMatch(null);
    resetGlobe();
  };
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

  // ---------- Intent matching (Blueprint Ch. 03 table; never shares/books/posts on Enter) ----------
  const runIntentMatch = (e?: FormEvent) => {
    e?.preventDefault();
    const raw = intentText.trim();
    const q = raw.toLowerCase();
    if (!q) {
      setIntentMatch(null);
      return;
    }

    if (q.includes('clean')) {
      setIntentMatch({
        title: 'Local cleaning & home services',
        note: 'Add your city or ZIP in Find help to check verified local pros or request a private quote.',
        actions: [
          {
            label: `Find help for “${raw}”`,
            run: () => {
              setHelpNeed(raw);
              setDoor('help');
              setIntentMatch(null);
            },
          },
        ],
      });
      return;
    }
    if (q.includes('sell') && marketplaceOpen) {
      setIntentMatch({
        title: 'Sell something nearby',
        note: 'Uses the personal listing composer (sign-in required before posting).',
        actions: [
          {
            label: 'Open Sell something',
            run: () => {
              setShopMode('sell');
              setDoor('shop');
              setIntentMatch(null);
            },
          },
        ],
      });
      return;
    }
    if (q.includes('move')) {
      setIntentMatch({
        title: 'Moving help or a private Task',
        note: 'Kept distinct from buying furniture — look up movers or draft a Task.',
        actions: [
          {
            label: 'Look up moving help',
            run: () => {
              setHelpNeed(raw);
              setDoor('help');
              setIntentMatch(null);
            },
          },
          ...(gigsOpen ? [{ label: 'Explore Tasks (/gigs)', run: () => router.push('/gigs') }] : []),
        ],
      });
      return;
    }
    if (q.includes('buy') || q.includes('couch') || q.includes('desk') || q.includes('furniture')) {
      setIntentMatch({
        title: 'Personal items and local shops stay separate',
        note: 'Choose whether you want a local store or a person selling nearby.',
        actions: [
          ...(marketplaceOpen
            ? [
                {
                  label: 'Buy from people nearby',
                  run: () => {
                    setShopMode('personal');
                    setDoor('shop');
                    setIntentMatch(null);
                  },
                },
              ]
            : []),
          {
            label: 'Shop local stores',
            run: () => {
              setShopMode('stores');
              setShopSearchText(raw.replace(/^buy\s+(a|an|some)?\s*/i, ''));
              setDoor('shop');
              setIntentMatch(null);
            },
          },
        ],
      });
      return;
    }
    if (q.includes('kid') || q.includes('saturday') || q.includes('weekend') || q.includes('plan') || q.includes('dinner') || q.includes('picnic')) {
      setIntentMatch({
        title: 'Explore local activities or start a private Plan',
        note: 'Browse public activities in your area or draft an invitation link you control.',
        actions: [
          {
            label: 'Explore this weekend nearby',
            run: () => {
              setExploreTime('This weekend');
              setDoor('explore');
              setIntentMatch(null);
            },
          },
          {
            label: 'Draft a private Plan',
            run: () => {
              setPlanTitle(raw);
              setDoor('plan');
              setIntentMatch(null);
            },
          },
        ],
      });
      return;
    }
    if (q.includes('house') || q.includes('home') || q.includes('address') || q.includes('radon') || q.includes('tax')) {
      setIntentMatch({
        title: 'Check a home’s public record',
        note: 'Free to look up · No account needed · We don’t sell your address.',
        actions: [
          {
            label: 'Switch to Check a home',
            run: () => {
              setDoor('address');
              setIntentMatch(null);
            },
          },
        ],
      });
      return;
    }
    if ((q.includes('card') || q.includes('birthday') || q.includes('thank')) && cardsOpen) {
      setIntentMatch({
        title: 'Send a keepsake card',
        note: 'Free to send by link — recipients open in any browser with no account.',
        actions: [
          {
            label: 'Choose a card',
            run: () => {
              setDoor('card');
              setIntentMatch(null);
            },
          },
        ],
      });
      return;
    }
    if (q.includes('bakery') || q.includes('bread') || q.includes('coffee') || q.includes('shop')) {
      setIntentMatch({
        title: `Two ways to explore “${raw}”`,
        note: 'Check verified local businesses or look for nearby pickup shops.',
        actions: [
          {
            label: 'Shop local stores',
            run: () => {
              setShopMode('stores');
              setShopSearchText(raw);
              setDoor('shop');
              setIntentMatch(null);
            },
          },
          {
            label: `Find “${raw}” in business directory`,
            run: () => {
              setHelpNeed(raw);
              setBizQuery({ q: raw, label: raw });
              setDoor('help');
              setIntentMatch(null);
            },
          },
        ],
      });
      return;
    }

    setIntentMatch({
      title: 'Which of these did you mean?',
      note: 'Your text stays editable — nothing is shared, posted or booked until you choose.',
      actions: [
        {
          label: `Search businesses for “${raw}”`,
          run: () => {
            setHelpNeed(raw);
            setBizQuery({ q: raw, label: raw });
            setDoor('help');
            setIntentMatch(null);
          },
        },
        {
          label: 'Explore an area',
          run: () => {
            setAreaInput(raw);
            setDoor('explore');
            setIntentMatch(null);
          },
        },
        {
          label: 'Check a home address',
          run: () => {
            setDoor('address');
            setIntentMatch(null);
          },
        },
      ],
    });
  };

  const facts = ready && data ? heroFacts(data) : [];
  const placeLine = submitted?.sample
    ? `${submitted.sample.name} · ${submitted.sample.pill}`
    : data?.place
      ? [data.place.address, data.place.city].filter(Boolean).join(', ')
      : submitted?.address;
  const canMap = Boolean(MAP_PUBLIC_TOKEN) && lat != null && lon != null;

  const intentPlaceholder =
    cardsOpen && marketplaceOpen
      ? 'Try “Cleaner Friday”, “Bakery”, “Buy a couch”, or “Birthday card”'
      : cardsOpen
        ? 'Try “Cleaner Friday”, “Bakery”, “Shop nearby”, or “Birthday card”'
        : marketplaceOpen
          ? 'Try “Cleaner Friday”, “Bakery”, “Buy a couch”, or “Saturday dinner”'
          : 'Try “Cleaner Friday”, “Bakery”, “Shop nearby”, or “Saturday dinner”';

  return (
    <div className={styles.heroGrid}>
      <div className={styles.heroCopy}>
        {intro}
        <div className={styles.launcher} id="try-pantopus">
          <div className={styles.promptHead}>
            <label htmlFor={`${baseId}-intent`} className={styles.promptTitle}>
              What would make today better?
            </label>
          </div>

          <form onSubmit={runIntentMatch} className={styles.intentRow} role="search" aria-label="What would make today better?">
            <div className={styles.intentInputWrap}>
              <input
                id={`${baseId}-intent`}
                type="text"
                className={styles.intentInput}
                value={intentText}
                onChange={(e) => {
                  setIntentText(e.target.value);
                  if (!e.target.value.trim()) setIntentMatch(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setIntentMatch(null);
                }}
                placeholder={intentPlaceholder}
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
                  }}
                >
                  ✕
                </button>
              ) : null}
            </div>
            <button type="submit" className={styles.intentGo}>
              Match
            </button>
          </form>

          {intentMatch ? (
            <div className={styles.intentBox} role="status" aria-live="polite">
              <div className={styles.intentBoxHead}>
                <strong>{intentMatch.title}</strong>
                <button type="button" className={styles.intentDismiss} aria-label="Close suggestions" onClick={() => setIntentMatch(null)}>
                  ✕
                </button>
              </div>
              <p>{intentMatch.note}</p>
              <div className={styles.intentActions}>
                {intentMatch.actions.map((a) => (
                  <button key={a.label} type="button" className={styles.sampleChip} onClick={a.run}>
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div
            className={styles.sixGrid}
            data-count={doors.length}
            role="tablist"
            aria-label={doors.length === 6 ? 'Six ways to start' : 'Ways to start'}
          >
            {doors.map((d, i) => (
              <button
                key={d.key}
                ref={(el) => {
                  tabs.current[i] = el;
                }}
                id={tabId(d.key)}
                type="button"
                role="tab"
                aria-selected={door === d.key}
                aria-controls={panelId}
                tabIndex={door === d.key ? 0 : -1}
                className={styles.choiceTile}
                onClick={() => choose(d.key)}
                onKeyDown={(e) => onTabKey(e, i)}
              >
                <span>{d.label}</span>
                <span className={styles.choiceCheck} aria-hidden="true">
                  {door === d.key ? '✓' : ''}
                </span>
              </button>
            ))}
          </div>

          <div ref={panelRef} id={panelId} role="tabpanel" aria-labelledby={tabId(door)} className={styles.doorPanel}>
            {/* 1. CHECK A HOME */}
            {door === 'address' && (
              <>
                <div className={styles.inputRow}>
                  <div className={home.field}>
                    <AddressAutocomplete
                      key={fieldKey}
                      initialValue={submitted?.sample?.address ?? picked?.sample?.address}
                      ariaLabel="Start typing a U.S. address"
                      placeholder="Start typing a U.S. address"
                      onSelect={(place) => {
                        const next = { address: place.label, lat: place.latitude, lon: place.longitude };
                        setPicked(next);
                        lookUp(next);
                      }}
                      onFallbackChange={setFallbackAddress}
                      onClear={() => {
                        setPicked(null);
                        if (submitted) closeAddress();
                      }}
                      onSubmit={goAddress}
                    />
                  </div>
                  <button type="button" className={styles.goBtn} onClick={goAddress}>
                    {looking ? 'Looking…' : 'See your place'}
                  </button>
                </div>
                <div className={styles.sampleRow}>
                  <span>Try a sample home:</span>
                  {ADDRESS_SAMPLES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={styles.sampleChip}
                      aria-pressed={submitted?.sample?.id === s.id}
                      onClick={() => trySample(s)}
                    >
                      {s.pill}
                    </button>
                  ))}
                </div>
                {submitted ? (
                  <div className={home.scanTrack} aria-hidden="true">
                    <div key={submitted.address} className={looking || facts.length ? home.scanBarRunning : home.scanBar} />
                  </div>
                ) : null}
                <p className={styles.doorNote}>
                  {looking ? (
                    <span className={home.heroStatus} role="status">
                      Reading public records, values and risks for this address…
                    </span>
                  ) : preview.isError ? (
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
                    <span>Free to look up · No account needed · We don’t sell your address</span>
                  )}
                </p>
              </>
            )}

            {/* 2. EXPLORE NEARBY */}
            {door === 'explore' && (
              <form onSubmit={(e) => submitExplore(e)} className={styles.doorForm}>
                <div className={styles.inputRow}>
                  <input
                    type="text"
                    className={home.doorInput}
                    value={areaInput}
                    onChange={(e) => setAreaInput(e.target.value)}
                    placeholder="City or ZIP code (e.g. Camas, WA)"
                    aria-label="City or ZIP code"
                    maxLength={80}
                  />
                  <button type="submit" className={styles.goBtn}>
                    Explore this area
                  </button>
                </div>
                <div className={styles.sampleRow}>
                  {EXPLORE_TIMES.map((tw) => (
                    <button
                      key={tw}
                      type="button"
                      className={styles.sampleChip}
                      aria-pressed={exploreTime === tw}
                      onClick={() => setExploreTime(tw)}
                    >
                      {tw}
                    </button>
                  ))}
                  <button type="button" className={styles.sampleChip} onClick={askMyLocation}>
                    Use my location
                  </button>
                </div>
                <div className={styles.exploreLinks}>
                  <Link href="/pulse">Explore Pulse →</Link>
                  <Link href={bizExploreOpen ? '/businesses/explore' : '/businesses'}>Find a business →</Link>
                  <Link href="/news">Local news →</Link>
                </div>
                <p className={styles.doorNote} aria-live="polite">
                  {locStatus ?? 'A city or ZIP is enough. Location access happens only if you tap Use my location.'}
                </p>
              </form>
            )}

            {/* 3. FIND HELP */}
            {door === 'help' && (
              <form onSubmit={goHelp} className={styles.doorForm}>
                <div className={styles.inputRow}>
                  <input
                    autoCorrect="off"
                    type="text"
                    className={home.doorInput}
                    value={helpNeed}
                    onChange={(e) => setHelpNeed(e.target.value)}
                    placeholder="What do you need help with? Or license #"
                    aria-label="What do you need help with?"
                    maxLength={100}
                  />
                  <input
                    type="text"
                    className={styles.areaInputSmall}
                    value={helpArea}
                    onChange={(e) => setHelpArea(e.target.value)}
                    placeholder="City or ZIP"
                    aria-label="City or ZIP"
                    maxLength={60}
                  />
                  <button type="submit" className={styles.goBtn}>
                    {bizSearching ? 'Checking…' : 'Find options'}
                  </button>
                </div>
                <div className={styles.sampleRow}>
                  <span>Quick lookup:</span>
                  {HELP_QUICK_CHIPS.map((c) => (
                    <button
                      key={c.label}
                      type="button"
                      className={styles.sampleChip}
                      aria-pressed={bizQuery?.q === c.q}
                      onClick={() => {
                        setHelpNeed(c.q);
                        const loc = parseCityState(helpArea);
                        setBizQuery({ q: c.q, city: loc.city ?? c.city, state: loc.state ?? c.state, label: c.queryLabel });
                      }}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <div className={styles.exploreLinks}>
                  <Link href="/businesses">Check a business or license →</Link>
                  {gigsOpen ? <Link href="/gigs">Post a task or Find work →</Link> : null}
                </div>
                <p className={styles.doorNote}>
                  {bizSearching ? (
                    <span className={home.heroStatus} role="status">
                      Checking {stats.businessesDisplay} U.S. businesses and {stats.registriesCount} public registries…
                    </span>
                  ) : bizPhoneBlocked ? (
                    <span role="status">Phone lookups require sign-in. Search by business name, service or license number instead.</span>
                  ) : bizSearch.isError ? (
                    <span role="alert">
                      {searchFailedText(bizSearch.error, 'We can’t check availability right now.')}{' '}
                      <button type="button" className={home.textBtn} onClick={() => void bizSearch.refetch()}>
                        Try again
                      </button>
                    </span>
                  ) : bizQuery && bizSearch.data && bizResults.length === 0 ? (
                    <span role="status">
                      No public match for “{bizQuery.label}”.{' '}
                      <Link href="/businesses" className={home.textBtn}>
                        Browse Businesses →
                      </Link>
                    </span>
                  ) : (
                    <span>
                      Searching never posts a public Task or messages a provider without your review.
                      {foundingText ? ` ${foundingText}` : ''}
                    </span>
                  )}
                </p>
              </form>
            )}

            {/* 4. BUY & SELL (Merchant stores vs Personal Marketplace kept visibly distinct) */}
            {door === 'shop' && (
              <div className={styles.doorForm}>
                <div className={styles.shopModeGrid} role="group" aria-label="Shopping paths">
                  <button
                    type="button"
                    className={styles.shopModeCard}
                    aria-pressed={shopMode === 'stores'}
                    onClick={() => setShopMode('stores')}
                  >
                    <strong>Shop local stores</strong>
                    <span>Merchant pickups &amp; branches</span>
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
                  <form
                    className={styles.inputRow}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const q = shopSearchText.trim();
                      router.push(q ? `/businesses?q=${encodeURIComponent(q)}` : bizExploreOpen ? '/businesses/explore' : '/businesses');
                    }}
                  >
                    <input
                      type="text"
                      className={home.doorInput}
                      value={shopSearchText}
                      onChange={(e) => setShopSearchText(e.target.value)}
                      placeholder="Bakery, coffee, bookstore, florist…"
                      aria-label="Search local stores"
                      maxLength={80}
                    />
                    <button type="submit" className={styles.goBtn}>
                      Find local shops →
                    </button>
                  </form>
                ) : shopMode === 'personal' ? (
                  <div className={styles.inputRow}>
                    <Link href="/marketplace" className={styles.goBtn}>
                      Browse personal Marketplace →
                    </Link>
                  </div>
                ) : (
                  <div className={styles.inputRow}>
                    <Link href="/login?redirectTo=%2Fapp%2Fmarketplace%3Fcreate%3Dtrue" className={styles.goBtn}>
                      Sign in to sell something →
                    </Link>
                  </div>
                )}

                <p className={styles.doorNote}>
                  {shopMode === 'stores'
                    ? 'Merchant stores show their own branch, pickup window and checkout terms — kept separate from personal listings.'
                    : shopMode === 'personal'
                      ? 'Personal items show condition, approximate area and personal handoff terms — distinct from shop orders.'
                      : 'Sign in is required before opening the personal listing composer. Nothing publishes until you confirm.'}
                </p>
              </div>
            )}

            {/* 5. MAKE PLANS */}
            {door === 'plan' && (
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

            {/* 6. SEND A CARD */}
            {door === 'card' && cardsOpen && (
              <div className={styles.doorForm}>
                <div className={styles.inputRow}>
                  <input
                    type="text"
                    className={home.doorInput}
                    value={cardWho}
                    onChange={(e) => setCardWho(e.target.value)}
                    placeholder="Who are you thinking of?"
                    aria-label="Who are you thinking of?"
                    maxLength={80}
                  />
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
                <div className={styles.sampleRow}>
                  <span>Occasions:</span>
                  {CARD_QUICK_OCCASIONS.map((occ) => (
                    <Link key={occ} href={occ === 'Birthday' ? '/cards/birthday' : occ === 'Thank you' ? '/cards/thank-you' : '/cards'} className={styles.sampleChip}>
                      {occ}
                    </Link>
                  ))}
                </div>
                <p className={styles.doorNote}>
                  {stats.cardsCatalogDisplay} keepsake cards, free to send by link. Opens on a real table in any browser — never a marketing audience.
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
        {/* Address Preview Result */}
        {ready && submitted ? (
          <section className={styles.result} aria-live="polite" aria-label={`Public preview of ${placeLine}`}>
            <div className={styles.resultHead}>
              <span>Live public preview</span>
              <button type="button" className={styles.resultClose} onClick={closeAddress} aria-label="Close the preview">
                ✕
              </button>
            </div>
            <span className={styles.resultTitle}>{placeLine}</span>
            {submitted.sample ? <span className={styles.resultNote}>A public building, looked up live as a sample.</span> : null}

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
              <Link href={startHref(submitted.address)} className={styles.goldBtn}>
                View the full record →
              </Link>
            </div>
          </section>
        ) : null}

        {/* Explore Nearby Result */}
        {door === 'explore' && areaSubmitted ? (
          <section className={styles.result} aria-live="polite" aria-label={`Explore ${areaSubmitted}`}>
            <div className={styles.resultHead}>
              <span>Area preview · {exploreTime}</span>
              <button
                type="button"
                className={styles.resultClose}
                onClick={() => {
                  setAreaSubmitted(null);
                  announceSelectedArea(null);
                  resetGlobe();
                }}
                aria-label="Close area preview"
              >
                ✕
              </button>
            </div>
            <span className={styles.resultTitle}>{areaSubmitted}</span>
            <span className={styles.resultNote}>Public area scope only — no private residences shown.</span>
            {areaBizSearch.isFetching && !areaBizSearch.data ? (
              <span className={styles.resultNote}>Checking public listings in {areaSubmitted}…</span>
            ) : areaMatches.length > 0 ? (
              areaMatches.map((b, i) => (
                <div key={b.candidate_id} className={home.fact} style={{ '--delay': `${i * 0.12}s` } as CSSProperties}>
                  <div className={home.factText}>
                    <span className={home.factLabel}>
                      {b.already_claimed ? 'On Pantopus' : 'Registry record · Unclaimed'}
                      {b.city ? ` · ${[b.city, b.state].filter(Boolean).join(', ')}` : ''}
                    </span>
                    <span className={home.factValue}>{b.name}</span>
                    <Link href={claimHref(b)} className={home.doorBizAction}>
                      {b.already_claimed && b.claimed_username ? `View /b/${b.claimed_username} →` : 'View record or claim →'}
                    </Link>
                  </div>
                </div>
              ))
            ) : (
              <span className={styles.resultNote}>Explore public Pulse posts, local news, or search the full business directory for {areaSubmitted}.</span>
            )}
            <div className={styles.resultActions}>
              <Link href="/pulse" className={styles.goldBtn}>
                Explore Pulse →
              </Link>
              <Link href={businessesHref({ q: parsedArea.city || areaSubmitted, city: parsedArea.city, state: parsedArea.state, label: areaSubmitted })} className={styles.ghostBtn}>
                Businesses
              </Link>
            </div>
          </section>
        ) : null}

        {/* Find Help / Business Lookup Result */}
        {door === 'help' && bizQuery && bizResults.length > 0 ? (
          <section className={styles.result} aria-live="polite" aria-label={`Public matches for ${bizQuery.label}`}>
            <div className={styles.resultHead}>
              <span>Public record matches</span>
              <button type="button" className={styles.resultClose} onClick={closeBusiness} aria-label="Close the matches">
                ✕
              </button>
            </div>
            <span className={styles.resultTitle}>{bizQuery.label}</span>
            <span className={styles.resultNote}>Claimed businesses on Pantopus and unclaimed public registry records are labeled separately.</span>
            {bizResults.map((b, i) => {
              const place = [b.city, b.state].filter(Boolean).join(', ');
              const badgeLine = b.badges.map((x) => (x.status ? `${x.label} (${x.status})` : x.label)).join(' · ');
              return (
                <div key={b.candidate_id} className={home.fact} style={{ '--delay': `${i * 0.15}s` } as CSSProperties}>
                  <div className={home.factText}>
                    <span className={home.factLabel}>
                      {b.already_claimed ? 'On Pantopus · Claimed' : 'Registry record · Unclaimed'}
                      {place ? ` · ${place}` : ''}
                    </span>
                    <span className={home.factValue}>{b.name}</span>
                    {badgeLine ? <span className={home.factSource}>{badgeLine}</span> : null}
                    <Link href={claimHref(b)} className={home.doorBizAction}>
                      {b.already_claimed && b.claimed_username ? `View /b/${b.claimed_username} →` : 'View record · Is this yours? Claim free →'}
                    </Link>
                  </div>
                </div>
              );
            })}
            <div className={styles.resultActions}>
              <Link href={businessesHref(bizQuery)} className={styles.goldBtn}>
                See every match →
              </Link>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
