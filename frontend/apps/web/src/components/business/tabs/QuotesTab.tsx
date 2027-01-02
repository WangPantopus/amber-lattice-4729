'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ClipboardList, MessageCircle } from 'lucide-react';
import * as api from '@pantopus/api';
import type { businessQuotes } from '@pantopus/api';
import QuoteActions, { hasQuoteActions } from '@/components/quotes/QuoteActions';
import QuotePill from '@/components/quotes/QuotePill';
import { QuoteDialogsProvider, useQuoteDialogs } from '@/components/quotes/QuoteContext';
import { useBusinessQuoteCard } from '@/components/quotes/useBusinessQuote';
import { useOpenCustomerChat } from '@/components/business/money/useOpenCustomerChat';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { isOnline, subscribeConnectivity } from '@/lib/connectivity';
import BusinessInvites from '@/components/dispatch/BusinessInvites';
import LocalRequestsList from '@/components/business/localRequests/LocalRequestsList';

type Card = businessQuotes.BusinessQuoteCard;

// The server's states under the words the business uses; All also holds the declined, withdrawn and replaced ones.
const FILTERS: { key: string; status?: businessQuotes.BusinessQuoteState; label: string; empty: string }[] = [
  { key: 'pending', status: 'sent', label: 'Pending', empty: 'No quotes are waiting for an answer' },
  { key: 'accepted', status: 'accepted', label: 'Accepted', empty: 'No accepted quotes to finish' },
  { key: 'done', status: 'done', label: 'Done', empty: 'No finished quotes yet' },
  { key: 'expired', status: 'expired', label: 'Expired', empty: 'No expired quotes' },
  { key: 'all', label: 'All', empty: 'No quotes yet' },
];

const quotesKey = (businessId: string) => ['business-quotes', businessId] as const;

/**
 * Every quote the business sent, by where it stands. A quote here is the same quote as in its conversation: the same
 * card, buttons and forms (components/quotes), and only what the server says this member may do with it.
 */
