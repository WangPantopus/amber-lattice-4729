import GigPickerModal from '../GigPickerModal';
import type { ChatAttachDialogProps } from './registry';

export default function TaskAttach({ open, onClose, target }: ChatAttachDialogProps) {
  return (
    <GigPickerModal
      open={open}
      onClose={onClose}
      onSelectGig={(gig) => {
        onClose();
        target.share({
          text: gig.title,
          messageType: 'gig_offer',
          metadata: { gigId: gig.id, title: gig.title, category: gig.category, price: gig.price, status: gig.status },
          topicRequest: { topicType: 'task', topicRefId: gig.id, title: gig.title },
        });
      }}
    />
  );
}
