'use client';

import { useRef, useState } from 'react';
import * as api from '@pantopus/api';
import type { businessQuotes } from '@pantopus/api';
import { useMoneyHub } from '@/components/business/money/useMoneyHub';
import { apiError, requestId } from '@/components/money/money';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { repeatOffer } from './repeatOffer';
import { useQuoteDialogs } from './QuoteContext';

const BUTTON = 'mt-2 flex min-h-10 w-full items-center justify-center rounded-lg border border-app-border px-3 py-2 text-center text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';

/**
 * Under a finished job whose quote offered repeat visits: the customer asks for the next one, and the business starts
 * its quote from the same terms. Neither books, charges or agrees to anything.
 */
export default function NextVisit({ card, note, onClose, onSent }: {
  card: businessQuotes.BusinessQuoteCard;
  note: string | null;
  onClose: () => void;
  onSent?: () => void;
}) {
  const dialogs = useQuoteDialogs();
  const customer = card.viewer_role === 'customer';
  const offer = card.state === 'done' ? repeatOffer(note) : null;
  const hub = useMoneyHub(card.business.id, Boolean(offer) && !customer).data;
  const [busy, setBusy] = useState(false);
  // One id while this is open: trying again after a lost answer is the same message.
  const messageId = useRef('');
  if (!offer) return null;

  const offered = `${offer.cadence}${offer.price ? `, ${offer.price} total per visit` : ', price to be quoted'}`;
  const ask = async () => {
    const words = `Hi! I’d like another visit for ${card.title}. Your earlier quote offered repeat visits: ${offered.toLowerCase()}. Could you send me a new quote with a time?`;
    if (!(await confirmStore.open({
      title: 'Ask for another visit?',
      description: `${card.business.name} gets this message: “${words}” Nothing is booked or charged.`,
      confirmLabel: 'Send message', cancelLabel: 'Not yet',
    }))) return;
    setBusy(true);
    messageId.current ||= requestId();
    try {
      const { roomId } = await api.businesses.startBusinessInquiry(card.business.id);
      await api.chat.sendMessage({ roomId, messageText: words, clientMessageId: messageId.current });
      toast.success(`Sent to ${card.business.name}.`);
      onSent?.();
      onClose();
    } catch (error) {
      toast.error(apiError(error).message);
      setBusy(false);
    }
  };

  return (
    <section className="mt-4 rounded-lg bg-app-surface-sunken p-3 text-sm" data-testid="quote-next-visit">
      <p className="font-semibold text-app-text">Another visit</p>
      <p className="mt-1 text-app-text-secondary [overflow-wrap:anywhere]">
        Offered with this quote: {offered}. {customer
          ? `The price and time aren’t agreed until ${card.business.name} sends a new quote and you accept it.`
          : 'The price and time aren’t agreed until you send a new quote and they accept it.'}
      </p>
      {customer ? (
        <button type="button" onClick={() => void ask()} disabled={busy} data-testid="quote-next-ask" className={BUTTON}>{busy ? 'Sending…' : 'Ask for another visit'}</button>
      ) : hub?.can_quote && (
        <button type="button" onClick={() => dialogs.open({ kind: 'new', businessId: card.business.id, customer: card.customer, after: card.id })}
          data-testid="quote-next-quote" className={BUTTON}>Quote another visit</button>
      )}
    </section>
  );
}
