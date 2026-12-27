'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, MapPin } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatchGoods } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { useRouter } from 'next/navigation';
import { apiError, formatCents, requestId } from '@/components/money/money';
import { askingAdult } from '@/lib/askingAdult';
import { dispatchKeys, dispatchPath } from '@/lib/dispatch';
import { useDealPrivate, useItemDeals } from '@/lib/takenCareOf';
import { CARD, PRIMARY, QUIET, modeWords } from './itemParts';

type Item = dispatchGoods.ItemDispatch;

function rentText(card: dispatchGoods.ItemCard): string | null {
  if (card.price_text) return card.price_text;
  const cents = card.rent_day_cents ?? card.price_cents ?? null;
  return card.rent_day_text ? `${card.rent_day_text} a day` : cents ? `${formatCents(cents)} a day` : null;
}

/** One match: what it is, its price, how far, never whose (`ItemCardDTO`). */
function MatchCard({ card }: { card: dispatchGoods.ItemCard }) {
  const price = card.route_mode === 'item_free' ? 'Free'
    : card.route_mode === 'item_borrow' ? 'Free to borrow'
      // As built a rental's card reads `price_text` "$20.00 a day" (the first pin named `rent_day_*`).
      : card.route_mode === 'item_rent' ? rentText(card)
        : card.price_text || (card.price_cents ? formatCents(card.price_cents) : null);
  const deposit = card.route_mode === 'item_rent' ? card.deposit_text || (card.deposit_cents ? `${formatCents(card.deposit_cents)} deposit` : null) : null;
  const photo = card.photos?.[0]?.url || card.photo_urls?.[0] || null;
  const distance = card.distance_text || card.distance_label || null;
  return (
    <li>
      <Link href={dispatchPath(card.dispatch_id)} data-testid={`want.match.${card.dispatch_id}`} className="flex gap-3 rounded-xl border border-app-border p-3 hover:bg-app-hover">
        <span className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-app-surface-sunken">
          {photo
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={photo} alt="" className="h-full w-full object-cover" />
            : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-app-text">{card.title || 'Item'}</span>
          {price ? <span className="block text-[15px] font-bold tabular-nums text-app-text">{price}</span> : null}
          {deposit ? <span className="block text-xs text-app-text-secondary">{deposit}</span> : null}
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-app-text-secondary">
            {modeWords(card.route_mode) ? <span>{modeWords(card.route_mode)}</span> : null}
            {[card.area_label, distance].filter(Boolean).length ? <span className="inline-flex items-center gap-1"><MapPin aria-hidden className="h-3 w-3" />{[card.area_label, distance].filter(Boolean).join(' · ')}</span> : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

/**
 * Someone looking for a thing (2C.7): what nearby matches, privately; with nothing, only one calm sentence and a quiet
 * heads-up when one comes up (D2-INV-4): never a "0 results", a list or a map.
 */
export default function WantView({ value, initial }: {
  value: Item;
  /** What the draft answered (its matches and watch offer), when this page opened from it. */
  initial?: { matches?: dispatchGoods.ItemCard[]; watch_offer?: dispatchGoods.WatchOffer | null; ask_people?: { prompt: string; eligible_count?: number } | null } | null;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const watching = value.watch?.state === 'watching';
  const found = value.watch?.state === 'found';
  const matches = useQuery({
    queryKey: ['dispatch', 'goods', 'matches', value.id],
    queryFn: () => api.dispatchGoods.getMatches(value.id),
    initialData: initial?.matches ? { matches: initial.matches, watch_offer: initial.watch_offer ?? null } : undefined,
    staleTime: 30_000,
    retry: false,
  });
  const cards = (matches.data?.matches ?? []).filter((c) => c?.dispatch_id);
  const offer = matches.data?.watch_offer ?? null;
  const askPeople = initial?.ask_people?.prompt ? initial.ask_people : null;
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  // A borrow with nothing up (2C.14): its prompt goes through the 2B draft, where people near you are asked privately.
  const askThem = async () => {
    if (!askPeople) return;
    setAsking(true);
    try {
      const answer = await api.dispatch.draft({ prompt: askPeople.prompt, client_request_id: requestId() });
      queryClient.setQueryData(dispatchKeys.one(answer.dispatch.id), answer);
      router.push(dispatchPath(answer.dispatch.id));
    } catch (error) {
      toast.error(apiError(error).message);
      setAsking(false);
    }
  };
  const want = value.scope?.item_want ?? null;
  // Only for something to keep: a search doesn't borrow or rent.
  const [dealsOn, privateOn] = [useItemDeals().on, useDealPrivate().on];
  const handles = dealsOn && privateOn && (want?.modes ?? []).some((mode) => mode === 'item_sale' || mode === 'item_free');

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      const answer = on ? await askingAdult(() => api.dispatchGoods.watch(value.id)) : await api.dispatchGoods.stopWatching(value.id);
      if (answer?.dispatch?.id) queryClient.setQueryData(dispatchKeys.one(value.id), { dispatch: answer.dispatch });
      // The offer to watch is the server's to give again once watching stops (a read while watching carries none).
      await queryClient.invalidateQueries({ queryKey: ['dispatch', 'goods', 'matches', value.id] });
      toast.success(on ? 'We’ll let you know.' : 'Stopped.');
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="want.page">
      <section className={CARD}>
        <h2 className="text-[17px] font-bold text-app-text">{want?.query ? `Looking for: ${want.query}` : 'What you’re looking for'}</h2>
        {want?.max_price_cents ? <p className="mt-1 text-[13px] text-app-text-secondary">{`Up to ${formatCents(want.max_price_cents)}`}</p> : null}
      </section>
      {cards.length > 0 ? (
        <section data-testid="want.matches">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-app-text-muted">Near you</h3>
          <ul className="space-y-2">{cards.map((card) => <MatchCard key={card.dispatch_id} card={card} />)}</ul>
        </section>
      ) : null}
      {watching || found ? (
        <section data-testid="want.watching" className={CARD}>
          <p className="flex items-center gap-2 text-[15px] text-app-text"><Bell aria-hidden className="h-4 w-4 text-primary-600" />{found ? 'You found one.' : 'You’ll get a quiet heads-up when one comes up near you.'}</p>
          {/* Given to a search that says more (08-private-matches-contract.md, section 4). It stays a heads-up until that is turned on. */}
          {watching && handles ? <p className="mt-3"><Link href={`/app/deals/find-item?watch=${encodeURIComponent(value.id)}`} className="font-semibold text-primary-700 hover:underline dark:text-primary-300" data-testid="want.handle">Let Pantopus handle it<span aria-hidden> ›</span></Link><span className="block text-[13px] text-app-text-secondary">Say what it must have and by when. I look among listings too. You make every offer.</span></p> : null}
          {watching ? (
            <button type="button" data-testid="want.stop" disabled={busy} onClick={() => void toggle(false)} className={`${QUIET} mt-3`}>
              <span className="inline-flex items-center gap-1.5"><BellOff aria-hidden className="h-4 w-4" />Stop</span>
            </button>
          ) : null}
        </section>
      ) : cards.length === 0 && offer?.can_watch ? (
        <section data-testid="want.watchOffer" className={CARD}>
          <p className="text-[15px] text-app-text">{offer.sentence || 'Nothing like that nearby right now. Want a quiet heads-up when one comes up?'}</p>
          <button type="button" data-testid="want.watch" disabled={busy} onClick={() => void toggle(true)} className={`${PRIMARY} mt-3`}>
            {busy ? 'One moment…' : 'Let me know'}
          </button>
        </section>
      ) : null}
      {!watching && !found && cards.length === 0 && !offer?.can_watch && !askPeople && !matches.isFetching ? (
        // Never an empty page (D2-INV-4): one calm sentence when there is nothing to show or offer.
        <p data-testid="want.nothing" className="px-1 text-[15px] text-app-text">Nothing like that nearby right now.</p>
      ) : null}
      {askPeople && cards.length === 0 ? (
        <section data-testid="want.askPeople" className={CARD}>
          <p className="text-[15px] text-app-text">{askPeople.eligible_count && askPeople.eligible_count >= 3 ? `${askPeople.eligible_count >= 10 ? '10+' : askPeople.eligible_count} people near you lend things like this.` : 'People near you lend things like this.'}</p>
          <button type="button" data-testid="want.askPeople.send" disabled={asking} onClick={() => void askThem()} className={`${QUIET} mt-3`}>{asking ? 'One moment…' : 'Ask them privately'}</button>
        </section>
      ) : null}
    </div>
  );
}
