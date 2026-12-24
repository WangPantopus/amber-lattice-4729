import ListingPickerModal from '../ListingPickerModal';
import type { ChatAttachDialogProps } from './registry';

export default function ListingAttach({ open, onClose, target }: ChatAttachDialogProps) {
  return (
    <ListingPickerModal
      open={open}
      onClose={onClose}
      otherUserId={target.otherUserId}
      onSelectListing={(listing) => {
        onClose();
        target.share({
          text: listing.title,
          messageType: 'listing_offer',
          metadata: { listingId: listing.id, title: listing.title, category: listing.category, price: listing.price, condition: listing.condition, status: listing.status, imageUrl: listing.imageUrl, isFree: listing.isFree },
          topicRequest: { topicType: 'listing', topicRefId: listing.id, title: listing.title },
        });
      }}
    />
  );
}
