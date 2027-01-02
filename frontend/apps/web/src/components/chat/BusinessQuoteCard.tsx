'use client';

import { CalendarDays, ClipboardList } from 'lucide-react';
import type { businessQuotes } from '@pantopus/api';
import QuoteActions, { hasQuoteActions } from '@/components/quotes/QuoteActions';
import QuotePill from '@/components/quotes/QuotePill';
import HowWasIt from '@/components/reviews/HowWasIt';
import { useQuoteDialogs } from '@/components/quotes/QuoteContext';
import { useBusinessQuoteCard } from '@/components/quotes/useBusinessQuote';

// Over, and nothing to do about it: drawn quietly, so the live quote is the one that's seen.
const CLOSED = new Set(['replaced', 'declined', 'expired', 'withdrawn']);

/**
 * A business's quote in its conversation with a customer (Wave C). Like the money card, the server writes the message
 * with the quote's id only and everything drawn here is the server's, for this viewer. Without a card (an older server,
 * or someone not party to it) the message's own readable line shows instead.
 */
export default function BusinessQuoteCard({ quoteId, embedded, version, fallbackText, isMine }: {
  quoteId: string;
  embedded: businessQuotes.BusinessQuoteCard | null;
  /** The message's revision: it moves whenever the quote changes. */
  version: number;
  fallbackText: string;
  isMine: boolean;
}) {
  const dialogs = useQuoteDialogs();
  const query = useBusinessQuoteCard(quoteId, embedded, version);
  const card = query.data;

  if (!card) {
    if (query.isPending) return <div className="h-32 w-72 max-w-full animate-pulse rounded-2xl bg-app-surface-sunken" role="status" aria-label="Loading quote" />;
    return <p className="my-2 w-72 max-w-full text-xs text-app-text-secondary">{fallbackText}</p>;
  }

  const who = card.viewer_role === 'customer' ? `Quote from ${card.business.name}` : `Quote for ${card.customer.name}`;
  const seeNew = card.replaced_by_message_id && dialogs.showMessage && (
    <div className="border-t border-app-border px-3 py-1.5">
      <button type="button" onClick={() => dialogs.showMessage?.(card.replaced_by_message_id!)} data-testid="quote-see-new"
        className="h-8 w-full rounded-lg text-sm font-semibold text-violet-700 hover:bg-app-hover">See the new quote</button>
    </div>
  );

  if (CLOSED.has(card.state)) {
    return (
      <div data-testid={`quote-card-${quoteId}`} data-state={card.state}
        className={`w-72 max-w-full overflow-hidden rounded-2xl border border-app-border bg-app-surface text-left ${isMine ? 'rounded-br-md' : 'rounded-bl-md'}`}>
        <button type="button" onClick={() => dialogs.open({ kind: 'detail', quoteId })} aria-haspopup="dialog" data-testid="quote-open"
          className="flex w-full items-center gap-3 rounded-t-2xl px-4 py-2.5 text-left text-sm text-app-text-secondary hover:bg-app-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500">
          <span className="min-w-0 flex-1">
            <span className="sr-only">{who}: </span>
            <span className="block truncate">{card.title}</span>
            <span className="block tabular-nums">{card.total_text}</span>
          </span>
          <QuotePill card={card} />
        </button>
        {seeNew}
      </div>
    );
  }

  return (
    <div data-testid={`quote-card-${quoteId}`} data-state={card.state}
      className={`w-72 max-w-full overflow-hidden rounded-2xl border border-app-border bg-app-surface text-left shadow-sm ${isMine ? 'rounded-br-md' : 'rounded-bl-md'}`}>
      <button type="button" onClick={() => dialogs.open({ kind: 'detail', quoteId })} aria-haspopup="dialog" data-testid="quote-open"
        className="block w-full rounded-t-2xl px-4 pb-3 pt-3 text-left hover:bg-app-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500">
        <span className="flex items-center gap-2 text-xs font-medium text-app-text-secondary">
          <ClipboardList className="h-4 w-4 shrink-0 text-violet-600" aria-hidden />
          <span className="truncate">{who}</span>
        </span>
        <span className="mt-1.5 line-clamp-2 text-sm font-medium text-app-text">{card.title}</span>
        {card.source_text && <span className="mt-0.5 block text-xs text-app-text-secondary" data-testid="quote-source">{card.source_text}</span>}
        {card.line_count > 1 && card.lines_text && <span className="mt-0.5 block truncate text-xs text-app-text-secondary">{card.lines_text}</span>}
        <span className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="flex max-w-full flex-wrap items-baseline gap-x-2">
            <span className="max-w-full text-xl font-bold tabular-nums text-app-text [overflow-wrap:anywhere]">{card.total_text}</span>
            {card.previous_total_text && (
              <span className="text-sm tabular-nums text-app-text-muted"><span className="sr-only">was </span><s>{card.previous_total_text}</s></span>
            )}
          </span>
          <QuotePill card={card} />
        </span>
        {card.when_text && (
          <span className="mt-2 flex items-start gap-1.5 text-xs text-app-text">
            <CalendarDays className="mt-px h-3.5 w-3.5 shrink-0 text-app-text-secondary" aria-hidden /> {card.when_text}
          </span>
        )}
        {card.detail_text && <span className="mt-1.5 line-clamp-3 text-xs text-app-text-secondary">{card.detail_text}</span>}
        {card.visit_text && <span className="mt-1.5 block text-xs font-medium text-app-text" data-testid="quote-visit-text">{card.visit_text}</span>}
      </button>
      {seeNew}
      {card.actions.review && (
        <HowWasIt businessId={card.business.id} quoteId={quoteId} expected className="border-t border-app-border px-4 py-2.5"
          onOpen={(opening, stars) => dialogs.open({ kind: 'review', businessId: card.business.id, opening, stars })} />
      )}
      {hasQuoteActions(card) && <div className="border-t border-app-border px-3 py-2.5"><QuoteActions card={card} /></div>}
    </div>
  );
}
