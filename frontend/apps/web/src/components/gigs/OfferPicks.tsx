'use client';

// The poster's list on a set price: who said yes, who suggests another price, and one tap to pick or pass. The server
// sorts it (verified homes first, then the posted price). Words and rules: docs/product/gigs-set-prices/README.md.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Home } from 'lucide-react';
import * as api from '@pantopus/api';
import { gigBidCheckoutUrl } from '@/components/gig-detail/GigBidCheckout';
import UserIdentityLink from '@/components/user/UserIdentityLink';
import { By } from '@/components/deals/OfferCard';
import Badge from '@/components/deals/Badge';
import { bidPath } from '@/components/deals/paths';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { errorText, money, pickBy } from './priceWords';
import { useSeenQuotes } from '@/components/quotes/TaskQuotes';

interface Offer {
  id: string;
  bid_amount: number | string;
  message?: string | null;
  status: string;
  expires_at?: string | null;
  is_suggested_price?: boolean;
  /** Pantopus said it for them (contract 09, section 3). */
  by_pantopus?: boolean;
  /** Pantopus asks the poster's bank for this one right now. Its status is one of its own then. */
  being_booked?: boolean;
  badge?: api.deals.Badge | null;
  bidder_verified_home?: boolean;
  bidder_is_new?: boolean | null;
  bidder_distance_miles?: number | null;
  bidder?: {
    id?: string; displayName?: string; handle?: string; href?: string; avatarUrl?: string | null;
    paid_task_count?: number | null; average_rating?: number | null; review_count?: number | null; gigs_completed?: number | null; no_show_count?: number | null;
  } | null;
}

const WAITING = ['pending', 'countered', 'pending_payment'];

