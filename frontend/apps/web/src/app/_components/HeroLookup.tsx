'use client';

// ============================================================
// The hero's 4-door launcher (docs/product/homepage-redesign/DESIGN.md, section 3.2): the four driving engines,
// playable over the night sky with no sign-up wall.
//   1. Check an address  AddressAutocomplete, or one tap on a sample, then three sourced facts and the photo from
//                        above (GET /api/public/place, then the free repeat GET /api/public/home-record) → /start
//   2. Make a plan       a title and an occasion → /plans?title=&occasion= (PublicPlanBuilder reads both)
//   3. Send a card       three stamps, the near days first, each → its own page; the button → /cards
//   4. Check a business  live signed-out search of the public catalog and registries, or one tap on a sample →
//                        claim links and /businesses
//
// A door that finds a place turns the Earth behind the page toward it (globeFocus.ts). The address door keeps the
// funnel as it was: `t0_preview_viewed` with `surface: 'home'`, the route kept unless a mailed card already set one,
// and a slow preview hands over to /start after 2.5 s. Mapbox loads only on "Explore on 3D map" (HeroMap3D).
//
// Every number it shows comes from HomePageData (lib/site/homePageData.ts), never typed here.
// ============================================================

import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import AddressAutocomplete from '@/components/place/AddressAutocomplete';
import { lookupLimitMessage } from '@/components/place/lookupLimit';
import { MAP_PUBLIC_TOKEN } from '@/components/map/constants';
import { searchFailedText } from '@/lib/searchText';
import type { HomePageData } from '@/lib/site/homePageData';
import type { OccasionPillId, SeasonalSpotlight } from './seasonalSpotlight';
import ScaleGlyph from './ScaleGlyph';
import { heroFacts, scaleWord } from './heroFacts';
import { focusGlobe, resetGlobe } from './globeFocus';
import { stateCenter } from './stateCenters';
import home from './home.module.css';
import styles from './homeShell.module.css';

// Fetched only when someone asks for the 3D map.
const HeroMap3D = dynamic(() => import('./HeroMap3D'), {
  ssr: false,
  loading: () => <div className={styles.map3d} aria-hidden="true" />,
});

const LOOKUP_PATIENCE_MS = 2500;

type DoorKey = 'address' | 'plan' | 'card' | 'business';

const DOORS: { key: DoorKey; label: string }[] = [
  { key: 'address', label: 'Check an address' },
  { key: 'plan', label: 'Make a plan' },
  { key: 'card', label: 'Send a card' },
  { key: 'business', label: 'Check a business' },
];

/**
 * One tap to a real preview. Each is a public building, never a person's home (CONTRACT.md, section 5.4): the page
 * looks it up live like any typed address. `lat`/`lon` turn the Earth at once, before the preview arrives.
 */
const ADDRESS_SAMPLES = [
  { id: 'camas', pill: 'Camas, WA', name: 'Camas City Hall', address: '616 NE 4th Ave, Camas, WA 98607', lat: 45.5873, lon: -122.4012 },
  { id: 'austin', pill: 'Austin, TX', name: 'Texas State Capitol', address: '1100 Congress Ave, Austin, TX 78701', lat: 30.2747, lon: -97.7404 },
  { id: 'brooklyn', pill: 'Brooklyn, NY', name: 'Brooklyn Borough Hall', address: '209 Joralemon St, Brooklyn, NY 11201', lat: 40.6928, lon: -73.9903 },
] as const;
type AddressSample = (typeof ADDRESS_SAMPLES)[number];

interface BusinessQuery {
  q: string;
  city?: string;
  state?: string;
  /** How the search is named over its results. */
  label: string;
}

