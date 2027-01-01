'use client';

import { Activity, createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import type { businessQuotes, businessReviews } from '@pantopus/api';

/** What is open over the conversation. */
export type QuoteDialog =
  /** `after`: the finished quote whose repeat terms this one starts from. */
  | { kind: 'new'; businessId: string; customer: { id: string; name: string }; after?: string }
  | { kind: 'detail'; quoteId: string }
  | { kind: 'decline'; card: businessQuotes.BusinessQuoteCard }
  | { kind: 'pay'; card: businessQuotes.BusinessQuoteCard; invoiceId: string; amountCents: number; amountText: string }
  | { kind: 'change'; card: businessQuotes.BusinessQuoteCard }
  | { kind: 'bill'; card: businessQuotes.BusinessQuoteCard }
  | { kind: 'visit'; card: businessQuotes.BusinessQuoteCard }
  | { kind: 'review'; businessId: string; opening: businessReviews.ReviewOpening; stars: number };

interface QuoteContextValue {
  open: (dialog: QuoteDialog) => void;
  showMessage?: (messageId: string) => void;
}

const QuoteContext = createContext<QuoteContextValue>({ open: () => {} });
export const useQuoteDialogs = () => useContext(QuoteContext);

// Neither is in the chat page's own scripts: the quote's full view and payment, and the business's forms.
const QuoteDialogs = dynamic(() => import('./QuoteDialogs'), { ssr: false });
const QuoteForms = dynamic(() => import('./QuoteForms'), { ssr: false });
const ReviewSheet = dynamic(() => import('@/components/reviews/ReviewSheet'), { ssr: false });

/**
 * A conversation's quote dialogs. They belong to the list, not to a card: the list drops rows that scroll away, and a
 * payment in progress must not go with one.
 */
export function QuoteDialogsProvider({ children, onSent, onPaid, showMessage, hideDialog = false }: {
  children: ReactNode;
  /** Keep unsent changes while the business list rechecks access after an interruption. */
  hideDialog?: boolean;
  /** A quote or a bill was sent: the conversation reads its newest messages. */
  onSent?: () => void;
  /** A deposit was paid here, or can't be any more: what the page shows about it is read again ("What do you need?", Track A). */
  onPaid?: () => void;
  showMessage?: (messageId: string) => void;
}) {
  const [dialog, setDialog] = useState<QuoteDialog | null>(null);
  const close = useCallback(() => setDialog(null), []);
  const value = useMemo(() => ({ open: setDialog, showMessage }), [showMessage]);
  return (
    <QuoteContext.Provider value={value}>
      {children}
      {dialog && (
        <Activity mode={hideDialog ? 'hidden' : 'visible'}>
          {dialog.kind === 'review'
            ? <ReviewSheet businessId={dialog.businessId} opening={dialog.opening} stars={dialog.stars} onClose={close} />
            : dialog.kind === 'new' || dialog.kind === 'change' || dialog.kind === 'bill' || dialog.kind === 'visit'
            ? <QuoteForms dialog={dialog} onClose={close} onSent={onSent} />
            : <QuoteDialogs dialog={dialog} onClose={close} onPaid={onPaid} onSent={onSent} />}
        </Activity>
      )}
    </QuoteContext.Provider>
  );
}
