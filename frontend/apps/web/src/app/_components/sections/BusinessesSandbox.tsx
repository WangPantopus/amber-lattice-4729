'use client';

// Area 6 · Level 2 · The street sandbox (Pantopus Homepage Blueprint v1, Ch. 05).
//
// Single row of three directly selectable choices (no second row of hidden tabs):
//   1. Shop nearby   — Saturday sourdough box (illustrative), sold-out recovery + Personal Marketplace links
//   2. Find help     — Recurring cleaning (initial vs ongoing, repeat OFF by default), slot conflict + Tasks/Find work
//   3. Save together — Conditional Crew Day comparison (illustrative & gated), rain/shortfall withdrawal
//
// Desktop pairs the active card with the synced illustrative town map; mobile puts the map behind "Show on map".
// Below, preserves live business/license search (api.businesses.findPublicBusinesses), credibility legend,
// and an expandable "How booking & payment work" walkthrough carrying live server fees.

import { useState, type CSSProperties, type FormEvent } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { searchFailedText } from '@/lib/searchText';
import { tabKeyDown } from './sandboxTabs';
import styles from './businesses.module.css';

export interface BusinessFeeCopy {
  read: boolean;
  giftCards: boolean;
  claim: string[];
  steps: [string[], string[], string[], string[]];
}

type StreetJob = 'shop' | 'help' | 'crew';
const STREET_TABS: { key: StreetJob; label: string }[] = [
  { key: 'shop', label: 'Shop nearby' },
  { key: 'help', label: 'Find help' },
  { key: 'crew', label: 'Save together' },
];
const STREET_KEYS = STREET_TABS.map((t) => t.key);

interface StreetPin {
  id: StreetJob;
  name: string;
  sub: string;
  area?: boolean;
  x: number;
  y: number;
  mx: number;
  my: number;
  caption: string;
}

const STREET_PINS: StreetPin[] = [
  {
    id: 'shop',
    name: 'Eastside Bakery · $18',
    sub: 'Downtown branch · pickup Sat 9–11 AM',
    x: 31,
    y: 38,
    mx: 34,
    my: 34,
    caption: 'Highlighted: Eastside Bakery (Downtown branch). Quantities shown are illustrative examples.',
  },
  {
    id: 'help',
    name: 'Clearbrook Cleaning',
    sub: 'Service area · verified local provider',
    x: 62,
    y: 28,
    mx: 66,
    my: 26,
    caption: 'Highlighted: Clearbrook Home Cleaning. Approximate area used until a confirmed booking needs an address.',
  },
  {
    id: 'crew',
    name: 'Window Crew · Area only',
    sub: 'Home-based & mobile crew — no street pinned',
    area: true,
    x: 68,
    y: 68,
    mx: 64,
    my: 72,
    caption: 'Highlighted: Window Crew service area (dashed zone). Neighbor addresses and attendance lists are never shown.',
  },
];

const LOOP_STEPS = [
  {
    kicker: 'Step 1 · Ask & quote',
    title: 'Ask in chat or review an opening',
    detail: 'Itemized quotes, optional deposits, or fixed pickup/visit totals — all terms shown before you agree.',
  },
  {
    kicker: 'Step 2 · Book or order',
    title: 'Confirm scope, stock & cutoff',
    detail: 'Stock, price and availability recheck right before checkout. Repeat schedules stay off unless you opt in.',
  },
  {
    kicker: 'Step 3 · Pay in any browser',
    title: 'Guest checkout — no account needed',
    detail: 'Pay by card, Apple Pay or Google Pay via link, counter QR or in-chat invoice. Receipt arrives by email.',
  },
  {
    kicker: 'Step 4 · Verified reviews & payouts',
    title: 'Only paying customers review',
    detail: 'Verified reviews tie back to settled payments. Funds settle to the business’s bank with a clear statement.',
  },
] as const;

function claimHref(c: api.businesses.PublicBusinessSearchCandidate): string {
  if (c.already_claimed && c.claimed_username) return `/b/${encodeURIComponent(c.claimed_username)}`;
  const dest = c.claim_candidate_id
    ? `/app/business/new?claim_candidate_id=${encodeURIComponent(c.claim_candidate_id)}&name=${encodeURIComponent(c.name)}`
    : `/app/business/new?name=${encodeURIComponent(c.name)}`;
  return api.hasActiveSession() ? dest : `/register?redirectTo=${encodeURIComponent(dest)}`;
}

