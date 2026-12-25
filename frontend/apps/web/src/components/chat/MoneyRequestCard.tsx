'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, HandCoins, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { money } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { apiError, isPartly, refundedOf, requestId } from '@/components/money/money';
import { refreshMoney } from '@/components/money/useToPay';
import { useQuoteDialogs } from '@/components/quotes/QuoteContext';
import HowWasIt from '@/components/reviews/HowWasIt';
import RefundNote from '@/components/money/RefundNote';

type MoneyCard = money.MoneyCard;

// "List your business": shown until the person says no once, in this browser.
const OFFER_CLOSED = 'pantopus.listBusinessOffer.closed.';

function offerClosed(personId: string): boolean {
  try {
    return localStorage.getItem(OFFER_CLOSED + personId) === '1';
  } catch {
    return true; // Storage refused (a private window): never asked again and again.
  }
}

export const moneyCardKey = (invoiceId: string) => ['money', 'card', invoiceId] as const;

// The state's pill, by state (the words are the server's `label`, for this viewer).
const PILL: Record<money.MoneyCardState, string> = {
  to_pay: 'bg-amber-100 text-amber-800',
  paid: 'bg-green-100 text-green-800',
  cancelled: 'bg-gray-100 text-gray-700',
  declined: 'bg-gray-100 text-gray-700',
  refunded: 'bg-blue-100 text-blue-800',
  partly_refunded: 'bg-blue-100 text-blue-800',
};

function headline(card: MoneyCard): string {
  const from = card.from?.name || 'Someone';
  const to = card.to?.name || 'someone';
  // The side that is paid: "payee" (the contract's v1 said "sender").
  const receiver = card.viewer_role === 'sender' || card.viewer_role === 'payee';
  if (card.kind === 'invoice') return card.viewer_role === 'payer' ? `Invoice from ${from}` : `Invoice to ${to}`;
  if (card.kind === 'request') return card.viewer_role === 'payer' ? `${from} asked you for money` : receiver ? `You asked ${to} for money` : `${from} asked ${to} for money`;
  return card.viewer_role === 'payer' ? `You paid ${to}` : receiver ? `${from} paid you` : `${from} paid ${to}`;
}

/**
 * An invoice or a person's request in the conversation between the two (money loop, step 1). The server writes the
 * message with the invoice's id only; everything drawn here (who, what for, the amount, the state and the buttons) is
 * read live from the server for this viewer, every time the conversation opens. Without a card (an older server, or
 * someone not party to it) the message's own readable line shows instead.
 */
