'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import * as api from '@pantopus/api';
import type { businessMoney, businessQuotes } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import PayWithStripe from '@/components/money/PayWithStripe';
import { refreshMoney } from '@/components/money/useToPay';
import QuoteActions, { hasQuoteActions } from './QuoteActions';
import NextVisit from './NextVisit';
import QuotePill from './QuotePill';
import type { QuoteDialog } from './QuoteContext';
import { quoteCardKey, quoteProblem, setQuoteCard, useBusinessQuoteDetail, useKnownQuoteCard } from './useBusinessQuote';

type Card = businessQuotes.BusinessQuoteCard;

/** What opens over a conversation from a quote's card: the whole quote, declining it, paying its deposit. */
export default function QuoteDialogs({ dialog, onClose, onPaid, onSent }: { dialog: Exclude<QuoteDialog, { kind: 'new' | 'change' | 'bill' | 'visit' | 'review' }>; onClose: () => void; onPaid?: () => void; onSent?: () => void }) {
  if (dialog.kind === 'detail') return <QuoteDetail quoteId={dialog.quoteId} onClose={onClose} onSent={onSent} />;
  if (dialog.kind === 'decline') return <DeclineQuote card={dialog.card} onClose={onClose} />;
  return <PayDeposit dialog={dialog} onClose={onClose} onPaid={onPaid} />;
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-1.5 text-sm ${strong ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>
      <dt>{label}</dt>
      <dd className="whitespace-nowrap tabular-nums text-app-text">{value}</dd>
    </div>
  );
}

function QuoteDetail({ quoteId, onClose, onSent }: { quoteId: string; onClose: () => void; onSent?: () => void }) {
  const detail = useBusinessQuoteDetail(quoteId);
  // The card shows at once (the chat already has it); the lines follow.
  const live = useKnownQuoteCard(quoteId);
  const card = live || detail.data?.card;
  const title = card ? (card.viewer_role === 'customer' ? `Quote from ${card.business.name}` : `Quote for ${card.customer.name}`) : 'Quote';
  const data = detail.data;

  return (
    <BottomSheet open onClose={onClose} title={title}
      footer={card && hasQuoteActions(card) ? <QuoteActions card={card} termsShown={Boolean(data)} /> : undefined}>
      {!card ? (
        detail.isError
          ? <LoadProblem onRetry={() => void detail.refetch()} />
          : <div className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Loading quote" />
      ) : (
        <div data-testid="quote-detail">
          <div className="flex items-start justify-between gap-3">
            <p className="text-base font-semibold text-app-text [overflow-wrap:anywhere]">{card.title}</p>
            <QuotePill card={card} />
          </div>
          {card.source_text && <p className="mt-1 text-sm text-app-text-secondary">{card.source_text}</p>}
          {card.detail_text && <p className="mt-1 text-sm text-app-text-secondary [overflow-wrap:anywhere]">{card.detail_text}</p>}
          {card.visit_text && <p className="mt-1 text-sm font-medium text-app-text [overflow-wrap:anywhere]" data-testid="quote-detail-visit-text">{card.visit_text}</p>}
          {card.when_text && (
            <p className="mt-3 flex items-start gap-2 text-sm text-app-text">
              <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden /> {card.when_text}
            </p>
          )}

          <h4 className="mt-4 text-xs font-semibold text-app-text-secondary">What&apos;s included</h4>
          {data ? (
            <ul className="mt-1 divide-y divide-app-border-subtle border-b border-app-border">
              {data.lines.map((line, index) => (
                <li key={index} className="flex items-baseline justify-between gap-4 py-2 text-sm text-app-text">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {line.description}
                    {line.quantity > 1 && <span className="block text-xs text-app-text-secondary">{line.amount_text} × {line.quantity}</span>}
                  </span>
                  <span className="whitespace-nowrap tabular-nums">{line.total_text}</span>
                </li>
              ))}
            </ul>
          ) : detail.isError ? <LoadProblem onRetry={() => void detail.refetch()} /> : (
            <div className="mt-2 space-y-2" role="status" aria-label="Loading what's included">
              {Array.from({ length: Math.min(card.line_count || 1, 3) }, (_, i) => <div key={i} className="h-5 animate-pulse rounded bg-app-surface-sunken" />)}
            </div>
          )}

          <dl className="mt-2">
            {(data?.rows || [{ key: 'total', label: 'Total', text: card.total_text }]).map((row) => (
              <Row key={row.key} label={row.label} value={row.text} strong={row.key === 'total'} />
            ))}
          </dl>

          {data?.note && (
            <>
              <h4 className="mt-3 text-xs font-semibold text-app-text-secondary">Note</h4>
              <p className="mt-1 whitespace-pre-wrap text-sm text-app-text [overflow-wrap:anywhere]">{data.note}</p>
            </>
          )}
          {data?.decline_reason && card.detail_text !== data.decline_reason && (
            <>
              <h4 className="mt-3 text-xs font-semibold text-app-text-secondary">Why they declined</h4>
              <p className="mt-1 whitespace-pre-wrap text-sm text-app-text [overflow-wrap:anywhere]">{data.decline_reason}</p>
            </>
          )}
          {card.viewer_role === 'customer' && card.balance_invoice_id && card.balance_state !== 'none' && (
            <Link href={`/app/invoice/${encodeURIComponent(card.balance_invoice_id)}`} onClick={onClose}
              className="mt-3 inline-block text-sm font-semibold text-emerald-700 hover:underline">
              {card.balance_state === 'paid' ? 'See the final bill' : 'Pay the final bill'}
            </Link>
          )}
          {data && <NextVisit card={card} note={data.note} onClose={onClose} onSent={onSent} />}
        </div>
      )}
    </BottomSheet>
  );
}

