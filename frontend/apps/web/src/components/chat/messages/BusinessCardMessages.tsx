import type { businessQuotes, money } from '@pantopus/api';
import type { ChatMessage } from '@pantopus/types';
import BusinessQuoteCard from '../BusinessQuoteCard';
import MoneyRequestCard from '../MoneyRequestCard';
import type { ChatMessageView } from './types';

const UUID = /^[a-f0-9-]{36}$/i;

/** Only the server writes these cards: a `system` message whose metadata names the kind and the id. */
function serverCardId({ type, metadata }: ChatMessageView, kind: string, idKey: string): string | null {
  const id = metadata[idKey];
  return type === 'system' && metadata.kind === kind && typeof id === 'string' && UUID.test(id) ? id : null;
}

export const moneyInvoiceId = (view: ChatMessageView) => serverCardId(view, 'money_request', 'invoice_id');
export const quoteId = (view: ChatMessageView) => serverCardId(view, 'quote', 'quote_id');

/** An invoice or a person's request (money loop). Everything it shows is read live; its readable line stands in when
 * there is no card. */
export function MoneyRequestMessage({ view }: { view: ChatMessageView }) {
  const embedded = (view.msg as ChatMessage & { money_request?: money.MoneyCard | null }).money_request || null;
  return <MoneyRequestCard invoiceId={moneyInvoiceId(view)!} initial={embedded} fallbackText={view.text} isMine={view.isMine} />;
}

/** A business's quote (Wave C), written by the server the same way. */
export function QuoteMessage({ view }: { view: ChatMessageView }) {
  const carried = view.msg as ChatMessage & { quote?: businessQuotes.BusinessQuoteCard | null; sync_version?: number };
  return <BusinessQuoteCard quoteId={quoteId(view)!} embedded={carried.quote || null} version={Number(carried.sync_version) || 0}
    fallbackText={view.text} isMine={view.isMine} />;
}