/** One tap to a live business search: a trade in a state, a kind of shop in a city, a state license number. */
const BUSINESS_SAMPLES: Array<BusinessQuery & { pill: string }> = [
  { pill: 'HVAC · Seattle', q: 'HVAC', city: 'Seattle', state: 'WA', label: 'HVAC in Seattle, WA' },
  { pill: 'Coffee · Portland', q: 'coffee', city: 'Portland', state: 'OR', label: 'Coffee in Portland, OR' },
  { pill: 'State license #', q: 'SERVIFH928J4', label: 'WA L&I license SERVIFH928J4' },
];

/** PublicPlanBuilder's occasions (components/plans/PublicPlanBuilder.tsx), so /plans opens on the one picked. */
const PLAN_OCCASIONS = ['Dinner', 'Birthday', 'Potluck', 'Playdate', 'Watch party', 'Pickleball'] as const;

interface Submitted {
  address: string;
  lat?: number;
  lon?: number;
  sample?: AddressSample;
}

function startHref(label: string): string {
  return `/start?address=${encodeURIComponent(label)}`;
}

function businessesHref(query: BusinessQuery): string {
  const qs = new URLSearchParams({ q: query.q });
  if (query.city) qs.set('city', query.city);
  if (query.state) qs.set('state', query.state);
  return `/businesses?${qs.toString()}`;
}

function claimHref(c: api.businesses.PublicBusinessSearchCandidate): string {
  if (c.already_claimed && c.claimed_username) return `/b/${encodeURIComponent(c.claimed_username)}`;
  const dest = c.claim_candidate_id
    ? `/app/business/new?claim_candidate_id=${encodeURIComponent(c.claim_candidate_id)}&name=${encodeURIComponent(c.name)}`
    : `/app/business/new?name=${encodeURIComponent(c.name)}`;
  return api.hasActiveSession() ? dest : `/register?redirectTo=${encodeURIComponent(dest)}`;
}

/** The card door's three tiles while its stamps can't be read: the season's card, then the photo and travelling cards, all opening /cards. */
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
  /** The card door's stamps, each straight to its card (homePageData); none while they can't be read. */
  cardStamps?: HomePageData['cardStamps'];
  /** What founding gives a business, in the server's words (lib/site/businessFees). */
  foundingText?: string;
  /** The hero's words over the doors (server-rendered by HomeHero). */
  intro: ReactNode;
  /** The row under the doors: the film and the promise. */
  meta: ReactNode;
}

/**
 * The hero's two columns: the words, the doors and the film on the left; a door's live result on the right. The result
 * has a column of its own so it never moves the doors when it opens.
 */