function LoadProblem({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="py-4 text-center">
      <p className="text-sm text-app-text-secondary">We couldn&apos;t load this. Check your connection.</p>
      <button type="button" onClick={onRetry} className="mt-2 text-sm font-semibold text-violet-700 hover:underline">Try again</button>
    </div>
  );
}

function DeclineQuote({ card, onClose }: { card: Card; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const decline = async () => {
    setBusy(true);
    try {
      setQuoteCard(queryClient, (await api.businessQuotes.declineQuote(card.id, reason.trim() || undefined)).card);
      toast.success('Quote declined.');
      onClose();
    } catch (error) {
      const problem = quoteProblem(queryClient, error);
      toast.error(problem.message);
      if (problem.card) onClose(); else setBusy(false);
    }
  };
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="Decline this quote?" subhead={`${card.business.name} will see that you declined.`}
      footer={(
        <div className="flex gap-2">
          <button type="button" onClick={onClose} disabled={busy}
            className="h-10 flex-1 rounded-lg border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">Keep it</button>
          <button type="button" onClick={() => void decline()} disabled={busy} data-testid="quote-decline-confirm"
            className="h-10 flex-1 rounded-lg bg-red-600 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50">{busy ? 'Declining…' : 'Decline'}</button>
        </div>
      )}>
      <label htmlFor="quote-decline-reason" className="mb-1 block text-xs text-app-text-secondary">Tell them why (optional)</label>
      <textarea id="quote-decline-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)}
        className="w-full resize-none rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500 sm:text-sm" />
    </BottomSheet>
  );
}

/**
 * Accepting a quote that asks for a deposit: the deposit is an ordinary invoice, paid here over the conversation with
 * the same card form, and the server accepts the quote once it is paid.
 */
function PayDeposit({ dialog, onClose, onPaid }: { dialog: Extract<QuoteDialog, { kind: 'pay' }>; onClose: () => void; onPaid?: () => void }) {
  const { card, invoiceId, amountCents, amountText } = dialog;
  const queryClient = useQueryClient();
  const [sheet, setSheet] = useState<businessMoney.PaymentSheet | null>(null);
  const [problem, setProblem] = useState('');
  // While the card is being charged the dialog stays: closed, it would show Accept again as if nothing had happened.
  const [charging, setCharging] = useState(false);
  // Withdrawn or expired meanwhile: the form says so, and there is nothing left to pay.
  const [over, setOver] = useState(false);
  const started = useRef(false);

  const readCard = useCallback(async () => {
    const fresh = (await api.businessQuotes.getQuote(card.id)).card;
    setQuoteCard(queryClient, fresh);
    return fresh;
  }, [card.id, queryClient]);

  const start = useCallback(async () => {
    setProblem('');
    try {
      const result = await api.businessMoney.payInvoice(invoiceId, 0, amountCents);
      if (!result.client_secret) throw new Error('Payment could not be started. Please try again.');
      setSheet(result);
    } catch (error) {
      const { message } = quoteProblem(queryClient, error);
      setProblem(message);
      // Refused because the quote moved on (paid in another tab, changed, withdrawn): draw it as it is now.
      const fresh = await readCard().catch(() => null);
      if (fresh && !fresh.actions.accept) {
        if (fresh.state === 'accepted') toast.success('Quote accepted.'); else toast.error(message);
        // Paid elsewhere, or over: what the page shows about it is read again too.
        onPaid?.();
        onClose();
      }
    }
  }, [invoiceId, amountCents, queryClient, readCard, onClose, onPaid]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  const back = typeof window === 'undefined' ? '' : `${window.location.pathname}${window.location.search}`;
  return (
    <BottomSheet open onClose={() => { if (!charging) onClose(); }} title={over ? 'Nothing to pay' : `Pay the ${amountText} deposit`} subhead={`${card.title}, from ${card.business.name}`}>
      <div className="space-y-4" data-testid="quote-pay">
        {!over && (
          <p className="text-sm text-app-text">
            {card.balance_cents > 0
              ? <>You pay <strong>{amountText}</strong> now and <strong>{card.balance_text}</strong> later. No fee is added.</>
              : <>You pay <strong>{amountText}</strong> now. No fee is added.</>}
          </p>
        )}
        {problem && (
          <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            <p>{problem}</p>
            <button type="button" onClick={() => void start()} className="mt-1 font-semibold underline">Try again</button>
          </div>
        )}
        {sheet ? (
          <PayWithStripe
            sheet={sheet}
            returnUrl={`${window.location.origin}/app/invoice/${encodeURIComponent(invoiceId)}?payment=complete&back=${encodeURIComponent(back)}`}
            confirm={() => api.businessMoney.confirmInvoice(invoiceId)}
            onPaid={() => {
              refreshMoney(queryClient, invoiceId);
              onPaid?.();
              void readCard().catch(() => queryClient.invalidateQueries({ queryKey: quoteCardKey(card.id) }));
              toast.success('Quote accepted.');
              onClose();
            }}
            onCancel={onClose}
            onBusy={setCharging}
            onOver={() => { setOver(true); void readCard().catch(() => {}); onPaid?.(); }}
          />
        ) : !problem && <div className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Loading the payment form" />}
      </div>
    </BottomSheet>
  );
}
