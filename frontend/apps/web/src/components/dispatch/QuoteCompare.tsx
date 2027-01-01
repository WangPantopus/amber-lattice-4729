'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import * as api from '@pantopus/api';
import type { businessQuotes, dispatch } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { apiError, formatCents, requestId } from '@/components/money/money';
import { useQuoteDialogs } from '@/components/quotes/QuoteContext';
import { setQuoteCard } from '@/components/quotes/useBusinessQuote';
import { dispatchErrorText, dispatchKeys, putDispatch, putRefusalDispatch, useDispatch, windowText } from '@/lib/dispatch';
import { BusinessFace } from './ScopeSummary';
import { HoldSheet } from './help/HoldParts';

type Quote = dispatch.DispatchQuote;

/** The rows every column has, in one order, so the quotes line up. */
function rowsOf(quote: Quote): { label: string; value: string | null }[] {
  return [
    { label: 'Price', value: quote.total_text || null },
    { label: 'Deposit', value: quote.deposit_text || (quote.deposit_cents === 0 ? 'None' : null) },
    { label: 'When', value: windowText(quote.proposed_window) },
    { label: 'Includes', value: quote.scope_notes || null },
  ];
}

/** Wave C's deposit sheet for a quote: its own card if the dispatch carried it, else read. */
async function openDeposit(queryClient: ReturnType<typeof useQueryClient>, dialogs: ReturnType<typeof useQuoteDialogs>,
  card: businessQuotes.BusinessQuoteCard | null | undefined, quoteId: string | null | undefined,
  pay: { invoice_id: string; amount_cents: number; amount_text: string }) {
  // The card the dispatch carried is enough to open the sheet (the sheet reads it again itself); read only without one.
  const fresh = card || (quoteId ? (await api.businessQuotes.getQuote(quoteId)).card : null);
  if (!fresh) throw new Error('The deposit could not be opened. Please try again.');
  setQuoteCard(queryClient, fresh);
  dialogs.open({ kind: 'pay', card: fresh, invoiceId: pay.invoice_id, amountCents: pay.amount_cents, amountText: pay.amount_text });
}

/**
 * The quotes that arrived, side by side (spec §4 2A step 6): up to three columns that line up row by row, swiped
 * through on a phone. Only what arrived is here: a business that didn't answer is never shown, counted or hinted
 * (D2-INV-3). Approved and waiting for its deposit, the one chosen asks for it here.
 */