export default function BusinessesSandbox({
  businessSourcesLabel,
  fees,
}: {
  businessSourcesLabel: string;
  fees: BusinessFeeCopy;
}) {
  const [job, setJob] = useState<StreetJob>('shop');
  const [shopSoldOut, setShopSoldOut] = useState(false);
  const [helpSlotTaken, setHelpSlotTaken] = useState(false);
  const [crewShortfall, setCrewShortfall] = useState(false);
  const [sampleFeedback, setSampleFeedback] = useState<Partial<Record<StreetJob, string>>>({});
  const [mobileMapOpen, setMobileMapOpen] = useState(false);
  const [payWalkOpen, setPayWalkOpen] = useState(false);
  const [loopStep, setLoopStep] = useState<0 | 1 | 2 | 3>(0);

  // Live business / license lookup
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const search = useQuery({
    queryKey: ['public', 'businesses', 'find', query],
    queryFn: () => api.businesses.findPublicBusinesses({ q: query }),
    enabled: query.trim().length >= 2,
    staleTime: 60 * 1000,
    retry: false,
  });
  const searching = query.trim().length >= 2 && search.isFetching && !search.data;
  const results = (search.data?.results ?? []).slice(0, 3);

  const submitLookup = (e: FormEvent) => {
    e.preventDefault();
    setQuery(input.trim());
  };

  const marketplaceOpen = !isLaunchCutPath('/marketplace');
  const gigsOpen = !isLaunchCutPath('/gigs');
  const bizExploreOpen = !isLaunchCutPath('/businesses/explore');
  const activePin = STREET_PINS.find((p) => p.id === job) ?? STREET_PINS[0];

  const markDemo = (key: StreetJob, text: string) =>
    setSampleFeedback((prev) => ({ ...prev, [key]: text }));

  return (
    <div className={styles.sandbox}>
      {/* Single row of 3 direct choices */}
      <div
        className={styles.tabs}
        role="tablist"
        aria-label="Three ways to get things done nearby"
        onKeyDown={(e) => tabKeyDown(e, STREET_KEYS, job, setJob)}
      >
        {STREET_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`street-tab-${t.key}`}
            aria-controls={`street-panel-${t.key}`}
            aria-selected={job === t.key}
            tabIndex={job === t.key ? 0 : -1}
            className={styles.tab}
            onClick={() => setJob(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Main split: active job card + synced illustrative town map */}
      <div className={styles.streetPanel}>
        <div className={styles.split}>
          {/* Left: active job outcome card */}
          <div
            role="tabpanel"
            id={`street-panel-${job}`}
            aria-labelledby={`street-tab-${job}`}
            className={styles.trustCard}
            aria-live="polite"
          >
            {job === 'shop' ? (
              <>
                <div className={styles.trustTop}>
                  <div>
                    <span className={styles.kickerGold}>Illustrative example · Shop nearby</span>
                    <h3 className={styles.cardTitle}>Eastside Bakery · Saturday sourdough box</h3>
                  </div>
                  <span className={shopSoldOut ? styles.badgeWarn : styles.verified}>
                    {shopSoldOut ? 'Batch sold out' : '6 boxes left (example)'}
                  </span>
                </div>

                <div className={styles.hours}>
                  <b>$18 total · Pickup Saturday 9–11 AM · Order by Friday, 6 PM</b>
                  <span>Downtown Camas branch · Payment taken by Eastside Bakery · Exact stock rechecked at checkout</span>
                </div>

                {shopSoldOut ? (
                  <div className={styles.stateBox}>
                    <strong>This batch sold out.</strong>
                    <span>
                      Next confirmed date: <b>Saturday, Jan 10 (9–11 AM)</b>. Pantopus never silently transfers your
                      basket or coupon to another seller.
                    </span>
                  </div>
                ) : (
                  <p className={styles.detail}>
                    Opens the exact branch, item and cutoff. Pay as a guest in any browser — and if you come back next
                    week, every reorder starts with a fresh review of price and stock.
                  </p>
                )}

                <div className={styles.streetBtnRow}>
                  <button
                    type="button"
                    className={styles.btnGoldSmall}
                    onClick={() =>
                      markDemo(
                        'shop',
                        shopSoldOut
                          ? 'Example complete: watch drafted for next Saturday’s batch. Nothing was reserved or charged.'
                          : 'Example complete: real pickup rechecks live stock, fees and cutoff before guest checkout.',
                      )
                    }
                  >
                    {shopSoldOut ? 'Watch next Saturday’s batch' : 'Review pickup'}
                  </button>
                  <button
                    type="button"
                    className={styles.chip}
                    aria-pressed={shopSoldOut}
                    onClick={() => {
                      setShopSoldOut((v) => !v);
                      markDemo('shop', '');
                    }}
                  >
                    {shopSoldOut ? 'Show in-stock example' : 'What if it sells out?'}
                  </button>
                </div>

                {sampleFeedback.shop ? <p className={styles.demoDone}>{sampleFeedback.shop}</p> : null}

                <div className={styles.distinctRow}>
                  <Link href="/pickup">Check live local pickups →</Link>
                  {marketplaceOpen ? (
                    <>
                      <Link href="/marketplace">Personal Marketplace →</Link>
                      <Link href="/login?redirectTo=%2Fapp%2Fmarketplace%3Fcreate%3Dtrue">Sell something →</Link>
                    </>
                  ) : null}
                </div>
              </>
            ) : job === 'help' ? (
              <>
                <div className={styles.trustTop}>
                  <div>
                    <span className={styles.kickerGold}>Illustrative example · Find help</span>
                    <h3 className={styles.cardTitle}>Clearbrook Home Cleaning</h3>
                  </div>
                  <span className={helpSlotTaken ? styles.badgeWarn : styles.verified}>
                    {helpSlotTaken ? 'Fri 10 AM taken' : 'Fri at 10 AM open'}
                  </span>
                </div>

                <div className={styles.hours}>
                  <b>First visit $185 · Then $125 every two weeks only if chosen</b>
                  <span>Single visit stands alone · Repeat service stays off until you explicitly turn it on</span>
                </div>

                {helpSlotTaken ? (
                  <div className={styles.stateBox}>
                    <strong>Friday 10 AM is no longer available.</strong>
                    <span>
                      Your request stays privately with Clearbrook (never converted into a public Task). Next real
                      opening: <b>Monday at 1:00 PM</b>, or join their opt-in waitlist.
                    </span>
                  </div>
                ) : (
                  <p className={styles.detail}>
                    Start with approximate area, scope and timing. Inclusions, exclusions, cancellation terms and team
                    continuity show up front — precise address is asked only when the booking needs it.
                  </p>
                )}

                <div className={styles.streetBtnRow}>
                  <button
                    type="button"
                    className={styles.btnGoldSmall}
                    onClick={() =>
                      markDemo(
                        'help',
                        helpSlotTaken
                          ? 'Example complete: alternate Monday time selected privately. Nothing was booked.'
                          : 'Example complete: full first vs. recurring terms reviewed; skip, pause or cancel stays one tap away.',
                      )
                    }
                  >
                    {helpSlotTaken ? 'Pick Monday 1:00 PM' : 'Review the visit'}
                  </button>
                  <button
                    type="button"
                    className={styles.chip}
                    aria-pressed={helpSlotTaken}
                    onClick={() => {
                      setHelpSlotTaken((v) => !v);
                      markDemo('help', '');
                    }}
                  >
                    {helpSlotTaken ? 'Show open Friday time' : 'What if that time fills?'}
                  </button>
                </div>

                {sampleFeedback.help ? <p className={styles.demoDone}>{sampleFeedback.help}</p> : null}

                {gigsOpen ? (
                  <div className={styles.distinctRow}>
                    <span>
                      Need a one-off helper?{' '}
                      <Link href="/login?redirectTo=%2Fapp%2Fgigs-v2%2Fnew">Post a task →</Link>
                    </span>
                    <Link href="/gigs">Find work →</Link>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div className={styles.trustTop}>
                  <div>
                    <span className={styles.kickerGold}>Illustrative conditional preview · Save together</span>
                    <h3 className={styles.cardTitle}>Exterior window cleaning · Same scope</h3>
                  </div>
                  <span className={styles.badgeWarn}>Crew Day · Gated by route</span>
                </div>

                {crewShortfall ? (
                  <div className={styles.stateBox}>
                    <strong>Minimum not met or weather shifted.</strong>
                    <span>
                      Conditional savings of $25 are withdrawn honestly. Your individual Friday choice remains
                      untouched — declining a group never auto-books an individual visit.
                    </span>
                  </div>
                ) : (
                  <table className={styles.compareTable}>
                    <thead>
                      <tr>
                        <th>Comparison</th>
                        <th>Individual visit</th>
                        <th>Crew Day</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Total</td>
                        <td>
                          <b>$145</b>
                        </td>
                        <td>
                          <b className={styles.greenText}>$120</b> if the group qualifies
                        </td>
                      </tr>
                      <tr>
                        <td>Day</td>
                        <td>Friday</td>
                        <td>Thursday · rain backup Saturday</td>
                      </tr>
                      <tr>
                        <td>Status</td>
                        <td>Available option</td>
                        <td>Example min 4 homes · 3 participating</td>
                      </tr>
                    </tbody>
                  </table>
                )}

                <p className={styles.detail}>
                  Participation is individual. Interest, reservation and funded confirmation are distinct. Neighboring
                  addresses, attendance lists and worker routes are never disclosed publicly.
                </p>

                <div className={styles.streetBtnRow}>
                  <button
                    type="button"
                    className={styles.btnGoldSmall}
                    onClick={() =>
                      markDemo(
                        'crew',
                        crewShortfall
                          ? 'Example complete: individual $145 option kept unchanged. Nothing was booked.'
                          : 'Example complete: conditional $25 savings compared against equal scope. Crew Day opens only on approved routes.',
                      )
                    }
                  >
                    {crewShortfall ? 'Keep my choice ($145)' : 'Review conditional savings of $25'}
                  </button>
                  <button
                    type="button"
                    className={styles.chip}
                    aria-pressed={crewShortfall}
                    onClick={() => {
                      setCrewShortfall((v) => !v);
                      markDemo('crew', '');
                    }}
                  >
                    {crewShortfall ? 'Show qualified comparison' : 'What if weather shifts or min isn’t met?'}
                  </button>
                </div>

                {sampleFeedback.crew ? <p className={styles.demoDone}>{sampleFeedback.crew}</p> : null}

                <div className={styles.distinctRow}>
                  <Link href="/crew-day">How Crew Day works →</Link>
                  <Link href="/businesses#for-businesses">Run a route for your crew →</Link>
                </div>
              </>
            )}
          </div>

          {/* Right: Synced sample map (mobile collapses behind "Show on map") */}
          <div className={styles.mapCol}>
            <button
              type="button"
              className={styles.mobileMapToggle}
              aria-expanded={mobileMapOpen}
              onClick={() => setMobileMapOpen((v) => !v)}
            >
              {mobileMapOpen ? 'Hide sample map ▲' : 'Show on map ▼'}
            </button>

            <div className={styles.mapWrap} data-mobile-open={mobileMapOpen ? 'true' : undefined}>
              <div className={styles.map} data-zoom="street" role="region" aria-label="Illustrative street map">
                <span className={styles.mapTag} aria-hidden="true">
                  Illustrative map · not live inventory
                </span>
                {STREET_PINS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={p.area ? styles.areaPin : styles.pinClaimed}
                    style={
                      {
                        '--x': `${p.x}%`,
                        '--y': `${p.y}%`,
                        '--mx': `${p.mx}%`,
                        '--my': `${p.my}%`,
                      } as CSSProperties
                    }
                    data-picked={job === p.id ? '' : undefined}
                    aria-pressed={job === p.id}
                    onClick={() => setJob(p.id)}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              <div className={styles.readout} aria-live="polite">
                <span>{activePin.caption}</span>
              </div>
            </div>

            {/* Accessible list equivalent + credibility legend */}
            <div className={styles.subPanel}>
              <small className={styles.goldText}>Each label proves something different</small>
              <b>Registry row · Owner claim · Active license · Live opening</b>
              <span>
                Every official license attaches its source and checked date. Home-based and mobile crews show a service
                area, never a private street.
              </span>
              {bizExploreOpen ? (
                <Link className={styles.inlineLink} href="/businesses/explore">
                  Open the live business directory →
                </Link>
              ) : null}
            </div>
          </div>
        </div>

        {/* Lower utility strip: Live business/license lookup + expandable booking & payment education */}
        <div className={styles.streetLower}>
          <form className={styles.searchBox} onSubmit={submitLookup} role="search" aria-label="Check a business or license">
            <span className={styles.subKicker}>Live record lookup · {businessSourcesLabel}</span>
            <div className={styles.searchRow}>
              <input
                autoCorrect="off"
                type="text"
                className={styles.searchInput}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Business name or license number"
                aria-label="Business name or license number"
              />
              <button type="submit" className={styles.btnSky}>
                {searching ? 'Searching…' : 'Check record'}
              </button>
            </div>
            <div className={styles.searchStatus} aria-live="polite">
              {searching ? (
                <span>Searching public business records…</span>
              ) : search.data?.phone_requires_signin ? (
                <span>Phone searches require sign-in. Search by business name or license number instead.</span>
              ) : search.isError ? (
                <span>
                  {searchFailedText(search.error, 'Couldn’t search right now.')}{' '}
                  <Link href={`/businesses?q=${encodeURIComponent(query)}`}>Open Businesses →</Link>
                </span>
              ) : query && search.data && results.length === 0 ? (
                <span>
                  No public match for “{query}”. <Link href="/list-your-business">List your business free →</Link>
                </span>
              ) : results.length ? null : (
                <span>Check official state licenses and registrations, or claim your own listing free.</span>
              )}
            </div>
            {results.length ? (
              <ul className={styles.results}>
                {results.map((b) => {
                  const place = [b.city, b.state].filter(Boolean).join(', ');
                  const badges = b.badges.map((x) => (x.status ? `${x.label} (${x.status})` : x.label)).join(' · ');
                  return (
                    <li key={b.candidate_id} className={styles.result}>
                      <span className={styles.resultKicker}>
                        {b.already_claimed ? 'On Pantopus · Claimed' : 'Registry record · Unclaimed (not bookable)'}
                        {place ? ` · ${place}` : ''}
                      </span>
                      <b>{b.name}</b>
                      {badges ? <span className={styles.resultBadges}>{badges}</span> : null}
                      <Link href={claimHref(b)} className={styles.resultLink}>
                        {b.already_claimed && b.claimed_username ? 'View their page →' : 'Own this business? Claim free →'}
                      </Link>
                    </li>
                  );
                })}
                <li>
                  <Link href={`/businesses?q=${encodeURIComponent(query)}`} className={styles.resultAll}>
                    See every match on Businesses →
                  </Link>
                </li>
              </ul>
            ) : null}
          </form>

          <div className={styles.side}>
            <div className={styles.feeNote}>
              <strong>What a business pays</strong>
              {fees.claim.map((line) => (
                <p key={line}>{line}</p>
              ))}
              <span className={styles.feeSource}>
                {fees.read
                  ? 'Read from Pantopus’s server — a homepage summary never overrides the final review.'
                  : 'Exact rates are on the pricing page.'}{' '}
                <Link href="/pricing">Every fee →</Link>
              </span>
            </div>

            <div className={styles.walkWrap}>
              <button
                type="button"
                className={styles.walkToggle}
                aria-expanded={payWalkOpen}
                onClick={() => setPayWalkOpen((v) => !v)}
              >
                {payWalkOpen ? 'Hide how booking and payment work ▲' : 'How booking and payment work ▼'}
              </button>
              {payWalkOpen ? (
                <div className={styles.walkBody}>
                  <div className={styles.walkSteps} role="group" aria-label="Booking and payment steps">
                    {LOOP_STEPS.map((st, idx) => (
                      <button
                        key={st.kicker}
                        type="button"
                        className={styles.chip}
                        aria-pressed={loopStep === idx}
                        onClick={() => setLoopStep(idx as 0 | 1 | 2 | 3)}
                      >
                        {idx + 1}. {st.title}
                      </button>
                    ))}
                  </div>
                  <div className={styles.walkDetail}>
                    <small className={styles.kickerGold}>{LOOP_STEPS[loopStep].kicker}</small>
                    <p>{LOOP_STEPS[loopStep].detail}</p>
                    {fees.steps[loopStep].map((line) => (
                      <p key={line} className={styles.walkFee}>
                        {line}
                      </p>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
