'use client';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link2, Plus, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { InvoiceLineItem, InvoiceRecipient } from '@pantopus/api';
import { usernameHandle } from '@pantopus/utils';
import { toast } from '@/components/ui/toast-store';
import { useDialogFocusTrap } from '@/lib/useDialogFocusTrap';
import QRCode from '@/components/ui/QRCode';
import { apiError, parseDollars } from '@/components/money/money';
import LineItemRows, { emptyLine, type LineDraft } from '@/components/money/LineItemRows';
import { copyWithWord } from './copyWithWord';
import PayoutsFirst from './PayoutsFirst';
import RecipientPicker, { RecipientAvatar } from './RecipientPicker';
import VerifiedFirst from './VerifiedFirst';

/** What the form opens with. */
export interface InvoiceStart {
  /** Someone the business knows, or a payment link anyone signed in can pay. */
  mode: 'named' | 'link';
  recipient?: InvoiceRecipient | null;
  label?: string;
  email?: string;
  lines?: LineDraft[];
  /** The booking this form's link is the bill of. */
  bookingId?: string | null;
  /** That booking is a walk-in's: the code is shown at the shop, and nothing offers to send it. */
  atShop?: boolean;
}

interface FormProps {
  businessId: string;
  /** Wave A: the business's money switches (payment links, tips and tax, payouts), when the Money hub is on. */
  hub: api.businessMoney.MoneyHub | null;
  onClose: () => void;
  /** An invoice went out, or a link was made: a list on the page reads itself again. */
  onMade: () => void;
  /** Opens the business's payouts (the owner's Set up payouts), when the form finds them not set up. */
  onSetUpPayouts?: () => void;
}

/**
 * The New Invoice and payment link form, over whichever page asked for it: the invoices list, Money's own buttons, or
 * the business's Home. Nothing while `start` is null.
 *
 * It renders on document.body: AppShell's <main> is its own stacking context, so from inside it the header and the
 * floating + button stayed above the dialog (the + covered Send on phones).
 */
export default function InvoiceForm({ start, ...rest }: FormProps & { start: InvoiceStart | null }) {
  // A retry of the same draft (a lost reply, a second tap, the form closed and filled in again) keeps its request id, so
  // the server answers with the invoice it already sent instead of sending another.
  const pending = useRef<{ draft: string; id: string } | null>(null);
  // Another opening (a booking read while an empty form was already open) starts its own form.
  const opened = useRef({ start, times: 0 });
  if (opened.current.start !== start) opened.current = { start, times: opened.current.times + 1 };
  return start ? createPortal(<Form key={opened.current.times} {...rest} start={start} pending={pending} />, document.body) : null;
}