export default function QuoteCompare({ value }: { value: dispatch.DispatchDTO }) {
  const queryClient = useQueryClient();
  const dialogs = useQuoteDialogs();
  const [approving, setApproving] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [pendingHold, setPendingHold] = useState<api.dispatch.PaymentSheet | null>(null);
  const pending = value.pending_approval?.invite_id ? value.pending_approval : null;
  const quotes = (value.quotes ?? []).filter((q) => q?.invite_id && (q.state ?? 'quoted') === 'quoted');

  if (pending) {
    const chosen = (value.quotes ?? []).find((q) => q.invite_id === pending.invite_id) ?? null;
    const name = chosen?.business?.name || value.fulfiller?.name || 'the business';
    const rawPay = pending.pay ?? null;
    const sheetPay = api.dispatch.isPaymentSheet(rawPay) ? rawPay : null;
    const pay = rawPay && !sheetPay && 'invoice_id' in rawPay ? rawPay : null;
    // Approved, not booked yet: pay the deposit, or (no payment to hand) send the same approval again to finish.
    const finish = async () => {
      setOpening(true);
      try {
        if (sheetPay) {
          setPendingHold(sheetPay);
        } else if (pay) {
          await openDeposit(queryClient, dialogs, chosen?.quote_card, chosen?.quote_id || value.linked_quote_id, pay);
        } else if (chosen?.terms_digest) {
          const answer = await api.dispatch.approve(value.id, { invite_id: pending.invite_id, terms_digest: chosen.terms_digest, client_request_id: requestId() });
          putDispatch(queryClient, answer.dispatch);
          if (api.dispatch.isPaymentSheet(answer.pay)) setPendingHold(answer.pay);
          else if (answer.pay && 'invoice_id' in answer.pay && answer.pay.invoice_id) await openDeposit(queryClient, dialogs, chosen.quote_card, chosen.quote_id || answer.dispatch?.linked_quote_id, answer.pay);
        }
      } catch (error) {
        putRefusalDispatch(queryClient, error);
        const e = apiError(error);
        toast.error(dispatchErrorText(e.code, e.message));
      } finally {
        setOpening(false);
      }
    };
    // A card hold still to make (a Crew Day home, 2B): the "Hold … on your card" banner above asks for it, so only the
    // card form opened from the approval is drawn here.
    if (!pay && value.actions?.pay) {
      return pendingHold ? <HoldSheet dispatchId={value.id} sheet={pendingHold} onClose={() => setPendingHold(null)} /> : null;
    }
    return (
      <section data-testid="dispatch.deposit" className="rounded-2xl border border-primary-300 bg-primary-50 p-5 dark:border-primary-700 dark:bg-primary-900/20">
        <h2 className="text-[15px] font-bold text-app-text">{pay ? `Pay the ${pay.amount_text} deposit to book ${name}` : sheetPay ? `Hold ${sheetPay.amount_text || formatCents(sheetPay.amount_cents)} to book ${name}` : `Finish booking ${name}`}</h2>
        <p className="mt-1 text-[13px] leading-[18px] text-app-text-secondary">Your address and note unlock for them once it goes through.</p>
        {pendingHold ? <HoldSheet dispatchId={value.id} sheet={pendingHold} onClose={() => setPendingHold(null)} /> : null}
        {pay || sheetPay || chosen?.terms_digest ? (
          <button type="button" data-testid="dispatch.deposit.pay" disabled={opening} onClick={() => void finish()}
            className="mt-3 min-h-[44px] w-full rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60 sm:w-auto">
            {opening ? 'Opening…' : pay ? `Pay ${pay.amount_text}` : sheetPay ? 'Continue' : 'Finish booking'}
          </button>
        ) : null}
      </section>
    );
  }
  if (quotes.length === 0) return null;
  const canApprove = value.actions?.approve === true;
  return (
    <section data-testid="dispatch.compare" aria-labelledby="dispatch-compare">
      <h2 id="dispatch-compare" className="mb-2 text-xs font-bold uppercase tracking-wider text-app-text-muted">
        {quotes.length === 1 ? 'Your quote' : 'Compare quotes'}
      </h2>
      <ul className={`-mx-4 grid snap-x snap-mandatory auto-cols-[85%] grid-flow-col gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 ${quotes.length > 1 ? 'sm:auto-cols-fr' : 'sm:auto-cols-[minmax(0,28rem)]'}`}>
        {quotes.slice(0, 3).map((quote) => (
          <li key={quote.invite_id} data-testid={`dispatch.quote.${quote.invite_id}`} className="flex snap-start flex-col rounded-2xl border border-app bg-surface p-4 dark:bg-surface-dark">
            {quote.business ? <BusinessFace business={quote.business} rating={quote.rating} reviewCount={quote.review_count} licensed={quote.license_verified} /> : null}
            <dl className="mt-3 flex-1 space-y-2 text-[13px]">
              {rowsOf(quote).map((row) => (
                <div key={row.label}>
                  <dt className="text-app-text-secondary">{row.label}</dt>
                  <dd className={`whitespace-pre-wrap break-words text-app-text ${row.label === 'Price' ? 'text-lg font-bold tabular-nums' : ''}`}>{row.value || '—'}</dd>
                </div>
              ))}
            </dl>
            {canApprove && quote.terms_digest ? (
              <button type="button" data-testid={`dispatch.quote.choose.${quote.invite_id}`} onClick={() => setApproving(quote.invite_id)}
                className="mt-4 min-h-[44px] w-full rounded-xl bg-primary-600 px-3 text-[15px] font-semibold text-white hover:bg-primary-700">
                Choose this quote
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {approving ? <ApproveSheet value={value} inviteId={approving} onClose={() => setApproving(null)} onHold={(sheet) => { setPendingHold(sheet); setApproving(null); }} /> : null}
    </section>
  );
}

const ACCESS: { key: dispatch.DispatchAccessKind; label: string; hint: string }[] = [
  { key: 'person_present', label: 'I’ll be there', hint: 'Someone lets them in.' },
  { key: 'exterior_only', label: 'Outside only', hint: 'No need to come inside.' },
  { key: 'gate_code', label: 'Gate or door code', hint: 'Put the code in the note.' },
  { key: 'smart_lock_token', label: 'Smart lock code', hint: 'Put the code in the note.' },
];

/** The access choice and note, shared by approving and by changing the note later. */
export function AccessFields({ kind, note, onKind, onNote, name }: {
  kind: dispatch.DispatchAccessKind;
  note: string;
  onKind: (kind: dispatch.DispatchAccessKind) => void;
  onNote: (note: string) => void;
  name: string;
}) {
  return (
    <>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-app-text">How do they get in?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {ACCESS.map((choice) => (
            <label key={choice.key} className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 ${kind === choice.key ? 'border-primary-500 bg-primary-50/60 dark:bg-primary-900/20' : 'border-app-border'}`}>
              <input type="radio" name="dispatch-access" value={choice.key} checked={kind === choice.key} onChange={() => onKind(choice.key)} className="mt-1" />
              <span>
                <span className="block text-sm font-semibold text-app-text">{choice.label}</span>
                <span className="block text-xs text-app-text-secondary">{choice.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="dispatch-access-note" className="mb-1 block text-sm font-semibold text-app-text">Note for them (optional)</label>
        <textarea id="dispatch-access-note" data-testid="dispatch.access.note" value={note} maxLength={500} rows={2} onChange={(event) => onNote(event.target.value)}
          placeholder="Gate code, where to park, the side door"
          className="w-full resize-none rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5 text-base text-app-text placeholder:text-app-text-muted focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30 md:text-sm" />
        <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-[18px] text-app-text-secondary">
          <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {`Only ${name} sees your address and this note, from a day before the job until a day after. Both lock again when it’s done.`}
        </p>
      </div>
    </>
  );
}

/**
 * Approving one quote (spec §5.1 approve, D2-INV-5): the exact terms it binds to, how they get in, and the deposit by
 * card where the quote asks one (Wave C's own deposit sheet). The address and note unlock for that business only
 * while the job is on (D2-INV-2).
 */
function ApproveSheet({ value, inviteId, onClose, onHold }: {
  value: dispatch.DispatchDTO; inviteId: string; onClose: () => void;
  /** A card hold to make for this approval: the page keeps its card form open after this sheet is gone. */
  onHold: (sheet: api.dispatch.PaymentSheet) => void;
}) {
  const queryClient = useQueryClient();
  const dialogs = useQuoteDialogs();
  // Always the newest copy: a changed quote shows its new terms here.
  const live = useDispatch(value.id).data?.dispatch ?? value;
  const quote = (live.quotes ?? []).find((q) => q.invite_id === inviteId) ?? null;
  const [kind, setKind] = useState<dispatch.DispatchAccessKind>('person_present');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // One id for one set of terms: a retry after no answer is the same approval.
  const attempt = useRef<{ key: string; id: string } | null>(null);

  if (!quote) {
    // Withdrawn, expired or changed while open: say so, and closing clears the choice so nothing reopens by itself.
    return (
      <BottomSheet open onClose={onClose} title="This quote isn’t available any more">
        <div className="space-y-4" data-testid="dispatch.approve.gone">
          {problem ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem}</p> : null}
          <p className="text-sm text-app-text">The business took it back or changed it. Any new quote shows up on this page.</p>
          <button type="button" onClick={onClose} className="min-h-[44px] w-full rounded-xl border border-app-border px-4 text-[15px] font-semibold text-app-text hover:bg-app-hover">Close</button>
        </div>
      </BottomSheet>
    );
  }
  const name = quote.business?.name || 'This business';
  const lines = rowsOf(quote).filter((row) => row.value);

  const approve = async () => {
    if (busy || !quote.terms_digest) return;
    const key = JSON.stringify([quote.terms_digest, kind, note.trim()]);
    if (!attempt.current || attempt.current.key !== key) attempt.current = { key, id: requestId() };
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.dispatch.approve(value.id, {
        invite_id: quote.invite_id,
        terms_digest: quote.terms_digest,
        access_kind: kind,
        ...(note.trim() ? { access_instructions: note.trim() } : {}),
        client_request_id: attempt.current.id,
      });
      if (api.dispatch.isPaymentSheet(answer.pay)) {
        // A Crew Day home: the card hold for its own price (2B.7), not a Wave C deposit. Handed up before the dispatch is
        // put: once it reads approved this sheet is no longer drawn, and the card form must outlive it.
        onHold(answer.pay);
        putDispatch(queryClient, answer.dispatch);
        return;
      }
      putDispatch(queryClient, answer.dispatch);
      onClose();
      if (answer.pay && 'invoice_id' in answer.pay && answer.pay.invoice_id) {
        await openDeposit(queryClient, dialogs, quote.quote_card, quote.quote_id || answer.dispatch?.linked_quote_id, answer.pay)
          .catch((error) => toast.error(apiError(error).message));
      } else {
        toast.success(`You chose ${name}.`);
      }
    } catch (error) {
      putRefusalDispatch(queryClient, error);
      const e = apiError(error);
      if (e.code === 'TERMS_CHANGED') void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id) });
      setProblem(dispatchErrorText(e.code, e.message));
      setBusy(false);
    }
  };

  const others = (live.quotes ?? []).filter((q) => q.invite_id !== inviteId && (q.state ?? 'quoted') === 'quoted').length;
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title={`Go with ${name}?`} subhead="You agree to exactly these terms.">
      <div className="space-y-4" data-testid="dispatch.approve">
        <dl data-testid="dispatch.approve.terms" className="grid grid-cols-[minmax(0,6rem)_1fr] gap-x-3 gap-y-1.5 rounded-xl bg-app-surface-sunken px-3.5 py-3 text-sm">
          {lines.map((line) => (
            <div key={line.label} className="contents">
              <dt className="text-app-text-secondary">{line.label}</dt>
              <dd className="whitespace-pre-wrap break-words text-app-text">{line.value}</dd>
            </div>
          ))}
        </dl>
        <AccessFields kind={kind} note={note} onKind={setKind} onNote={setNote} name={name} />
        {others > 0 ? <p className="text-xs text-app-text-secondary">The other businesses are told, kindly, that you went with another quote.</p> : null}
        {live.route_mode === 'crew_day' && !problem ? <p className="text-xs text-app-text-secondary">If this group day still takes reservations, you can place a hold on your card for the quoted price. Your card is charged when you confirm the work. If you don’t answer or report a problem within a day after it’s marked done, it counts as confirmed.</p> : null}
        {problem ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem}</p> : null}
        <button type="button" data-testid="dispatch.approve.send" disabled={busy || !quote.terms_digest} onClick={() => void approve()}
          className="min-h-[44px] w-full rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
          {busy ? 'Approving…' : quote.deposit_cents && quote.deposit_text ? `Approve and pay ${quote.deposit_text} deposit` : 'Approve'}
        </button>
      </div>
    </BottomSheet>
  );
}
