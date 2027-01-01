'use client';

// The Businesses section's three tabs (BusinessesSection.tsx holds the words around them):
//   1. Verified record & claim: a sample business's trust card with its two locations, split and holiday hours, and a
//      live search of the real catalog (api.businesses.findPublicBusinesses, the hero's Door 4 search) with claim links.
//   2. Discovery map: a drawn sample town, metro bubbles that open onto street pins, claimed against unclaimed, a
//      home-based business shown only as its service area, and filter chips.
//   3. Customer ↔ business money loop: four steps, each with the server's own fee sentences for it (`fees`, made from
//      HomePageData.fees on the server), and a quieter "Coming next" row that nobody can mistake for a live button.
// Every panel is in the first HTML. Side by side, all three share one grid cell, the ones not chosen invisible, so the
// panel keeps the tallest one's height and the page never jumps when a tab changes; in one column (phones), the ones
// not chosen leave the flow, so a short tab doesn't sit in empty glass.

import { useState, type CSSProperties, type FormEvent } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { searchFailedText } from '@/lib/searchText';
import { tabKeyDown } from './sandboxTabs';
import styles from './businesses.module.css';

/** The server's fee sentences for each part of the sandbox, or FEES_UNREAD in each while they can't be read. */
export interface BusinessFeeCopy {
  read: boolean;
  /** Gift cards are on sale now. */
  giftCards: boolean;
  /** Under the claim search: what a business pays. */
  claim: string[];
  /** One list per money-loop step. */
  steps: [string[], string[], string[], string[]];
}

type TabKey = 'record' | 'map' | 'loop';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'record', label: '1. Verified record & claim' },
  { key: 'map', label: '2. Discovery map' },
  { key: 'loop', label: '3. Customer ↔ business money loop' },
];
const TAB_KEYS = TABS.map((t) => t.key);

// ---------- 1. The sample trust card ----------

const LOCATIONS = [
  {
    key: 'camas',
    label: 'Camas',
    place: 'Camas, WA',
    today: 'Open today 7:30 AM – 6:00 PM',
    week: 'Mon–Fri 7:30 AM – 6:00 PM · Sat 9:00 AM – 1:00 PM',
  },
  {
    key: 'vancouver',
    label: 'Vancouver',
    place: 'Vancouver, WA',
    today: 'Open today 8:00 AM – 12:00 PM, 1:00 – 5:00 PM',
    week: 'Mon–Fri 8:00 AM – 12:00 PM and 1:00 – 5:00 PM (closed for lunch)',
  },
] as const;
type LocationKey = (typeof LOCATIONS)[number]['key'];

/** Where a match's link goes, as the hero's Door 4 (HeroLookup.tsx) sends it: its page if claimed, else the claim. */
function claimHref(c: api.businesses.PublicBusinessSearchCandidate): string {
  if (c.already_claimed && c.claimed_username) return `/b/${encodeURIComponent(c.claimed_username)}`;
  const dest = c.claim_candidate_id
    ? `/app/business/new?claim_candidate_id=${encodeURIComponent(c.claim_candidate_id)}&name=${encodeURIComponent(c.name)}`
    : `/app/business/new?name=${encodeURIComponent(c.name)}`;
  return api.hasActiveSession() ? dest : `/register?redirectTo=${encodeURIComponent(dest)}`;
}

// ---------- 2. The sample map ----------

type Category = 'home' | 'coffee' | 'auto' | 'fitness';
const CATEGORIES: { key: Category | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'home', label: 'Home services' },
  { key: 'coffee', label: 'Coffee' },
  { key: 'auto', label: 'Auto' },
  { key: 'fitness', label: 'Fitness' },
];

interface MapPin {
  id: string;
  name: string;
  category: Category;
  claimed: boolean;
  verified: boolean;
  open: boolean;
  /** Home-based: drawn as a service area, never a pin on a street. */
  area?: boolean;
  /** Where it sits, in percent of the map; m* on a phone, where the map is narrow. */
  x: number;
  y: number;
  mx: number;
  my: number;
  info: string;
}