export default function OfferPicks({ gigId, gigStatus, refreshKey, compare = false, asked = null, actorId = null, onWaiting }: { /** Whether an offer is there for the poster, once they are read. */ onWaiting?: (waiting: boolean) => void; /** Whose Task this is: with a quote from a business there, "nobody has offered" would be wrong. */ actorId?: string | null; /** The one Pantopus asks the poster's bank for by itself: there is no payment of theirs to finish. */ asked?: api.deals.ComparedBid | null; gigId: string; gigStatus: string; refreshKey?: number; /** Compare bids is there: an offer opens on it, with what it includes, before it can be booked. */ compare?: boolean }) {
  const router = useRouter();
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const load = useCallback(async () => {
    try {
      const { bids } = await api.gigs.getGigBids(gigId);
      if (!mounted.current) return;
      setOffers(bids as unknown as Offer[]);
      setError(null);
    } catch (failure) {
      if (mounted.current) setError(errorText(failure, 'The offers could not be loaded.'));
    }
  }, [gigId]);
  useEffect(() => { void load(); }, [load, gigStatus, refreshKey]);

  const pass = async (offer: Offer, name: string) => {
    const yes = await confirmStore.open({
      title: `Pass on ${name}’s offer?`,
      description: offer.is_suggested_price ? 'They’re told, and can still do it for your price.' : 'They’re told that you passed.',
      confirmLabel: 'Pass',
      variant: 'destructive',
    });
    if (!yes) return;
    setBusy(offer.id);
    try {
      await api.gigs.rejectBid(gigId, offer.id);
      toast.success(`You passed on ${name}’s offer.`);
    } catch (failure) {
      toast.error(errorText(failure, 'That didn’t go through. Please try again.'));
    } finally {
      await load();
      if (mounted.current) setBusy(null);
    }
  };

  const quoted = useSeenQuotes(actorId, gigId);
  const shown = (offers || []).filter((offer) => offer.being_booked || [...WAITING, 'accepted'].includes(offer.status));
  const waiting = shown.some((offer) => offer.status !== 'accepted');
  useEffect(() => { onWaiting?.(waiting); }, [onWaiting, waiting]);
  const lapses = shown.filter((offer) => offer.status === 'pending' && offer.expires_at).map((offer) => String(offer.expires_at)).sort()[0];

  return (
    <section id="gig-offers" className="space-y-3 rounded-xl border border-app-border bg-app-surface p-6" aria-label="Offers" data-testid="offer-picks">
      <h3 className="text-lg font-semibold text-app-text">Offers{shown.length ? ` (${shown.length})` : ''}</h3>
      {error && (
        <p role="alert" className="text-sm text-red-600">{error} <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button></p>
      )}
      {gigStatus === 'open' && lapses && (
        <p className="text-sm text-app-text-secondary">Pick by {pickBy(lapses)}, or the first offer lapses.</p>
      )}
      {!offers && !error && <p className="text-sm text-app-text-secondary">Loading offers…</p>}
      {offers && !shown.length && <p className="text-sm text-app-text-secondary">{quoted ? 'No helper' : 'Nobody'} has offered yet. We’ll tell you when someone does.</p>}
      {shown.map((offer) => {
        const who = offer.bidder || {};
        const name = who.displayName || who.handle || 'A neighbor';
        const finished = who.paid_task_count === who.gigs_completed ? who.paid_task_count : null;
        const proven = offer.bidder_is_new === false && typeof finished === 'number'
          && Number.isSafeInteger(finished) && finished > 0;
        const rating = Number(who.average_rating);
        const reviews = Number(who.review_count);
        const facts = [
          offer.bidder_is_new === true && finished === 0 ? 'New here' : null,
          proven ? `${finished} completed ${finished === 1 ? 'job' : 'jobs'}` : null,
          Number.isSafeInteger(reviews) && reviews > 0 && rating >= 1 && rating <= 5
            ? `${rating.toFixed(1)} · ${reviews} ${reviews === 1 ? 'review' : 'reviews'}` : null,
          Number(who.no_show_count) > 0 ? `${who.no_show_count} no-show${Number(who.no_show_count) === 1 ? '' : 's'}` : null,
          offer.bidder_distance_miles != null ? `${offer.bidder_distance_miles} mi away` : null,
        ].filter(Boolean);
        return (
          <article key={offer.id} className="space-y-2 rounded-lg border border-app-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {who.handle && who.href === `/${who.handle}` ? (
                <UserIdentityLink userId={who.id || null} username={who.handle} displayName={name} avatarUrl={who.avatarUrl || null}
                  textClassName="font-semibold text-app-text hover:underline" />
              ) : <span className="font-semibold text-app-text">{name}</span>}
              <span className="text-sm font-semibold text-app-text">
                {offer.is_suggested_price ? `Suggests ${money(offer.bid_amount)}` : `Yes to ${money(offer.bid_amount)}`}
              </span>
            </div>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-app-text-secondary">
              {offer.bidder_verified_home && (
                <span className="inline-flex items-center gap-1 font-semibold text-green-700"><Home className="h-3.5 w-3.5" aria-hidden />Verified home</span>
              )}
              {facts.length > 0 && <span>{facts.join(' · ')}</span>}
            </p>
            {offer.by_pantopus && <p className="text-sm text-app-text-secondary"><By automatic>Pantopus, for {name.split(' ')[0]}</By></p>}
            {offer.message && <p className="text-sm text-app-text-strong">{offer.message}</p>}
            {offer.status === 'accepted' && <p className="text-sm font-semibold text-green-700">Picked</p>}
            {(offer.being_booked || offer.id === asked?.id) && <Badge badge={offer.id === asked?.id ? asked?.badge : offer.badge} />}
            {gigStatus === 'open' && WAITING.includes(offer.status) && !offer.being_booked && offer.id !== asked?.id && (
              <div className="flex gap-2 pt-1">
                {offer.status !== 'pending_payment' && (
                  <button type="button" disabled={busy !== null} onClick={() => void pass(offer, name)}
                    className="flex-1 rounded-lg border border-app-border bg-app-surface py-2 text-sm font-medium text-app-text hover:bg-app-hover disabled:opacity-50">Pass</button>
                )}
                <button type="button" disabled={busy !== null} onClick={() => router.push(compare && offer.status !== 'pending_payment' ? bidPath(gigId, offer.id) : gigBidCheckoutUrl(gigId, offer.id))}
                  className="flex-1 rounded-lg bg-primary-600 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
                  {offer.status === 'pending_payment' ? 'Finish payment' : compare ? 'See this offer' : 'Pick'}
                </button>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
