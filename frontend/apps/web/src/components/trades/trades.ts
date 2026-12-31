// Trades of one item, for its page, its offers and a trade's own page. What each person may do comes from the server (`can`).
import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listings, type ListingTrade, type TradeItem } from '@pantopus/api';
import { useNotices } from '@/components/deals/useNotices';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { listingDollars } from '@/lib/listingPrice';

export const TRADES_KEY = 'listingTrades';
export const tradePath = (listingId: string, tradeId: string): string => `/app/marketplace/${encodeURIComponent(listingId)}/trades/${encodeURIComponent(tradeId)}`;
export const dateOf = (at: string | null | undefined): string => (at ? new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '');

/** The trades of an item that this person has a part in. A server from before these screens says nothing about what can be done: then there are none. */
export const readTrades = async (listingId: string): Promise<ListingTrade[]> => (await listings.getListingTrades(listingId)).trades.filter((trade) => Array.isArray(trade.can));

export function useTrades(listingId: string, on: boolean) {
  const read = useQuery({ queryKey: [TRADES_KEY, listingId], queryFn: () => readTrades(listingId), enabled: on && !!listingId, refetchOnWindowFocus: 'always', staleTime: 0 });
  const { refetch } = read;
  useNotices(on, useCallback(() => { void refetch(); }, [refetch]));
  return read;
}

/** "Mara" of "Mara L.", as strangers see a name; any other name whole. */
export const firstOf = (trade: ListingTrade): string => {
  const name = trade.other_person?.displayName || trade.other_person?.handle || 'the other person';
  return name.replace(/\s+\S\.$/, '');
};
export const titleOf = (item: TradeItem): string => item.title || 'An item that is gone';
const money = (trade: ListingTrade) => (trade.cash_supplement > 0 ? [listingDollars(trade.cash_supplement)] : []);
const joined = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
export const offeredLine = (trade: ListingTrade): string => joined([...trade.offered_listings.map(titleOf), ...money(trade)]);
const things = (trade: ListingTrade) => joined([trade.target_listing, ...trade.offered_listings].map(titleOf));

/** What this person sees on the item's page: what is agreed, then what waits, then how the last one ended. */
export function tradeToShow(trades: ListingTrade[] | undefined): ListingTrade | null {
  if (!trades?.length) return null;
  const agreed = trades.find((trade) => trade.status === 'accepted') ?? trades.find((trade) => trade.status === 'proposed');
  if (agreed) return agreed;
  const last = trades[0];
  if (last.ended === 'taken_back' || (last.side === 'owner' && ['declined', 'cancelled'].includes(last.status) && last.ended !== 'called_off')) return null;
  return last;
}

const refusalOf = (error: unknown) => ({ status: (error as { statusCode?: number } | null)?.statusCode, words: error instanceof Error && error.message ? error.message : null });

