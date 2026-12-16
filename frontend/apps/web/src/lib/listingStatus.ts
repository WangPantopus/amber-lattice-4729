import * as api from '@pantopus/api';
import type { ListingStatus } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';

/**
 * Changes a listing's status. Marked sold while a buyer's card is held for it, the seller is asked whether that is the
 * sale: nobody's card is charged on a guess. Answers false when they change their mind.
 */
export async function changeListingStatus(listingId: string, status: ListingStatus): Promise<boolean> {
  try {
    await api.listings.updateListingStatus(listingId, status);
    return true;
  } catch (error) {
    const data = (error as { data?: { code?: string; buyer_name?: string; amount_cents?: number } } | null)?.data;
    if (data?.code !== 'BUYER_CARD_HELD') throw error;
    const buyer = data.buyer_name || 'the buyer';
    const amount = `$${((data.amount_cents || 0) / 100).toFixed(2)}`;
    const charge = await confirmStore.open({
      title: `Did you sell it to ${buyer}?`,
      description: `Their card is held for ${amount}. Selling it to them charges it now.`,
      confirmLabel: `Yes, charge ${amount}`,
      cancelLabel: 'No, sold another way',
    });
    if (!charge) {
      const sure = await confirmStore.open({
        title: 'Mark it sold without charging?',
        description: 'The hold on their card is let go, and nobody is charged.',
        confirmLabel: 'Mark sold',
      });
      if (!sure) return false;
    }
    await api.listings.updateListingStatus(listingId, status, !charge);
    return true;
  }
}
