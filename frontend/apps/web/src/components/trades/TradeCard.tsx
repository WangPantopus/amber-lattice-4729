'use client';

// On an item's page: where the reader's trade about it stands. One card, the standing one first.

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRightLeft, Check, Clock, Handshake, TriangleAlert, Undo2, X, type LucideIcon, Lock, MessageCircle, Star } from 'lucide-react';
import type { listings } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import ReviewModal from '@/app/(site)/(app)/app/marketplace/[id]/_components/ReviewModal';
import { FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import TradeSides from './TradeSides';
import { BothHave, CallOffAfterSaid, CannotFinish } from './TradeSwap';
import { canReach, messagePath, TradeWhole } from './TradeWhole';
import { useListingTrades, useTradeActions } from './useTrades';
import { dayOf, everythingIn, firstOf, listed, offeredWords, titleOf, endedAlone, mineOf, aloneLine, aloneWhy, capital, theOf, isAre, theirsOf } from './words';

type Trade = listings.ListingTrade;

/** This item was marked sold by this very trade, and not in a sale after it. (Not said by a server from before: then by its state.) */
const soldWith = (thing?: listings.TradeThing) => thing?.status === 'sold' && thing.sold_with_trade !== false;

/** The trade that this item was marked sold in. */
export const tradeThatSold = (trades: Trade[] | undefined, listingId: string) => trades?.find((trade) => trade.status === 'completed' && soldWith(everythingIn(trade).find((thing) => thing.id === listingId)));

/** The one to show of the trades about an item (newest first, as the server sends them): an agreed one, the one that it was sold with, then an offer waiting for my answer. */
export function cardTrade(trades: Trade[], listingId: string): Trade | null {
  const waiting = (side: Trade['side']) => trades.find((trade) => trade.status === 'proposed' && trade.side === side && (side === 'proposer' || trade.target_listing.id === listingId));
  const open = trades.find((trade) => trade.status === 'accepted')
    ?? tradeThatSold(trades, listingId)
    ?? waiting('owner') ?? waiting('proposer');
  if (open) return open;
  const toSay = (trade?: Trade) => !!trade && (trade.status === 'completed' || (trade.status === 'cancelled' && trade.ended === 'called_off')
    || (trade.side === 'proposer' && (trade.status === 'declined' || (trade.status === 'cancelled' && trade.ended === 'no_answer'))));
  // The newest, or an earlier one that still waits for my review.
  return toSay(trades[0]) ? trades[0] : trades.find((trade) => trade.can.includes('review')) ?? null;
}

function Box({ title, line, tone = 'plain', icon: Icon, children }: { title: string; line?: string; tone?: 'plain' | 'warn' | 'kept'; icon?: LucideIcon; children?: React.ReactNode }) {
  const look = tone === 'warn' ? 'border-amber-300 bg-amber-50' : tone === 'kept' ? 'border-primary-600 bg-app-surface' : 'border-app-border bg-app-surface';
  return (
    <section className={`mb-6 space-y-3 rounded-xl border p-4 ${look}`} aria-label={title} data-testid="trade.card">
      <div className="flex items-start gap-3">
        {Icon ? <span aria-hidden className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${tone === 'warn' ? 'bg-amber-100 text-amber-700' : 'bg-primary-50 text-primary-600'}`}><Icon className="h-5 w-5" /></span> : null}
        <div className="min-w-0"><h2 className="break-words text-[18px] font-bold leading-6 text-app-text">{title}</h2>{line ? <p className="break-words text-[14px] leading-5 text-app-text-secondary">{line}</p> : null}</div>
      </div>
      {children}
    </section>
  );
}

/** A line under the two sides, with its drawn icon. */
function Note({ icon: Icon, testId, children }: { icon: LucideIcon; testId?: string; children: React.ReactNode }) {
  return (
    <p className="flex gap-2.5 text-[14px] leading-5 text-app-text-secondary" data-testid={testId}>
      <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export default function TradeCard({ listingId, signedIn, offersHref, onChanged }: { listingId: string; signedIn: boolean; /** The seller's offers, on the page that they have. */ offersHref: (listingId: string, title?: string) => string; /** The item's own page is read again. */ onChanged: () => void }) {
  const read = useListingTrades(listingId, signedIn);
  const { busy, takeBack, callOff, callOffNow, answer, putBack } = useTradeActions(onChanged);
  const [look, setLook] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ kind: 'both' | 'callOff' | 'cannot'; id: string; words?: string } | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const trade = cardTrade(read.data ?? [], listingId);
  const looked = (read.data ?? []).find((one) => one.id === look) ?? null;
  const asked = (read.data ?? []).find((one) => one.id === asking?.id) ?? null;
  const reviewed = (read.data ?? []).find((one) => one.id === reviewing) ?? null;
  const close = () => { setLook(null); setAsking(null); };
  /** The first yes, or the second one: a refusal that ends it is said, with what is left to do. */
  const sayYes = async (one: Trade) => {
    const words = await answer(one, 'yes');
    setAsking(words ? { kind: 'cannot', id: one.id, words } : null);
  };
  const body = !asked || !asking ? null : (id: string) => (asking.kind === 'both'
    ? <BothHave trade={asked} headingId={id} busy={busy === asked.id} onYes={() => { void sayYes(asked); }} onNotYet={close} />
    : asking.kind === 'callOff'
      ? <CallOffAfterSaid trade={asked} headingId={id} busy={busy === asked.id} onYes={() => { void sayYes(asked); }} onCallOff={() => { close(); void callOffNow(asked); }} onKeep={close} />
      : <CannotFinish words={asking.words ?? ''} headingId={id} onCallOff={() => { close(); void callOff(asked); }} onClose={close} />);
  const sheet = (
    <>
      <DecisionSheet onClose={close} opened={body ? { kind: 'other', name: `trade:${asking!.kind}:${asked!.id}`, body } : looked ? { kind: 'other', name: `trade:${looked.id}`, body: (id) => <TradeWhole trade={looked} headingId={id} onChanged={onChanged} /> } : null} />
      {reviewed?.other_person ? <ReviewModal open onClose={() => setReviewing(null)} reviewedId={reviewed.other_person.id ?? reviewed.other_person.userId ?? ''} reviewedName={firstOf(reviewed)} tradeId={reviewed.id} context="listing_trade" onReviewSubmitted={() => { void read.refetch(); }} /> : null}
    </>
  );
  if (!trade) return sheet;

  const first = firstOf(trade);
  const target = trade.target_listing;
  // What the proposer put in that can still be said to be theirs to sell.
  const given = trade.offered_listings.filter((thing) => thing.available && thing.title).map(titleOf);
  const still = given.length ? `Your ${listed(given)} ${given.length > 1 ? 'are' : 'is'} still on sale.` : '';
  const can = (word: listings.TradeCan) => trade.can.includes(word);
  const waits = busy === trade.id;

  let card: React.ReactNode;
  if (trade.status === 'accepted') {
    const saidMe = !!trade.swap?.said_by_me;
    const askedMe = !!trade.swap?.said_by_them && !saidMe;
    const saidDay = trade.swap?.said_at ? dayOf(trade.swap.said_at) : '';
    const endDay = trade.swap?.ends_at ? dayOf(trade.swap.ends_at) : '';
    const off = can('call_off') ? <button type="button" onClick={() => { if (askedMe && can('say_swapped')) setAsking({ kind: 'callOff', id: trade.id }); else void callOff(trade); }} disabled={waits} className={`w-full ${TEXT_BUTTON} !text-red-700`} data-testid="trade.callOff">Call off the trade</button> : null;
    const message = (filled: boolean) => (canReach(trade) ? <Link href={messagePath(trade)} className={`min-h-[48px] ${filled ? FILLED_BUTTON : QUIET_BUTTON}`} data-testid="trade.message">Message {first}</Link> : null);
    card = askedMe ? (
      <Box tone="kept" icon={Handshake} title="Did you two swap?" line={`${first} says you did${saidDay ? ` · ${saidDay}` : ''}`}>
        <TradeSides trade={trade} />
        <hr className="border-app-border" />
        <p className="text-[14px] leading-5 text-app-text-secondary">Yes finishes the trade. Everything in it is marked sold, and it can’t be opened again.</p>
        {endDay ? <Note icon={Clock} testId="trade.endsAt">Without an answer by {endDay}, it counts as swapped, and everything in it is marked sold.</Note> : null}
        {can('say_swapped') ? <button type="button" onClick={() => { void sayYes(trade); }} disabled={waits} className={`min-h-[48px] w-full ${FILLED_BUTTON}`} data-testid="trade.swap.yes">Yes, we’ve swapped</button> : null}
        {can('say_not_yet') ? <button type="button" onClick={() => { void answer(trade, 'not_yet'); }} disabled={waits} className={`min-h-[48px] w-full ${QUIET_BUTTON}`} data-testid="trade.swap.notYet">Not yet</button> : null}
        {off}
      </Box>
    ) : saidMe ? (
      <Box icon={Clock} title="You said that you swapped" line={`Waiting for ${first} to say so too${saidDay ? ` · ${saidDay}` : ''}`}>
        <TradeSides trade={trade} />
        <hr className="border-app-border" />
        <Note icon={Lock}>Everything here stays off sale and kept until then.</Note>
        {endDay ? <Note icon={Clock} testId="trade.endsAt">Without an answer by {endDay}, it counts as swapped, and everything in it is marked sold.</Note> : null}
        {can('take_back_swapped') ? <button type="button" onClick={() => { void answer(trade, 'take_back'); }} disabled={waits} className={`min-h-[48px] w-full ${QUIET_BUTTON}`} data-testid="trade.swap.takeBack">Take it back</button> : null}
        {off}
      </Box>
    ) : (
      <Box tone="kept" icon={Handshake} title={trade.side === 'proposer' ? `${first} said yes to your trade` : `You and ${first} have a trade`} line="Everything here is off sale and kept.">
        <TradeSides trade={trade} />
        <hr className="border-app-border" />
        <Note icon={MessageCircle}>Next: agree in a message where and when to meet. A public place is a good idea.</Note>
        <div className="flex flex-wrap gap-2 [&>*]:flex-1">
          {message(true)}
          {can('say_swapped') ? <button type="button" onClick={() => setAsking({ kind: 'both', id: trade.id })} disabled={waits} className={`min-h-[48px] ${QUIET_BUTTON}`} data-testid="trade.swapped">We’ve swapped</button> : null}
        </div>
        {trade.side === 'owner' ? <Link href={offersHref(target.id, target.title)} className={TEXT_BUTTON}>Other offers</Link> : null}
        {off}
      </Box>
    );
  } else if (trade.status === 'completed') {
    const alone = endedAlone(trade);
    const day = dayOf(trade.completed_at ?? trade.responded_at ?? trade.created_at);
    const own = mineOf(trade).find((thing) => thing.id === listingId && soldWith(thing));
    card = alone ? (
      <Box icon={ArrowRightLeft} title="This counts as swapped" line={`${aloneLine(trade)} · ${day}`}>
        <TradeSides trade={trade} done onPage={listingId} />
        <hr className="border-app-border" />
        <Note icon={Star} testId="trade.endedAlone">{aloneWhy(trade)}</Note>
        {own ? (
          <>
            <p className="text-[14px] leading-5 text-app-text-secondary">Didn’t swap after all? Then you can sell your {titleOf(own)} again.</p>
            <button type="button" onClick={() => { void putBack(trade, listingId); }} disabled={waits} className={`min-h-[48px] w-full ${QUIET_BUTTON}`} data-testid="trade.putBack">Put it back on sale</button>
          </>
        ) : null}
      </Box>
    ) : (
      <Box icon={trade.reviewed_by_me ? ArrowRightLeft : Check} title={trade.reviewed_by_me ? `You traded this with ${first}` : 'This trade is done'} line={trade.reviewed_by_me ? day : `You both said so · ${day}`}>
        <TradeSides trade={trade} done />
        {trade.reviewed_by_me ? <Note icon={Check}>Your review of {first} is in.</Note> : null}
        {can('review') && trade.other_person ? <button type="button" onClick={() => setReviewing(trade.id)} className={`min-h-[48px] w-full ${FILLED_BUTTON}`} data-testid="trade.review">Leave a review of {first}</button> : null}
      </Box>
    );
  } else if (trade.status === 'proposed' && trade.side === 'owner') {
    card = (
      <Box icon={ArrowRightLeft} title={`${first} offers a trade`} line={`${offeredWords(trade)} for your ${titleOf(target)}`}>
        <button type="button" onClick={() => setLook(trade.id)} className={`min-h-[48px] w-full ${FILLED_BUTTON}`} data-testid="trade.look">Look at it</button>
      </Box>
    );
  } else if (trade.status === 'proposed') {
    const lost = !target.available;
    const short = !lost && trade.offered_listings.some((thing) => !thing.available);
    const back = can('take_back') ? <button type="button" onClick={() => { void takeBack(trade); }} disabled={waits} className={`min-h-[48px] w-full ${QUIET_BUTTON}`} data-testid="trade.takeBack">Take the offer back</button> : null;
    card = lost ? (
      <Box tone="warn" icon={TriangleAlert} title={`${capital(theOf(target))} ${target.status === 'sold' ? 'is sold' : 'isn’t on sale now'}`} line={`${first} can’t accept your offer now. If ${theOf(target)} comes back on sale, they could. ${still}`}>{back}</Box>
    ) : short ? (
      <Box tone="warn" icon={TriangleAlert} title="Something you offered isn’t on sale" line={`${first} can’t accept this offer now.`}><TradeSides trade={trade} />{back}</Box>
    ) : (
      <Box icon={ArrowRightLeft} title="You offered a trade" line={`Waiting for ${first} · ${dayOf(trade.created_at)}`}><TradeSides trade={trade} />{back}</Box>
    );
  } else if (trade.status === 'declined') {
    card = <Box icon={X} title={`${first} said no to this trade`} line={still ? `${still} You can offer something else, or money.` : 'You can offer something else, or money.'} />;
  } else if (trade.ended === 'no_answer') {
    card = <Box icon={Clock} title="Your trade offer ended" line={`${first} didn’t answer within 7 days. ${still}`} />;
  } else {
    const sold = trade.side === 'proposer' && soldWith(target);
    const all = [target, ...trade.offered_listings].every((thing) => thing.available);
    card = sold
      ? <Box icon={Undo2} title="This trade has ended" line={`${first} marked ${theOf(target)} as sold.${given.length ? ` If you did swap, mark your ${listed(given)} as sold too.` : ''}`} />
      : <Box icon={Undo2} title="This trade was called off" line={all ? `Your ${listed(mineOf(trade).map(titleOf))} ${isAre(mineOf(trade))} on sale again, and so ${isAre(theirsOf(trade))} ${listed(theirsOf(trade).map(theOf))}.` : undefined} />;
  }
  return <>{card}{sheet}</>;
}
