// Marking an item as sold, putting it away or putting it back on sale during a trade ends the trade: so it is asked first.

import { listings } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { everythingIn, firstOf, listed, theirsOf, titleOf } from './words';

const SAID: Record<string, { doing: (title: string) => string; button: string }> = {
  sold: { doing: (title) => `Marking ${title} as sold`, button: 'Mark it as sold' },
  archived: { doing: (title) => `Putting ${title} away`, button: 'Put it away' },
  active: { doing: (title) => `Putting ${title} back on sale`, button: 'Put it back on sale' },
};

/** `none`: it is in no trade, so nothing was asked. */
export async function askBeforeEndingTrade(listingId: string, status: string): Promise<'none' | 'yes' | 'no'> {
  const said = SAID[status];
  if (!said) return 'none';
  const trades = await listings.getListingTrades(listingId).then((answer) => answer.trades ?? []).catch(() => []);
  const trade = trades.find((one) => one.status === 'accepted');
  if (!trade) return 'none';
  const first = firstOf(trade);
  const mine = everythingIn(trade).find((thing) => thing.id === listingId);
  const theirs = theirsOf(trade).filter((thing) => thing.title).map(titleOf);
  const back = theirs.length ? `, and their ${listed(theirs)} ${theirs.length > 1 ? 'go' : 'goes'} back on sale` : '';
  const yes = await confirmStore.open({
    title: `This ends your trade with ${first}`,
    description: `${said.doing(mine ? titleOf(mine) : 'it')} calls the trade off. ${first} is told${back}.${trade.can.includes('say_swapped') ? ' If you two did swap, keep the trade and press “We’ve swapped” instead.' : ''}`,
    confirmLabel: said.button, cancelLabel: 'Keep the trade', variant: 'destructive',
  });
  return yes ? 'yes' : 'no';
}
