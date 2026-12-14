'use client';

// ============================================================
// The hero's 4-door launcher — makes Pantopus's 4 driving engines
// playable right over the night sky with zero sign-up wall:
//   1. Check an address  (existing AddressAutocomplete + 3 sourced facts → /start)
//   2. Make a plan       (quick title + occasion → /plans?title=&occasion=)
//   3. Send a card       (4 keepsake quick-picks → /cards)
//   4. Check a business  (live signed-out search over 30.9M US businesses → /businesses)
// ============================================================

import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import AddressAutocomplete, { type SelectedAddress } from '@/components/place/AddressAutocomplete';
import { lookupLimitMessage } from '@/components/place/lookupLimit';
import ScaleGlyph from './ScaleGlyph';
import { heroFacts, scaleWord } from './heroFacts';
import styles from './home.module.css';

const LOOKUP_PATIENCE_MS = 2500;

type DoorKey = 'address' | 'plan' | 'card' | 'business';

const DOORS: { key: DoorKey; label: string }[] = [
  { key: 'address', label: 'Check an address' },
  { key: 'plan', label: 'Make a plan' },
  { key: 'card', label: 'Send a card' },
  { key: 'business', label: 'Check a business' },
];

const PLAN_OCCASIONS = ['Dinner', 'Birthday', 'Potluck', 'Playdate', 'Watch party', 'Pickleball'] as const;

const CARD_TILES = [
  { title: 'Christmas cards', sub: 'Wax seal · Live Photo & voice', href: '/cards' },
  { title: 'Travelling card', sub: 'Collects postmarks across towns', href: '/cards' },
  { title: 'Thank-you cards', sub: 'Handwritten note on cream linen', href: '/cards' },
  { title: 'Open in browser', sub: 'Recipients need no account', href: '/cards' },
];

function startHref(label: string): string {
  return `/start?address=${encodeURIComponent(label)}`;
}

function claimHref(c: api.businesses.PublicBusinessSearchCandidate): string {
  if (c.already_claimed && c.claimed_username) return `/b/${encodeURIComponent(c.claimed_username)}`;
  const dest = c.claim_candidate_id
    ? `/app/business/new?claim_candidate_id=${encodeURIComponent(c.claim_candidate_id)}&name=${encodeURIComponent(c.name)}`
    : `/app/business/new?name=${encodeURIComponent(c.name)}`;
  return api.hasActiveSession() ? dest : `/register?redirectTo=${encodeURIComponent(dest)}`;
}

