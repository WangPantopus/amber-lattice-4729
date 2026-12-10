'use client';

// The card that opens in the list when a business is chosen (the plan's card table; the drawn screens web-full-map,
// phone-listing and phone-on-pantopus). The same card for every business, filled with what is known: a line with no
// fact isn't drawn, and nothing is invented. A listing (not claimed yet) ends in "Is this your business? Claim it"; a
// business on Pantopus in "On Pantopus since …".

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Flag } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken, type BusinessListing, type ListingReportKind, type MapBusinessMarker } from '@pantopus/api';
import { shareBusinessInvite } from '@/lib/businessInvite';
import { launchFeatures } from '@/lib/featureFlags';
import { toast } from '@/components/ui/toast-store';
import { groupOf } from './groups';
import { clock, distanceLine, monthYear, phoneDisplay, priceLine, routeHref, websiteDisplay, websiteHref, weekdayIn, type Here } from './format';

/** The statuses only Pantopus sets (the server's PANTOPUS_VERIFIED_STATUSES); self_attested is the owner's own word. */
const PANTOPUS_VERIFIED = new Set(['document_verified', 'government_verified']);

/** The link that opens Create business at "Is this you?" with this listing chosen; through sign-up for someone signed out. */
export function claimHref(listing: Pick<BusinessListing, 'claim_candidate_id' | 'name'>): string | null {
  if (!listing.claim_candidate_id) return null;
  const to = `/app/business/new?claim_candidate_id=${encodeURIComponent(listing.claim_candidate_id)}&name=${encodeURIComponent(listing.name)}`;
  return getAuthToken() ? to : `/register?redirectTo=${encodeURIComponent(to)}`;
}

function Back({ onBack }: { onBack(): void }) {
  return (
    <button type="button" className="bm-card-back" onClick={onBack}>
      <ArrowLeft size={16} aria-hidden />
      All businesses here
    </button>
  );
}

