import * as api from '@pantopus/api';
import type { ListingStatus } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';

/** `confirmed`: whether the buyer has already said that they have it. A server from before that question leaves it out, and charges on the seller's yes. */
type Refusal = { code?: string; buyer_name?: string; amount_cents?: number; confirmed?: boolean };
const refusalOf = (error: unknown) => (error as { data?: Refusal } | null)?.data;

/**
 * Changes a listing's status. Marked sold while a buyer's card is held for it, the seller is asked whether that is the
 * sale. The buyer then confirms that they have it, and only that charges their card. Answers false when nothing changed.
 */
export async function changeListingStatus(listingId: string, status: ListingStatus): Promise<boolean> {
  try {
    await api.listings.updateListingStatus(listingId, status);
    return true;
  } catch (error) {
    const data = refusalOf(error);
    if (data?.code !== 'BUYER_CARD_HELD') throw error;
    const buyer = data.buyer_name || 'the buyer';
    const amount = `$${((data.amount_cents || 0) / 100).toFixed(2)}`;
    // The website is live before the server at every release: only a server that says the buyer is still to be asked asks them.
    const asks = data.confirmed === false;
    const theirs = await confirmStore.open({
      title: `Did you sell it to ${buyer}?`,
      description: asks
        ? `Their card is held for ${amount}. It’s charged when they confirm they have it.`
        : `${data.confirmed ? 'They confirmed it, and their' : 'Their'} card is held for ${amount}. Selling it to them charges it now.`,
      confirmLabel: asks ? 'Yes, ask them to confirm' : `Yes, charge ${amount}`,
      cancelLabel: 'No, sold another way',
    });
    if (!theirs) {
      const sure = await confirmStore.open({
        title: 'Mark it sold without charging?',
        description: 'The hold on their card is let go, and nobody is charged.',
        confirmLabel: 'Mark sold',
      });
      if (!sure) return false;
    }
    try {
      await api.listings.updateListingStatus(listingId, status, !theirs);
      return true;
    } catch (asked) {
      if (refusalOf(asked)?.code !== 'BUYER_CONFIRMS') throw asked;
      // Not a failure: the buyer was asked, and their yes marks it sold.
      toast.info(asked instanceof Error && asked.message ? asked.message : 'We asked the buyer to confirm.');
      return false;
    }
  }
}
