'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { businessMoney, getAuthToken, guestCheckout, mailCoupons } from '@pantopus/api';
import CouponField from '@/components/money/CouponField';
import GuestDetails, { guestEmailOk, type GuestPerson } from '@/components/money/GuestDetails';
import GuestReceiptActions from '@/components/money/GuestReceiptActions';
import QuoteLines from '@/components/money/QuoteLines';
import TipPicker, { type TipChoice } from '@/components/money/TipPicker';
import PayWithStripe from '@/components/money/PayWithStripe';
import PaidScreen from '@/components/money/PaidScreen';
import { apiError, formatCents, parseDollars, requestId } from '@/components/money/money';
import { renewSignIn } from '@/components/scheduling/public/confirm/renewSignIn';
import { authPageHref } from '@/lib/auth-utils';
import { dropPurchase, keepPurchase, keptPurchase } from '@/lib/guestPurchase';
import { Notice, PayShell, SignInToPay } from '../../PayShell';

/** A signed-in payment started here: its request id, what it was for, and its invoice once the server made one. */
interface Attempt { key: string; amount: number; memo: string; coupon: string | null; offer: string | null; invoiceId: string | null }

/**
 * The counter QR (pantopus.com/pay/b/<username>): a customer types what they owe (and a note like "Table 4"), sees the
 * server's lines and tip choices, pays, and shows the green paid screen to the staff. Signed out, it is paid with an email
 * address where the server takes guests, otherwise after signing in. Every customer's payment is their own, so several
 * can pay at once.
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
  const [checking, setChecking] = useState(false);
  const attempt = useRef<Attempt | null>(null);
  const resumed = useRef(false);
  // Paying without an account: who, and what opens their receipt once it is started.
  const scope = `counter:${username.toLowerCase()}`;
  const [person, setPerson] = useState<GuestPerson>({ email: '', name: '' });
  const [receiptToken, setReceiptToken] = useState<string | null>(null);
  const [claimToken, setClaimToken] = useState<string | undefined>();
  const [paidInvoiceId, setPaidInvoiceId] = useState<string | undefined>(() => searchParams.get('invoice') ?? undefined);
  // A mail coupon brought from a Local Offer ("Order with 25% off", Wave E): the server takes it off the sale in
  // its own lines. `offer` is the offer it came from, so backing out of the card form lets the coupon go.
  const [couponId, setCouponId] = useState<string | null>(() => searchParams.get('coupon'));
  const [offerId, setOfferId] = useState<string | null>(() => searchParams.get('offer'));
  const couponQuery = couponId ? `?coupon=${encodeURIComponent(couponId)}${offerId ? `&offer=${encodeURIComponent(offerId)}` : ''}` : '';

  const load = async () => {
    let view = await businessMoney.getCounterPage(username);
    // A sign-in that ran out while the page was away is renewed, so its owner isn't taken for a guest.
    if (view.sign_in_required && getAuthToken() !== null && await renewSignIn().catch(() => false)) view = await businessMoney.getCounterPage(username);
    setPage(view);
  };

  // The guest's payment, as the server knows it; nothing is charged by asking.
  const confirmAsGuest = async (kept: string) => {
    const result = await guestCheckout.confirmCounter(username, kept);
    setClaimToken(result.claim_token);
    setPaid(result.paid_screen);
    return result;
  };

  // A refresh in the middle of paying, or after it, or the bank's page coming back: the payment this tab started.
  const resumeAsGuest = async () => {
    const back = searchParams.get('guest') === '1';
    const kept = keptPurchase(scope);
    if (kept) setPerson({ email: kept.email, name: kept.name });
    if (kept?.receiptToken && !(getAuthToken() !== null && (await renewSignIn().catch(() => false), getAuthToken() !== null))) {
      setReceiptToken(kept.receiptToken);
      try {
        await confirmAsGuest(kept.receiptToken);
      } catch (e) {
        // Not paid: the next amount typed here is a checkout of its own.
        setReceiptToken(null);
        if (back || apiError(e).code !== 'PAYMENT_NOT_COMPLETE') setMessage(apiError(e).message);
      }
    }
    if (back) window.history.replaceState(window.history.state, '', `/pay/b/${username}`);
  };

  // A signed-in payment stays in this tab until it is known to be paid or over, so a reload never starts a second one.
  const mineScope = `counter-mine:${username.toLowerCase()}`;
  const keptAttempt = (): Attempt | null => {
    const kept = keptPurchase(mineScope);
    try {
      return kept && { ...(JSON.parse(kept.what) as Omit<Attempt, 'key'>), key: kept.requestId };
    } catch { return null; }
  };
  const keepAttempt = (mine: Attempt) => {
    attempt.current = mine;
    const { key, ...what } = mine;
    keepPurchase(mineScope, { requestId: key, what: JSON.stringify(what), email: '', name: '' });
  };
  const dropAttempt = () => { attempt.current = null; dropPurchase(mineScope); };
  const confirmAsMe = async (invoiceId: string) => {
    const result = await businessMoney.confirmInvoice(invoiceId);
    dropAttempt();
    if (result.paid_screen) { setPaid(result.paid_screen); setPaidInvoiceId(invoiceId); }
    return result;
  };

  // The same for someone signed in: the server says what became of the payment, and an unpaid one goes on as it was.
  const resumeAsMe = async () => {
    const fromBank = searchParams.get('invoice');
    const kept = keptAttempt();
    const invoiceId = fromBank ?? kept?.invoiceId;
    if (!invoiceId || (!fromBank && getAuthToken() === null)) return;
    setChecking(true);
    try {
      if (!fromBank) await renewSignIn().catch(() => false);
      await confirmAsMe(invoiceId);
    } catch (e) {
      const problem = apiError(e);
      // Cancelled, or not this account's: the next one is a payment of its own.
      const over = [400, 403, 404].includes(problem.status ?? 0);
      if (over) dropAttempt();
      else if (kept) {
        attempt.current = kept;
        setAmountText((kept.amount / 100).toFixed(2));
        setMemo(kept.memo);
        setCouponId(kept.coupon);
        setOfferId(kept.offer);
      }
      if (fromBank || (!over && problem.code !== 'PAYMENT_NOT_COMPLETE')) setMessage(problem.message);
      // The bank's check didn't go through: that checkout lets the coupon go, so it can be used on the next try.
      if (fromBank && problem.code === 'PAYMENT_NOT_COMPLETE' && couponId && offerId) void mailCoupons.releaseOffer(offerId).catch(() => {});
    } finally {
      setChecking(false);
      if (fromBank) window.history.replaceState(window.history.state, '', `/pay/b/${username}`);
    }
  };

  useEffect(() => {
    load().catch((e) => setLoadError(apiError(e).message));
    if (!resumed.current) {
      resumed.current = true;
      if (!searchParams.get('invoice')) void resumeAsGuest();
      void resumeAsMe();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username]);

  const signedIn = Boolean(page) && !page?.sign_in_required;
  const guest = !signedIn && page?.guest_checkout?.available === true;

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
      const { pay } = guest ? await guestCheckout.quoteCounter(username, amount, 0) : await businessMoney.quoteCounter(page.business.id, amount, 0, couponId);
      setQuote(pay);
      setChoice(pay.tips_on ? null : { key: 'none', tipCents: 0 });
    } catch (error) { setMessage(apiError(error).message); } finally { setBusy(false); }
  };

  const payAsGuest = async (cents: number, expected: number) => {
    if (!guestEmailOk(person.email)) return;
    const email = person.email.trim();
    const name = person.name.trim();
    // One checkout per amount, note and email in this tab, kept through a refresh: a retry is the same payment.
    // The email is compared on its own: `what` is copied for a bank's return, which never has it.
    const what = JSON.stringify([cents, memo]);
    const kept = keptPurchase(scope);
    const purchase = kept?.what === what && (!kept.email || kept.email.toLowerCase() === email.toLowerCase()) ? { ...kept, email, name } : { requestId: requestId(), what, email, name };
    keepPurchase(scope, purchase);
    setBusy(true);
    setMessage('');
    try {
      const started = await guestCheckout.payCounter(username, { amount_cents: cents, tip_cents: tipCents, memo: memo || null,
        expected_total_cents: expected, guest_email: email, ...(name ? { guest_name: name } : {}), client_request_id: purchase.requestId });
      if (!started.guest_receipt_token) throw new Error("This payment couldn't be started. Please try again.");
      keepPurchase(scope, { ...purchase, receiptToken: started.guest_receipt_token });
      setReceiptToken(started.guest_receipt_token);
      setSheet(started);
    } catch (error) {
      const problem = apiError(error);
      if (problem.code === 'QUOTE_CHANGED' && problem.quote) setQuote(problem.quote as businessMoney.Quote);
      // This checkout is over (paid, or kept for something else): the next press starts a new one.
      if (problem.code === 'ALREADY_PAID' || problem.code === 'COUNTER_REQUEST_REUSED') {
        if (purchase.receiptToken && problem.code === 'ALREADY_PAID') {
          setReceiptToken(purchase.receiptToken);
          await confirmAsGuest(purchase.receiptToken).catch(() => setMessage(problem.message));
          return;
        }
        dropPurchase(scope);
      }
      // Signed in meanwhile in another tab, or guests stopped: the page is read again as it now is.
      if (problem.code === 'USE_SIGNED_IN_ROUTE' || problem.code === 'GUEST_CHECKOUT_OFF') void load().catch(() => {});
      setMessage(problem.message);
    } finally { setBusy(false); }
  };

  // A paid counter payment stays on screen through a reload; another one starts from here.
  const startOver = () => {
    dropPurchase(scope);
    setPaid(null); setReceiptToken(null); setClaimToken(undefined); setSheet(null);
    setAmountText(''); setMemo(''); setQuote(null); setChoice(null); setMessage('');
  };

  const pay = async () => {
    if (!quote || needsChoice || amount === null || totalCents == null) return;
    if (guest) { await payAsGuest(amount, totalCents); return; }
    // One key per amount and note, kept through a reload: a retry of the same payment answers the same invoice.
    const before = attempt.current;
    const mine: Attempt = before && before.amount === amount && before.memo === memo && before.coupon === couponId ? before
      : { key: requestId(), amount, memo, coupon: couponId, offer: offerId, invoiceId: null };
    keepAttempt(mine);
    setBusy(true);
    setMessage('');
    try {
      const started = await businessMoney.startCounterPay(page.business.id, { amount_cents: amount, tip_cents: tipCents, memo: memo || null,
        expected_total_cents: totalCents, client_request_id: mine.key, ...(couponId ? { offer_redemption_id: couponId } : {}) });
      keepAttempt({ ...mine, invoiceId: started.invoice_id ?? null });
      setSheet(started);
    } catch (error) {
      const problem = apiError(error);
      // It went through before, and only the answer was lost: its paid screen, not another payment.
      if (problem.code === 'ALREADY_PAID' && mine.invoiceId) {
        await confirmAsMe(mine.invoiceId).catch(() => setMessage(problem.message));
        return;
      }
      // That payment is over: the next press starts one of its own.
      if (['ALREADY_PAID', 'COUNTER_REQUEST_REUSED', 'INVOICE_VOID', 'NOT_PAYABLE'].includes(problem.code ?? '')) dropAttempt();
      if (problem.code === 'QUOTE_CHANGED' && problem.quote) setQuote(problem.quote as businessMoney.Quote);
      setMessage(problem.message);
    } finally { setBusy(false); }
  };

  return (
    <PayShell business={page.business}>
      {paid ? (
        <>
          <PaidScreen paid={paid} guest={Boolean(receiptToken)} invoiceId={paidInvoiceId} />
          {receiptToken && (
            <>
              <GuestReceiptActions receiptToken={receiptToken} claimToken={claimToken} email={person.email}
                saveText={paid.state === 'refunded' ? 'Keep this receipt with your others.' : undefined} />
              <button type="button" onClick={startOver} className="mt-4 block w-full text-center text-sm font-semibold text-app-text underline">Make another payment</button>
            </>
          )}
        </>
      ) : (
        <section className="space-y-5 rounded-2xl border border-app-border bg-app-surface p-5">
          <h2 className="text-base font-semibold text-app-text">Pay {page.business.name}</h2>
          {!page.open && <Notice tone="warn">This business isn&apos;t taking payments here right now.</Notice>}
          {page.open && !signedIn && (!guest || couponId) && (
            <>
              <SignInToPay returnPath={`/pay/b/${username}${couponQuery}`} totalText={page.business.name}
                reason={couponId ? 'Your coupon belongs to your account: sign in to use it.' : undefined} />
              {guest && (
                <button type="button" onClick={() => setCouponId(null)} className="block w-full text-center text-sm font-semibold text-app-text underline">Pay without the coupon</button>
              )}
            </>
          )}
          {page.open && signedIn && page.checkout?.state === 'own_business' && <Notice tone="warn">{page.checkout.text}</Notice>}
          {checking && <p role="status" className="text-sm text-app-text-secondary">Checking your last payment…</p>}
          {page.open && (guest ? !couponId : signedIn && !page.checkout) && !sheet && !checking && (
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
              {!guest && !couponId && (
                <CouponField businessId={page.business.id} disabled={busy}
                  onUse={async (taken) => {
                    // With an amount typed, the server says now what it takes off, or why it can't be used.
                    if (amountOk && amount !== null) {
                      const { pay: q } = await businessMoney.quoteCounter(page.business.id, amount, 0, taken.redemptionId);
                      setQuote(q);
                      setChoice(q.tips_on ? null : { key: 'none', tipCents: 0 });
                    }
                    setCouponId(taken.redemptionId); setOfferId(taken.deliveryId); setMessage('');
                  }} />
              )}
              {!quote && (
                <button type="button" disabled={!amountOk || busy} onClick={() => void priceIt()}
                  className="h-12 w-full rounded-xl bg-emerald-600 font-bold text-white hover:bg-emerald-700 disabled:opacity-50">Continue</button>
              )}
              {quote && (
                <>
                  <TipPicker quote={quote} choice={choice} onChoose={(c) => { setChoice(c); setMessage(''); }}
                    onCustom={async (cents) => {
                      try {
                        const { pay: q } = guest ? await guestCheckout.quoteCounter(username, amount as number, cents)
                          : await businessMoney.quoteCounter(page.business.id, amount as number, cents, couponId);
                        setQuote(q);
                        setChoice({ key: 'custom', tipCents: cents });
                      } catch (error) { setMessage(apiError(error).message); }
                    }} />
                  <QuoteLines lines={quote.lines.filter((l) => l.key !== 'total')} />
                  {guest && <GuestDetails value={person} onChange={setPerson} disabled={busy} signInHref={authPageHref('/login', `/pay/b/${username}`)} />}
                  <button type="button" disabled={busy || needsChoice || (guest && !guestEmailOk(person.email))} onClick={() => void pay()}
                    className="h-12 w-full rounded-xl bg-emerald-600 font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                    {busy ? 'Starting…' : needsChoice ? 'Choose a tip to continue' : guest && !guestEmailOk(person.email) ? 'Add your email to continue' : `Pay ${totalText}`}
                  </button>
                </>
              )}
              {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
            </div>
          )}
          {sheet && receiptToken && (
            <PayWithStripe sheet={sheet} returnUrl={`${window.location.origin}/pay/b/${username}?guest=1`} purchaseScope={scope}
              confirm={() => confirmAsGuest(receiptToken)} onPaid={() => setSheet(null)} onCancel={() => setSheet(null)} />
          )}
          {sheet && !receiptToken && sheet.invoice_id && (
            <PayWithStripe sheet={sheet} returnUrl={`${window.location.origin}/pay/b/${username}${couponQuery ? `${couponQuery}&` : '?'}invoice=${sheet.invoice_id}`}
              purchaseScope={mineScope} confirm={() => confirmAsMe(sheet.invoice_id as string)} onPaid={() => setSheet(null)}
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
