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
  const data = (error as { data?: { card?: Card; field?: string; support_url?: string | null } } | null)?.data;
  setQuoteCard(queryClient, data?.card);
  return { ...problem, field: data?.field, card: data?.card, supportUrl: data?.support_url ?? null };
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
    // A page of messages read again hands over a new copy of the card it already brought: that says nothing new, and
    // must not undo what an Accept or a Withdraw answered while the page was on its way.
    const news = Boolean(embedded) && embedded !== before.embedded && JSON.stringify(embedded) !== JSON.stringify(before.embedded);
    if (news) queryClient.setQueryData(quoteCardKey(quoteId), embedded);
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

  // A date passing touches no message: an open quote is read once more when its last day ends (now, if it already
  // has), and says Expired. One read for each last day: a server whose clock is behind answers "sent" again, and the
  // tap on Accept is then told.
  const lastsUntil = card && card.state === 'sent' ? Date.parse(card.expires_at) : NaN;
  useEffect(() => {
    if (!Number.isFinite(lastsUntil)) return undefined;
    const readAgain = () => { void queryClient.invalidateQueries({ queryKey: quoteCardKey(quoteId) }); };
    const wait = lastsUntil - Date.now();
    if (wait <= 0) { readAgain(); return undefined; }
    // A timer can't wait longer than about 24 days; a conversation left open that long is read again before then.
    if (wait > 2_000_000_000) return undefined;
    const timer = window.setTimeout(readAgain, wait + 1000);
    return () => window.clearTimeout(timer);
  }, [lastsUntil, quoteId, queryClient]);

  return query;
}

/** The card every place has drawn so far, without asking for it. */
export function useKnownQuoteCard(quoteId: string) {
  return useQuery({ ...quoteCardQuery(quoteId), enabled: false }).data;
}

export const businessQuoteDetail = (queryClient: QueryClient, quoteId: string) => ({
  queryKey: quoteDetailKey(quoteId),
  queryFn: async () => {
    const detail = await api.businessQuotes.getQuote(quoteId);
    setQuoteCard(queryClient, detail.card);
    return detail;
  },
  staleTime: 0,
});

/** The quote with its lines, for the full view and for changing it. Its card also refreshes the one in the chat. */
export function useBusinessQuoteDetail(quoteId: string, enabled = true) {
  const queryClient = useQueryClient();
  return useQuery({ ...businessQuoteDetail(queryClient, quoteId), enabled });
}