const PINS: MapPin[] = [
  {
    id: 'hvac',
    name: 'Cedar & Pine HVAC',
    category: 'home',
    claimed: true,
    verified: true,
    open: true,
    x: 44,
    y: 42,
    mx: 36,
    my: 34,
    info: 'On Pantopus · contractor license active, bonded and insured · book and pay here.',
  },
  {
    id: 'roastery',
    name: 'Eastside Roastery',
    category: 'coffee',
    claimed: true,
    verified: true,
    open: true,
    x: 74,
    y: 23,
    mx: 66,
    my: 20,
    info: 'On Pantopus · food inspection: pass · hosts plans and group deals.',
  },
  {
    id: 'gym',
    name: 'Summit Strength',
    category: 'fitness',
    claimed: true,
    verified: false,
    open: true,
    x: 20,
    y: 58,
    mx: 26,
    my: 60,
    info: 'On Pantopus · class packages and staff bookings · open until 9 PM.',
  },
  {
    id: 'auto',
    name: 'Maple St Auto Repair',
    category: 'auto',
    claimed: false,
    verified: false,
    open: true,
    x: 34,
    y: 76,
    mx: 34,
    my: 81,
    info: 'Public listing, checked against the state registry · is this yours? Claim it free.',
  },
  {
    id: 'cart',
    name: 'Corner Coffee Cart',
    category: 'coffee',
    claimed: false,
    verified: false,
    open: false,
    x: 55,
    y: 59,
    mx: 64,
    my: 48,
    info: 'Public listing · closed now · customers can text the owner a claim link.',
  },
  {
    id: 'plumber',
    name: 'Home-based plumber',
    category: 'home',
    claimed: true,
    verified: true,
    open: true,
    area: true,
    x: 84,
    y: 72,
    mx: 76,
    my: 76,
    info: 'Works from home: Pantopus shows the service area, never a pin on the owner’s street.',
  },
];

const METROS = [
  { id: 'downtown', label: 'Downtown', base: 1240, x: 34, y: 42 },
  { id: 'river', label: 'Riverside', base: 640, x: 66, y: 34 },
  { id: 'east', label: 'East hills', base: 410, x: 58, y: 72 },
] as const;

// ---------- 3. The money loop ----------

const LOOP_STEPS = [
  {
    kicker: 'Step 1 · Ask & quote',
    title: 'Ask for a quote in chat',
    sub: 'Itemized quotes and deposits',
    detailTitle: 'Itemized quote · furnace tune-up · $185.00',
    detail:
      'The customer asks in Pantopus chat. The business answers with an itemized quote and an optional deposit the customer approves in one tap, and the whole job stays in one thread.',
  },
  {
    kicker: 'Step 2 · Book & save',
    title: 'Pick the person, a package or a coupon',
    sub: 'Staff bookings, packages, coupons',
    detailTitle: 'Booked · Tuesday 10:00 AM with Jordan',
    detail:
      'Customers choose who does the work, use a session package credit or a saved coupon at checkout, and get a reminder before the visit. Each location keeps its own hours.',
  },
  {
    kicker: 'Step 3 · Pay anywhere',
    title: 'Guest checkout, no account needed',
    sub: 'Counter QR · link · in-chat invoice · Pay a person',
    detailTitle: 'Paid $185.00 · receipt emailed',
    detail:
      'Card, Apple Pay or Google Pay, from whichever way the business asked. The receipt arrives by email at once, and the customer can keep it in an account later if they make one.',
  },
  {
    kicker: 'Step 4 · Trust & payouts',
    title: 'Verified reviews and payouts',
    sub: 'Only paying customers review',
    detailTitle: 'Verified paid-customer review · ★ 5.0',
    detail:
      'Only a customer who paid through Pantopus can leave a review, and the owner can reply. Money goes to the business’s own bank, with a monthly statement.',
  },
] as const;
const STEP_KEYS = [0, 1, 2, 3] as const;

const PAY_WAYS = [
  {
    key: 'qr',
    label: 'Counter QR',
    line: 'The customer scans the code at the counter and pays on their own phone.',
  },
  {
    key: 'link',
    label: 'Payment link',
    line: 'One link by text or email; it opens a checkout in any browser.',
  },
  {
    key: 'invoice',
    label: 'In-chat invoice',
    line: 'The bill arrives as a card in the chat thread, paid where it’s read.',
  },
  {
    key: 'person',
    label: 'Pay a person',
    line: 'Pay a person for a named thing — the sitter, the lawn, the bake sale.',
  },
] as const;
type PayWay = (typeof PAY_WAYS)[number]['key'];

const COMING_NEXT = ['Tap to Pay on a phone', 'Apple & Google Wallet passes', 'Calendar sync'];
/** Coming next only while the server doesn't say they are on sale. */
const GIFT_CARDS = 'Digital gift cards';

