'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { businessMoney, mailCoupons } from '@pantopus/api';
import QuoteLines from '@/components/money/QuoteLines';
import TipPicker, { type TipChoice } from '@/components/money/TipPicker';
import PayWithStripe from '@/components/money/PayWithStripe';
import PaidScreen from '@/components/money/PaidScreen';
import { apiError, formatCents, parseDollars, requestId } from '@/components/money/money';
import { Notice, PayShell, SignInToPay } from '../../PayShell';

/**
 * The counter QR (pantopus.com/pay/b/<username>): a signed-in customer types what they owe (and a note like "Table 4"),
 * sees the server's lines and tip choices, pays, and shows the green paid screen to the staff. Every customer's payment
 * is their own, so several can pay at once.
 */
export default function CounterClient({ username }: { username: string }) {
  const searchParams = useSearchParams();
  const [page, setPage] = useState<businessMoney.CounterPage | null>(null);
  const [loadError, setLoadError] = useState('');
  const [amountText, setAmountText] = useState('');
  const [memo, setMemo] = useState('');
  const [quote, setQuote] = useState<businessMoney.Quote | null>(null);
  const [choice, setChoice] = useState<TipChoice>(null);
  const [sheet, setSheet] = useState<businessMoney.PaymentSheet | null>(null);
  const [paid, setPaid] = useState<businessMoney.PaidScreen | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ key: string; amount: number; memo: string; coupon: string | null } | null>(null);
  const resumed = useRef(false);
  // A mail coupon brought from a Local Offer ("Order with 25% off", Wave E): the server takes it off the sale in
  // its own lines. `offer` is the offer it came from, so backing out of the card form lets the coupon go.
  const [couponId, setCouponId] = useState<string | null>(() => searchParams.get('coupon'));
  const offerId = searchParams.get('offer');
  const couponQuery = couponId ? `?coupon=${encodeURIComponent(couponId)}${offerId ? `&offer=${encodeURIComponent(offerId)}` : ''}` : '';

  useEffect(() => {
    businessMoney.getCounterPage(username).then(setPage).catch((e) => setLoadError(apiError(e).message));
    const invoiceId = searchParams.get('invoice');
    if (invoiceId && !resumed.current) {
      resumed.current = true;
      businessMoney.confirmInvoice(invoiceId).then((r) => r.paid_screen && setPaid(r.paid_screen)).catch((e) => {
        setMessage(apiError(e).message);
        // The bank's check didn't go through: that checkout lets the coupon go, so it can be used on the next try.
        if (apiError(e).code === 'PAYMENT_NOT_COMPLETE' && couponId && offerId) void mailCoupons.releaseOffer(offerId).catch(() => {});
      })
        .finally(() => window.history.replaceState(window.history.state, '', `/pay/b/${username}`));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username]);

  const signedIn = Boolean(page) && !page?.sign_in_required;

  if (loadError) return <PayShell business={null}><Notice tone="error">{loadError}</Notice></PayShell>;
  if (!page) return <PayShell business={null}><p className="text-sm text-app-text-secondary">Loading…</p></PayShell>;

  const amount = parseDollars(amountText);
  const amountOk = amount !== null && amount >= page.min_cents && amount <= page.max_cents;
  const tipCents = choice && choice.tipCents > 0 ? choice.tipCents : 0;
  const totalCents = quote ? (choice?.key === 'none' || !quote.tips_on ? (quote.no_tip?.total_cents ?? quote.total_cents)
    : choice?.key === 'custom' ? quote.total_cents : quote.tip_choices?.find((c) => c.key === choice?.key)?.total_cents) : null;
  const totalText = quote ? (choice?.key === 'none' || !quote.tips_on ? (quote.no_tip?.total_text ?? quote.total_text)
    : choice?.key === 'custom' ? quote.total_text : quote.tip_choices?.find((c) => c.key === choice?.key)?.total_text) : null;
  const needsChoice = Boolean(quote?.tips_on) && (!choice || (choice.key === 'custom' && choice.tipCents < 0));

  const priceIt = async () => {
    if (!amountOk || amount === null) return;
    setBusy(true);
    setMessage('');
    try {
      const { pay } = await businessMoney.quoteCounter(page.business.id, amount, 0, couponId);
      setQuote(pay);
      setChoice(pay.tips_on ? null : { key: 'none', tipCents: 0 });
    } catch (error) { setMessage(apiError(error).message); } finally { setBusy(false); }
  };

  const pay = async () => {
    if (!quote || needsChoice || amount === null || totalCents == null) return;
    // One key per amount and note: a retry of the same payment answers the same invoice.
    if (!attempt.current || attempt.current.amount !== amount || attempt.current.memo !== memo || attempt.current.coupon !== couponId) {
      attempt.current = { key: requestId(), amount, memo, coupon: couponId };
    }
    setBusy(true);
    setMessage('');
    try {
      setSheet(await businessMoney.startCounterPay(page.business.id, { amount_cents: amount, tip_cents: tipCents, memo: memo || null,
        expected_total_cents: totalCents, client_request_id: attempt.current.key, ...(couponId ? { offer_redemption_id: couponId } : {}) }));
    } catch (error) {
      const problem = apiError(error);
      if (problem.code === 'QUOTE_CHANGED' && problem.quote) setQuote(problem.quote as businessMoney.Quote);
      setMessage(problem.message);
    } finally { setBusy(false); }
  };

  return (
    <PayShell business={page.business}>
      {paid ? <PaidScreen paid={paid} /> : (
        <section className="space-y-5 rounded-2xl border border-app-border bg-app-surface p-5">
          <h2 className="text-base font-semibold text-app-text">Pay {page.business.name}</h2>
          {!page.open && <Notice tone="warn">This business isn&apos;t taking payments here right now.</Notice>}
          {page.open && !signedIn && <SignInToPay returnPath={`/pay/b/${username}${couponQuery}`} totalText={page.business.name} />}
          {page.open && signedIn && page.checkout?.state === 'own_business' && <Notice tone="warn">{page.checkout.text}</Notice>}
          {page.open && signedIn && !page.checkout && !sheet && (
            <div className="space-y-4">
              {couponId && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" data-testid="coupon-attached">
                  <span>{quote?.coupon ? <><strong>{quote.coupon.label}</strong> coupon applied · −{quote.coupon.discount_text.replace(/^[−-]/, '')}</> : 'Your mail coupon comes off when you continue.'}</span>
                  <button type="button" disabled={busy} onClick={() => { setCouponId(null); setQuote(null); setChoice(null); setMessage(''); }}
                    className="flex-shrink-0 text-xs font-semibold underline disabled:opacity-50">Remove</button>
                </div>
              )}
              <div>
                <label htmlFor="counter-amount" className="mb-1 block text-sm font-medium text-app-text">Amount</label>
                <input id="counter-amount" inputMode="decimal" placeholder="$0.00" value={amountText} disabled={busy}
                  onChange={(e) => { setAmountText(e.target.value); setQuote(null); setChoice(null); }}
                  className="h-14 w-full rounded-xl border border-app-border bg-app px-4 text-2xl font-semibold tabular-nums text-app-text" />
                {amountText && !amountOk && <p className="mt-1 text-xs text-red-600">Enter {formatCents(page.min_cents)} to {formatCents(page.max_cents)}.</p>}
              </div>
              <div>
                <label htmlFor="counter-memo" className="mb-1 block text-sm font-medium text-app-text">What&apos;s it for? <span className="font-normal text-app-text-secondary">(optional)</span></label>
                <input id="counter-memo" maxLength={60} placeholder="Table 4, a haircut…" value={memo} disabled={busy}
                  onChange={(e) => { setMemo(e.target.value); setQuote(null); setChoice(null); }}
                  className="h-11 w-full rounded-xl border border-app-border bg-app px-3 text-sm text-app-text" />
              </div>
              {!quote && (
                <button type="button" disabled={!amountOk || busy} onClick={() => void priceIt()}
                  className="h-12 w-full rounded-xl bg-emerald-600 font-bold text-white hover:bg-emerald-700 disabled:opacity-50">Continue</button>
              )}
              {quote && (
                <>
                  <TipPicker quote={quote} choice={choice} onChoose={(c) => { setChoice(c); setMessage(''); }}
                    onCustom={async (cents) => {
                      try {
                        const { pay: q } = await businessMoney.quoteCounter(page.business.id, amount as number, cents, couponId);
                        setQuote(q);
                        setChoice({ key: 'custom', tipCents: cents });
                      } catch (error) { setMessage(apiError(error).message); }
                    }} />
                  <QuoteLines lines={quote.lines.filter((l) => l.key !== 'total')} />
                  <button type="button" disabled={busy || needsChoice} onClick={() => void pay()}
                    className="h-12 w-full rounded-xl bg-emerald-600 font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                    {busy ? 'Starting…' : needsChoice ? 'Choose a tip to continue' : `Pay ${totalText}`}
                  </button>
                </>
              )}
              {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
            </div>
          )}
          {sheet && sheet.invoice_id && (
            <PayWithStripe sheet={sheet} returnUrl={`${window.location.origin}/pay/b/${username}${couponQuery ? `${couponQuery}&` : '?'}invoice=${sheet.invoice_id}`}
              confirm={() => businessMoney.confirmInvoice(sheet.invoice_id as string)}
              onPaid={(r) => { if (r.paid_screen) setPaid(r.paid_screen); setSheet(null); }}
              onCancel={() => {
                setSheet(null);
                // Backing out lets the coupon go, so it can be used in store or on another try.
                if (couponId && offerId) void mailCoupons.releaseOffer(offerId).catch(() => {});
              }} />
          )}
        </section>
      )}
    </PayShell>
  );
}
