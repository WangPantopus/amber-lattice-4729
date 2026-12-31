'use client';

// On an item's page: where the reader's trade about it stands. One card, the standing one first.

import { useState } from 'react';
import Link from 'next/link';
import type { listings } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { offersPath } from '@/components/deals/items/paths';
import { FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import TradeSides from './TradeSides';
import { canReach, messagePath, TradeWhole } from './TradeWhole';
import { useListingTrades, useTradeActions } from './useTrades';
import { dayOf, firstOf, listed, offeredWords, titleOf } from './words';

type Trade = listings.ListingTrade;

/** The one to show of the trades about an item (newest first, as the server sends them). */
export function cardTrade(trades: Trade[], listingId: string): Trade | null {
  const waiting = (side: Trade['side']) => trades.find((trade) => trade.status === 'proposed' && trade.side === side && (side === 'proposer' || trade.target_listing.id === listingId));
  const open = trades.find((trade) => trade.status === 'accepted') ?? waiting('proposer') ?? waiting('owner');
  if (open) return open;
  const last = trades[0];
  if (!last) return null;
  const theirsToHear = last.side === 'proposer' && (last.status === 'declined' || (last.status === 'cancelled' && last.ended === 'no_answer'));
  return theirsToHear || (last.status === 'cancelled' && last.ended === 'called_off') ? last : null;
}

function Box({ title, line, tone = 'plain', children }: { title: string; line?: string; tone?: 'plain' | 'warn' | 'kept'; children?: React.ReactNode }) {
  const look = tone === 'warn' ? 'border-amber-300 bg-amber-50' : tone === 'kept' ? 'border-primary-600 bg-app-surface' : 'border-app-border bg-app-surface';
  return (
    <section className={`mb-6 space-y-3 rounded-xl border p-4 ${look}`} aria-label={title} data-testid="trade.card">
      <div><h2 className="break-words text-[18px] font-bold leading-6 text-app-text">{title}</h2>{line ? <p className="break-words text-[14px] leading-5 text-app-text-secondary">{line}</p> : null}</div>
      {children}
    </section>
  );
}

export default function TradeCard({ listingId, signedIn, onChanged }: { listingId: string; signedIn: boolean; /** The item's own page is read again. */ onChanged: () => void }) {
  const read = useListingTrades(listingId, signedIn);
  const { busy, takeBack, callOff } = useTradeActions(onChanged);
  const [look, setLook] = useState<string | null>(null);
  const trade = cardTrade(read.data ?? [], listingId);
  const looked = (read.data ?? []).find((one) => one.id === look) ?? null;
  const sheet = <DecisionSheet onClose={() => setLook(null)} opened={!looked ? null : { kind: 'other', name: `trade:${looked.id}`, body: (id) => <TradeWhole trade={looked} headingId={id} onChanged={onChanged} /> }} />;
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
    card = (
      <Box tone="kept" title={trade.side === 'proposer' ? `${first} said yes to your trade` : `You and ${first} have a trade`} line="Everything here is off sale and kept.">
        <TradeSides trade={trade} />
        <p className="text-[14px] leading-5 text-app-text-secondary">Next: agree in a message where and when to meet. A public place is a good idea.</p>
        <div className="flex flex-wrap gap-2 [&>*]:flex-1">
          {canReach(trade) ? <Link href={messagePath(trade)} className={`min-h-[48px] ${FILLED_BUTTON}`} data-testid="trade.message">Message {first}</Link> : null}
          {can('call_off') ? <button type="button" onClick={() => { void callOff(trade); }} disabled={waits} className={`min-h-[48px] ${QUIET_BUTTON}`} data-testid="trade.callOff">Call off the trade</button> : null}
        </div>
        {trade.side === 'owner' ? <Link href={offersPath(target.id)} className={TEXT_BUTTON}>Other offers</Link> : null}
      </Box>
    );
  } else if (trade.status === 'proposed' && trade.side === 'owner') {
    card = (
      <Box title={`${first} offers a trade`} line={`${offeredWords(trade)} for your ${titleOf(target)}`}>
        <button type="button" onClick={() => setLook(trade.id)} className={`min-h-[48px] w-full ${FILLED_BUTTON}`} data-testid="trade.look">Look at it</button>
      </Box>
    );
  } else if (trade.status === 'proposed') {
    const lost = !target.available;
    const short = !lost && trade.offered_listings.some((thing) => !thing.available);
    const back = can('take_back') ? <button type="button" onClick={() => { void takeBack(trade); }} disabled={waits} className={`min-h-[48px] w-full ${QUIET_BUTTON}`} data-testid="trade.takeBack">Take the offer back</button> : null;
    card = lost ? (
      <Box tone="warn" title={`${titleOf(target)} ${target.status === 'sold' ? 'is sold' : 'isn’t on sale now'}`} line={`${first} can’t accept your offer now. If it comes back on sale, they could. ${still}`}>{back}</Box>
    ) : short ? (
      <Box tone="warn" title="Something you offered isn’t on sale" line={`${first} can’t accept this offer now.`}><TradeSides trade={trade} />{back}</Box>
    ) : (
      <Box title="You offered a trade" line={`Waiting for ${first} · ${dayOf(trade.created_at)}`}><TradeSides trade={trade} />{back}</Box>
    );
  } else if (trade.status === 'declined') {
    card = <Box title={`${first} said no to this trade`} line={still ? `${still} You can offer something else, or money.` : 'You can offer something else, or money.'} />;
  } else if (trade.ended === 'no_answer') {
    card = <Box title="Your trade offer ended" line={`${first} didn’t answer within 7 days. ${still}`} />;
  } else {
    const sold = trade.side === 'proposer' && target.status === 'sold';
    const all = [target, ...trade.offered_listings].every((thing) => thing.available);
    card = sold
      ? <Box title="This trade has ended" line={`${first} marked ${titleOf(target)} as sold.${given.length ? ` If you did swap, mark your ${listed(given)} as sold too.` : ''}`} />
      : <Box title="This trade was called off" line={all ? 'Everything in it is on sale again.' : undefined} />;
  }
  return <>{card}{sheet}</>;
}