export default function BusinessesSandbox({
  businessesDisplay,
  registriesCount,
  fees,
}: {
  businessesDisplay: string;
  registriesCount: number;
  fees: BusinessFeeCopy;
}) {
  const [tab, setTab] = useState<TabKey>('record');

  return (
    <div className={styles.sandbox}>
      <div
        className={styles.tabs}
        role="tablist"
        aria-label="Pantopus for businesses"
        onKeyDown={(e) => tabKeyDown(e, TAB_KEYS, tab, setTab)}
      >
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`biz-tab-${t.key}`}
            aria-controls={`biz-panel-${t.key}`}
            aria-selected={tab === t.key}
            tabIndex={tab === t.key ? 0 : -1}
            className={styles.tab}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={styles.panel}>
        <div
          role="tabpanel"
          id="biz-panel-record"
          aria-labelledby="biz-tab-record"
          data-off={tab !== 'record' ? '' : undefined}
        >
          <RecordPanel businessesDisplay={businessesDisplay} registriesCount={registriesCount} fees={fees} />
        </div>
        <div role="tabpanel" id="biz-panel-map" aria-labelledby="biz-tab-map" data-off={tab !== 'map' ? '' : undefined}>
          <MapPanel />
        </div>
        <div
          role="tabpanel"
          id="biz-panel-loop"
          aria-labelledby="biz-tab-loop"
          data-off={tab !== 'loop' ? '' : undefined}
        >
          <LoopPanel fees={fees} />
        </div>
      </div>
    </div>
  );
}

function FeeNote({ title, lines, read }: { title: string; lines: string[]; read: boolean }) {
  return (
    <div className={styles.feeNote}>
      <strong>{title}</strong>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <span className={styles.feeSource}>
        {read
          ? 'Read from Pantopus’s server, the same numbers that price each payment.'
          : 'Exact rates are on the pricing page.'}{' '}
        <Link href="/pricing">Every fee →</Link>
      </span>
    </div>
  );
}

