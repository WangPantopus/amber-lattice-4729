'use client';

import { Suspense, useState, useEffect, useRef } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, AlertCircle, CheckCircle, RotateCcw, XCircle } from 'lucide-react';
import { PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import StripeProvider from '@/components/payments/StripeProvider';
import TipPicker, { type TipChoice } from '@/components/money/TipPicker';
import QuoteLines from '@/components/money/QuoteLines';
import { apiError, isPartly, refundedOf, refundState } from '@/components/money/money';
import RefundNote, { REFUND_CAME_BACK } from '@/components/money/RefundNote';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { confirmStore } from '@/components/ui/confirm-store';
import { moneyCardKey } from '@/components/chat/MoneyRequestCard';
import { refreshMoney } from '@/components/money/useToPay';
import { safeRedirectPath } from '@/lib/auth-utils';
import HowWasIt from '@/components/reviews/HowWasIt';
import CouponField from '@/components/money/CouponField';
import PdfButton from '@/components/money/PdfButton';
import Link from 'next/link';

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

const STATUS_BADGE: Record<string, { bg: string; color: string; label: string }> = {
  sent:    { bg: 'bg-blue-100',   color: 'text-blue-700',   label: 'Payment Requested' },
  viewed:  { bg: 'bg-indigo-100', color: 'text-indigo-700', label: 'Viewed' },
  paid:    { bg: 'bg-green-100',  color: 'text-green-700',  label: 'Paid' },
  void:    { bg: 'bg-red-100',    color: 'text-red-700',    label: 'Voided' },
  overdue: { bg: 'bg-amber-100',  color: 'text-amber-700',  label: 'Overdue' },
  refunded: { bg: 'bg-app-surface-sunken', color: 'text-app-text-secondary', label: 'Refunded' },
  partly_refunded: { bg: 'bg-blue-100', color: 'text-blue-700', label: 'Partly refunded' },
};

function InvoiceContent() {
  const router = useRouter();
  const { id: invoiceId } = useParams<{ id: string }>();

  const [invoice, setInvoice] = useState<any>(null);
  // The server's quote: its lines (subtotal, tax, tip), and its tip choices when the business takes tips.
  const [quote, setQuote] = useState<api.businessMoney.Quote | null>(null);
  const [tip, setTip] = useState<TipChoice>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  // A person's request is paid by an adult: the server asks once (403 ADULT_CONFIRM_NEEDED), and its words are shown
  // over Pay with "I'm 18 or older", which confirms and pays (as the chat's Pay dialog does).
  const [adultAsk, setAdultAsk] = useState<string | null>(null);
  // Set once POST /pay has created the Stripe payment: the card is entered and confirmed with
  // Stripe below, and only then does /confirm mark the invoice paid (as the apps' PaymentSheet does).
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const searchParams = useSearchParams();
  const finishingReturn = useRef(false);
  // A mail coupon taken off this bill, and the offer it is from (which lets it go when they back out of the card form).
  const [coupon, setCoupon] = useState<{ redemptionId: string; deliveryId: string } | null>(null);
  // A payment changes "To pay" and the card in the conversation: both are read again.
  const queryClient = useQueryClient();

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  // Back from a bank's 3D Secure page: Stripe returns here, and the same confirm step finishes it.
  useEffect(() => {
    if (!invoiceId || finishingReturn.current || searchParams.get('payment') !== 'complete') return;
    finishingReturn.current = true;
    // The bank can return while payment is still pending. Its URL cannot identify a current coupon hold.
    api.businesses.confirmInvoicePayment(invoiceId)
      .then((res) => {
        setInvoice((prev: typeof invoice) => ({ ...prev, ...res.invoice }));
        // The paid quote: what was paid, the tip included.
        api.businessMoney.getInvoiceToPay(invoiceId).then((r) => setQuote(r.pay)).catch(() => {});
        refreshMoney(queryClient, invoiceId);
        toast.success('Payment received');
      })
      .catch((e: unknown) => {
        toast.error(e instanceof Error && e.message ? e.message : "This payment hasn't gone through yet.");
      })
      // Paid from a conversation (a quote's deposit): back to it. Only our own pages, whatever the link says.
      .finally(() => router.replace(safeRedirectPath(searchParams.get('back'), `/app/invoice/${invoiceId}`)));
  }, [invoiceId, searchParams, router, queryClient]);

  useEffect(() => {
    if (!invoiceId) return;
    setLoading(true);
    setError(null);
    api.businessMoney.getInvoiceToPay(invoiceId)
      .then((result) => { setInvoice(result.invoice); setQuote(result.pay); })
      .catch((e: any) => setError(e?.message || 'Failed to load invoice'))
      .finally(() => setLoading(false));
  }, [invoiceId]);

  // What the payer pays for the tip they chose, from the server's quote (never added up here). Once it is paid the quote
  // has no choices left, only what was paid.
  const chosen = !quote ? null : !quote.tips_on || !quote.tip_choices ? { cents: quote.total_cents, text: quote.total_text }
    : tip?.key === 'none' && quote.no_tip ? { cents: quote.no_tip.total_cents, text: quote.no_tip.total_text }
    : tip?.key === 'custom' && tip.tipCents >= 0 ? { cents: quote.total_cents, text: quote.total_text }
    : quote.tip_choices?.find((c) => c.key === tip?.key) ? { cents: quote.tip_choices!.find((c) => c.key === tip?.key)!.total_cents,
      text: quote.tip_choices!.find((c) => c.key === tip?.key)!.total_text } : null;

  const handlePay = async (afterAdultConfirm = false) => {
    if (!invoice || !quote || !chosen) return;
    setPaying(true);
    setAdultAsk(null);
    try {
      if (afterAdultConfirm) await api.money.confirmAdult();
      const result = await api.businessMoney.payInvoice(invoice.id, tip && tip.tipCents > 0 ? tip.tipCents : 0, chosen.cents, coupon?.redemptionId);
      if (!result.client_secret) throw new Error('Payment could not be started. Please try again.');
      setClientSecret(result.client_secret);
    } catch (e: unknown) {
      const problem = apiError(e);
      if (problem.code === 'ADULT_CONFIRM_NEEDED') { setAdultAsk(problem.message); return; }
      if (problem.code === 'QUOTE_CHANGED' && problem.quote) setQuote(problem.quote as api.businessMoney.Quote);
      toast.error(problem.message || 'Payment failed. Please try again.');
      // A refused Pay (say, the invoice turned out to be paid already, or its coupon was used elsewhere) re-reads the
      // invoice, at its own price: a coupon is picked again.
      setCoupon(null);
      api.businessMoney.getInvoiceToPay(invoice.id).then((result) => { setInvoice(result.invoice); setQuote(result.pay); }).catch(() => {});
    } finally {
      setPaying(false);
    }
  };

  // The live card (money loop): a person's request is titled and closed in its own words, and its payer may decline it.
  const cardQuery = useQuery({
    queryKey: moneyCardKey(invoiceId || ''),
    queryFn: async () => (await api.money.getCard(invoiceId)).card,
    enabled: Boolean(invoiceId),
    staleTime: 30_000,
    retry: false,
  });
  const card = cardQuery.data || null;
  const isRequest = card ? card.kind !== 'invoice' : invoice?.kind === 'request';
  const pageTitle = isRequest ? 'Request' : 'Invoice';
  const [declining, setDeclining] = useState(false);
  const decline = async () => {
    if (!card) return;
    const ok = await confirmStore.open({ title: 'Decline this request?', description: `${card.from?.name || 'They'} will see that you declined.`,
      confirmLabel: 'Decline', variant: 'destructive' });
    if (!ok) return;
    setDeclining(true);
    try {
      const result = await api.money.declineRequest(invoiceId);
      queryClient.setQueryData(moneyCardKey(invoiceId), result.card);
      refreshMoney(queryClient, invoiceId);
      const fresh = await api.businessMoney.getInvoiceToPay(invoiceId);
      setInvoice(fresh.invoice); setQuote(fresh.pay);
      toast.success('Request declined');
    } catch (e) {
      toast.error(apiError(e).message);
    } finally {
      setDeclining(false);
    }
  };

  const canPay = invoice && ['sent', 'viewed', 'overdue'].includes(invoice.status) && (!card || card.state === 'to_pay');
  // "No fee is added. You pay $160.00." in the server's words (money loop, step 2); with a tip picked from its choices,
  // the same words name that choice's total, also the server's.
  const tipPicked = Boolean(quote?.tips_on && tip && tip.key !== 'none' && tip.tipCents > 0 && chosen);
  const noFeeText = !quote?.no_fee_text ? null
    : tipPicked && tip?.key !== 'custom' ? `No fee is added. You pay ${chosen!.text} with your tip.` : quote.no_fee_text;
  // A business's paper: the receipt once it is paid, the invoice before. A person's request has none.
  const fromBusiness = card?.kind === 'invoice' && card.viewer_role === 'payer' && card.from?.is_business ? card.from : null;
  // Refunded in full, an invoice is void and keeps when it was paid: it still has its receipt.
  const refund = invoice ? refundState(invoice) : null;
  const refunded = refund === 'refunded';
  const paidUp = invoice?.status === 'paid' || refunded;
  // Opens the chat with the business, its first message already started (the paid screen at the counter does the same).
  // The card and the bill are read separately, and either can be first.
  const problemHref = fromBusiness && invoice ? `/app/chat/conversation/${encodeURIComponent(fromBusiness.id)}?start=${encodeURIComponent(
    `About ${paidUp ? 'my payment of' : 'your invoice for'} ${formatCents(invoice.total_cents)}${invoice.line_items?.[0]?.description ? ` (${invoice.line_items[0].description})` : ''}: `)}` : null;
  const sc = invoice ? (STATUS_BADGE[refund || invoice.status] || STATUS_BADGE.sent) : STATUS_BADGE.sent;

  if (loading) return <div className="flex items-center justify-center min-h-[50vh]"><div className="animate-spin h-8 w-8 border-2 border-emerald-600 border-t-transparent rounded-full" /></div>;

  if (!invoice) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-6">
        <div className="flex items-center gap-3 mb-6">
          <button aria-label="Back" onClick={() => router.back()} className="p-1.5 hover:bg-app-hover rounded-lg transition"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
          <h1 className="text-xl font-bold text-app-text">Invoice</h1>
        </div>
        <div className="text-center py-16">
          <AlertCircle className="w-12 h-12 mx-auto text-app-text-muted mb-3" />
          <p className="text-sm text-app-text-secondary">{error || 'Invoice not found'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <div className="flex items-center gap-3 mb-6">
        <button aria-label="Back" onClick={() => router.back()} className="p-1.5 hover:bg-app-hover rounded-lg transition"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text">{pageTitle}</h1>
      </div>

      {/* Invoice header */}
      <div className="bg-app-surface border border-app-border rounded-xl p-5 mb-4">
        <p className="text-xs text-app-text-muted mb-1">From</p>
        <p className="text-base font-semibold text-app-text">{card?.from?.name || invoice.from?.name || invoice.business?.name || invoice.business?.username || (isRequest ? 'Someone' : 'Business')}</p>

        <div className="flex items-center justify-between gap-3 mt-4">
          <div className="shrink-0">
            <p className="text-xs text-app-text-muted">{canPay ? 'Amount Due' : 'Invoice Amount'}</p>
            <p className="text-3xl font-extrabold text-app-text">{formatCents(invoice.total_cents)}</p>
          </div>
          <span className={`text-xs font-semibold px-3 py-1 rounded-full ${invoice.refund_note ? 'bg-app-surface-sunken text-app-text-secondary' : `${sc.bg} ${sc.color}`}`}>{(invoice.refund_note && invoice.label) || sc.label}{refund && isPartly(invoice.refunded_cents, invoice.total_cents) ? ` · ${refundedOf(invoice.refunded_cents, invoice.total_cents)}` : ''}</span>
        </div>

        {canPay && invoice.due_date && (
          // A due date is a calendar day stored as midnight UTC: shown in local time it was the day before in the US.
          <p className="text-sm text-app-text-secondary mt-2">Due: {new Date(invoice.due_date).toLocaleDateString(undefined, { timeZone: 'UTC' })}</p>
        )}
      </div>

      {/* Line items */}
      <div className="bg-app-surface border border-app-border rounded-xl p-5 mb-4">
        <h2 className="text-sm font-semibold text-app-text-strong mb-3">Details</h2>
        <div className="divide-y divide-app-border-subtle">
          {(invoice.line_items || []).map((li: any, i: number) => (
            <div key={i} className="flex items-center justify-between py-2.5">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-app-text">{li.description}</p>
                {li.quantity > 1 && (
                  <p className="text-xs text-app-text-muted">{formatCents(li.amount_cents)} &times; {li.quantity}</p>
                )}
              </div>
              <span className="text-sm font-semibold text-app-text ml-3">{formatCents(li.amount_cents * (li.quantity || 1))}</span>
            </div>
          ))}
        </div>
        {quote && (quote.tax_cents > 0 || quote.tip_cents > 0 || quote.coupon)
          ? <QuoteLines lines={quote.lines} className="pt-2 mt-2 border-t border-app-border" />
          : (
            <div className="pt-3 mt-2 border-t border-app-border">
              {/* No quote where this page takes no payment (a Crew Day visit, a plan): the tax that was charged still shows, as on the PDF. */}
              {invoice.tax_cents > 0 && <div className="flex items-center justify-between pb-2">
                <span className="text-sm text-app-text-secondary">Sales tax</span>
                <span className="text-sm text-app-text">{formatCents(invoice.tax_cents)}</span>
              </div>}
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-app-text">Total</span>
                <span className="text-sm font-bold text-app-text">{formatCents(invoice.total_cents)}</span>
              </div>
            </div>
          )}
      </div>

      {/* A coupon of theirs: what it takes off is the server's, in the lines above. */}
      {canPay && !clientSecret && fromBusiness && !coupon && (
        <div className="mb-4">
          <CouponField businessId={fromBusiness.id} disabled={paying}
            onUse={async (taken) => {
              const { pay } = await api.businessMoney.quoteInvoice(invoice.id, 0, taken.redemptionId);
              setQuote(pay); setCoupon(taken); setTip(null);
            }} />
        </div>
      )}
      {canPay && !clientSecret && coupon && quote?.coupon && (
        <p className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" data-testid="coupon-attached">
          <span><strong>{quote.coupon.label}</strong> coupon applied · −{quote.coupon.discount_text.replace(/^[−-]/, '')}</span>
          <button type="button" disabled={paying} className="flex-shrink-0 text-xs font-semibold underline disabled:opacity-50"
            onClick={async () => {
              try {
                const { pay } = await api.businessMoney.quoteInvoice(invoice.id, 0);
                setQuote(pay); setCoupon(null); setTip(null);
              } catch (e) { toast.error(apiError(e).message); }
            }}>Remove</button>
        </p>
      )}

      {/* A tip, when the business takes them: the server's choices, none picked until the payer taps one. */}
      {canPay && !clientSecret && quote?.tips_on && (
        <div className="bg-app-surface border border-app-border rounded-xl p-5 mb-4">
          <TipPicker quote={quote} choice={tip} onChoose={setTip} disabled={paying}
            onCustom={async (cents) => {
              try {
                const { pay } = await api.businessMoney.quoteInvoice(invoice.id, cents, coupon?.redemptionId);
                setQuote(pay);
                setTip({ key: 'custom', tipCents: cents });
              } catch (e) { toast.error(apiError(e).message); }
            }} />
        </div>
      )}

      {/* Memo */}
      {invoice.memo && (
        <div className="bg-app-surface border border-app-border rounded-xl p-5 mb-4">
          <p className="text-xs text-app-text-muted mb-1">Note</p>
          <p className="text-sm text-app-text-secondary">{invoice.memo}</p>
        </div>
      )}

      {/* Pay button, then the card form */}
      {canPay && !clientSecret && noFeeText && (
        <p className="mb-2 text-center text-sm text-app-text-secondary" data-testid="invoice-no-fee">{noFeeText}</p>
      )}
      {canPay && !clientSecret && adultAsk && (
        <div role="alert" className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" data-testid="invoice-adult-confirm">
          <p>{adultAsk}</p>
          <button type="button" onClick={() => void handlePay(true)} disabled={paying} className="mt-2 font-semibold underline">
            I&apos;m 18 or older
          </button>
        </div>
      )}
      {canPay && !clientSecret && (
        <button onClick={() => void handlePay()} disabled={paying || !chosen}
          className="w-full py-4 bg-emerald-600 text-white rounded-xl font-bold text-lg hover:bg-emerald-700 disabled:opacity-50 transition mb-4">
          {paying ? 'Processing...' : chosen ? `Pay ${chosen.text}` : 'Choose a tip to continue'}
        </button>
      )}
      {canPay && !clientSecret && card?.actions.decline && (
        <button onClick={() => void decline()} disabled={declining || paying} data-testid="invoice-decline"
          className="w-full py-3 mb-4 rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50 transition">
          {declining ? 'Declining…' : 'Decline request'}
        </button>
      )}
      {canPay && clientSecret && (
        <div className="bg-app-surface border border-app-border rounded-xl p-5 mb-4">
          <StripeProvider clientSecret={clientSecret}>
            <InvoicePaymentForm
              invoiceId={invoice.id}
              amountLabel={chosen?.text || formatCents(invoice.total_cents)}
              onPaid={(paid) => {
                // The confirm answer is the bare invoice row; keep the business shown in "From".
                setInvoice((prev: typeof invoice) => ({ ...prev, ...paid }));
                api.businessMoney.getInvoiceToPay(invoice.id).then((r) => setQuote(r.pay)).catch(() => {});
                setClientSecret(null);
                refreshMoney(queryClient, invoice.id);
                toast.success(`Payment of ${formatCents(paid.total_cents)} received`);
              }}
              onCancel={() => {
                setClientSecret(null);
                // Backing out lets the coupon go, so it can be used in store or on another try.
                if (coupon) void api.mailCoupons.releaseOffer(coupon.deliveryId).catch(() => {});
              }}
            />
          </StripeProvider>
        </div>
      )}

      {/* Paid banner */}
      {invoice.status === 'paid' && !refunded && !invoice.refund_note && (
        <div className="flex items-center gap-3 bg-green-50 border border-green-200 rounded-xl p-4 mb-4">
          <CheckCircle className="w-6 h-6 text-green-600 flex-shrink-0" />
          <div>
            <p className="text-sm font-semibold text-green-800">{refund ? 'Partly refunded' : 'Paid'}</p>
            {refund && <p className="text-xs text-green-600" data-testid="invoice-partly-refunded">{formatCents(invoice.refunded_cents)} of {formatCents(invoice.total_cents)} was refunded</p>}
            {invoice.paid_at && <p className="text-xs text-green-600">Paid on {new Date(invoice.paid_at).toLocaleDateString()}</p>}
          </div>
        </div>
      )}

      {card?.kind === 'invoice' && card.state === 'paid' && card.viewer_role === 'payer' && card.from?.is_business && (
        // A quote's final bill is reviewed as the quote, once it is done. Its deposit isn't: the job is still to come.
        <HowWasIt businessId={card.from.id} invoiceId={invoiceId} quoteId={invoice.quote_part === 'balance' ? invoice.quote_id || undefined : undefined} className="bg-app-surface border border-app-border rounded-xl p-4 mb-4" />
      )}

      {fromBusiness && (invoice.status !== 'void' || refunded) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-app-border bg-app-surface p-4">
          <PdfButton path={`/api/invoices/${invoiceId}/receipt.pdf`} name={`${fromBusiness.name || 'Business'} ${paidUp ? 'receipt' : 'invoice'}.pdf`}>
            {paidUp ? 'Download receipt (PDF)' : 'Download invoice (PDF)'}
          </PdfButton>
          {problemHref && <Link href={problemHref} className="text-sm text-app-text-secondary underline" data-testid="invoice-problem">Problem? Message {fromBusiness.name || 'the business'}</Link>}
        </div>
      )}

      {(refunded || invoice.refund_note) && (
        <div className="flex items-center gap-3 bg-app-surface border border-app-border rounded-xl p-4 mb-4" data-testid="invoice-refunded">
          <RotateCcw className="w-6 h-6 text-app-text-secondary flex-shrink-0" />
          <div>
            {/* Once a bank sent it back, only what reached them is called refunded. */}
            <p className="text-sm font-semibold text-app-text">{!invoice.refund_note ? `${formatCents(invoice.total_cents)} was refunded in full`
              : invoice.refunded_cents > 0 ? `${formatCents(invoice.refunded_cents)} of ${formatCents(invoice.total_cents)} was refunded` : invoice.label || REFUND_CAME_BACK}</p>
            <RefundNote note={invoice.refund_note} className="text-sm" plain />
            {invoice.paid_at && <p className="text-xs text-app-text-secondary">Paid on {new Date(invoice.paid_at).toLocaleDateString()}</p>}
          </div>
        </div>
      )}

      {/* Voided banner */}
      {invoice.status === 'void' && !refunded && (
        <div className="flex items-center gap-3 bg-red-50 border border-red-200 rounded-xl p-4 mb-4">
          <XCircle className="w-6 h-6 text-red-600 flex-shrink-0" />
          <p className="text-sm font-semibold text-red-800">
            {!isRequest ? 'This invoice has been voided' : card?.state === 'declined' ? 'You declined this request.' : 'This request was cancelled.'}
          </p>
        </div>
      )}
    </div>
  );
}

