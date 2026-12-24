import type { ChatMessageKind, ChatMessageView } from './types';
import { launchFeatures } from '@/lib/featureFlags';
import CallLine, { isCall } from '@/components/calls/CallLine';
import ItemMessage from '../items/ItemMessage';
import ListingMessage from './ListingMessage';
import LocationMessage from './LocationMessage';
import { moneyInvoiceId, MoneyRequestMessage, quoteId, QuoteMessage } from './BusinessCardMessages';
import SystemLine from './SystemLine';
import TaskMessage from './TaskMessage';
import TextMessage from './TextMessage';

/**
 * Every kind of message, first match wins. A new kind is one entry here and its own component beside this file:
 * the bubble, its reactions, its menu and its delivery status come from `frame`.
 */
const KINDS: ChatMessageKind[] = [
  { key: 'money_request', matches: (view) => Boolean(moneyInvoiceId(view)), frame: 'card', Component: MoneyRequestMessage },
  { key: 'quote', matches: (view) => Boolean(quoteId(view)), frame: 'card', Component: QuoteMessage },
  { key: 'voice_call', matches: isCall, frame: 'card', Component: CallLine },
  { key: 'system', matches: (view) => view.type === 'system', frame: 'line', Component: SystemLine },
  // Anything in Pantopus someone sent or asked for (backend/services/chatItems).
  { key: 'item', matches: ({ metadata }) => Boolean(metadata.item || metadata.ask), frame: 'bubble', Component: ItemMessage },
  { key: 'location', matches: (view) => view.type === 'location', frame: 'bubble', Component: LocationMessage },
  { key: 'gig_offer', matches: (view) => view.type === 'gig_offer', frame: 'bubble', Component: TaskMessage },
  // Launch cut #3 (Marketplace): a shared listing card is not shown.
  { key: 'listing_offer', matches: (view) => view.type === 'listing_offer', frame: 'bubble', Component: ListingMessage,
    hidden: () => !launchFeatures.marketplace },
];

/** Words, photos, videos and files: whatever no other kind draws. */
const TEXT: ChatMessageKind = { key: 'text', matches: () => true, frame: 'bubble', Component: TextMessage, editable: true, drawsReply: true };

export function kindOf(view: ChatMessageView): ChatMessageKind {
  return KINDS.find((kind) => kind.matches(view)) ?? TEXT;
}
