'use client';

// The trades about one item, and what a person can do with one. A button is drawn only when the server says so (`can`).

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listings } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { everythingIn, firstOf, listed, titleOf, capital, isAre, mineOf, theOf, theirsOf, fromMySide } from './words';

export const TRADES_KEY = ['listingTrades'] as const;

export function useListingTrades(listingId: string, on = true) {
  return useQuery({
    queryKey: [...TRADES_KEY, listingId],
    queryFn: async () => (await listings.getListingTrades(listingId)).trades ?? [],
    enabled: on && !!listingId,
    staleTime: 0,
  });
}

/** Said after calling off: what of mine is on sale again. */
const calledOff = (trade: listings.ListingTrade) => `Called off. ${capital(listed(mineOf(trade).map(theOf)))} ${isAre(mineOf(trade))} on sale again.`;

export function useTradeActions(onChanged?: () => void) {
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  // After any answer the trades are read again: a refusal means that something changed.
  const run = async (trade: listings.ListingTrade, call: () => Promise<unknown>, said?: string) => {
    setBusy(trade.id);
    try {
      await call();
      if (said) toast.success(said);
    } catch (error) {
      toast.error((error as Error)?.message || 'That didn’t go through. Try again.');
    } finally {
      await client.invalidateQueries({ queryKey: TRADES_KEY });
      setBusy(null);
      onChanged?.();
    }
  };
  /** Why finishing was refused for good: calling off is what is left. */
  const cannotFinish = (error: unknown) => {
    const e = error as { code?: string; statusCode?: number; message?: string };
    if (e?.code === 'TRADE_OVER') return 'Something in it isn’t kept for you two any more. You can call the trade off.';
    return e?.statusCode === 403 ? `${e.message || 'This trade can’t be finished.'} You can still call the trade off.` : null;
  };
  /** The words of a refusal that ends it, or null. */
  const answer = async (trade: listings.ListingTrade, word: 'yes' | 'not_yet' | 'take_back'): Promise<string | null> => {
    setBusy(trade.id);
    try {
      await listings.answerSwapped(trade.id, word);
      return null;
    } catch (error) {
      const words = word === 'yes' ? cannotFinish(error) : null;
      if (!words) toast.error((error as Error)?.message || 'That didn’t go through. Try again.');
      return words;
    } finally {
      await client.invalidateQueries({ queryKey: TRADES_KEY });
      setBusy(null);
      onChanged?.();
    }
  };
  return {
    busy,
    answer,
    /** After a trade that ended by itself: nothing was swapped, so my own item goes on sale again. */
    putBack: async (trade: listings.ListingTrade, listingId: string) => {
      const own = everythingIn(trade).find((thing) => thing.id === listingId);
      const theirs = theirsOf(trade);
      if (await confirmStore.open({ title: `Put ${own ? theOf(own) : 'it'} back on sale?`, description: `People can find it and make offers again. The trade with ${firstOf(trade)} stays finished, and their ${listed(theirs.map(titleOf))} ${theirs.length > 1 ? 'aren’t' : 'isn’t'} changed.`, confirmLabel: 'Put it back on sale', cancelLabel: 'Keep it sold' })) await run(trade, () => listings.updateListingStatus(listingId, 'active'), 'It’s on sale again.');
    },
    /** Calling off without the question, for a sheet that has just asked it. */
    callOffNow: (trade: listings.ListingTrade) => run(trade, () => listings.cancelTrade(trade.id), calledOff(trade)),
    accept: (trade: listings.ListingTrade) => run(trade, () => listings.respondToTrade(trade.id, 'accept')),
    decline: async (trade: listings.ListingTrade) => {
      const first = firstOf(trade);
      if (!(await confirmStore.open({ title: `Decline ${first}’s trade?`, description: `A declined offer can’t be reopened. ${first} is told, and can make a new one.`, confirmLabel: 'Decline', cancelLabel: 'Keep offer', variant: 'destructive' }))) return;
      await run(trade, () => listings.respondToTrade(trade.id, 'decline'));
    },
    takeBack: async (trade: listings.ListingTrade) => {
      if (!(await confirmStore.open({ title: 'Take your offer back?', description: `${firstOf(trade)} can’t accept it any more, and nobody gets a message about it. You can make a new one while ${theOf(trade.target_listing)} is on sale.`, confirmLabel: 'Take it back', cancelLabel: 'Keep the offer', variant: 'destructive' }))) return;
      await run(trade, () => listings.cancelTrade(trade.id));
    },
    callOff: async (trade: listings.ListingTrade) => {
      const first = firstOf(trade);
      const who = trade.side === 'proposer' ? 'You' : first;
      const said = trade.swap?.said_by_me ? ' You said you’d swapped.' : trade.swap?.said_by_them ? ` ${first} said you’d swapped.` : '';
      if (!(await confirmStore.open({ title: 'Call off the trade?', description: `${capital(listed(fromMySide(trade).map(theOf)))} go back on sale right away. ${first} is told that you called it off.${said} You can’t bring this trade back. ${who} can make a new offer.`, confirmLabel: 'Call it off', cancelLabel: 'Keep the trade', variant: 'destructive' }))) return;
      await run(trade, () => listings.cancelTrade(trade.id), calledOff(trade));
    },
  };
}