/** Nobody has said what became of the payment: it may have gone through, so this never says the card wasn't charged. */
const PAYMENT_UNCONFIRMED = "We couldn't confirm this payment yet. Reload this page to check the invoice before paying again.";

function InvoicePaymentForm({ invoiceId, amountLabel, onPaid, onCancel }: {
  invoiceId: string;
  amountLabel: string;
  onPaid: (invoice: Awaited<ReturnType<typeof api.businesses.confirmInvoicePayment>>['invoice']) => void;
  onCancel: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [processing, setProcessing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Set once Stripe accepts the card. A retry then repeats only the confirm step: confirming the
  // same payment again would fail, and starting over would put a second hold on the card.
  const [accepted, setAccepted] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (processing) return;
    if (!stripe || !elements) {
      setMessage('Payment is still loading. Please wait a moment.');
      return;
    }
    setProcessing(true);
    setMessage(null);
    try {
      if (!accepted) {
        const { error } = await stripe.confirmPayment({
          elements,
          confirmParams: { return_url: `${window.location.origin}/app/invoice/${encodeURIComponent(invoiceId)}?payment=complete` },
          redirect: 'if_required',
        });
        if (error) {
          setMessage(error.message || PAYMENT_UNCONFIRMED);
          return;
        }
        setAccepted(true);
      }
      const res = await api.businesses.confirmInvoicePayment(invoiceId);
      onPaid(res.invoice);
    } catch (err: unknown) {
      setMessage(err instanceof Error && err.message ? err.message : PAYMENT_UNCONFIRMED);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <form onSubmit={submit}>
      {accepted ? <p className="text-sm text-app-text">Your card was accepted.</p> : <PaymentElement />}
      {message && <p role="alert" className="text-sm text-red-600 mt-3">{message}</p>}
      <div className="flex gap-3 mt-4">
        {!accepted && (
          <button type="button" onClick={onCancel} disabled={processing}
            className="flex-1 py-3 border border-app-border rounded-xl font-semibold text-app-text hover:bg-app-hover disabled:opacity-50 transition">
            Cancel
          </button>
        )}
        <button type="submit" disabled={processing || !stripe}
          className="flex-[2] py-3 bg-emerald-600 text-white rounded-xl font-bold hover:bg-emerald-700 disabled:opacity-50 transition">
          {processing ? 'Processing…' : accepted ? 'Try again' : `Pay ${amountLabel}`}
        </button>
      </div>
    </form>
  );
}

export default function InvoicePage() { return <Suspense><InvoiceContent /></Suspense>; }
