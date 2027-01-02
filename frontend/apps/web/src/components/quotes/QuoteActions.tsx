'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarPlus } from 'lucide-react';
import * as api from '@pantopus/api';
import type { businessQuotes } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import SupportLinkedText from '@/components/scheduling/SupportLinkedText';
import CancelJobButton from './CancelJobButton';
import { useQuoteDialogs } from './QuoteContext';
import { businessQuoteDetail, quoteProblem, setQuoteCard } from './useBusinessQuote';

type Busy = 'accept' | 'withdraw' | 'done' | null;



const QUIET = 'flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';

/** True when the quote offers this viewer anything to press. */
export function hasQuoteActions(card: businessQuotes.BusinessQuoteCard): boolean {
  const a = card.actions;
  return a.accept || a.decline || a.revise || a.withdraw || a.bill || a.done || a.add_to_calendar || Boolean(a.book_visit || a.cancel_job);
}

/**
 * A quote's buttons, in the chat and in its full view: at most one filled button, the rest quiet, and only what the
 * server says this viewer may do now.
 */
export default function QuoteActions({ card, termsShown = false }: {
  card: businessQuotes.BusinessQuoteCard;
  /** The quote's note is on screen beside these buttons. The card in the chat doesn't have it. */
  termsShown?: boolean;
}) {
  const queryClient = useQueryClient();
  const dialogs = useQuoteDialogs();
  const [busy, setBusy] = useState<Busy>(null);
  const { actions } = card;

  const run = async (kind: Exclude<Busy, null>, call: () => Promise<void>, again?: () => void) => {
    setBusy(kind);
    try {
      await call();
    } catch (error) {
      const problem = quoteProblem(queryClient, error);
      // A refund that hasn't gone through yet: Try again sends the same request, which never refunds twice. The others
      // say where support is: "Contact Pantopus support" opens it.
      toast.error(problem.supportUrl ? <SupportLinkedText text={problem.message} url={problem.supportUrl} /> : problem.message,
        again && problem.code === 'refund_pending' ? 12_000 : undefined,
        again && problem.code === 'refund_pending' ? { label: 'Try again', onClick: again, testId: 'quote-refund-retry' } : undefined);
    } finally {
      setBusy(null);
    }
  };

  const accept = async () => {
    // A note can hold what the price leaves out: the first visit only, what's excluded, how to cancel. It is read before
    // agreeing or paying. One that can't be read opens the quote too, which says so and offers to try again.
    if (!termsShown) {
      setBusy('accept');
      const detail = await queryClient.fetchQuery(businessQuoteDetail(queryClient, card.id)).catch(() => null);
      setBusy(null);
      if (!detail || detail.note) {
        dialogs.open({ kind: 'detail', quoteId: card.id });
        return;
      }
    }
    // With a deposit the payment is the confirmation; without one, ask once.
    if (!actions.pay_deposit && !(await confirmStore.open({
      title: `Accept this quote for ${card.total_text}?`,
      description: `${card.business.name} will know you want to go ahead. You don't pay anything now.`,
      confirmLabel: 'Accept', cancelLabel: 'Not yet',
    }))) return;
    await run('accept', async () => {
      const result = await api.businessQuotes.acceptQuote(card.id, card.total_cents);
      setQuoteCard(queryClient, result.card);
      if (result.pay) {
        dialogs.open({ kind: 'pay', card: result.card, invoiceId: result.pay.invoice_id, amountCents: result.pay.amount_cents, amountText: result.pay.amount_text });
      } else toast.success('Quote accepted.');
    });
  };

  const withdraw = async () => {
    // On an accepted quote, the same button calls the job off, giving any deposit back in full first (`cancel_text`).
    const accepted = card.state === 'accepted';
    if (!(await confirmStore.open(accepted
      ? { title: 'Cancel the job?', description: card.cancel_text || `${card.customer.name} will be told.`, confirmLabel: 'Cancel the job', cancelLabel: 'Keep it', variant: 'destructive' }
      : { title: 'Withdraw this quote?', description: `${card.customer.name} won't be able to accept it.`, confirmLabel: 'Withdraw', cancelLabel: 'Keep it', variant: 'destructive' }))) return;
    const send = async (): Promise<void> => run('withdraw', async () => {
      setQuoteCard(queryClient, (await api.businessQuotes.withdrawQuote(card.business.id, card.id, card.state)).card);
      toast.success(accepted ? 'Job cancelled.' : 'Quote withdrawn.');
    }, () => void send());
    await send();
  };


  const done = () => run('done', async () => {
    setQuoteCard(queryClient, (await api.businessQuotes.markQuoteDone(card.business.id, card.id)).card);
  });

  const addToCalendar = async () => {
    if (!card.start_at) return;
    const { downloadIcs } = await import('@/components/hub/around-you/calendar');
    const end = card.duration_min ? new Date(Date.parse(card.start_at) + card.duration_min * 60_000).toISOString() : null;
    const other = card.viewer_role === 'customer' ? card.business.name : card.customer.name;
    downloadIcs({ title: `${card.title}: ${other}`, starts_at: card.start_at, ends_at: end, all_day: false, timezone: card.time_zone }, `quote-${card.id}`);
  };

  // The filled button: what this viewer most likely wants next.
  const main = actions.accept
    ? { label: card.accept_text || 'Accept', busyLabel: 'One moment…', busy: 'accept' as const, testId: 'quote-accept', onClick: accept, tone: 'bg-emerald-600 hover:bg-emerald-700' }
    : actions.bill
      ? { label: 'Send the final bill', busyLabel: '', busy: null, testId: 'quote-bill', onClick: () => dialogs.open({ kind: 'bill', card }), tone: 'bg-violet-600 hover:bg-violet-700' }
      : actions.done
        ? { label: 'Mark as done', busyLabel: 'Saving…', busy: 'done' as const, testId: 'quote-done', onClick: done, tone: 'bg-violet-600 hover:bg-violet-700' }
        : null;

  return (
    <div className="space-y-2">
      {main && (
        <button type="button" onClick={() => void main.onClick()} disabled={busy !== null} data-testid={main.testId}
          className={`flex min-h-10 w-full items-center justify-center rounded-lg px-3 py-2 text-center text-sm font-semibold leading-tight text-white disabled:opacity-50 ${main.tone}`}>
          {main.busy && busy === main.busy ? main.busyLabel : main.label}
        </button>
      )}
      {(actions.decline || actions.revise || actions.withdraw || actions.add_to_calendar || actions.book_visit || actions.cancel_job) && (
        <div className="flex flex-wrap gap-2">
          {actions.book_visit && (
            <button type="button" onClick={() => dialogs.open({ kind: 'visit', card })} disabled={busy !== null} data-testid="quote-book-visit" className={`${QUIET} whitespace-nowrap`}>
              <CalendarClock className="h-4 w-4" aria-hidden /> Book a visit
            </button>
          )}
          {actions.cancel_job && (
            <CancelJobButton quoteId={card.id} label={card.cancel_job_text} cancelText={card.cancel_text} otherSide={card.business.name}
              disabled={busy !== null} onCard={(next) => setQuoteCard(queryClient, next)} className={`${QUIET} whitespace-nowrap`} />
          )}
          {actions.decline && (
            <button type="button" onClick={() => dialogs.open({ kind: 'decline', card })} disabled={busy !== null} data-testid="quote-decline" className={QUIET}>Decline</button>
          )}
          {actions.revise && (
            <button type="button" onClick={() => dialogs.open({ kind: 'change', card })} disabled={busy !== null} data-testid="quote-change" className={`${QUIET} whitespace-nowrap`}>Change quote</button>
          )}
          {actions.withdraw && (
            <button type="button" onClick={() => void withdraw()} disabled={busy !== null} data-testid="quote-withdraw" className={QUIET}>
              {busy === 'withdraw' ? 'One moment…' : card.withdraw_text || 'Withdraw'}
            </button>
          )}
          {actions.add_to_calendar && (
            <button type="button" onClick={() => void addToCalendar()} data-testid="quote-calendar" className={`${QUIET} whitespace-nowrap`}>
              <CalendarPlus className="h-4 w-4" aria-hidden /> Add to calendar
            </button>
          )}
        </div>
      )}
    </div>
  );
}
