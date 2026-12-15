'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { businessMoney, mailCoupons } from '@pantopus/api';
import QuoteLines from '@/components/money/QuoteLines';
import TipPicker, { type TipChoice } from '@/components/money/TipPicker';
import PayWithStripe from '@/components/money/PayWithStripe';
import PaidScreen from '@/components/money/PaidScreen';
import { apiError } from '@/components/money/money';
import { Notice, PayShell, SignInToPay } from '../PayShell';

type Preview = businessMoney.PayLinkPreview;

/**
 * A single-use pay-link (pantopus.com/pay/<token>). Signed out: the business and what it asks for, then sign in. Signed
 * in: the server's lines and tip choices (none chosen; Pay waits for one), Stripe's form, and the green paid screen.
 * Only one payer holds the checkout at a time; the server says when someone else is paying.
 */
export default function PayLinkClient({ token }: { token: string }) {
  const searchParams = useSearchParams();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [choice, setChoice] = useState<TipChoice>(null);
  const [quote, setQuote] = useState<businessMoney.Quote | null>(null);
  const [sheet, setSheet] = useState<businessMoney.PaymentSheet | null>(null);
  const [paid, setPaid] = useState<businessMoney.PaidScreen | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState('');
  const resumed = useRef(false);
  // A mail coupon brought from a Local Offer (Wave E): the server takes it off the sale in its own lines.
  const [couponId, setCouponId] = useState<string | null>(() => searchParams.get('coupon'));
  const offerId = searchParams.get('offer');
  const couponQuery = couponId ? `?coupon=${encodeURIComponent(couponId)}${offerId ? `&offer=${encodeURIComponent(offerId)}` : ''}` : '';

  // Signed in as the server sees it (a stale browser flag never hides the sign-in button).
  const signedIn = Boolean(preview) && !preview?.sign_in_required;

  const load = async () => {
    try {
      const view = await businessMoney.getPayLink(token);
      setPreview(view);
      setQuote(view.pay || null);
      if (view.paid_screen) setPaid(view.paid_screen);
      // Price it again with the coupon; a coupon that can't be used here is said so, and the full price stays.
      if (couponId && view.pay && view.status === 'open' && view.checkout?.state === 'available') {
        try {
          setQuote((await businessMoney.quotePayLink(token, 0, couponId)).pay);
        } catch (error) {
          setMessage(apiError(error).message);
          setCouponId(null);
        }
      }
    } catch (error) {
      setLoadError(apiError(error).message);
    }
  };

  useEffect(() => {
    void load();
    // "Don't send me payment requests" from the email.
    if (searchParams.get('stop_emails') === '1') {
      businessMoney.stopPayLinkEmails(token).then((r) => setStopped(r.text)).catch(() => setStopped(''));
    }
    // Back from the bank's 3-D Secure page: the same confirm step finishes it.
    if (searchParams.get('paid') === '1' && !resumed.current) {
      resumed.current = true;
      businessMoney.confirmPayLink(token).then((r) => setPaid(r.paid_screen)).catch((e) => {
        setMessage(apiError(e).message);
        // The bank's check didn't go through: that checkout lets the coupon go, so it can be used on the next try.
        if (apiError(e).code === 'PAYMENT_NOT_COMPLETE' && couponId && offerId) void mailCoupons.releaseOffer(offerId).catch(() => {});
      })
        .finally(() => window.history.replaceState(window.history.state, '', `/pay/${token}`));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  if (loadError) return <PayShell business={null}><Notice tone="error">{loadError}</Notice></PayShell>;
  if (!preview) return <PayShell business={null}><p className="text-sm text-app-text-secondary">Loading…</p></PayShell>;

  const total = quote && choice
    ? (choice.key === 'none' ? quote.no_tip?.total_text : choice.key === 'custom' ? (choice.tipCents >= 0 ? quote.total_text : null)
      : quote.tip_choices?.find((c) => c.key === choice.key)?.total_text)
    : quote?.total_text;
  const totalCents = quote && choice
    ? (choice.key === 'none' ? quote.no_tip?.total_cents : choice.key === 'custom' ? (choice.tipCents >= 0 ? quote.total_cents : null)
      : quote.tip_choices?.find((c) => c.key === choice.key)?.total_cents)
    : quote?.total_cents;
  const needsChoice = Boolean(quote?.tips_on) && (!choice || (choice.key === 'custom' && choice.tipCents < 0));

  const startPay = async () => {
    if (!quote || needsChoice || totalCents == null) return;
    setBusy(true);
    setMessage('');
    try {
      setSheet(await businessMoney.payPayLink(token, choice?.tipCents && choice.tipCents > 0 ? choice.tipCents : 0, totalCents, couponId));
    } catch (error) {
      const problem = apiError(error);
      if (problem.code === 'QUOTE_CHANGED' && problem.quote) setQuote(problem.quote as businessMoney.Quote);
      setMessage(problem.message);
      if (['already_paid', 'void', 'unavailable'].includes(String(problem.code))) void load();
    } finally {
      setBusy(false);
    }
  };

  const lines = preview.line_items.map((item, i) => ({ key: `item-${i}`, label: `${item.description}${item.quantity > 1 ? ` × ${item.quantity}` : ''}`,
    cents: item.amount_cents * item.quantity, text: item.amount_text }));

  return (
    <PayShell business={preview.business}>
      {stopped && <div className="mb-4"><Notice>{stopped}</Notice></div>}
      {paid ? <PaidScreen paid={paid} /> : (
        <section className="space-y-5 rounded-2xl border border-app-border bg-app-surface p-5">
          <QuoteLines lines={lines} />
          {preview.memo && <p className="text-sm text-app-text-secondary">{preview.memo}</p>}
          {preview.due_date && preview.status === 'open' && (
            <p className="text-sm text-app-text-secondary">Due {new Date(preview.due_date).toLocaleDateString(undefined, { timeZone: 'UTC' })}</p>
          )}
          {preview.status === 'paid' && <Notice>This has already been paid.</Notice>}
          {preview.status === 'void' && <Notice tone="warn">The business cancelled this payment request.</Notice>}
          {preview.status === 'unavailable' && <Notice tone="warn">This payment link isn&apos;t available.</Notice>}
          {preview.status === 'open' && !signedIn && (
            <>
              <QuoteLines lines={[{ key: 'subtotal', label: 'Subtotal', cents: preview.subtotal_cents, text: preview.subtotal_text },
                ...(preview.tax_text ? [{ key: 'tax', label: 'Sales tax', cents: preview.tax_cents, text: preview.tax_text }] : [])]} />
              {preview.tips_on && <p className="text-sm text-app-text-secondary">You can add a tip when you pay; all of it goes to {preview.business.name}.</p>}
              <SignInToPay returnPath={`/pay/${token}${couponQuery}`} totalText={preview.total_text} />
            </>
          )}
          {preview.status === 'open' && signedIn && preview.checkout?.state === 'own_business' && <Notice tone="warn">{preview.checkout.text}</Notice>}
          {preview.status === 'open' && signedIn && preview.checkout?.state === 'held_by_someone_else' && (
            <div className="space-y-3">
              <Notice tone="warn">{preview.checkout.text}</Notice>
              <button type="button" onClick={() => void load()} className="h-11 w-full rounded-xl border border-app-border font-semibold text-app-text hover:bg-app-hover">Try again</button>
            </div>
          )}
          {preview.status === 'open' && signedIn && preview.checkout?.state === 'available' && quote && !sheet && (
            <div className="space-y-4">
              <TipPicker quote={quote} choice={choice} onChoose={(c) => { setChoice(c); setMessage(''); }}
                onCustom={async (cents) => {
                  try {
                    const { pay } = await businessMoney.quotePayLink(token, cents, couponId);
                    setQuote(pay);
                    setChoice({ key: 'custom', tipCents: cents });
                  } catch (error) { setMessage(apiError(error).message); }
                }} />
              {quote.coupon && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" data-testid="coupon-attached">
                  <strong>{quote.coupon.label}</strong> coupon applied · −{quote.coupon.discount_text.replace(/^[−-]/, '')}
                </p>
              )}
              <QuoteLines lines={quote.lines.filter((l) => l.key !== 'total')} />
              {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
              <button type="button" disabled={busy || needsChoice} onClick={() => void startPay()}
                className="h-12 w-full rounded-xl bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                {busy ? 'Starting…' : needsChoice ? 'Choose a tip to continue' : `Pay ${total}`}
              </button>
            </div>
          )}
          {sheet && (
            <PayWithStripe sheet={sheet} returnUrl={`${window.location.origin}/pay/${token}${couponQuery ? `${couponQuery}&` : '?'}paid=1`}
              confirm={() => businessMoney.confirmPayLink(token)} onPaid={(r) => { setPaid(r.paid_screen); setSheet(null); }}
              onCancel={() => {
                setSheet(null);
                // Backing out lets the coupon go, so it can be used in store or on another try.
                if (couponId && offerId) void mailCoupons.releaseOffer(offerId).catch(() => {});
              }} />
          )}
          {message && sheet && <p role="alert" className="text-sm text-red-600">{message}</p>}
        </section>
      )}
    </PayShell>
  );
}