export default function QuotesTab({ businessId, canReply, canQuote = false }: {
  businessId: string;
  /** inbox.reply: may open the customer's conversation. */
  canReply: boolean;
  /** quotes.manage: may answer private requests ("What do you need?", Track A). */
  canQuote?: boolean;
}) {
  const queryClient = useQueryClient();
  // Changing a quote sends a new one, and a bill moves one along: the lists are read again.
  const readAgain = () => { void queryClient.invalidateQueries({ queryKey: quotesKey(businessId) }); };
  // Returning from an interruption needs a new read. The connection can come
  // back a frame before React Query starts refetching the previous pages.
  const [view, setView] = useState({ active: true, revision: 0 });
  useEffect(() => {
    const check = () => {
      const active = isOnline() && !document.hidden;
      setView((last) => last.active === active ? last : { active, revision: last.revision + 1 });
    };
    const unsubscribe = subscribeConnectivity(check);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  const router = useRouter();
  const searchParams = useSearchParams();
  const wanted = searchParams.get('status');
  const filter = FILTERS.find((f) => f.key === wanted) || FILTERS[0];
  const { openChat, opening } = useOpenCustomerChat(businessId);

  const list = useInfiniteQuery({
    queryKey: [...quotesKey(businessId), filter.key, view.revision],
    enabled: view.active,
    queryFn: ({ pageParam }) => api.businessQuotes.listQuotes(businessId, {
      ...(filter.status ? { status: filter.status } : {}), ...(pageParam ? { cursor: pageParam } : {}),
    }),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.next_cursor || undefined,
    // Quotes move while nobody is looking (an accept, a deposit, a last day): coming back to the tab reads them again.
    staleTime: 0,
    gcTime: 0,
    refetchOnReconnect: false,
    retry: false,
  });
  // A failed refresh may still have the old pages. Only a successful read can show customer details.
  const pending = list.isPending || (list.isRefetching && !list.isFetchingNextPage);
  const visible = view.active && !list.isPaused && !pending && !list.isError;
  const denied = [401, 403, 404].includes(apiError(list.error).status ?? 0);
  const quotes = list.data?.pages.flatMap((page) => page.quotes) || [];

  return (
    <QuoteDialogsProvider key={denied ? 'denied' : businessId} onSent={readAgain} hideDialog={!visible}>
      <h2 className="mb-4 text-lg font-semibold text-app-text">Quotes</h2>

      {visible && <LocalRequestsList businessId={businessId} canQuote={canQuote} />}

      {/* Private requests ("What do you need?", Track A): nothing while off for this member or none is open. */}
      {visible && <BusinessInvites businessId={businessId} canQuote={canQuote} />}

      <div className="mb-4 flex gap-2 overflow-x-auto" role="group" aria-label="Show quotes">
        {FILTERS.map((option) => (
          <button key={option.key} type="button" aria-pressed={option.key === filter.key} data-testid={`quotes-filter-${option.key}`}
            onClick={() => router.replace(`${businessTabHref(businessId, 'quotes')}${option === FILTERS[0] ? '' : `&status=${option.key}`}`, { scroll: false })}
            className={`whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium transition ${
              option.key === filter.key ? 'bg-violet-600 text-white' : 'bg-app-surface-sunken text-app-text-secondary hover:bg-app-hover'
            }`}>
            {option.label}
          </button>
        ))}
      </div>

      {!view.active || list.isPaused ? (
        <p role="status" className="py-16 text-center text-sm text-app-text-secondary">Reconnect to check your quotes.</p>
      ) : pending ? (
        <div className="flex items-center justify-center py-16" role="status" aria-label="Loading quotes">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" />
        </div>
      ) : list.isError ? (
        <div role="alert" className="py-16 text-center">
          <p className="text-sm text-app-text-secondary">{apiError(list.error).message || "We couldn't load the quotes."}</p>
          <button type="button" onClick={() => void list.refetch()} className="mt-2 text-sm font-medium text-violet-600 hover:underline">Try again</button>
        </div>
      ) : quotes.length === 0 ? (
        <div className="py-16 text-center">
          <ClipboardList className="mx-auto mb-3 h-12 w-12 text-app-text-muted" aria-hidden />
          <p className="text-sm text-app-text-secondary">{filter.empty}</p>
          {canReply && (
            <>
              <p className="mt-1 text-xs text-app-text-muted">Send a quote from your conversation with a customer.</p>
              <button type="button" onClick={() => router.push(businessTabHref(businessId, 'inbox'))} className="mt-3 text-sm font-medium text-violet-600 hover:underline">
                Open the inbox
              </button>
            </>
          )}
        </div>
      ) : (
        <ul className="space-y-3" data-testid="quotes-list">
          {quotes.map((quote) => (
            <QuoteRow key={quote.id} quote={quote} opening={opening} onChat={canReply ? openChat : undefined} />
          ))}
        </ul>
      )}

      {visible && list.hasNextPage && (
        <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}
          className="mt-2 w-full py-3 text-sm font-medium text-violet-600 hover:underline disabled:opacity-50">
          {list.isFetchingNextPage ? 'Loading…' : 'Load more quotes'}
        </button>
      )}
    </QuoteDialogsProvider>
  );
}

function QuoteRow({ quote, opening, onChat }: { quote: Card; opening: boolean; onChat?: (customerId: string) => void }) {
  const dialogs = useQuoteDialogs();
  // The row draws the same stored card as the chat, so a Withdraw or a bill shows here at once. The list has no message
  // revision to give it: -1 is never one, so a chat opened next reads the card again rather than trusting this copy.
  const card = useBusinessQuoteCard(quote.id, quote, -1).data || quote;
  // A picture that doesn't load gives way to the initial.
  const [pictureFailed, setPictureFailed] = useState(false);
  useEffect(() => setPictureFailed(false), [card.customer.avatar_url]);

  return (
    <li data-testid={`quote-row-${card.id}`} data-state={card.state} className="overflow-hidden rounded-xl border border-app-border bg-app-surface">
      <button type="button" onClick={() => dialogs.open({ kind: 'detail', quoteId: card.id })} aria-haspopup="dialog"
        className="flex w-full items-start gap-3 p-4 text-left hover:bg-app-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-violet-100" aria-hidden>
          {card.customer.avatar_url && !pictureFailed
            /* eslint-disable-next-line @next/next/no-img-element */
            ? <img src={card.customer.avatar_url} alt="" className="h-full w-full object-cover" onError={() => setPictureFailed(true)} />
            : <span className="text-sm font-bold text-violet-600">{(card.customer.name || '?')[0]?.toUpperCase()}</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-app-text">{card.customer.name}</span>
          <span className="mt-0.5 line-clamp-2 text-sm text-app-text-secondary">{card.title}</span>
          {card.line_count > 1 && card.lines_text && <span className="mt-0.5 block truncate text-xs text-app-text-muted">{card.lines_text}</span>}
          {card.when_text && (
            <span className="mt-1.5 flex items-start gap-1.5 text-xs text-app-text">
              <CalendarDays className="mt-px h-3.5 w-3.5 shrink-0 text-app-text-secondary" aria-hidden /> {card.when_text}
            </span>
          )}
          {card.detail_text && <span className="mt-1.5 block text-xs text-app-text-secondary [overflow-wrap:anywhere]">{card.detail_text}</span>}
          {card.visit_text && <span className="mt-1.5 block text-xs font-medium text-app-text">{card.visit_text}</span>}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="text-lg font-bold tabular-nums text-app-text">{card.total_text}</span>
          <QuotePill card={card} />
        </span>
      </button>
      {(onChat || hasQuoteActions(card)) && (
        <div className="flex flex-col gap-2 border-t border-app-border px-4 py-3 sm:flex-row sm:items-start">
          {hasQuoteActions(card) && <div className="sm:w-96"><QuoteActions card={card} /></div>}
          {onChat && (
            <button type="button" onClick={() => onChat(card.customer.id)} disabled={opening} data-testid="quote-open-chat"
              className="flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-violet-700 hover:bg-app-hover disabled:opacity-50">
              <MessageCircle className="h-4 w-4" aria-hidden /> Open chat
            </button>
          )}
        </div>
      )}
    </li>
  );
}