function RecordPanel({
  businessesDisplay,
  registriesCount,
  fees,
}: {
  businessesDisplay: string;
  registriesCount: number;
  fees: BusinessFeeCopy;
}) {
  const [locationKey, setLocationKey] = useState<LocationKey>('camas');
  const location = LOCATIONS.find((l) => l.key === locationKey) ?? LOCATIONS[0];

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

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQuery(input.trim());
  };

  return (
    <div className={styles.split}>
      <article className={styles.trustCard} aria-label="Sample business record">
        <div className={styles.trustTop}>
          <div>
            <span className={styles.kicker}>Sample listing · claimed &amp; verified</span>
            <h3 className={styles.cardTitle}>Cedar &amp; Pine Heating and Air</h3>
          </div>
          <span className={styles.verified}>✓ Verified</span>
        </div>

        <div className={styles.locRow} role="group" aria-label="Locations">
          {LOCATIONS.map((l) => (
            <button
              key={l.key}
              type="button"
              className={styles.locBtn}
              aria-pressed={locationKey === l.key}
              onClick={() => setLocationKey(l.key)}
            >
              {l.label}
            </button>
          ))}
          <span className={styles.locCount}>2 locations</span>
        </div>

        <div className={styles.hours} aria-live="polite">
          <b>
            {location.place} · {location.today}
          </b>
          <span>{location.week}</span>
          <span className={styles.holiday}>Holiday hours: Dec 24 until noon · closed Dec 25</span>
        </div>

        <div className={styles.trustLine}>
          <span className={styles.trustDot} aria-hidden="true" />
          <span>
            <strong>WA L&amp;I contractor license</strong> · active, bonded and insured · checked Dec 2026
          </span>
        </div>
        <div className={styles.trustLine}>
          <span className={styles.trustDot} aria-hidden="true" />
          <span>
            <strong>Secretary of State</strong> · active registration since 2009
          </span>
        </div>
        <div className={styles.trustLine}>
          <span className={styles.trustDot} aria-hidden="true" />
          <span>
            <strong>Paid-customer reviews only</strong> · 4.9 ★ from 41 payments on Pantopus
          </span>
        </div>

        <div className={styles.sampleActions} aria-label="What a customer can do here">
          <span>Book or ask for a quote</span>
          <span>Pay at the counter</span>
          <span>Message</span>
        </div>
      </article>

      <div className={styles.side}>
        <form className={styles.searchBox} onSubmit={submit} role="search" aria-label="Find your business">
          <span className={styles.subKicker}>Is this your business? Claim it free in 60 seconds</span>
          <div className={styles.searchRow}>
            <input
              autoCorrect="off"
              type="text"
              className={styles.searchInput}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Business name or state license #"
              aria-label="Business name or state license number"
            />
            <button type="submit" className={styles.btnSky}>
              {searching ? 'Searching…' : 'Check record'}
            </button>
          </div>
          <div className={styles.searchStatus} aria-live="polite">
            {searching ? (
              <span>
                Searching {businessesDisplay} U.S. businesses and {registriesCount} public registries…
              </span>
            ) : search.data?.phone_requires_signin ? (
              <span>Phone searches need a sign-in. Try the business name or license number.</span>
            ) : search.isError ? (
              <span>
                {searchFailedText(search.error, 'Couldn’t search right now.')} <Link href={`/businesses?q=${encodeURIComponent(query)}`}>Open Businesses →</Link>
              </span>
            ) : query && search.data && results.length === 0 ? (
              <span>
                No public match for “{query}”. <Link href="/list-your-business">List your business free →</Link>
              </span>
            ) : results.length ? null : (
              <span>Already in the catalog: find it, prove it by registry phone, email, domain or postcard.</span>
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
                      {b.already_claimed ? 'On Pantopus' : 'Unclaimed listing'}
                      {place ? ` · ${place}` : ''}
                    </span>
                    <b>{b.name}</b>
                    {badges ? <span className={styles.resultBadges}>{badges}</span> : null}
                    <Link href={claimHref(b)} className={styles.resultLink}>
                      {b.already_claimed && b.claimed_username ? 'View their page →' : 'This is mine — claim free →'}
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

        <div className={styles.subPanel}>
          <small className={styles.goldText}>Zero paid rankings</small>
          <b>Every public fact names its source and date</b>
          <span>
            State contractor boards, IRS nonprofit records, health inspections and Secretary of State filings — never
            pay-to-play ads.
          </span>
        </div>

        <FeeNote title="What a business pays" lines={fees.claim} read={fees.read} />
      </div>
    </div>
  );
}

function MapPanel() {
  const [zoom, setZoom] = useState<'metro' | 'street'>('metro');
  const [category, setCategory] = useState<Category | 'all'>('all');
  const [openNow, setOpenNow] = useState(false);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  const matches = (p: MapPin) =>
    (category === 'all' || p.category === category) && (!openNow || p.open) && (!verifiedOnly || p.verified);
  const shown = PINS.filter(matches);
  const share = shown.length / PINS.length;
  const pick = PINS.find((p) => p.id === selected && matches(p)) ?? null;

  return (
    <div className={styles.split}>
      <div className={styles.mapCol}>
        <div className={styles.chips} role="group" aria-label="Filter the map">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              className={styles.chip}
              aria-pressed={category === c.key}
              onClick={() => setCategory(c.key)}
            >
              {c.label}
            </button>
          ))}
          <button type="button" className={styles.chip} aria-pressed={openNow} onClick={() => setOpenNow((v) => !v)}>
            Open now
          </button>
          <button
            type="button"
            className={styles.chip}
            aria-pressed={verifiedOnly}
            onClick={() => setVerifiedOnly((v) => !v)}
          >
            ✓ Verified
          </button>
        </div>

        <div className={styles.map} data-zoom={zoom}>
          <span className={styles.mapTag} aria-hidden="true">
            {zoom === 'metro' ? 'Sample town · metro view' : 'Sample town · street view'}
          </span>
          {zoom === 'metro' ? (
            METROS.map((m) => {
              const count = Math.round(m.base * share);
              return (
                <button
                  key={m.id}
                  type="button"
                  className={styles.metro}
                  style={
                    {
                      left: `${m.x}%`,
                      top: `${m.y}%`,
                      '--size': `${54 + Math.round(Math.sqrt(m.base) * 0.9)}px`,
                    } as CSSProperties
                  }
                  onClick={() => setZoom('street')}
                  aria-label={`${m.label}: ${count.toLocaleString('en-US')} sample businesses. Open the street view`}
                >
                  <b>{count >= 1000 ? `${(count / 1000).toFixed(1)}k` : count}</b>
                  <span>{m.label}</span>
                </button>
              );
            })
          ) : (
            <>
              <button type="button" className={styles.zoomOut} onClick={() => setZoom('metro')}>
                ← Metro view
              </button>
              {PINS.map((p) => {
                const on = matches(p);
                const cls = p.area ? styles.areaPin : p.claimed ? styles.pinClaimed : styles.pinUnclaimed;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={cls}
                    style={
                      {
                        '--x': `${p.x}%`,
                        '--y': `${p.y}%`,
                        '--mx': `${p.mx}%`,
                        '--my': `${p.my}%`,
                      } as CSSProperties
                    }
                    data-dim={on ? undefined : ''}
                    data-picked={pick?.id === p.id ? '' : undefined}
                    disabled={!on}
                    aria-pressed={pick?.id === p.id}
                    onClick={() => setSelected(p.id)}
                  >
                    {p.claimed && !p.area ? '✓ ' : ''}
                    {p.name}
                  </button>
                );
              })}
            </>
          )}
        </div>

        <div className={styles.readout} aria-live="polite">
          {zoom === 'metro' ? (
            <span>
              Tap a bubble to open its streets.
              {shown.length < PINS.length ? ` ${shown.length} of ${PINS.length} sample businesses match.` : ''}
            </span>
          ) : pick ? (
            <span>
              <strong>{pick.name}:</strong> {pick.info}
            </span>
          ) : shown.length ? (
            <span>Tap a pin. Businesses on Pantopus glow blue above public listings.</span>
          ) : (
            <span>Nothing in this sample matches. Clear a filter.</span>
          )}
        </div>
      </div>

      <div className={styles.side}>
        <div className={styles.subPanel}>
          <small>Every business on one map</small>
          <b>From metro bubbles down to street pins</b>
          <span>Filter by food, coffee, home services, health, auto, open now, on Pantopus or verified.</span>
        </div>
        <div className={styles.subPanel}>
          <small className={styles.greenText}>Home-based privacy</small>
          <b>No home street is ever pinned</b>
          <span>Traveling crews and people who work from home show their city or service area, never a residence.</span>
        </div>
        <div className={styles.subPanel}>
          <small className={styles.goldText}>Customers bring them in</small>
          <b>Invite a business in one tap</b>
          <span>From an unclaimed pin, text your favorite local crew a link to claim their listing.</span>
        </div>
        {/* Only while the public directory is on: switched off, its address sends people back to this page. */}
        {isLaunchCutPath('/businesses/explore') ? null : (
          <Link className={styles.sideLink} href="/businesses/explore">
            Open the business map →
          </Link>
        )}
      </div>
    </div>
  );
}

