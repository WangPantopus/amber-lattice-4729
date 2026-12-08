'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import type { businessQuotes } from '@pantopus/api';

/** What is open over the conversation. */
export type QuoteDialog =
  | { kind: 'detail'; quoteId: string }
  | { kind: 'decline'; card: businessQuotes.BusinessQuoteCard }
  | { kind: 'pay'; card: businessQuotes.BusinessQuoteCard; invoiceId: string; amountCents: number; amountText: string }
  | { kind: 'change'; card: businessQuotes.BusinessQuoteCard }
  | { kind: 'bill'; card: businessQuotes.BusinessQuoteCard };

interface QuoteContextValue {
  open: (dialog: QuoteDialog) => void;
  showMessage?: (messageId: string) => void;
}

const QuoteContext = createContext<QuoteContextValue>({ open: () => {} });
export const useQuoteDialogs = () => useContext(QuoteContext);

// Neither is in the chat page's own scripts: the quote's full view and payment, and the business's forms.
const QuoteDialogs = dynamic(() => import('./QuoteDialogs'), { ssr: false });
const QuoteForms = dynamic(() => import('./QuoteForms'), { ssr: false });

/**
 * A conversation's quote dialogs. They belong to the list, not to a card: the list drops rows that scroll away, and a
 * payment in progress must not go with one.
 */
export function QuoteDialogsProvider({ children, onSent, showMessage }: {
  children: ReactNode;
  /** A quote or a bill was sent: the conversation reads its newest messages. */
  onSent?: () => void;
  showMessage?: (messageId: string) => void;
}) {
  const [dialog, setDialog] = useState<QuoteDialog | null>(null);
  const close = useCallback(() => setDialog(null), []);
  const value = useMemo(() => ({ open: setDialog, showMessage }), [showMessage]);
  return (
    <QuoteContext.Provider value={value}>
      {children}
      {dialog && (dialog.kind === 'change' || dialog.kind === 'bill'
        ? <QuoteForms dialog={dialog} onClose={close} onSent={onSent} />
        : <QuoteDialogs dialog={dialog} onClose={close} />)}
    </QuoteContext.Provider>
  );
}