/** The four buttons under the name: the first one filled, the others outlined. Only those with something to do are drawn. */
function Actions({ items }: { items: Array<{ label: string; href?: string; onClick?(): void; external?: boolean; wide?: boolean } | null | false> }) {
  const shown = items.filter(Boolean) as Array<{ label: string; href?: string; onClick?(): void; external?: boolean; wide?: boolean }>;
  if (!shown.length) return null;
  return (
    <div className="bm-actions" style={{ gridTemplateColumns: shown.map((a) => (a.wide ? '2fr' : 'minmax(0, 1fr)')).join(' ') }}>
      {shown.map((a, i) =>
        a.href ? (
          <a
            key={a.label}
            className="bm-action"
            data-first={i === 0 || undefined}
            href={a.href}
            {...(a.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            {a.label}
          </a>
        ) : (
          <button key={a.label} type="button" className="bm-action" data-first={i === 0 || undefined} onClick={a.onClick}>
            {a.label}
          </button>
        ),
      )}
    </div>
  );
}

const REPORT_KINDS: { kind: ListingReportKind; label: string }[] = [
  { kind: 'closed', label: 'It has closed' },
  { kind: 'wrong_place', label: 'It’s in the wrong place' },
  { kind: 'not_a_business', label: 'It isn’t a business' },
  { kind: 'duplicate', label: 'It’s listed twice' },
  { kind: 'remove_my_listing', label: 'It’s my business: take this listing down' },
  { kind: 'other', label: 'Something else' },
];

function ReportListing({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ListingReportKind | null>(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    setOpen(false);
    setKind(null);
    setNote('');
    setSent(false);
  }, [id]);
  if (sent) return <p className="bm-fine" role="status">Thanks. We’ll check this listing.</p>;
  if (!open)
    return (
      <button type="button" className="bm-link-quiet" onClick={() => setOpen(true)}>
        <Flag size={14} aria-hidden />
        Report this listing
      </button>
    );
  const send = async () => {
    if (!kind || sending) return;
    setSending(true);
    try {
      await api.businesses.reportBusinessListing(id, { kind, ...(note.trim() ? { note: note.trim().slice(0, 500) } : {}) });
      setSent(true);
    } catch {
      toast.error('Your report didn’t send. Please try again.');
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      className="bm-report"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <fieldset>
        <legend>What’s wrong with this listing?</legend>
        {REPORT_KINDS.map((k) => (
          <label key={k.kind}>
            <input type="radio" name="bm-report-kind" value={k.kind} checked={kind === k.kind} onChange={() => setKind(k.kind)} />
            {k.label}
          </label>
        ))}
      </fieldset>
      <label className="bm-report-note">
        <span>Anything we should know? (optional)</span>
        <textarea value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="bm-report-buttons">
        <button type="button" className="bm-action" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button type="submit" className="bm-action" data-first disabled={!kind || sending}>
          {sending ? 'Sending…' : 'Send report'}
        </button>
      </div>
    </form>
  );
}

// ── A listing (not claimed yet) ──────────────────────────────────────────────────────────────────────────────────────

export function ListingCard({ id, here, onBack, onClaimed }: { id: string; here: Here | null; onBack(): void; onClaimed(username: string): void }) {
  const card = useQuery({
    queryKey: ['businessMap', 'listing', id],
    queryFn: () => api.businesses.getBusinessListing(id),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const l = card.data?.listing;
  // A listing a business has claimed opens that business's page instead (CONTRACT §6).
  const claimedBy = l?.claimed_by?.username ?? null;
  useEffect(() => {
    if (claimedBy) onClaimed(claimedBy);
  }, [claimedBy]); // eslint-disable-line react-hooks/exhaustive-deps

  if (card.isLoading)
    return (
      <div className="bm-card" aria-busy="true">
        <Back onBack={onBack} />
        <div className="bm-card-skeleton" />
      </div>
    );
  if (!l)
    return (
      <div className="bm-card">
        <Back onBack={onBack} />
        <p className="bm-empty-title">This listing isn’t here any more.</p>
      </div>
    );

  const kind = l.category || null;
  const distance = l.serves_area ? null : distanceLine(here, l.lat, l.lng);
  const sub = [kind, distance].filter(Boolean).join(' · ');
  const street = l.serves_area ? null : l.street;
  const place = [l.city, l.state].filter(Boolean).join(', ');
  const address = l.serves_area ? (place ? `Serves ${place}` : null) : [street, l.city].filter(Boolean).join(', ') || null;
  const site = l.website ? websiteHref(l.website) : null;
  const claim = claimHref(l);
  const checked = monthYear(l.source_date);
  const socials = Object.entries(l.socials || {}).filter(([, url]) => !!websiteHref(url));

  return (
    <article className="bm-card" aria-labelledby={`bm-card-${l.id}`}>
      <Back onBack={onBack} />
      <div>
        <h2 id={`bm-card-${l.id}`} className="bm-card-name">
          {l.name}
        </h2>
        {sub && <p className="bm-card-sub">{sub}</p>}
        {l.open_line && (
          <p className="bm-card-open" data-open={l.open_now === true || undefined}>
            {l.open_line}
          </p>
        )}
      </div>
      <Actions
        items={[
          !!l.phone_e164 && { label: 'Call', href: `tel:${l.phone_e164}` },
          !!site && { label: 'Website', href: site, external: true },
          !l.serves_area && l.lat != null && l.lng != null && { label: 'Route', href: routeHref(l.lat, l.lng), external: true },
          { label: 'Invite', onClick: () => void shareBusinessInvite(l.name) },
        ]}
      />
      <ul className="bm-facts">
        {address && <li>{address}</li>}
        {l.phone_e164 && (
          <li>
            <a href={`tel:${l.phone_e164}`}>{phoneDisplay(l.phone_e164)}</a>
          </li>
        )}
        {site && l.website && (
          <li>
            <a href={site} target="_blank" rel="noopener noreferrer">
              {websiteDisplay(l.website)}
            </a>
          </li>
        )}
        {socials.map(([name, url]) => (
          <li key={name}>
            <a href={websiteHref(url)!} target="_blank" rel="noopener noreferrer">
              {name.charAt(0).toUpperCase() + name.slice(1)}
            </a>
          </li>
        ))}
        {l.official_lines.map((o) => (
          <li key={`${o.label}-${o.source_label}`}>
            {o.label}: {o.value}{' '}
            <span className="bm-muted">
              · {[o.source_label?.charAt(0).toLowerCase() + o.source_label?.slice(1), monthYear(o.checked_on)].filter(Boolean).join(', ')}
            </span>
          </li>
        ))}
      </ul>
      <div className="bm-card-foot">
        {(l.source_label || checked) && <p className="bm-fine">{[l.source_label || 'Business listing', checked && `checked ${checked}`].filter(Boolean).join(' · ')}</p>}
        {claim && (
          <Link href={claim} className="bm-claim" data-testid="business-map-claim">
            Is this your business? Claim it
          </Link>
        )}
        <ReportListing id={l.id} />
      </div>
    </article>
  );
}

// ── A business on Pantopus ───────────────────────────────────────────────────────────────────────────────────────────

export function PantopusCard({ marker, here, onBack, onMessage }: { marker: MapBusinessMarker; here: Here | null; onBack(): void; onMessage(): void }) {
  const router = useRouter();
  const page = useQuery({
    queryKey: ['businessMap', 'business', marker.username],
    queryFn: () => api.businesses.getPublicBusinessProfile(marker.username),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const follow = useQuery({
    queryKey: ['businessMap', 'follow', marker.business_user_id],
    queryFn: () => api.businesses.getFollowStatus(marker.business_user_id),
    staleTime: 60_000,
    retry: false,
  });
  const [following, setFollowing] = useState<boolean | null>(null);
  useEffect(() => setFollowing(null), [marker.business_user_id]);
  const isFollowing = following ?? follow.data?.following ?? false;
  const toggleFollow = async () => {
    const next = !isFollowing;
    setFollowing(next);
    try {
      if (next) await api.businesses.followBusiness(marker.business_user_id);
      else await api.businesses.unfollowBusiness(marker.business_user_id);
    } catch {
      setFollowing(!next);
      toast.error(next ? 'Couldn’t follow them. Please try again.' : 'Couldn’t unfollow them. Please try again.');
    }
  };

  const b = page.data?.business;
  const profile = page.data?.profile;
  const location = page.data?.locations?.find((l) => l.is_primary) ?? page.data?.locations?.[0] ?? null;
  const name = b?.name || marker.name;
  // Pantopus verified the business: the marker's tick, or the page's own word once it has loaded.
  const verified = profile ? PANTOPUS_VERIFIED.has(profile.verification_status ?? '') : marker.verified;
  const kind = profile?.categories?.[0] || marker.categories?.[0] || groupOf(marker.group).label || null;
  const distance = distanceLine(here, marker.latitude, marker.longitude);
  const phone = profile?.public_phone || location?.phone || null;
  const site = profile?.website ? websiteHref(profile.website) : null;
  // Today's hours from the owner, where the business is.
  const today = location ? weekdayIn(location.timezone) : new Date().getDay();
  const hours = page.data?.hours?.find((h) => h.day_of_week === today && (!location || h.location_id === location.id));
  const closes = hours && !hours.is_closed ? clock(hours.close_time) : null;
  const opens = hours && !hours.is_closed ? clock(hours.open_time) : null;
  const openLine =
    marker.is_open_now === true ? (closes ? `Open until ${closes}` : 'Open now') : marker.is_open_now === false ? (opens ? `Closed · opens ${opens}` : 'Closed now') : null;
  const rating = (b?.review_count ?? marker.review_count) > 0 ? (b?.average_rating ?? marker.average_rating) : null;
  const reviews = b?.review_count ?? marker.review_count;
  const photos = [b?.cover_photo_url, ...(page.data?.catalog || []).map((i) => i.image_url)].filter((u): u is string => !!u).slice(0, 3);
  const priced = (page.data?.catalog || [])
    .filter((i) => i.status === 'active' && priceLine(i.price_cents, i.price_max_cents, i.price_unit, i.currency))
    .slice(0, 3);
  const description = profile?.description || b?.bio || null;
  // A home-based business shows its town, never its street (the business page's own rule).
  const where = location
    ? marker.is_home_based
      ? [location.city, location.state].filter(Boolean).join(', ')
      : [location.address, location.city].filter(Boolean).join(', ')
    : null;
  const since = monthYear(profile?.published_at);
  const foot = [since && `On Pantopus since ${since}`, where].filter(Boolean).join(' · ');
  const logo = b?.profile_picture_url || marker.profile_picture_url;

  return (
    <article className="bm-card" aria-labelledby={`bm-card-${marker.business_user_id}`}>
      <Back onBack={onBack} />
      <div className="bm-card-head">
        <span className="bm-logo" aria-hidden="true">
          {logo ? <img src={logo} alt="" draggable={false} /> : (name.trim()[0] || '?').toUpperCase()}
        </span>
        <div className="bm-card-head-words">
          <h2 id={`bm-card-${marker.business_user_id}`} className="bm-card-name">
            {name}
          </h2>
          <p className="bm-card-badge">On Pantopus{verified ? ' · Verified' : ''}</p>
          {(kind || distance || openLine) && (
            <p className="bm-card-sub">
              {[kind, distance].filter(Boolean).join(' · ')}
              {openLine && (
                <>
                  {kind || distance ? ' · ' : ''}
                  <span className="bm-card-open-inline" data-open={marker.is_open_now === true || undefined}>
                    {openLine}
                  </span>
                </>
              )}
            </p>
          )}
        </div>
      </div>
      {rating != null && reviews > 0 && (
        <p className="bm-card-rating">
          <strong>{rating.toFixed(1)}</strong> · {reviews} review{reviews === 1 ? '' : 's'} from paying customers
        </p>
      )}
      <Actions
        items={[
          { label: 'Message', onClick: onMessage, wide: true },
          !!phone && { label: 'Call', href: `tel:${phone}` },
          { label: 'Route', href: routeHref(marker.latitude, marker.longitude), external: true },
          { label: isFollowing ? 'Following' : 'Follow', onClick: () => void toggleFollow() },
          launchFeatures.publicScheduling && { label: 'Book', onClick: () => router.push(`/book/${encodeURIComponent(marker.username)}`) },
        ]}
      />
      {description && <p className="bm-card-about">{description}</p>}
      {photos.length > 0 && (
        <div className="bm-photos">
          {photos.map((src) => (
            <img key={src} src={src} alt="" loading="lazy" draggable={false} />
          ))}
        </div>
      )}
      {(priced.length > 0 || site || phone) && (
        <ul className="bm-facts">
          {priced.map((i) => (
            <li key={i.id} className="bm-price">
              <span>{i.name}</span>
              <span>{priceLine(i.price_cents, i.price_max_cents, i.price_unit, i.currency)}</span>
            </li>
          ))}
          {phone && (
            <li>
              <a href={`tel:${phone}`}>{phoneDisplay(phone)}</a>
            </li>
          )}
          {site && profile?.website && (
            <li>
              <a href={site} target="_blank" rel="noopener noreferrer">
                {websiteDisplay(profile.website)}
              </a>
            </li>
          )}
        </ul>
      )}
      <div className="bm-card-foot">
        {foot && <p className="bm-fine">{foot}</p>}
        <Link href={`/b/${encodeURIComponent(marker.username)}`} className="bm-claim-quiet">
          Open their page
        </Link>
      </div>
    </article>
  );
}