function LoopPanel({ fees }: { fees: BusinessFeeCopy }) {
  const [step, setStep] = useState<(typeof STEP_KEYS)[number]>(0);
  const [payWay, setPayWay] = useState<PayWay>('qr');
  const s = LOOP_STEPS[step];
  const way = PAY_WAYS.find((w) => w.key === payWay) ?? PAY_WAYS[0];

  return (
    <div className={styles.loop}>
      <div
        className={styles.steps}
        role="tablist"
        aria-label="The money loop, step by step"
        onKeyDown={(e) => tabKeyDown(e, STEP_KEYS, step, setStep)}
      >
        {LOOP_STEPS.map((st, i) => (
          <button
            key={st.kicker}
            type="button"
            role="tab"
            id={`biz-step-${i}`}
            aria-controls="biz-step-panel"
            aria-selected={step === i}
            tabIndex={step === i ? 0 : -1}
            className={styles.step}
            onClick={() => setStep(STEP_KEYS[i])}
          >
            <small>{st.kicker}</small>
            <b>{st.title}</b>
            <span>{st.sub}</span>
          </button>
        ))}
      </div>

      <div className={styles.split} role="tabpanel" id="biz-step-panel" aria-labelledby={`biz-step-${step}`}>
        <div className={styles.trustCard} key={step} data-enter="">
          <span className={styles.kickerGold}>{s.kicker}</span>
          <h3 className={styles.cardTitle}>{s.detailTitle}</h3>
          <p className={styles.detail}>{s.detail}</p>
          {step === 2 ? (
            <div className={styles.payWays}>
              <div className={styles.chips} role="group" aria-label="Ways to pay">
                {PAY_WAYS.map((w) => (
                  <button
                    key={w.key}
                    type="button"
                    className={styles.chip}
                    aria-pressed={payWay === w.key}
                    onClick={() => setPayWay(w.key)}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
              <p className={styles.payLine} aria-live="polite">
                {way.line}
              </p>
            </div>
          ) : null}
          {step < 3 ? (
            <button type="button" className={styles.nextBtn} onClick={() => setStep(STEP_KEYS[step + 1])}>
              Next: {LOOP_STEPS[step + 1].title} →
            </button>
          ) : (
            <button type="button" className={styles.nextBtn} onClick={() => setStep(0)}>
              ↺ Start the loop again
            </button>
          )}
        </div>

        <div className={styles.side}>
          <FeeNote title="What the business pays for this step" lines={fees.steps[step]} read={fees.read} />
          <div className={styles.nextStrip}>
            <strong>Coming next for businesses</strong>
            <ul>
              {[...COMING_NEXT, ...(fees.giftCards ? [] : [GIFT_CARDS])].map((c) => (
                <li key={c} className={styles.soonTag}>
                  {c}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