export default function HeroLookup() {
  const router = useRouter();
  const [door, setDoor] = useState<DoorKey>('address');

  // Door 1: Address lookup (exact existing behavior preserved)
  const [selected, setSelected] = useState<SelectedAddress | null>(null);
  const [fallbackAddress, setFallbackAddress] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<string | null>(null);

  // Door 2: Plan quick draft
  const [planTitle, setPlanTitle] = useState('');
  const [planOccasion, setPlanOccasion] = useState<string>('Dinner');

  // Door 4: Live business search
  const [bizInput, setBizInput] = useState('');
  const [bizQuery, setBizQuery] = useState('');

  const preview = useQuery({
    queryKey: ['place', 'public-preview', submitted],
    queryFn: () => api.place.getPublicPlacePreview(submitted as string),
    enabled: door === 'address' && !!submitted,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const looking = door === 'address' && !!submitted && preview.isFetching && !preview.data;

  const bizSearch = useQuery({
    queryKey: ['public', 'businesses', 'find', bizQuery],
    queryFn: () => api.businesses.findPublicBusinesses({ q: bizQuery }),
    enabled: door === 'business' && bizQuery.trim().length >= 2,
    staleTime: 60 * 1000,
    retry: false,
  });
  const bizSearching = door === 'business' && bizQuery.trim().length >= 2 && bizSearch.isFetching && !bizSearch.data;

  // A slow address preview shouldn't keep anyone waiting on the homepage.
  useEffect(() => {
    if (door !== 'address' || !submitted || !looking) return;
    const id = window.setTimeout(() => router.push(startHref(submitted)), LOOKUP_PATIENCE_MS);
    return () => window.clearTimeout(id);
  }, [door, submitted, looking, router]);

  // Funnel: a preview seen on the homepage. The route is kept unless an
  // earlier visit (a mailed card's ?r=) already set one.
  const status = preview.data?.status ?? null;
  useEffect(() => {
    if (!submitted || !status) return;
    if (!api.getFunnelRoute()) api.rememberFunnelRoute('home');
    api.recordFunnelEvent('t0_preview_viewed', { status, surface: 'home' });
  }, [submitted, status]);

  const choose = (place: SelectedAddress) => {
    setSelected(place);
    setSubmitted(place.label);
  };
  const goAddress = () => {
    const address = selected?.label ?? fallbackAddress;
    if (!address) {
      router.push('/start');
    } else if (submitted === address && preview.data) {
      router.push(startHref(address));
    } else {
      setSubmitted(address);
    }
  };

  const goPlan = (e: FormEvent) => {
    e.preventDefault();
    const qs = new URLSearchParams();
    if (planTitle.trim()) qs.set('title', planTitle.trim());
    if (planOccasion) qs.set('occasion', planOccasion);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    router.push(`/plans${suffix}`);
  };

  const goBusiness = (e: FormEvent) => {
    e.preventDefault();
    const q = bizInput.trim();
    if (!q) {
      router.push('/businesses');
      return;
    }
    if (bizQuery === q && bizSearch.data) {
      router.push(`/businesses?q=${encodeURIComponent(q)}`);
      return;
    }
    setBizQuery(q);
  };

  const data = preview.data;
  const ready = door === 'address' && data && (data.status === 'ready' || data.status === 'partial');
  const facts = ready ? heroFacts(data) : [];
  const placeLine = data?.place ? [data.place.address, data.place.city].filter(Boolean).join(', ') : submitted;

  const bizResults = door === 'business' ? (bizSearch.data?.results || []).slice(0, 3) : [];
  const bizPhoneBlocked = door === 'business' && Boolean(bizSearch.data?.phone_requires_signin);

  return (
    <>
      <div className={styles.lookupBlock} id="try-pantopus">
        <div className={styles.doorBar} role="tablist" aria-label="Choose what to try first">
          {DOORS.map((d) => (
            <button
              key={d.key}
              type="button"
              role="tab"
              aria-selected={door === d.key}
              className={door === d.key ? styles.doorPillActive : styles.doorPill}
              onClick={() => setDoor(d.key)}
            >
              {d.label}
            </button>
          ))}
        </div>

        {door === 'address' && (
          <>
            <div className={styles.lookup}>
              <div className={styles.field}>
                <AddressAutocomplete
                  ariaLabel="Your address"
                  placeholder="Start typing any U.S. address"
                  onSelect={choose}
                  onFallbackChange={setFallbackAddress}
                  onClear={() => {
                    setSelected(null);
                    setSubmitted(null);
                  }}
                  onSubmit={goAddress}
                />
              </div>
              <button type="button" className={styles.lookupBtn} onClick={goAddress}>
                {looking ? 'Looking…' : 'See your place'}
              </button>
            </div>
            {submitted ? (
              <div className={styles.scanTrack} aria-hidden="true">
                <div key={submitted} className={looking || facts.length ? styles.scanBarRunning : styles.scanBar} />
              </div>
            ) : null}
            <div className={styles.heroMeta}>
              <button className={styles.play} type="button" data-film>
                <i aria-hidden="true" />
                Watch the film · 70 s
              </button>
              {looking ? (
                <span className={styles.heroStatus} role="status">Reading public records, values and risks for this address…</span>
              ) : preview.isError ? (
                <span role="alert">
                  {lookupLimitMessage(preview.error) ?? (
                    <>
                      We couldn’t load this address just now.{' '}
                      <button type="button" className={styles.textBtn} onClick={() => preview.refetch()}>Try again</button>
                    </>
                  )}
                </span>
              ) : data?.status === 'could_not_place' ? (
                <span role="alert">We couldn’t find that address. Adding the city and state usually does it.</span>
              ) : data?.status === 'unsupported_region' ? (
                <span role="alert">Home records are U.S.-only for now. Facts and risks come from U.S. public sources.</span>
              ) : (
                <span>Free to look. No account needed.</span>
              )}
            </div>
          </>
        )}

        {door === 'plan' && (
          <form onSubmit={goPlan} className={styles.lookupBlock} style={{ marginTop: 0 }}>
            <div className={styles.lookup}>
              <input
                type="text"
                className={styles.doorInput}
                value={planTitle}
                onChange={(e) => setPlanTitle(e.target.value)}
                placeholder="Friday taco night, Maya’s birthday, pickleball…"
                aria-label="Plan title"
              />
              <button type="submit" className={styles.lookupBtn}>
                Draft invite link →
              </button>
            </div>
            <div className={styles.doorChips} role="group" aria-label="Occasion">
              {PLAN_OCCASIONS.map((occ) => (
                <button
                  key={occ}
                  type="button"
                  className={planOccasion === occ ? styles.doorChipActive : styles.doorChip}
                  onClick={() => setPlanOccasion(occ)}
                >
                  {occ}
                </button>
              ))}
            </div>
            <div className={styles.heroMeta}>
              <span>Bring list, date poll &amp; chip-in included. Guests RSVP from one link with no app.</span>
            </div>
          </form>
        )}

        {door === 'card' && (
          <div className={styles.lookupBlock} style={{ marginTop: 0 }}>
            <div className={styles.doorCardsGrid}>
              {CARD_TILES.map((tile) => (
                <Link key={tile.title} href={tile.href} className={styles.doorCardTile}>
                  <span className={styles.doorCardTitle}>{tile.title}</span>
                  <span className={styles.doorCardSub}>{tile.sub}</span>
                </Link>
              ))}
            </div>
            <div className={styles.heroMeta}>
              <Link href="/cards" className={styles.lookupBtn} style={{ height: 44, paddingInline: 20 }}>
                Pick a card &amp; write a note →
              </Link>
              <span>Opens on a real table in any browser — free, no account needed.</span>
            </div>
          </div>
        )}

        {door === 'business' && (
          <form onSubmit={goBusiness} className={styles.lookupBlock} style={{ marginTop: 0 }}>
            <div className={styles.lookup}>
              <input
                type="text"
                className={styles.doorInput}
                value={bizInput}
                onChange={(e) => setBizInput(e.target.value)}
                placeholder="Type any business name or state license #"
                aria-label="Search U.S. businesses"
              />
              <button type="submit" className={styles.lookupBtn}>
                {bizSearching ? 'Searching…' : 'Check record'}
              </button>
            </div>
            <div className={styles.heroMeta}>
              {bizSearching ? (
                <span className={styles.heroStatus} role="status">Searching 30.9M U.S. businesses and 50 public registries…</span>
              ) : bizPhoneBlocked ? (
                <span role="status">Phone searches require sign-in. Search by business name or license number instead.</span>
              ) : bizSearch.isError ? (
                <span role="alert">Couldn’t search right now. <Link href="/businesses" className={styles.textBtn}>Open Businesses</Link></span>
              ) : bizQuery && bizSearch.data && bizResults.length === 0 ? (
                <span role="status">
                  No public match for “{bizQuery}”.{' '}
                  <Link href="/list-your-business" className={styles.textBtn}>List your business free →</Link>
                </span>
              ) : (
                <span>
                  30.9M businesses &amp; 50 public registries. Zero ads. 0% invoicing fee for a year for the first 50 founding businesses.{' '}
                  <Link href="/businesses" className={styles.textBtn}>Full search →</Link>
                </span>
              )}
            </div>
          </form>
        )}
      </div>

      {ready && submitted ? (
        <div className={styles.facts}>
          <div className={styles.factsStack} aria-live="polite">
            <span className={styles.factsHead}>{placeLine}</span>
            {facts.map((f, i) => (
              <div key={f.key} className={styles.fact} style={{ '--delay': `${i * 0.3}s` } as CSSProperties}>
                <ScaleGlyph scale={f.scale} size={24} />
                <div className={styles.factText}>
                  <span className={styles.factLabel}>{f.label} · {scaleWord(f.scale)}</span>
                  <span className={styles.factValue}>{f.value}</span>
                  <span className={styles.factSource}>{f.source}</span>
                </div>
              </div>
            ))}
            <Link href={startHref(submitted)} className={styles.factsMore} style={{ '--delay': `${facts.length * 0.3}s` } as CSSProperties}>
              See everything for this address →
            </Link>
          </div>
        </div>
      ) : null}

      {door === 'business' && bizResults.length > 0 ? (
        <div className={styles.facts}>
          <div className={styles.factsStack} aria-live="polite">
            <span className={styles.factsHead}>Public record matches · {bizQuery}</span>
            {bizResults.map((b, i) => {
              const place = [b.city, b.state].filter(Boolean).join(', ');
              const badgeLine = b.badges.map((x) => (x.status ? `${x.label} (${x.status})` : x.label)).join(' · ');
              return (
                <div key={b.candidate_id} className={styles.fact} style={{ '--delay': `${i * 0.15}s` } as CSSProperties}>
                  <div className={styles.factText}>
                    <span className={styles.factLabel}>
                      {b.already_claimed ? 'On Pantopus' : 'Unclaimed listing'}{place ? ` · ${place}` : ''}
                    </span>
                    <span className={styles.factValue}>{b.name}</span>
                    {badgeLine ? <span className={styles.factSource}>{badgeLine}</span> : null}
                    <Link href={claimHref(b)} className={styles.doorBizAction}>
                      {b.already_claimed && b.claimed_username ? `View /b/${b.claimed_username} →` : 'This is mine — Claim free →'}
                    </Link>
                  </div>
                </div>
              );
            })}
            <Link href={`/businesses?q=${encodeURIComponent(bizQuery)}`} className={styles.factsMore} style={{ '--delay': `${bizResults.length * 0.15}s` } as CSSProperties}>
              See all matches on /businesses →
            </Link>
          </div>
        </div>
      ) : null}
    </>
  );
}
