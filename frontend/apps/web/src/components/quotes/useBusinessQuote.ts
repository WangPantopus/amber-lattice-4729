'use client';

import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { businessQuotes } from '@pantopus/api';
import { apiError } from '@/components/money/money';

type Card = businessQuotes.BusinessQuoteCard;

export const quoteCardKey = (quoteId: string) => ['business-quote', quoteId, 'card'] as const;
export const quoteDetailKey = (quoteId: string) => ['business-quote', quoteId, 'detail'] as const;

const quoteCardQuery = (quoteId: string) => ({
  queryKey: quoteCardKey(quoteId),
  queryFn: async () => (await api.businessQuotes.getQuote(quoteId)).card,
  staleTime: Infinity,
});

/** The server's newest card: every place that shows this quote draws it. */
export function setQuoteCard(queryClient: QueryClient, card: Card | null | undefined) {
  if (card?.id) queryClient.setQueryData(quoteCardKey(card.id), card);
}

/** A refused call's sentence and code; a 409 also carries the quote as it is now, which is drawn at once. */
export function quoteProblem(queryClient: QueryClient, error: unknown) {
  const problem = apiError(error);
  const data = (error as { data?: { card?: Card; field?: string } } | null)?.data;
  setQuoteCard(queryClient, data?.card);
  return { ...problem, field: data?.field, card: data?.card };
}

// The newest message seen for each quote, by this session's query client (a sign-out throws both away). A chat list
// drops rows that scroll away, so a row that comes back compares its message with this, not with what it last drew.
const seenBySession = new WeakMap<QueryClient, Map<string, { version: number; embedded: Card | null }>>();

/**
 * One quote's card. The message list brings it (`embedded`), so opening a conversation asks for nothing more. The
 * server touches the message whenever the quote changes: a message that comes back newer from a page of messages brings
 * its new card; one that comes over the socket brings none, so that one card is read.
 */
export function useBusinessQuoteCard(quoteId: string, embedded: Card | null, version: number) {
  const queryClient = useQueryClient();
  const query = useQuery({ ...quoteCardQuery(quoteId), initialData: embedded || undefined });

  useEffect(() => {
    const seen = seenBySession.get(queryClient) || new Map<string, { version: number; embedded: Card | null }>();
    seenBySession.set(queryClient, seen);
    const before = seen.get(quoteId);
    if (before && before.version === version && before.embedded === embedded) return;
    seen.set(quoteId, { version, embedded });
    if (!before) return;
    if (embedded && embedded !== before.embedded) queryClient.setQueryData(quoteCardKey(quoteId), embedded);
    else if (version !== before.version) void queryClient.invalidateQueries({ queryKey: quoteCardKey(quoteId) });
  }, [quoteId, embedded, version, queryClient]);

  const card = query.data;
  // The final bill's own card, further down, learns nothing by itself when the bill is paid or given back somewhere else
  // (the server touches only the quote's message): it is read again when the quote says its bill moved.
  const bill = card?.balance_invoice_id ? `${card.balance_invoice_id} ${card.balance_state} ${card.state} ${card.detail_text}` : null;
  const drawnBill = useRef(bill);
  useEffect(() => {
    if (drawnBill.current === bill) return;
    drawnBill.current = bill;
    if (bill) void queryClient.invalidateQueries({ queryKey: ['money', 'card', bill.split(' ')[0]] });
  }, [bill, queryClient]);

  // A date passing touches no message: an open quote past its day is read once more, and says Expired.
  const overdue = Boolean(card && card.state === 'sent' && Date.parse(card.expires_at) < Date.now());
  useEffect(() => {
    if (overdue) void queryClient.invalidateQueries({ queryKey: quoteCardKey(quoteId) });
  }, [overdue, quoteId, queryClient]);

  return query;
}

/** The card every place has drawn so far, without asking for it. */
export function useKnownQuoteCard(quoteId: string) {
  return useQuery({ ...quoteCardQuery(quoteId), enabled: false }).data;
}

/** The quote with its lines, for the full view and for changing it. Its card also refreshes the one in the chat. */
export function useBusinessQuoteDetail(quoteId: string, enabled = true) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: quoteDetailKey(quoteId),
    queryFn: async () => {
      const detail = await api.businessQuotes.getQuote(quoteId);
      setQuoteCard(queryClient, detail.card);
      return detail;
    },
    enabled,
    staleTime: 0,
  });
}
