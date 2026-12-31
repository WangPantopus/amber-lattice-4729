'use client';

// How a trade stands, on the page of an item in it: the same for both people, each from their own side.
import { ArrowLeftRight, ChevronRight, CircleCheck, Clock, Handshake, Lock, MessageCircle, Send, Star, Undo2, X } from 'lucide-react';
import Link from 'next/link';
import type { ListingTrade } from '@pantopus/api';
import { FOCUS } from '@/components/takenCareOf/parts';
import { CARD, Hint, LEAVE, MAIN, QUIET, Sides, Standing } from './parts';
import { dateOf, firstOf, offeredLine, titleOf, tradePath, useTradeSteps } from './trades';

const offeredNames = (trade: ListingTrade) => trade.offered_listings.map(titleOf).join(', ');

export default function TradeCard({ trade, waiting = 1, offersHref, onChanged, onReview }: {
  trade: ListingTrade;
  /** How many trade offers wait for the owner's answer. */
  waiting?: number;
  /** The owner's list of offers, when there are others. */
  offersHref?: string;
  onChanged: () => void;
  onReview: (trade: ListingTrade) => void;
}) {
  const steps = useTradeSteps(trade.target_listing.id, onChanged);
  const name = firstOf(trade);
  const owner = trade.side === 'owner';
  const may = (step: ListingTrade['can'][number]) => trade.can.includes(step);
  const target = titleOf(trade.target_listing);
  const callOff = may('call_off') ? <button type="button" disabled={steps.busy} onClick={() => void steps.askCallOff(trade)} className={LEAVE}>Call off the trade</button> : null;
  const rule = <hr className="border-app-border" />;
  const said = dateOf(trade.swap?.said_at);

  const body = () => {
    if (trade.status === 'proposed' && owner) {
      return (
        <>
          <Standing icon={ArrowLeftRight} title={waiting > 1 ? `${waiting} trade offers` : `${name} offers a trade`} line={waiting > 1 ? `The newest is from ${name}: ${offeredLine(trade)}` : `${offeredLine(trade)} for ${target}`} />
          <Link href={tradePath(trade.target_listing.id, trade.id)} className={MAIN}>Look at it</Link>
        </>
      );
    }
    if (trade.status === 'proposed') {
      const gone = !trade.target_listing.available;
      return (
        <>
          {gone ? <Standing icon={X} tone="over" title={`${target} isn’t on sale right now`} line={`${name} can’t accept your offer now. If it comes back on sale, they could.`} />
            : <Standing icon={ArrowLeftRight} title="You offered a trade" line={`Waiting for ${name} · ${dateOf(trade.created_at)}`} />}
          <Sides trade={trade} />
          {rule}
          <button type="button" disabled={steps.busy} onClick={() => void steps.askTakeBack(trade)} className={QUIET}>Take the offer back</button>
        </>
      );
    }
    if (trade.status === 'accepted' && may('say_not_yet')) {
      return (
        <>
          <Standing icon={Handshake} title="Did you two swap?" line={`${name} says you did · ${said}`} />
          <Sides trade={trade} />
          {rule}
          <p className="text-[14px] leading-5 text-app-text-secondary">Yes finishes the trade. Everything in it is marked sold, and it can’t be opened again.</p>
          <div className="space-y-2">
            <button type="button" disabled={steps.busy} onClick={() => void steps.sayYes(trade)} className={MAIN}>Yes, we’ve swapped</button>
            <button type="button" disabled={steps.busy} onClick={() => void steps.sayNotYet(trade)} className={QUIET}>Not yet</button>
            {callOff}
          </div>
        </>
      );
    }
    const message = trade.other_person ? <Link href={`/app/chat/conversation/${trade.other_person.id}`} className={MAIN}><Send aria-hidden className="h-4 w-4" />{`Message ${name}`}</Link> : null;
    if (trade.status === 'accepted' && trade.swap?.said_by_me) {
      return (
        <>
          <Standing icon={Clock} title="You said that you swapped" line={`Waiting for ${name} to say so too · ${said}`} />
          <Sides trade={trade} />
          {rule}
          <Hint icon={Lock}>Everything here stays off sale and kept until then.</Hint>
          <div className="space-y-2">
            <button type="button" disabled={steps.busy} onClick={() => void steps.takeWordBack(trade)} className={QUIET}>Take it back</button>
            {callOff}
          </div>
        </>
      );
    }
    if (trade.status === 'accepted') {
      return (
        <>
          <Standing icon={Handshake} tone="good" title={owner ? `You and ${name} have a trade` : `${name} said yes to your trade`} line="Everything here is off sale and kept." />
          <Sides trade={trade} />
          {rule}
          <Hint icon={MessageCircle}>Next: agree in a message where and when to meet. A public place is a good idea.</Hint>
          <div className="grid gap-2 sm:grid-cols-2">
            {message}
            <button type="button" disabled={steps.busy} onClick={() => void steps.askSwapped(trade)} className={QUIET}>We’ve swapped</button>
          </div>
          {offersHref ? <>{rule}<Link href={offersHref} className={`flex min-h-[44px] items-center justify-between rounded-lg text-[15px] font-semibold text-app-text hover:bg-app-hover ${FOCUS}`}>Other offers<ChevronRight aria-hidden className="h-5 w-5 text-app-text-muted" /></Link>{rule}</> : null}
          {callOff}
        </>
      );
    }
    if (trade.status === 'completed') {
      return (
        <>
          <Standing icon={CircleCheck} tone="good" title={owner ? `You traded this with ${name}` : 'This trade is done'} line={owner ? dateOf(trade.completed_at) : `You both said so · ${dateOf(trade.completed_at)}`} />
          <Sides trade={trade} />
          {may('review') ? <button type="button" onClick={() => onReview(trade)} className={MAIN}><Star aria-hidden className="h-4 w-4" />{`Leave a review of ${name}`}</button> : null}
          {trade.reviewed_by_me ? <Hint icon={Star}>{`Your review of ${name} is in.`}</Hint> : null}
        </>
      );
    }
    if (owner && trade.status === 'declined') return <Standing icon={X} tone="over" title="You said no to this trade" line={`${name} was told, and can make a new offer.`} />;
    if (owner && trade.ended === 'taken_back') return <Standing icon={Undo2} tone="over" title={`${name} took this offer back`} line="It can’t be accepted any more. They can make a new one." />;
    if (owner && trade.ended === 'no_answer') return <Standing icon={Clock} tone="over" title="This trade offer ended" line={`It wasn’t answered within 7 days. ${name} can make a new one.`} />;
    const still = trade.offered_listings.filter((item) => item.available);
    const mine = still.length === trade.offered_listings.length ? `${offeredNames(trade)} ${still.length > 1 ? 'are' : 'is'} still on sale.` : '';
    if (trade.status === 'declined') return <Standing icon={X} tone="over" title={`${name} said no to this trade`} line={`${mine} You can offer something else, or money.`.trim()} />;
    if (trade.ended === 'no_answer') return <Standing icon={Clock} tone="over" title="Your trade offer ended" line={`${name} didn’t answer within 7 days. ${mine}`.trim()} />;
    const sold = [trade.target_listing, ...trade.offered_listings].some((item) => item.status === 'sold');
    return sold ? <Standing icon={Undo2} tone="over" title="This trade has ended" line="Something in it was sold. If you two did swap, mark your own item as sold too." />
      : <Standing icon={Undo2} tone="over" title="This trade was called off" line="It can’t be brought back. What was in it is no longer kept for it." />;
  };
  return <section aria-label="Trade" data-testid={`trade.${trade.status}`} className={`mb-6 space-y-4 p-4 sm:p-5 ${CARD} ${may('say_not_yet') || (owner && trade.status === 'proposed') ? 'border-primary-600' : ''}`}>{body()}</section>;
}
