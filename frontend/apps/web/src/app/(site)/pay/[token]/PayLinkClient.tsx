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
import { apiError, requestId } from '@/components/money/money';
import { renewSignIn } from '@/components/scheduling/public/confirm/renewSignIn';
import { authPageHref } from '@/lib/auth-utils';
import { dropPurchase, keepPurchase, keptPurchase } from '@/lib/guestPurchase';
import { Notice, PayShell, SignInToPay } from '../PayShell';

type Preview = businessMoney.PayLinkPreview;

// How long "Try again" waits for the server on a street's link.
const CHECK_MS = 10_000;

/**
 * A single-use pay-link (pantopus.com/pay/<token>): the server's lines and tip choices (none chosen; Pay waits for one),
 * Stripe's form, and the green paid screen. Signed out, it is paid with an email address where the server takes guests,
 * otherwise after signing in. Only one payer holds the checkout at a time; the server says when someone else is paying.
 * A Crew Day's link (`crew_day`) is the same page for a whole street: each house says which one it is, pays on its own,
 * and can pay for another.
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
  // The street stopped taking payments while this page was open: the server's words, in place of the form.
  const [closed, setClosed] = useState('');
  const [checking, setChecking] = useState(false);
  const [unchecked, setUnchecked] = useState(false);
  const resumed = useRef(false);
  // Back from the bank's page, until the next try: what became of that payment is all that is shown.
  const fromBank = useRef(searchParams.get('paid') === '1');
  // Paying without an account: who, and what opens their receipt once it is started.
  const scope = `link:${token}`;
  const [person, setPerson] = useState<GuestPerson>({ email: '', name: '' });
  const [receiptToken, setReceiptToken] = useState<string | null>(null);
  const [claimToken, setClaimToken] = useState<string | undefined>();
  // On a Crew Day's link: which house this is for, kept in this tab with the payment.
  const [house, setHouse] = useState('');
  // A mail coupon brought from a Local Offer (Wave E): the server takes it off the sale in its own lines.
  const [couponId, setCouponId] = useState<string | null>(() => searchParams.get('coupon'));
  const [offerId, setOfferId] = useState<string | null>(() => searchParams.get('offer'));
  const couponQuery = couponId ? `?coupon=${encodeURIComponent(couponId)}${offerId ? `&offer=${encodeURIComponent(offerId)}` : ''}` : '';

  // Signed in as the server sees it (a stale browser flag never hides the sign-in button).
  const signedIn = Boolean(preview) && !preview?.sign_in_required;
  const guest = !signedIn && preview?.guest_checkout?.available === true;
  const crewDay = Boolean(preview?.crew_day);

  const read = async () => {
    const view = await businessMoney.getPayLink(token);
    // A sign-in that ran out while the page was away is renewed, so its owner isn't taken for a guest.
    return view.sign_in_required && getAuthToken() !== null && await renewSignIn().catch(() => false) ? businessMoney.getPayLink(token) : view;
  };

  // "Try again" on a street that isn't taking payments: its box stays until the server has answered, and goes only when
  // the answer is that the street is open. No answer, or none in time, changes nothing on the page.
  // A paid screen in the answer is another house's: whoever presses this has one in hand that isn't paid.
  const checkStreet = async () => {
    if (checking) return;
    setChecking(true);
    setUnchecked(false);
    let late: ReturnType<typeof setTimeout> | undefined;
    try {
      const view = await Promise.race([read(), new Promise<never>((_, reject) => { late = setTimeout(() => reject(new Error('No answer in time')), CHECK_MS); })]);
      setPreview(view);
      setQuote(view.pay || null);
      setClosed(view.crew_day?.closed_text ?? '');
    } catch { setUnchecked(true); }
    clearTimeout(late);
    setChecking(false);
  };

  const load = async () => {
    try {
      const view = await read();
      setPreview(view);
      setQuote(view.pay || null);
      // On a Crew Day's link that may be another house's, paid before: never shown as the answer to this one.
      if (view.paid_screen && !(view.crew_day && fromBank.current)) setPaid(view.paid_screen);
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

  // The guest's payment this tab started, as the server knows it: its paid screen when it went through. A refresh in the
  // middle of paying, or the bank's page coming back, lands here; nothing is charged by asking.
  const confirmAsGuest = async (kept: string) => {
    const result = await guestCheckout.confirmLink(token, kept);
    setClaimToken(result.claim_token);
    setPaid(result.paid_screen);
    return result;
  };

  const resume = async () => {
    const back = searchParams.get('paid') === '1';
    const kept = keptPurchase(scope);
    if (kept) { setPerson({ email: kept.email, name: kept.name }); setHouse(kept.what); }
    // Signed in meanwhile, it is read as that person's below.
    if (kept?.receiptToken && !(getAuthToken() !== null && (await renewSignIn().catch(() => false), getAuthToken() !== null))) {
      setReceiptToken(kept.receiptToken);
      try {
        await confirmAsGuest(kept.receiptToken);
      } catch (e) {
        // Not paid yet is the usual answer to a refresh: the form is there, filled in. Anything else is said.
        if (back || apiError(e).code !== 'PAYMENT_NOT_COMPLETE') setMessage(apiError(e).message);
      }
    } else if (kept?.receiptToken && await confirmAsGuest(kept.receiptToken).then(() => true, () => false)) {
      // Paid before they signed in: it is still this receipt's, so the page never asks for the money again.
      setReceiptToken(kept.receiptToken);
    } else if (back) {
      // Back from the bank's 3-D Secure page: the same confirm step finishes it.
      await businessMoney.confirmPayLink(token).then((r) => setPaid(r.paid_screen)).catch((e) => {
        setMessage(apiError(e).message);
        // The bank's check didn't go through: that checkout lets the coupon go, so it can be used on the next try.
        if (apiError(e).code === 'PAYMENT_NOT_COMPLETE' && couponId && offerId) void mailCoupons.releaseOffer(offerId).catch(() => {});
      });
    }
    if (back) window.history.replaceState(window.history.state, '', `/pay/${token}`);
  };

  useEffect(() => {
    void load();
    // "Don't send me payment requests" from the email.
    if (searchParams.get('stop_emails') === '1') {
      businessMoney.stopPayLinkEmails(token).then((r) => setStopped(r.text)).catch(() => setStopped(''));
    }
    if (!resumed.current) {
      resumed.current = true;
      void resume();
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
  // What is still missing before the button pays, in its own words.
  const missing = needsChoice ? 'Choose a tip to continue' : crewDay && !house.trim() ? 'Add your house number to continue'
    : guest && !guestEmailOk(person.email) ? 'Add your email to continue' : null;

  const startPay = async () => {
    if (!quote || missing || totalCents == null) return;
    setBusy(true);
    setMessage('');
    fromBank.current = false;
    const tip = choice?.tipCents && choice.tipCents > 0 ? choice.tipCents : 0;
    // One checkout for this link in this tab, whatever changes: the link is held for it while it is paid.
    const kept = keptPurchase(scope);
    const purchase = { requestId: kept?.requestId ?? requestId(), what: house.trim(), email: person.email.trim(), name: person.name.trim(), receiptToken: kept?.receiptToken };
    try {
      if (guest) {
        keepPurchase(scope, purchase);
        const started = await guestCheckout.payLink(token, { guest_email: purchase.email, ...(purchase.name ? { guest_name: purchase.name } : {}),
          client_request_id: purchase.requestId, tip_cents: tip, expected_total_cents: totalCents, ...(crewDay ? { house: purchase.what } : {}) });
        // Without one, someone signed in meanwhile in another tab: it is that account's payment.
        if (started.guest_receipt_token) keepPurchase(scope, { ...purchase, receiptToken: started.guest_receipt_token });
        setReceiptToken(started.guest_receipt_token ?? null);
        setSheet(started);
        return;
      }
      setReceiptToken(null);
      if (crewDay) keepPurchase(scope, { requestId: purchase.requestId, what: purchase.what, email: '', name: '' });
      setSheet(await businessMoney.payPayLink(token, tip, totalCents, couponId, crewDay ? { house: purchase.what, client_request_id: purchase.requestId } : undefined));
    } catch (error) {
      const problem = apiError(error);
      // It went through before and only the answer was lost: its paid screen, never another payment.
      if (crewDay && problem.code === 'ALREADY_PAID') {
        if (guest && purchase.receiptToken) {
          setReceiptToken(purchase.receiptToken);
          await confirmAsGuest(purchase.receiptToken).catch(() => setMessage(problem.message));
        } else void load();
        return;
      }
      // Left unpaid for a day, that payment was closed: the next press starts one of its own.
      if (crewDay && problem.code === 'INVOICE_VOID') {
        dropPurchase(scope);
        setMessage('That payment was open too long and was closed. Nothing was charged. Press Pay to start again.');
        return;
      }
      if (crewDay && problem.code === 'PAID_ROUTES_PAUSED') { setClosed(problem.message); return; }
      if (problem.code === 'QUOTE_CHANGED' && problem.quote) setQuote(problem.quote as businessMoney.Quote);
      setMessage(problem.message);
      // Guests stopped meanwhile: read again, it asks to sign in.
      if (['already_paid', 'void', 'unavailable', 'GUEST_CHECKOUT_OFF'].includes(String(problem.code))) void load();
    } finally {
      setBusy(false);
    }
  };

  // A Crew Day's house is paid: the same person pays for another, as a payment of its own.
  const payAnother = () => {
    dropPurchase(scope);
    setPaid(null); setReceiptToken(null); setClaimToken(undefined); setSheet(null); setHouse(''); setMessage('');
  };

  // Closed while the page was open, or already when it was opened by someone signed in, whose link stays payable later.
  const shut = closed || (signedIn && preview.status === 'open' && preview.checkout?.state === 'held_by_someone_else' ? preview.crew_day?.closed_text ?? '' : '');
  const lines = preview.line_items.map((item, i) => ({ key: `item-${i}`, label: `${item.description}${item.quantity > 1 ? ` × ${item.quantity}` : ''}`,
    cents: item.amount_cents * item.quantity, text: item.amount_text }));

  return (
    <PayShell business={preview.business}>
      {stopped && <div className="mb-4"><Notice>{stopped}</Notice></div>}
      {paid ? (
        <>
          <PaidScreen paid={paid} guest={Boolean(receiptToken)} />
          {receiptToken && <GuestReceiptActions receiptToken={receiptToken} claimToken={claimToken} email={person.email} saveText={paid.state === 'refunded' ? 'Keep this receipt with your others.' : undefined} />}
          {crewDay && preview.status === 'open' && (
            <button type="button" onClick={payAnother} className="mt-4 block w-full text-center text-sm font-semibold text-app-text underline">Pay for another house</button>
          )}
        </>
      ) : (
        <section className="space-y-5 rounded-2xl border border-app-border bg-app-surface p-5">
          <QuoteLines lines={lines} />
          {preview.memo && <p className="text-sm text-app-text-secondary">{preview.memo}</p>}
          {preview.due_date && preview.status === 'open' && (
            <p className="text-sm text-app-text-secondary">Due {new Date(preview.due_date).toLocaleDateString(undefined, { timeZone: 'UTC' })}</p>
          )}
          {preview.status === 'paid' && <Notice>This has already been paid.</Notice>}
          {preview.status === 'void' && (preview.refunded ? <Notice>This was paid, and the business has refunded it.</Notice>
            : <Notice tone="warn">The business cancelled this payment request.</Notice>)}
          {shut && (
            <div className="space-y-3">
              <Notice>{shut}</Notice>
              {unchecked && <p role="status" className="text-sm text-app-text-secondary">We couldn&apos;t check just now. Please try again in a moment.</p>}
              <button type="button" aria-disabled={checking} onClick={() => void checkStreet()} className="h-11 w-full rounded-xl border border-app-border font-semibold text-app-text hover:bg-app-hover">{checking ? 'Checking…' : 'Try again'}</button>
            </div>
          )}
          {!shut && preview.status === 'unavailable' && <Notice tone={crewDay ? 'neutral' : 'warn'}>{preview.crew_day?.closed_text ?? "This payment link isn't available."}</Notice>}
          {preview.status === 'open' && !signedIn && (!guest || couponId) && (
            <>
              <QuoteLines lines={[{ key: 'subtotal', label: 'Subtotal', cents: preview.subtotal_cents, text: preview.subtotal_text },
                ...(preview.tax_text ? [{ key: 'tax', label: 'Sales tax', cents: preview.tax_cents, text: preview.tax_text }] : [])]} />
              {preview.tips_on && <p className="text-sm text-app-text-secondary">You can add a tip when you pay; all of it goes to {preview.business.name}.</p>}
              <SignInToPay returnPath={`/pay/${token}${couponQuery}`} totalText={preview.total_text}
                reason={couponId ? 'Your coupon belongs to your account: sign in to use it.' : undefined} />
              {guest && (
                <button type="button" onClick={() => setCouponId(null)} className="block w-full text-center text-sm font-semibold text-app-text underline">Pay {preview.total_text} without the coupon</button>
              )}
            </>
          )}
          {preview.status === 'open' && signedIn && preview.checkout?.state === 'own_business' && <Notice tone="warn">{preview.checkout.text}</Notice>}
          {!shut && preview.status === 'open' && signedIn && preview.checkout?.state === 'held_by_someone_else' && (
            <div className="space-y-3">
              <Notice tone="warn">{preview.checkout.text}</Notice>
              <button type="button" onClick={() => void load()} className="h-11 w-full rounded-xl border border-app-border font-semibold text-app-text hover:bg-app-hover">Try again</button>
            </div>
          )}
          {!shut && preview.status === 'open' && (guest ? !couponId : signedIn && preview.checkout?.state === 'available') && quote && !sheet && (
            <div className="space-y-4">
              <TipPicker quote={quote} choice={choice} onChoose={(c) => { setChoice(c); setMessage(''); }}
                onCustom={async (cents) => {
                  try {
                    const { pay } = await businessMoney.quotePayLink(token, cents, couponId);
                    setQuote(pay);
                    setChoice({ key: 'custom', tipCents: cents });
                  } catch (error) { setMessage(apiError(error).message); }
                }} />
              {!guest && !crewDay && !quote.coupon && preview.business.username && (
                <CouponField username={preview.business.username} disabled={busy}
                  onUse={async (taken) => {
                    const { pay } = await businessMoney.quotePayLink(token, 0, taken.redemptionId);
                    setQuote(pay); setCouponId(taken.redemptionId); setOfferId(taken.deliveryId); setChoice(null); setMessage('');
                  }} />
              )}
              {quote.coupon && (
                <p className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" data-testid="coupon-attached">
                  <span><strong>{quote.coupon.label}</strong> coupon applied · −{quote.coupon.discount_text.replace(/^[−-]/, '')}</span>
                  <button type="button" disabled={busy} className="flex-shrink-0 text-xs font-semibold underline disabled:opacity-50"
                    onClick={async () => {
                      try {
                        setQuote((await businessMoney.quotePayLink(token, 0, null)).pay);
                        setCouponId(null); setChoice(null); setMessage('');
                      } catch (error) { setMessage(apiError(error).message); }
                    }}>Remove</button>
                </p>
              )}
              <QuoteLines lines={quote.lines.filter((l) => l.key !== 'total')} />
              {crewDay && (
                <div>
                  <label htmlFor="pay-house" className="mb-1 block text-sm font-medium text-app-text">House number</label>
                  <input id="pay-house" autoComplete="off" maxLength={40} placeholder="1412" value={house} disabled={busy} onChange={(e) => setHouse(e.target.value)}
                    className="h-11 w-full rounded-xl border border-app-border bg-app px-3 text-base text-app-text sm:text-sm" />
                  <p className="mt-1 text-xs text-app-text-secondary">So {preview.business.name} knows which house has paid.</p>
                </div>
              )}
              {guest && <GuestDetails value={person} onChange={setPerson} disabled={busy} signInHref={authPageHref('/login', `/pay/${token}`)} />}
              {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
              <button type="button" disabled={busy || missing !== null} onClick={() => void startPay()}
                className="h-12 w-full rounded-xl bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                {busy ? 'Starting…' : missing ?? `Pay ${total}`}
              </button>
            </div>
          )}
          {sheet && (
            <PayWithStripe sheet={sheet} returnUrl={`${window.location.origin}/pay/${token}${couponQuery ? `${couponQuery}&` : '?'}paid=1`}
              purchaseScope={receiptToken ? scope : undefined}
              confirm={async () => (receiptToken ? confirmAsGuest(receiptToken) : businessMoney.confirmPayLink(token))}
              onPaid={(r) => { setPaid(r.paid_screen); setSheet(null); }}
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
