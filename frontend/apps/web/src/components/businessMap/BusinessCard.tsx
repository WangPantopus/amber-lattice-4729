'use client';

// The card that opens in the list when a business is chosen (the plan's card table; the drawn screens web-full-map,
// phone-listing and phone-on-pantopus). The same card for every business, filled with what is known: a line with no
// fact isn't drawn, and nothing is invented. A listing (not claimed yet) ends in "Is this your business? Claim it"; a
// business on Pantopus in "On Pantopus since …".

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Flag } from 'lucide-react';
import * as api from '@pantopus/api';
import {
  getAuthToken,
  type BusinessListing,
  type ListingReportKind,
  type MapBusinessMarker,
  type MatchedItem,
  type PublicCatalogItem,
} from '@pantopus/api';
import type { Background } from '@pantopus/api/endpoints/moments';
import MapsButton from '@/components/map/MapsMenu';
import type { MapsPlace } from '@/lib/mapsApps';
import { shareBusinessInvite } from '@/lib/businessInvite';
import { launchFeatures, webFeatureFlags } from '@/lib/featureFlags';
import { useMe } from '@/lib/me';
import { toast } from '@/components/ui/toast-store';
import { bookPath, businessBookPath, useAskForQuote } from '@/components/business/public/AskForQuote';
import { colors as momentColors } from '@/components/moments/momentState';
import { businessPagePath, trackBusinessTap } from '@/components/business/public/publicEvents';
import { itemHref, offerWord } from '@/components/storefront/ItemResults';
import { categoryLabel } from '@/components/discover/constants';
import { groupOf } from './groups';
import { clock, distanceLine, monthYear, phoneDisplay, priceLine, websiteDisplay, websiteHref, weekdayIn, type Here } from './format';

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

type ActionItem = { label: string; href?: string; /** Out to a map: it asks which app. */ maps?: MapsPlace; onClick?(): void; external?: boolean; wide?: boolean; /** Counts the tap (Wave F); never stops it. */ track?(): void };

