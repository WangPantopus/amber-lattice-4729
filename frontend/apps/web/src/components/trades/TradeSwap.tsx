'use client';

// The questions of finishing: both have their things, calling off after the other one said so, and a trade that can't be
// finished. Each is a sheet over the item's page.

import type { listings } from '@pantopus/api';
import { FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { cashOf, everythingIn, firstOf, listed, mineOf, theirsOf, titleOf } from './words';

type Trade = listings.ListingTrade;

function Title({ id, children }: { id: string; children: React.ReactNode }) {
  return <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{children}</h2>;
}

/** The things somebody has after the swap, with the money where it was theirs to get. */
const has = (things: ReturnType<typeof mineOf>, money: number) => listed([...things.map(titleOf), ...(money > 0 ? [`the ${cashOf(money)}`] : [])]);

export function BothHave({ trade, headingId, busy, onYes, onNotYet }: { trade: Trade; headingId: string; busy: boolean; onYes: () => void; onNotYet: () => void }) {
  const first = firstOf(trade);
  const mine = has(theirsOf(trade), trade.side === 'owner' ? trade.cash_supplement : 0);
  const theirs = has(mineOf(trade), trade.side === 'proposer' ? trade.cash_supplement : 0);
  return (
    <div className="space-y-4" data-testid="trade.ask.swap">
      <Title id={headingId}>Do you both have your things?</Title>
      <ul className="space-y-1 rounded-xl border border-app-border bg-app-surface p-4 text-[16px] leading-6 text-app-text">
        <li><span className="font-bold">You have</span> {mine}</li>
        <li><span className="font-bold">{first} has</span> {theirs}</li>
      </ul>
      <p className="text-[14px] leading-5 text-app-text-secondary">{first} is asked too, and the trade is finished once you both say yes. Until then everything stays off sale and kept. If {first} doesn’t answer within 7 days, it counts as swapped.</p>
      <button type="button" onClick={onYes} disabled={busy} className={`min-h-[48px] w-full ${FILLED_BUTTON}`} data-testid="trade.swap.yes">{busy ? 'Saving…' : 'Yes, we’ve swapped'}</button>
      <button type="button" onClick={onNotYet} disabled={busy} className={`min-h-[48px] w-full ${QUIET_BUTTON}`} data-testid="trade.swap.notYet">Not yet</button>
    </div>
  );
}

export function CallOffAfterSaid({ trade, headingId, busy, onYes, onCallOff, onKeep }: { trade: Trade; headingId: string; busy: boolean; onYes: () => void; onCallOff: () => void; onKeep: () => void }) {
  const first = firstOf(trade);
  return (
    <div className="space-y-4" data-testid="trade.ask.callOff">
      <Title id={headingId}>Call off the trade?</Title>
      <p className="text-[15px] leading-6 text-app-text">{first} already said that you two swapped. If you did, say yes instead.</p>
      <p className="text-[14px] leading-5 text-app-text-secondary">If you call it off, {listed(everythingIn(trade).map(titleOf))} go back on sale right away. {first} is told.</p>
      <button type="button" onClick={onYes} disabled={busy} className={`min-h-[48px] w-full ${FILLED_BUTTON}`} data-testid="trade.swap.yes">Yes, we’ve swapped</button>
      <button type="button" onClick={onCallOff} disabled={busy} className={`min-h-[48px] w-full ${QUIET_BUTTON} !text-red-700`} data-testid="trade.callOff.confirm">Call it off</button>
      <button type="button" onClick={onKeep} disabled={busy} className={`w-full ${TEXT_BUTTON}`} data-testid="trade.keep">Keep the trade</button>
    </div>
  );
}

export function CannotFinish({ words, headingId, onCallOff, onClose }: { words: string; headingId: string; onCallOff: () => void; onClose: () => void }) {
  return (
    <div className="space-y-4" data-testid="trade.cannot">
      <Title id={headingId}>This trade can’t be finished</Title>
      <p className="text-[15px] leading-6 text-app-text">{words}</p>
      <button type="button" onClick={onCallOff} className={`min-h-[48px] w-full ${QUIET_BUTTON} !text-red-700`} data-testid="trade.callOff">Call off the trade</button>
      <button type="button" onClick={onClose} className={`min-h-[48px] w-full ${QUIET_BUTTON}`}>Close</button>
    </div>
  );
}
