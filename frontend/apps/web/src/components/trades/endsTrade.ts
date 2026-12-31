// Marking an item as sold, putting it away or putting it back on sale during a trade ends the trade: so it is asked first.

import { listings } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { everythingIn, firstOf, listed, theirsOf, titleOf, theOf } from './words';

const SAID: Record<string, { doing: (name: string) => string; button: (name: string) => string }> = {
  sold: { doing: (name) => `Marking ${name} as sold`, button: (name) => `Mark ${name} as sold` },
  archived: { doing: (name) => `Putting ${name} away`, button: () => 'Put it away' },
  active: { doing: (name) => `Putting ${name} back on sale`, button: () => 'Put it back on sale' },
};

/** `none`: it is in no trade, so nothing was asked. `onSwapped`: they said "We've swapped" instead. */
export async function askBeforeEndingTrade(listingId: string, status: string, onSwapped?: () => void): Promise<'none' | 'yes' | 'no'> {
  const said = SAID[status];
  if (!said) return 'none';
  const trades = await listings.getListingTrades(listingId).then((answer) => answer.trades ?? []).catch(() => []);
  const trade = trades.find((one) => one.status === 'accepted');
  if (!trade) return 'none';
  const first = firstOf(trade);
  const mine = everythingIn(trade).find((thing) => thing.id === listingId);
  const name = mine ? theOf(mine) : 'it';
  const theirs = theirsOf(trade).filter((thing) => thing.title).map(titleOf);
  const back = theirs.length ? `, and their ${listed(theirs)} ${theirs.length > 1 ? 'go' : 'goes'} back on sale` : '';
  const canSwap = trade.can.includes('say_swapped');
  const swapped = async () => {
    try {
      await listings.answerSwapped(trade.id, 'yes');
      toast.success(`Saved. ${first} is asked too.`);
    } catch (error) {
      toast.error((error as Error)?.message || 'That didn’t go through. Try again.');
    }
    onSwapped?.();
  };
  const yes = await confirmStore.open({
    title: `This ends your trade with ${first}`,
    description: `${said.doing(name)} calls the trade off. ${first} is told${back}.${canSwap ? ` Did you two swap? Then say so instead, and ${first} is asked too.` : ''}`,
    confirmLabel: said.button(name), cancelLabel: 'Keep the trade', variant: 'destructive',
    ...(canSwap ? { other: { label: 'We’ve swapped', run: () => { void swapped(); } } } : {}),
  });
  return yes ? 'yes' : 'no';
}