export default function MoneyRequestCard({ invoiceId, initial, fallbackText, isMine }: {
  invoiceId: string;
  initial?: MoneyCard | null;
  fallbackText: string;
  isMine: boolean;
}) {
  const queryClient = useQueryClient();
  const dialogs = useQuoteDialogs();
  const [busy, setBusy] = useState<null | 'decline' | 'cancel' | 'refund'>(null);
  const [closedOffer, setClosedOffer] = useState(false);
  // One id for this payment's refund: pressing Refund again after an unclear answer finishes the same refund, as on
  // the phones, never starts a second request.
  const refundId = useRef<string | null>(null);
  const query = useQuery({
    queryKey: moneyCardKey(invoiceId),
    queryFn: async () => (await api.money.getCard(invoiceId)).card,
    // The list's copy shows at once and is read again from the server: a cached conversation never shows an old state.
    initialData: initial || undefined,
    initialDataUpdatedAt: 0,
    staleTime: 30_000,
    retry: false,
  });
  const card = query.data;

  if (!card) {
    if (query.isLoading) return <div className="mx-auto my-2 h-28 w-72 max-w-full animate-pulse rounded-2xl bg-app-surface-sunken" aria-label="Loading" />;
    return <p className="my-2 px-6 text-center text-xs text-app-text-secondary">{fallbackText}</p>;
  }

  const act = async (kind: 'decline' | 'cancel' | 'refund') => {
    const asks = {
      decline: { title: 'Decline this request?', description: `${card.from?.name || 'They'} will see that you declined.`, confirmLabel: 'Decline', variant: 'destructive' as const },
      cancel: { title: 'Cancel this request?', description: `${card.to?.name || 'They'} won't be able to pay it.`, confirmLabel: 'Cancel request', cancelLabel: 'Keep it', variant: 'destructive' as const },
      refund: { title: `Refund ${card.amount_text}?`, description: `All of it goes back to ${card.from?.name || 'them'}'s card.`, confirmLabel: 'Refund', variant: 'destructive' as const },
    }[kind];
    if (!(await confirmStore.open(asks))) return;
    setBusy(kind);
    try {
      const result = kind === 'decline' ? await api.money.declineRequest(invoiceId)
        : kind === 'cancel' ? await api.money.cancelRequest(invoiceId)
          : await api.money.refundRequest(invoiceId, (refundId.current ??= requestId()));
      queryClient.setQueryData(moneyCardKey(invoiceId), result.card);
      refreshMoney(queryClient);
      toast.success(kind === 'decline' ? 'Request declined' : kind === 'cancel' ? 'Request cancelled' : 'Refunded');
    } catch (e) {
      toast.error(apiError(e).message);
      void query.refetch();
    } finally {
      setBusy(null);
    }
  };

  const Icon = card.kind === 'invoice' ? FileText : HandCoins;
  // The person paid: whoever asked, or whom a Pay went to.
  const payeeId = card.kind === 'payment' ? card.to?.id : card.from?.id;
  const offerBusiness = card.offer_business === true && Boolean(payeeId) && !closedOffer && !offerClosed(String(payeeId));
  const closeOffer = () => {
    try { localStorage.setItem(OFFER_CLOSED + String(payeeId), '1'); } catch { /* Closed for now. */ }
    setClosedOffer(true);
  };
  return (
    <div data-testid={`money-card-${invoiceId}`} data-state={card.state}
      className={`w-72 max-w-full overflow-hidden rounded-2xl border border-app-border bg-app-surface text-left shadow-sm ${isMine ? 'rounded-br-md' : 'rounded-bl-md'}`}>
      <div className="px-4 pt-3 pb-3">
        <div className="flex items-center gap-2 text-xs font-medium text-app-text-secondary">
          <Icon className="h-4 w-4 shrink-0 text-violet-600" aria-hidden />
          <span className="truncate">{headline(card)}</span>
        </div>
        {card.what_for && <p className="mt-1.5 line-clamp-2 text-sm text-app-text">{card.what_for}</p>}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="text-xl font-bold text-app-text">{card.amount_text}</span>
          <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${card.refund_note ? PILL.cancelled : PILL[card.state] || PILL.to_pay}`}>{card.label}</span>
        </div>
        {isPartly(card.refunded_cents, card.amount_cents) ? <p className="mt-1 text-sm text-app-text-secondary">{refundedOf(card.refunded_cents, card.amount_cents)} refunded</p> : null}
        <RefundNote note={card.refund_note} />
      </div>
      {/* A business's bill, paid: how was it? (Only while the server says this bill can be reviewed.) */}
      {card.kind === 'invoice' && card.state === 'paid' && card.viewer_role === 'payer' && card.from?.is_business && (
        <HowWasIt businessId={card.from.id} invoiceId={invoiceId} className="border-t border-app-border px-4 py-2.5"
          onOpen={(opening, stars) => dialogs.open({ kind: 'review', businessId: card.from.id, opening, stars })} />
      )}
      {(card.actions.pay || card.actions.decline || card.actions.cancel || card.actions.refund) && (
        <div className="flex gap-2 border-t border-app-border px-3 py-2.5">
          {card.actions.pay && (
            <Link href={`/app/invoice/${encodeURIComponent(invoiceId)}`} data-testid="money-card-pay"
              className="flex h-9 flex-1 items-center justify-center rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700">
              Pay {card.amount_text}
            </Link>
          )}
          {card.actions.decline && (
            <button type="button" onClick={() => void act('decline')} disabled={busy !== null} data-testid="money-card-decline"
              className="h-9 rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
              {busy === 'decline' ? 'Declining…' : 'Decline'}
            </button>
          )}
          {card.actions.cancel && (
            <button type="button" onClick={() => void act('cancel')} disabled={busy !== null} data-testid="money-card-cancel"
              className="h-9 flex-1 rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
              {busy === 'cancel' ? 'Cancelling…' : 'Cancel request'}
            </button>
          )}
          {card.actions.refund && (
            <button type="button" onClick={() => void act('refund')} disabled={busy !== null} data-testid="money-card-refund"
              className="h-9 flex-1 rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
              {busy === 'refund' ? 'Refunding…' : 'Refund'}
            </button>
          )}
        </div>
      )}
      {offerBusiness && (
        <div className="flex items-start gap-2 border-t border-app-border px-4 py-2.5" data-testid="money-card-list-business">
          <p className="min-w-0 flex-1 text-sm text-app-text-secondary">
            Do you do this for a living?{' '}
            <Link href="/list-your-business" className="font-semibold text-violet-700 hover:underline dark:text-violet-300">List your business</Link>
          </p>
          <button type="button" onClick={closeOffer} aria-label="Not now" className="-mr-1.5 p-0.5 text-app-text-muted hover:text-app-text">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