export default function HeroLookup({ stats, spotlight, cardStamps = [], foundingText, intro, meta }: HeroLookupProps) {
  const router = useRouter();
  const [door, setDoor] = useState<DoorKey>('address');
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();
  const tabId = (key: DoorKey) => `${baseId}-tab-${key}`;
  const panelId = `${baseId}-panel`;

  // ---------- Door 1: the address ----------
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

  // The photo from above: the same address again (a person's own repeat within ten minutes costs no lookup), asked
  // only once the preview is in.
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

  // A slow preview shouldn't keep anyone waiting on the homepage.
  useEffect(() => {
    if (door !== 'address' || !submitted || !looking) return;
    const id = window.setTimeout(() => router.push(startHref(submitted.address)), LOOKUP_PATIENCE_MS);
    return () => window.clearTimeout(id);
  }, [door, submitted, looking, router]);

  // Funnel: a preview seen on the homepage. The route is kept unless an earlier visit (a mailed card's ?r=) set one.
  const status = data?.status ?? null;
  useEffect(() => {
    if (!submitted || !status) return;
    if (!api.getFunnelRoute()) api.rememberFunnelRoute('home');
    api.recordFunnelEvent('t0_preview_viewed', { status, surface: 'home' });
  }, [submitted, status]);

  // Turn the Earth to the address as soon as there is a point; name it once the preview says where it is.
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

  // ---------- Door 2: a plan ----------
  const [planTitle, setPlanTitle] = useState('');
  const [planOccasion, setPlanOccasion] = useState<string>('Dinner');
  const goPlan = (e: FormEvent) => {
    e.preventDefault();
    const qs = new URLSearchParams();
    if (planTitle.trim()) qs.set('title', planTitle.trim());
    if (planOccasion) qs.set('occasion', planOccasion);
    router.push(`/plans?${qs.toString()}`);
  };

  // ---------- Door 4: a business ----------
  const [bizInput, setBizInput] = useState('');
  const [bizQuery, setBizQuery] = useState<BusinessQuery | null>(null);
  const bizSearch = useQuery({
    queryKey: ['public', 'businesses', 'find', bizQuery?.q, bizQuery?.city, bizQuery?.state],
    queryFn: () => api.businesses.findPublicBusinesses({ q: bizQuery!.q, city: bizQuery!.city, state: bizQuery!.state }),
    enabled: door === 'business' && !!bizQuery && bizQuery.q.trim().length >= 2,
    staleTime: 60 * 1000,
    retry: false,
  });
  const bizSearching = door === 'business' && !!bizQuery && bizSearch.isFetching && !bizSearch.data;
  const bizResults = door === 'business' && bizQuery ? (bizSearch.data?.results ?? []).slice(0, 3) : [];
  const bizPhoneBlocked = door === 'business' && Boolean(bizSearch.data?.phone_requires_signin);

  // Turn the Earth to the first match's state (a public record gives a city and state, not a point).
  const firstPlace = bizResults.find((b) => stateCenter(b.state));
  useEffect(() => {
    if (!firstPlace) return;
    const center = stateCenter(firstPlace.state);
    if (!center) return;
    focusGlobe({ ...center, zoom: 'region', label: [firstPlace.city, firstPlace.state].filter(Boolean).join(', ') });
  }, [firstPlace]);

  const goBusiness = (e: FormEvent) => {
    e.preventDefault();
    const q = bizInput.trim();
    if (!q) {
      router.push('/businesses');
    } else if (bizQuery?.q === q && !bizQuery.city && !bizQuery.state && bizSearch.data) {
      router.push(businessesHref(bizQuery));
    } else {
      setBizQuery({ q, label: q });
    }
  };
  const closeBusiness = () => {
    setBizQuery(null);
    resetGlobe();
  };

  // Narrow screens put the result under the doors, usually below the fold: bring it up, so a tap on a sample or
  // "See your place" is answered where the person is looking. Wide ones open it beside the doors and move nothing.
  const slot = useRef<HTMLDivElement>(null);
  const shown = ready && submitted ? submitted.address : bizQuery && bizResults.length > 0 ? bizQuery.label : null;
  useEffect(() => {
    const el = slot.current;
    if (!shown || !el || window.matchMedia('(min-width: 960px)').matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.5) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  }, [shown]);

  // ---------- the doors ----------
  const choose = (key: DoorKey) => {
    if (key === door) return;
    setDoor(key);
    resetGlobe();
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = DOORS.length - 1;
    const to = e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
        : e.key === 'Home' ? 0
          : e.key === 'End' ? last
            : -1;
    if (to < 0) return;
    e.preventDefault();
    choose(DOORS[to].key);
    tabs.current[to]?.focus();
  };

  const facts = ready && data ? heroFacts(data) : [];
  const placeLine = submitted?.sample
    ? `${submitted.sample.name} · ${submitted.sample.pill}`
    : data?.place
      ? [data.place.address, data.place.city].filter(Boolean).join(', ')
      : submitted?.address;
  const canMap = Boolean(MAP_PUBLIC_TOKEN) && lat != null && lon != null;

  return (
    <div className={styles.heroGrid}>
      <div className={styles.heroCopy}>
        {intro}
        <div className={styles.launcher} id="try-pantopus">
          <div className={styles.doorBar} role="tablist" aria-label="Choose what to try first">
            {DOORS.map((d, i) => (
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
                className={styles.doorPill}
                onClick={() => choose(d.key)}
                onKeyDown={(e) => onTabKey(e, i)}
              >
                {d.label}
              </button>
            ))}
          </div>

          <div id={panelId} role="tabpanel" aria-labelledby={tabId(door)} className={styles.doorPanel}>
            {door === 'address' && (
              <>
                <div className={styles.inputRow}>
                  <div className={home.field}>
                    <AddressAutocomplete
                      key={fieldKey}
                      initialValue={submitted?.sample?.address ?? picked?.sample?.address}
                      ariaLabel="Your address"
                      placeholder="Start typing any U.S. address"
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
                  <span>Try a real preview:</span>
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
                    <span className={home.heroStatus} role="status">Reading public records, values and risks for this address…</span>
                  ) : preview.isError ? (
                    <span role="alert">
                      {lookupLimitMessage(preview.error) ?? (
                        <>
                          We couldn’t load this address just now.{' '}
                          <button type="button" className={home.textBtn} onClick={() => preview.refetch()}>Try again</button>
                        </>
                      )}
                    </span>
                  ) : data?.status === 'could_not_place' ? (
                    <span role="alert">We couldn’t find that address. Adding the city and state usually does it.</span>
                  ) : data?.status === 'unsupported_region' ? (
                    <span role="alert">Home records are U.S.-only for now. Facts and risks come from U.S. public sources.</span>
                  ) : (
                    <span>Up to {stats.homeFactsMax} facts about one home from the county’s own record, with risks from FEMA, EPA and USGS.</span>
                  )}
                </p>
              </>
            )}

            {door === 'plan' && (
              <form onSubmit={goPlan} className={styles.doorForm}>
                <div className={styles.inputRow}>
                  <input
                    type="text"
                    className={home.doorInput}
                    value={planTitle}
                    onChange={(e) => setPlanTitle(e.target.value)}
                    placeholder="Friday taco night, Maya’s birthday, pickleball…"
                    aria-label="Plan title"
                    maxLength={120}
                  />
                  <button type="submit" className={styles.goBtn}>
                    Draft invite link →
                  </button>
                </div>
                <div className={styles.sampleRow} role="group" aria-label="Occasion">
                  <span>Occasion:</span>
                  {PLAN_OCCASIONS.map((occ) => (
                    <button key={occ} type="button" className={styles.sampleChip} aria-pressed={planOccasion === occ} onClick={() => setPlanOccasion(occ)}>
                      {occ}
                    </button>
                  ))}
                </div>
                <p className={styles.doorNote}>Bring list, date poll and chip-in included. Guests RSVP from one link, with no app.</p>
              </form>
            )}

            {door === 'card' && (
              <div className={styles.doorForm}>
                <div className={styles.cardTiles}>
                  {cardStamps.map((one) => (
                    <Link key={one.href} href={one.href} className={`${styles.cardTile} ${styles.stampTile}`} data-testid={`heroStamp.${one.href.split('/').pop()}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/holiday-cards/table/${one.stamp}`} alt="" width={242} height={300} loading="lazy" />
                      <span><b>{one.title}</b>{one.line}</span>
                    </Link>
                  ))}
                  {cardStamps.length ? null : cardTiles(spotlight, stats.mailDeliveryTime).map((tile) => (
                    <Link key={tile.title} href="/cards" className={styles.cardTile}>
                      <b>{tile.title}</b>
                      <span>{tile.sub}</span>
                    </Link>
                  ))}
                </div>
                <div className={styles.inputRow}>
                  <Link href="/cards" className={styles.goBtn}>
                    Pick a card &amp; write a note →
                  </Link>
                </div>
                <p className={styles.doorNote}>
                  {stats.cardsCatalogDisplay} cards, free to send by link. They open on a real table in any browser, with no account.
                </p>
              </div>
            )}

            {door === 'business' && (
              <form onSubmit={goBusiness} className={styles.doorForm}>
                <div className={styles.inputRow}>
                  <input
                    autoCorrect="off"
                    type="text"
                    className={home.doorInput}
                    value={bizInput}
                    onChange={(e) => setBizInput(e.target.value)}
                    placeholder="Type any business name or state license #"
                    aria-label="Search U.S. businesses"
                    maxLength={100}
                  />
                  <button type="submit" className={styles.goBtn}>
                    {bizSearching ? 'Searching…' : 'Check record'}
                  </button>
                </div>
                <div className={styles.sampleRow}>
                  <span>Try live lookup:</span>
                  {BUSINESS_SAMPLES.map((s) => (
                    <button
                      key={s.pill}
                      type="button"
                      className={styles.sampleChip}
                      aria-pressed={bizQuery?.label === s.label}
                      onClick={() => {
                        setBizInput(s.q);
                        setBizQuery({ q: s.q, city: s.city, state: s.state, label: s.label });
                      }}
                    >
                      {s.pill}
                    </button>
                  ))}
                </div>
                <p className={styles.doorNote}>
                  {bizSearching ? (
                    <span className={home.heroStatus} role="status">
                      Searching {stats.businessesDisplay} U.S. businesses and {stats.registriesCount} public registries…
                    </span>
                  ) : bizPhoneBlocked ? (
                    <span role="status">Phone searches need you signed in. Search by business name or license number instead.</span>
                  ) : bizSearch.isError ? (
                    <span role="alert">
                      {searchFailedText(bizSearch.error, 'Couldn’t search right now.')}{' '}
                      <button type="button" className={home.textBtn} onClick={() => void bizSearch.refetch()}>Try again</button>
                    </span>
                  ) : bizQuery && bizSearch.data && bizResults.length === 0 ? (
                    <span role="status">
                      No public match for “{bizQuery.label}”.{' '}
                      <Link href="/list-your-business" className={home.textBtn}>List your business free →</Link>
                    </span>
                  ) : (
                    <span>
                      {stats.businessesDisplay} businesses and {stats.registriesCount} public registries. Nobody pays to rank.
                      {foundingText ? ` ${foundingText}` : ''}
                    </span>
                  )}
                </p>
              </form>
            )}
          </div>
        </div>
        {meta}
      </div>

      {/* Where the stage brings a looked-up place to rest (stage/HomeStage.tsx): the open sky beside the headline. */}
      <span className={styles.globeSpot} data-globe-spot="" aria-hidden="true" />

      <div ref={slot} className={styles.resultSlot}>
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
                  {/* Our own API's picture of the block (services/homeRecord/aerial.js), already sized. */}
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
                See everything for this address →
              </Link>
            </div>
          </section>
        ) : null}

        {door === 'business' && bizQuery && bizResults.length > 0 ? (
          <section className={styles.result} aria-live="polite" aria-label={`Public record matches for ${bizQuery.label}`}>
            <div className={styles.resultHead}>
              <span>Public record matches</span>
              <button type="button" className={styles.resultClose} onClick={closeBusiness} aria-label="Close the matches">
                ✕
              </button>
            </div>
            <span className={styles.resultTitle}>{bizQuery.label}</span>
            {bizResults.map((b, i) => {
              const place = [b.city, b.state].filter(Boolean).join(', ');
              const badgeLine = b.badges.map((x) => (x.status ? `${x.label} (${x.status})` : x.label)).join(' · ');
              return (
                <div key={b.candidate_id} className={home.fact} style={{ '--delay': `${i * 0.15}s` } as CSSProperties}>
                  <div className={home.factText}>
                    <span className={home.factLabel}>
                      {b.already_claimed ? 'On Pantopus' : 'Unclaimed listing'}
                      {place ? ` · ${place}` : ''}
                    </span>
                    <span className={home.factValue}>{b.name}</span>
                    {badgeLine ? <span className={home.factSource}>{badgeLine}</span> : null}
                    <Link href={claimHref(b)} className={home.doorBizAction}>
                      {b.already_claimed && b.claimed_username ? `View /b/${b.claimed_username} →` : 'This is mine: claim it free →'}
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