/** Every step of a trade, with its question before it and the page read again after it. */
export function useTradeSteps(listingId: string, onChanged: () => void) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const again = () => { void client.invalidateQueries({ queryKey: [TRADES_KEY] }); onChanged(); };
  const step = async (work: () => Promise<unknown>, done: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      await work();
      toast.success(done);
      again();
      return true;
    } catch (error) {
      const { status, words } = refusalOf(error);
      toast.error(status && words ? words : 'That didn’t go through. Check your connection and try again.');
      if (status) again();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const callOff = (trade: ListingTrade) => step(() => listings.cancelTrade(trade.id), 'Called off. Everything in it is on sale again.');
  /** The first yes asks the other one, the second one finishes it. When it can't be finished, calling it off still works. */
  const sayYes = async (trade: ListingTrade) => {
    if (busy) return;
    setBusy(true);
    try {
      const { trade: now } = await listings.answerSwapped(trade.id, 'yes');
      toast.success(now.status === 'completed' ? 'Trade finished.' : `We asked ${firstOf(trade)}.`);
      again();
    } catch (error) {
      const { status, words } = refusalOf(error);
      const code = (error as { data?: { code?: string } } | null)?.data?.code;
      setBusy(false);
      if (code === 'TRADE_OVER' || status === 403) {
        const off = await confirmStore.open({
          title: 'This trade can’t be finished', confirmLabel: 'Call off the trade', cancelLabel: 'Close', variant: 'destructive',
          description: code === 'TRADE_OVER' ? 'Something in it isn’t kept for you two any more. You can call the trade off.' : `${words ?? ''} You can still call the trade off.`,
        });
        if (off) await callOff(trade);
      } else {
        toast.error(status && words ? words : 'That didn’t go through. Check your connection and try again.');
        if (status) again();
      }
    } finally {
      setBusy(false);
    }
  };
  const askSwapped = async (trade: ListingTrade) => {
    const [mine, theirs] = trade.side === 'owner' ? [offeredLine(trade), titleOf(trade.target_listing)] : [titleOf(trade.target_listing), offeredLine(trade)];
    const name = firstOf(trade);
    const yes = await confirmStore.open({
      title: 'Do you both have your things?', confirmLabel: 'Yes, we’ve swapped', cancelLabel: 'Not yet',
      description: `You have: ${mine}\n${name} has: ${theirs}\n\n${name} is asked too, and the trade is finished once you both say yes. Until then everything stays off sale and kept.`,
    });
    if (yes) await sayYes(trade);
  };
  const askCallOff = async (trade: ListingTrade) => {
    const name = firstOf(trade);
    const theySaid = trade.can.includes('say_not_yet');
    const off = await confirmStore.open({
      title: 'Call off the trade?', confirmLabel: 'Call it off', cancelLabel: 'Keep the trade', variant: 'destructive',
      description: theySaid
        ? `${name} already said that you two swapped. If you did, say yes instead.\n\nIf you call it off, ${things(trade)} go back on sale right away. ${name} is told.`
        : `${things(trade)} go back on sale right away. ${name} is told that you called it off.\n\nYou can’t bring this trade back.${trade.side === 'owner' ? ` ${name} can make a new offer.` : ' You can make a new offer.'}`,
      ...(theySaid ? { other: { label: 'Yes, we’ve swapped', onPress: () => { void sayYes(trade); } } } : {}),
    });
    if (off) await callOff(trade);
  };
  const askTakeBack = async (trade: ListingTrade) => {
    const back = await confirmStore.open({
      title: 'Take your offer back?', confirmLabel: 'Take it back', cancelLabel: 'Keep the offer', variant: 'destructive',
      description: `${firstOf(trade)} can’t accept it any more, and nobody gets a message about it. You can make a new one while the item is on sale.`,
    });
    if (back) await step(() => listings.cancelTrade(trade.id), 'You took your offer back.');
  };
  const askDecline = async (trade: ListingTrade): Promise<boolean> => {
    const no = await confirmStore.open({
      title: `Decline ${firstOf(trade)}’s trade?`, confirmLabel: 'Decline', cancelLabel: 'Keep offer', variant: 'destructive',
      description: `A declined offer can’t be reopened. ${firstOf(trade)} is told, and can make a new one.`,
    });
    return no ? step(() => listings.respondToTrade(trade.id, 'decline'), 'Trade offer declined.') : false;
  };
  return {
    busy, askSwapped, sayYes, askCallOff, askTakeBack, askDecline,
    accept: (trade: ListingTrade) => step(() => listings.respondToTrade(trade.id, 'accept'), `You and ${firstOf(trade)} have a trade.`),
    sayNotYet: (trade: ListingTrade) => step(() => listings.answerSwapped(trade.id, 'not_yet'), `We told ${firstOf(trade)}. The trade goes on.`),
    takeWordBack: (trade: ListingTrade) => step(() => listings.answerSwapped(trade.id, 'take_back'), 'Taken back. The trade goes on.'),
  };
}

const ENDS: Record<string, { does: string; label: string }> = {
  sold: { does: 'Marking it as sold', label: 'Mark as sold' }, archived: { does: 'Archiving it', label: 'Archive it' }, active: { does: 'Putting it back on sale', label: 'Put it on sale' },
  draft: { does: 'Making it a draft', label: 'Make it a draft' }, gone: { does: 'Deleting it', label: 'Delete it' },
};
/** An item that its owner takes out of an agreed trade ends that trade, so they are asked first. true: go on. false: leave it. null: it is in no trade, so nothing was asked. */
export async function askEndsTrade(listingId: string, to: string, onSwapped: () => void): Promise<boolean | null> {
  const way = ENDS[to];
  if (!way) return null;
  const trade = (await readTrades(listingId).catch(() => [])).find((one) => one.status === 'accepted');
  if (!trade) return null;
  const name = firstOf(trade);
  return confirmStore.open({
    title: `This ends your trade with ${name}`, confirmLabel: way.label, cancelLabel: 'Keep the trade', variant: 'destructive',
    description: `${way.does} calls the trade off. ${name} is told, and everything else in it goes back on sale.${to === 'sold' && trade.can.includes('say_swapped') ? `\n\nDid you two swap? Then say so instead, and ${name} is asked too.` : ''}`,
    ...(to === 'sold' && trade.can.includes('say_swapped') ? { other: { label: 'We’ve swapped', onPress: () => {
      listings.answerSwapped(trade.id, 'yes').then(({ trade: now }) => { toast.success(now.status === 'completed' ? 'Trade finished.' : `We asked ${name}.`); onSwapped(); },
        (error) => { toast.error(refusalOf(error).words ?? 'That didn’t go through. Try again.'); onSwapped(); });
    } } } : {}),
  });
}