/** The four buttons under the name: the first one filled, the others outlined. Only those with something to do are drawn. */
function Actions({ items }: { items: Array<ActionItem | null | false> }) {
  const shown = items.filter(Boolean) as ActionItem[];
  if (!shown.length) return null;
  return (
    <div className="bm-actions" style={{ gridTemplateColumns: shown.map((a) => (a.wide ? 'minmax(0, 2fr)' : 'minmax(max-content, 1fr)')).join(' ') }}>
      {shown.map((a, i) =>
        a.maps ? (
          <MapsButton key={a.label} place={a.maps} className="bm-action" data-first={i === 0 || undefined} onPress={a.track}>
            {a.label}
          </MapsButton>
        ) : a.href ? (
          <a
            key={a.label}
            className="bm-action"
            data-first={i === 0 || undefined}
            href={a.href}
            onClick={a.track}
            {...(a.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            {a.label}
          </a>
        ) : (
          <button key={a.label} type="button" className="bm-action" data-first={i === 0 || undefined}
            onClick={() => { a.track?.(); a.onClick?.(); }}>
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

function ReportListing({ id, at }: { id: string; at: api.businesses.ListingPoint | null }) {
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
      await api.businesses.reportBusinessListing(id, { kind, ...(note.trim() ? { note: note.trim().slice(0, 500) } : {}) }, at);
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

/** A listing's card, one read for the card and for its pin on the map. `at`: where its pin or row is, when known. */
export const listingQuery = (id: string, at: api.businesses.ListingPoint | null = null) =>
  queryOptions({
    queryKey: ['businessMap', 'listing', id],
    queryFn: () => api.businesses.getBusinessListing(id, at),
    staleTime: 5 * 60_000,
    retry: false,
  });

export function ListingCard({ id, at = null, here, onBack, onClaimed }: {
  id: string;
  at?: api.businesses.ListingPoint | null;
  here: Here | null;
  onBack(): void;
  onClaimed(username: string): void;
}) {
  const card = useQuery(listingQuery(id, at));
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
        {card.isError && (card.error as { statusCode?: number } | null)?.statusCode !== 404 ? (
          <>
            <p className="bm-empty-title" role="alert">This listing didn’t load.</p>
            <button type="button" className="bm-claim-quiet" onClick={() => void card.refetch()}>Try again</button>
          </>
        ) : (
          <p className="bm-empty-title">This listing isn’t here any more.</p>
        )}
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
          !l.serves_area && l.lat != null && l.lng != null && { label: 'Route', maps: { latitude: l.lat, longitude: l.lng, name: l.name } },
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
              · {[o.source_label, monthYear(o.checked_on)].filter(Boolean).join(', ')}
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
        <ReportListing id={l.id} at={l.lat != null && l.lng != null ? { lat: l.lat, lng: l.lng } : at} />
      </div>
    </article>
  );
}

// ── A business on Pantopus ───────────────────────────────────────────────────────────────────────────────────────────

/** A live Business Moment as the card draws it: from the business's page once read, from the map's marker until then. */
interface LiveMomentLine {
  id: string;
  kind: 'photo' | 'video' | 'text';
  thumbnail_url: string | null;
  line: string | null;
  background: string | null;
  expires_at: string;
  action_label: string | null;
}

/** "4h left", "40m left", as the Moments viewer says it; null once it has ended. */
function timeLeft(expiresAt: string, now = Date.now()): string | null {
  const left = Math.ceil((Date.parse(expiresAt) - now) / 60_000);
  if (!(left > 0)) return null;
  return left > 59 ? `${Math.ceil(left / 60)}h left` : `${left}m left`;
}

/**
 * The business's live Moment (Wave B, CONTRACT §11): its picture or its text's colour, "Live · 4h left", one line, and
 * its action chip's words. A tap opens the Moments viewer on the business's ring, where the chip, reactions and replies are.
 */
function LiveMoment({ moment, name, onOpen }: { moment: LiveMomentLine; name: string; onOpen(): void }) {
  const left = timeLeft(moment.expires_at);
  if (!left) return null;
  const swatch = moment.kind === 'text' ? momentColors[(moment.background || 'teal') as Background] || momentColors.teal : undefined;
  return (
    <button type="button" className="bm-live" onClick={onOpen} aria-label={`Watch ${name}’s live Moment`} data-testid="business-map-live-moment">
      <span className="bm-live-thumb" aria-hidden="true" style={swatch ? { background: swatch } : undefined}>
        {moment.kind !== 'text' && moment.thumbnail_url && <img src={moment.thumbnail_url} alt="" draggable={false} />}
      </span>
      <span className="bm-live-words">
        <span className="bm-live-eyebrow">Live · {left}</span>
        {moment.line && <span className="bm-live-line">{moment.line}</span>}
        {moment.action_label && <span className="bm-tag bm-tag-pantopus bm-live-chip">{moment.action_label}</span>}
      </span>
      <span className="bm-live-go" aria-hidden="true">›</span>
    </button>
  );
}

export function PantopusCard({ marker, here, matched, onBack, onMessage }: {
  marker: MapBusinessMarker;
  here: Here | null;
  /** What the words searched for matched here (Wave D): drawn first. */
  matched?: MatchedItem[];
  onBack(): void;
  onMessage(): void;
}) {
  const router = useRouter();
  const page = useQuery({
    queryKey: ['businessMap', 'business', marker.username],
    // The card's content, not a visit to the page (Wave F): never counted as a page view.
    queryFn: () => api.businesses.getPublicBusinessProfile(marker.username, { countView: false }),
    staleTime: 5 * 60_000,
    // Read again each time the card opens (shown from what was kept meanwhile): a Moment that ended or was muted in the
    // viewer leaves the card when the person comes back to it.
    refetchOnMount: 'always',
    retry: false,
  });
  // The business's own team reads its card without the customer's buttons (Book, Ask for a quote, Message, Follow).
  const me = useMe();
  const mine = useQuery({
    queryKey: ['businessMap', 'myBusinesses'],
    queryFn: () => api.businesses.getMyBusinesses(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const team =
    me.data?.id === marker.business_user_id || !!mine.data?.businesses?.some((m) => m.business_user_id === marker.business_user_id);
  // Wave F: the card opening, and each of its buttons, counted for the business (never who tapped). The server drops
  // its own team's taps.
  const bizId = marker.business_user_id;
  const tap = (event: Parameters<typeof trackBusinessTap>[1]) => () => trackBusinessTap(bizId, event, 'business_map');
  const counted = useRef<string | null>(null);
  useEffect(() => {
    if (counted.current === bizId) return;
    counted.current = bizId;
    trackBusinessTap(bizId, 'map_card_open', 'business_map');
  }, [bizId]);
  const quote = useAskForQuote({ businessId: marker.business_user_id, signedIn: !!getAuthToken(), getSource: () => 'business_map' });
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
  // The marker's tick is the server's word that Pantopus verified the business; the public page carries no status.
  const verified = marker.verified;
  const saved = profile?.categories?.[0] || marker.categories?.[0];
  const kind = (saved && categoryLabel(saved)) || groupOf(marker.group).label || null;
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
  const found = new Set((matched ?? []).map((i) => i.id));
  const priced = (page.data?.catalog || [])
    // The public page reads only active items and doesn't send their status. What the search matched is drawn above.
    .filter((i) => !found.has(i.id) && (i.status ?? 'active') === 'active' && priceLine(i.price_cents, i.price_max_cents, i.price_unit, i.currency))
    .slice(0, 3);
  // Wave C (CONTRACT §11): Book while its booking page takes bookings here, else Ask for a quote, else Message.
  const canAsk = !team && page.data?.can_ask_quote === true;
  // Wave D: where people order from the page, that comes first.
  const ordering = !team && page.data?.commerce?.ordering_enabled === true && (page.data.catalog || []).some((i) => i.is_orderable);
  const booking = page.data?.booking;
  // The first service booked here (the business page's own rule), else the booking page the server says takes bookings.
  const bookPage =
    !team && booking?.enabled
      ? (businessBookPath(page.data?.catalog) ??
        (launchFeatures.publicScheduling && webFeatureFlags.scheduling ? `/book/${encodeURIComponent(booking.slug)}` : null))
      : null;
  const serviceTap = (i: PublicCatalogItem): (() => void) | null => {
    if (team) return null;
    if (ordering && i.is_orderable) return i.in_stock === false ? null : () => router.push(itemHref(marker.username, { ...i, is_orderable: true, in_stock: true, bookable: false }, 'business_map'));
    // More than booking was chosen for it: its page shows all of them.
    if (i.ways?.length) return () => router.push(itemHref(marker.username, { ...i, is_orderable: false, in_stock: true, bookable: false }, 'business_map'));
    const book = bookPath(i);
    if (book) return () => { tap('cta_book')(); router.push(book); };
    if (canAsk && i.can_ask_quote) return () => { tap('cta_quote')(); void quote.ask(i.id); };
    return null;
  };
  // The live Moment (Wave B): the page's answer once read (it may say none now), the map marker's until then.
  const live: LiveMomentLine | null = (() => {
    if (page.data?.active_moments) {
      const m = page.data.active_moments[0];
      return m
        ? {
            id: m.id,
            kind: m.kind,
            thumbnail_url: m.thumbnail_url,
            line: m.caption || m.text,
            background: m.background,
            expires_at: m.expires_at,
            action_label: m.action?.status === 'active' ? m.action.label : null,
          }
        : null;
    }
    const m = marker.latest_moment;
    return m ? { id: m.id, kind: m.kind, thumbnail_url: m.thumbnail_url, line: m.caption, background: m.background, expires_at: m.expires_at, action_label: m.action_label } : null;
  })();
  const watch = () =>
    router.push(`/app/moments?person=${encodeURIComponent(marker.business_user_id)}&returnTo=${encodeURIComponent(window.location.pathname)}`);
  // At most four buttons, the first filled; with five, Follow goes beside the name (one tap away, CONTRACT §11).
  const primary = ordering
    ? { label: 'Order', onClick: () => router.push(businessPagePath(marker.username, 'business_map', { order: '1' })), track: undefined }
    : bookPage
    ? { label: 'Book', onClick: () => router.push(bookPage), track: tap('cta_book') }
    : canAsk
      ? { label: quote.busy ? 'Opening…' : 'Ask for a quote', onClick: () => void quote.ask(), track: tap('cta_quote') }
      : null;
  const followButton = !team && { label: isFollowing ? 'Following' : 'Follow', onClick: () => void toggleFollow() };
  const rest = [
    !team && { label: 'Message', onClick: onMessage, wide: !primary, track: tap('cta_message') },
    !!phone && { label: 'Call', href: `tel:${phone}`, track: tap('cta_call') },
    // A home-based business that keeps its address private: its point is only near it, so there is no route to it.
    !marker.is_home_based && !location?.is_home_based && { label: 'Route', maps: { latitude: marker.latitude, longitude: marker.longitude, name: marker.name }, track: tap('cta_directions') },
  ].filter(Boolean);
  const followBesideName = !!followButton && !!primary && rest.length + 2 > 4;
  const buttons = [primary && { ...primary, wide: true }, ...rest, !followBesideName && followButton];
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
        {followBesideName && followButton && (
          <button type="button" className="bm-follow-mini" aria-pressed={isFollowing} onClick={followButton.onClick}>
            {followButton.label}
          </button>
        )}
      </div>
      {rating != null && reviews > 0 && (
        <p className="bm-card-rating">
          <strong>{rating.toFixed(1)}</strong> · {reviews} review{reviews === 1 ? '' : 's'} from paying customers
        </p>
      )}
      {live && <LiveMoment moment={live} name={name} onOpen={watch} />}
      <Actions items={buttons} />
      {description && <p className="bm-card-about">{description}</p>}
      {photos.length > 0 && (
        <div className="bm-photos">
          {photos.map((src) => (
            <img key={src} src={src} alt="" loading="lazy" draggable={false} />
          ))}
        </div>
      )}
      {(matched?.length ?? 0) > 0 && (
        <ul className="bm-facts" data-testid="map-card-matched">
          {matched!.map((i) => (
            <li key={i.id} className="bm-price">
              <Link href={itemHref(marker.username, i, 'business_map')} className="bm-price-tap">
                <span>{i.name}</span>
                <span>{[i.price_text, offerWord(i)].filter(Boolean).join(' · ')}</span>
                <span className="bm-price-go" aria-hidden="true">›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(priced.length > 0 || site || phone) && (
        <ul className="bm-facts">
          {priced.map((i) => {
            const tap = serviceTap(i);
            const words = (
              <>
                <span>{i.name}</span>
                <span>{ordering && i.is_orderable && i.in_stock === false ? 'Sold out' : priceLine(i.price_cents, i.price_max_cents, i.price_unit, i.currency)}</span>
              </>
            );
            return (
              <li key={i.id} className="bm-price">
                {tap ? (
                  <button
                    type="button"
                    className="bm-price-tap"
                    onClick={tap}
                    aria-label={`${ordering && i.is_orderable ? 'Order' : i.ways?.length ? 'See' : bookPath(i) ? 'Book' : 'Ask for a quote for'} ${i.name}`}
                    data-testid={`business-map-service-${i.id}`}
                  >
                    {words}
                    <span className="bm-price-go" aria-hidden="true">
                      ›
                    </span>
                  </button>
                ) : (
                  words
                )}
              </li>
            );
          })}
          {phone && (
            <li>
              <a href={`tel:${phone}`} onClick={tap('cta_call')}>{phoneDisplay(phone)}</a>
            </li>
          )}
          {site && profile?.website && (
            <li>
              <a href={site} target="_blank" rel="noopener noreferrer" onClick={tap('cta_website')}>
                {websiteDisplay(profile.website)}
              </a>
            </li>
          )}
        </ul>
      )}
      <div className="bm-card-foot">
        {foot && <p className="bm-fine">{foot}</p>}
        <Link href={businessPagePath(marker.username, 'business_map')} className="bm-claim-quiet">
          Open their page
        </Link>
      </div>
    </article>
  );
}