function Form({ businessId, hub, start, pending, onClose, onMade, onSetUpPayouts }: FormProps & {
  start: InvoiceStart;
  pending: MutableRefObject<{ draft: string; id: string } | null>;
}) {
  const [creating, setCreating] = useState(false);
  // While it goes out nothing closes it: a link made after that would be emailed with nobody told.
  const leave = () => { if (!creating) onClose(); };
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(leave);
  // The recipient is picked from people the crew already knows; their id is what's sent.
  const [recipient, setRecipient] = useState<InvoiceRecipient | null>(start.recipient ?? null);
  const [recipientQuery, setRecipientQuery] = useState('');
  const [memo, setMemo] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [lineItems, setLineItems] = useState<LineDraft[]>(() => start.lines ?? [emptyLine()]);
  // Wave A: who it is for (someone you know, or a payment link anyone signed in can pay), tips and a tax line.
  const [mode, setMode] = useState<'named' | 'link'>(start.bookingId ? 'link' : start.mode);
  const [tipsOn, setTipsOn] = useState(false);
  const [taxText, setTaxText] = useState('');
  const [label, setLabel] = useState(start.label ?? '');
  const [email, setEmail] = useState(start.email ?? '');
  const [madeLink, setMadeLink] = useState<{ url: string; emailText: string | null } | null>(null);
  const tipsAvailable = Boolean(hub?.switches.invoice_tips);
  const linksAvailable = Boolean(hub?.switches.pay_links);
  // Before anything is filled in (money loop, step 2): a business whose Stripe sign-up isn't finished can't take a
  // payment, so the form says "Set up payouts first" and the way there instead of fields the server would refuse.
  const payoutsMissing = Boolean(hub && !hub.payouts_ready);
  // A payment link goes out only from a verified business with a published page; an invoice doesn't wait for that.
  const unverified = mode === 'link' && hub?.verified_published === false;
  // What the customer pays, what Pantopus keeps and why, the card fee, what the business gets and when: the server's
  // quote for the draft, asked again as it changes (never added up here).
  const [preview, setPreview] = useState<{ key: string; quote?: api.money.SendQuote; error?: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const draftKey = JSON.stringify([mode, mode === 'named' ? recipient?.id || null : null, lineItems, taxText]);
  const { bookingId } = start;
  const current = preview?.key === draftKey ? preview : null;
  const sendQuote = current?.quote;
  useEffect(() => {
    setPreview(null);
    if (!hub || payoutsMissing || unverified) return;
    const [kind, recipientId, items, tax] = JSON.parse(draftKey) as [string, string | null, { description: string; amount: string; quantity: string }[], string];
    const lines: InvoiceLineItem[] = [];
    for (const item of items) {
      const cents = parseDollars(item.amount.trim());
      const quantity = Number(item.quantity.trim() || '1');
      if (!cents || cents <= 0 || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) continue;
      lines.push({ description: item.description.trim() || 'Item', amount_cents: cents, quantity });
    }
    const taxCents = tax.trim() ? parseDollars(tax) : 0;
    if (lines.length === 0 || taxCents === null || (bookingId && lines.length !== items.length)) return;
    let live = true;
    const timer = setTimeout(() => {
      api.businessMoney.quoteSend(businessId, {
        recipient_user_id: recipientId, line_items: lines, ...(taxCents ? { tax_cents: taxCents } : {}),
        ...(kind === 'link' ? { pay_link: true } : {}), ...(bookingId ? { booking_id: bookingId } : {}),
      }).then(({ quote }) => {
        if (!live) return;
        if (bookingId && quote?.booking_id !== bookingId) {
          setPreview({ key: draftKey, error: 'The booking balance could not be confirmed.' });
          return;
        }
        setPreview({ key: draftKey, quote });
      }).catch((error: unknown) => {
        if (live && bookingId) setPreview({ key: draftKey, error: apiError(error).message || 'Could not check the booking balance.' });
      });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [hub, payoutsMissing, unverified, businessId, draftKey, bookingId, retry]);

  const needsBalance = Boolean(bookingId && (!sendQuote?.payouts_ready || !linksAvailable));
  const handleCreate = async () => {
    if (needsBalance) return;
    if (mode === 'named' && !recipient) { toast.error('Choose who to invoice'); return; }
    const parsedItems: InvoiceLineItem[] = [];
    for (const [index, item] of lineItems.entries()) {
      if (!item.description.trim() || !item.amount.trim()) {
        toast.error(`Line ${index + 1}: add a description and amount, or remove the line.`);
        return;
      }
      const amount = item.amount.trim();
      // Read as text into whole cents, never through a float.
      const amount_cents = parseDollars(amount) ?? NaN;
      if (!/^(?:\d+|\d*\.\d{1,2})$/.test(amount) || !Number.isSafeInteger(amount_cents) || amount_cents <= 0) {
        toast.error(`Line ${index + 1}: enter a positive amount with no more than two decimal places.`);
        return;
      }
      const quantity = Number(item.quantity.trim());
      if (!/^\d+$/.test(item.quantity.trim()) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
        toast.error(`Line ${index + 1}: quantity must be a whole number from 1 to 10,000.`);
        return;
      }
      parsedItems.push({ description: item.description.trim(), amount_cents, quantity });
    }
    if (parsedItems.length === 0) { toast.error('At least one line item is required'); return; }
    const taxCents = taxText.trim() ? parseDollars(taxText) : 0;
    if (taxCents === null) { toast.error('Enter the sales tax as a dollar amount, or leave it empty.'); return; }

    setCreating(true);
    try {
      const extras = tipsAvailable ? { tips_on: tipsOn, tax_cents: taxCents } : {};
      if (mode === 'link') {
        const payload = { line_items: parsedItems, due_date: dueDate.trim() || null, memo: memo.trim() || null,
          customer_label: label.trim() || null, recipient_email: email.trim() || null, ...extras,
          ...(start.bookingId ? { booking_id: start.bookingId } : {}) };
        const draft = JSON.stringify(payload);
        if (pending.current?.draft !== draft) pending.current = { draft, id: crypto.randomUUID() };
        const made = await api.businessMoney.createPayLink(businessId, { ...payload, client_request_id: pending.current.id });
        pending.current = null;
        setMadeLink({ url: made.invoice.pay_link_url || '',
          // Someone else's, or an earlier tap's: only the address typed here counts.
          emailText: start.bookingId && made.email.repeated ? ['This booking already has a payment link. This is it.', made.email.sent ? `It was emailed to ${made.invoice.recipient_email}.` : made.email.text].filter(Boolean).join(' ')
            : made.email.sent ? `Emailed to ${email.trim()}.` : made.email.text || null });
        onMade();
        return;
      }
      const payload = {
        recipient_user_id: recipient!.id,
        line_items: parsedItems,
        due_date: dueDate.trim() || null,
        memo: memo.trim() || null,
        ...extras,
      };
      const draft = JSON.stringify(payload);
      if (pending.current?.draft !== draft) pending.current = { draft, id: crypto.randomUUID() };
      if (hub) await api.businessMoney.sendInvoice(businessId, { ...payload, client_request_id: pending.current.id });
      else await api.businesses.createBusinessInvoice(businessId, { ...payload, client_request_id: pending.current.id });
      pending.current = null;
      onClose();
      onMade();
      toast.success('Invoice created');
    } catch (e: unknown) {
      toast.error(apiError(e).message || 'Failed to create invoice');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="invoice-form-title" tabIndex={-1} className="w-full max-w-lg mx-4 bg-app-surface rounded-xl shadow-2xl border border-app-border max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-app-border-subtle">
          <h3 id="invoice-form-title" className="text-base font-semibold text-app-text">{start.atShop ? (madeLink ? 'Scan to pay' : 'Payment code') : madeLink ? 'Payment link ready' : mode === 'link' ? 'New payment link' : 'New Invoice'}</h3>
          <button aria-label="Close" onClick={leave} disabled={creating} className="p-1 text-app-text-muted hover:text-app-text-secondary disabled:opacity-40"><X className="w-5 h-5" /></button>
        </div>

        {madeLink ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-4 text-center">
            <div className="flex justify-center"><QRCode value={madeLink.url} size={180} label="Payment link QR code" /></div>
            {!start.atShop && <p className="break-all text-sm text-app-text">{madeLink.url}</p>}
            {!start.atShop && madeLink.emailText && <p className="text-sm text-app-text-secondary">{madeLink.emailText}</p>}
            {!start.atShop && <div className="flex gap-2">
              <button onClick={() => void copyWithWord(madeLink.url, 'Link copied')}
                className="h-10 flex-1 rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700">Copy link</button>
              {typeof navigator !== 'undefined' && 'share' in navigator && (
                <button onClick={() => void navigator.share({ url: madeLink.url }).catch(() => {})}
                  className="h-10 flex-1 rounded-lg border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover">Share</button>
              )}
            </div>}
            <p className="text-xs text-app-text-secondary">One person pays it; they don’t need an account. It closes once paid; cancel it from the list any time before.</p>
            <button onClick={onClose} className="text-sm font-medium text-violet-600 hover:underline">Done</button>
          </div>
        ) : payoutsMissing ? (
          <div className="flex-1 overflow-y-auto p-6 text-center" data-testid="invoice-payouts-first">
            <PayoutsFirst before="you send an invoice or a payment link" onSetUpPayouts={onSetUpPayouts} />
            <button type="button" onClick={onClose} className="mt-3 text-sm font-medium text-violet-600 hover:underline">Not now</button>
          </div>
        ) : (<>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {linksAvailable && !bookingId && (
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Who it is for">
              {([['named', 'Someone you know'], ['link', 'Payment link']] as const).map(([key, text]) => (
                <button key={key} type="button" role="radio" aria-checked={mode === key} onClick={() => setMode(key)}
                  className={`flex h-10 items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold ${mode === key ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-app-border text-app-text'}`}>
                  {key === 'link' && <Link2 className="h-4 w-4" />}{text}
                </button>
              ))}
            </div>
          )}
          {unverified ? (
            <div className="p-3 text-center" data-testid="invoice-verified-first"><VerifiedFirst businessId={businessId} /></div>
          ) : mode === 'link' ? (
            <div className="space-y-3">
              <div>
                <label htmlFor="link-label" className="text-xs text-app-text-secondary mb-1 block">Who it&apos;s for (only your team sees this)</label>
                <input id="link-label" maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Table 4, Mrs. Lee's gutters…"
                  className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text" />
              </div>
              {!start.atShop && <div>
                <label htmlFor="link-email" className="text-xs text-app-text-secondary mb-1 block">Email it to (optional)</label>
                <input id="link-email" type="email" maxLength={320} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com"
                  className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text" />
                <p className="mt-1 text-xs text-app-text-muted">We email it once, with a link to stop payment requests. You can also copy or share the link.</p>
              </div>}
            </div>
          ) : (
          <div>
            <label htmlFor="invoice-recipient-search" className="text-xs text-app-text-secondary mb-1 block">Recipient</label>
            {recipient ? (
              <div className="flex items-center gap-2 px-3 py-2 border border-app-border rounded-lg bg-app-surface">
                <RecipientAvatar person={recipient} />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-app-text truncate">{recipient.name}</p>
                  {usernameHandle(recipient.username) && <p className="text-xs text-app-text-muted truncate">{usernameHandle(recipient.username)}</p>}
                </div>
                <button type="button" onClick={() => setRecipient(null)} aria-label={`Change recipient (${recipient.name})`}
                  className="p-1 text-app-text-muted hover:text-app-text-secondary"><X className="w-4 h-4" /></button>
              </div>
            ) : (
              <RecipientPicker businessId={businessId} inputId="invoice-recipient-search" query={recipientQuery} onQuery={setRecipientQuery} onPick={setRecipient}
                noOne="No one found. You can invoice people you’ve invoiced, booked or worked for, people who messaged your business, and your connections." />
            )}
          </div>
          )}

          {!unverified && (<>
          <div>
            <label className="text-xs text-app-text-secondary mb-1 block">Line Items</label>
            <LineItemRows lines={lineItems} onChange={setLineItems} idPrefix="invoice" />
            <button onClick={() => setLineItems(prev => [...prev, emptyLine()])}
              className="flex items-center gap-1 text-xs text-violet-600 font-medium hover:underline">
              <Plus className="w-3.5 h-3.5" /> Add line item
            </button>
          </div>

          {tipsAvailable && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="invoice-tax" className="text-xs text-app-text-secondary mb-1 block">Sales tax (optional)</label>
                <input id="invoice-tax" inputMode="decimal" value={taxText} onChange={(e) => setTaxText(e.target.value)} placeholder="$0.00"
                  className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text" />
                <p className="mt-1 text-xs text-app-text-muted">You collect it as the seller; Pantopus takes no fee on it.</p>
              </div>
              <label className="flex items-start gap-2 rounded-lg border border-app-border px-3 py-2 text-sm">
                <input type="checkbox" checked={tipsOn} onChange={(e) => setTipsOn(e.target.checked)} className="mt-0.5 h-4 w-4" />
                <span><span className="block font-medium text-app-text">Accept tips</span><span className="text-xs text-app-text-secondary">18%, 20%, 25% or custom. Pantopus takes none of a tip.</span></span>
              </label>
            </div>
          )}

          {bookingId && current?.error && (
            <div role="alert" className="text-sm text-app-text-secondary">
              {current.error}{' '}
              <button type="button" className="font-semibold underline" onClick={() => setRetry((n) => n + 1)}>Try again</button>
            </div>
          )}
          {sendQuote && (
            <div className="rounded-lg border border-app-border bg-app-surface-sunken px-3 py-3" data-testid="invoice-fee-lines" aria-live="polite">
              {sendQuote.lines.map((line) => (
                <div key={line.key} className={`flex items-baseline justify-between gap-3 py-0.5 text-sm ${line.key === 'customer_pays' || line.key === 'you_get' ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>
                  <span>{line.label}</span>
                  <span className="whitespace-nowrap tabular-nums">{line.text}</span>
                </div>
              ))}
              <p className="mt-1.5 text-xs text-app-text-muted">{sendQuote.payout_text}</p>
            </div>
          )}

          <div>
            <label className="text-xs text-app-text-secondary mb-1 block">Due Date (optional)</label>
            <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)}
              className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500" />
          </div>

          <div>
            <label className="text-xs text-app-text-secondary mb-1 block">Memo (optional)</label>
            <textarea value={memo} onChange={e => setMemo(e.target.value)} placeholder="Note to recipient..." rows={3}
              className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500 resize-none" />
          </div>
          </>)}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-app-border-subtle">
          <button onClick={leave} disabled={creating} className="px-4 py-2 text-sm text-app-text-secondary hover:bg-app-hover rounded-lg transition disabled:opacity-40">Cancel</button>
          {!unverified && <button onClick={handleCreate} disabled={creating || needsBalance}
            className="px-5 py-2 text-sm font-semibold bg-violet-600 text-white rounded-lg hover:bg-violet-700 disabled:opacity-50 transition">
            {creating ? (mode === 'link' ? 'Making…' : 'Sending...') : start.atShop ? 'Show the code' : mode === 'link' ? 'Make link' : 'Send Invoice'}
          </button>}
        </div>
        </>)}
      </div>
    </div>
  );
}
