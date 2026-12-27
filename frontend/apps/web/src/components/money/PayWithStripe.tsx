'use client';

import { useState } from 'react';
import { PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import type { Appearance } from '@stripe/stripe-js';
import type { businessMoney } from '@pantopus/api';
import StripeProvider from '@/components/payments/StripeProvider';
import { leavingForBank } from '@/lib/guestPurchase';
import { apiError } from './money';

// The server's last word on a payment: what it was for is gone, and nothing was taken. There is nothing to check again.
const OVER = new Set(['INVOICE_VOID', 'PAYMENT_REFUSED', 'COUPON_NO_LONGER_AVAILABLE']);

interface FormProps<T> {
  /** What the form needs of the server's sheet: every family's has these. */
  sheet: Pick<businessMoney.PaymentSheet, 'client_secret' | 'publishable_key'> & Partial<Omit<businessMoney.PaymentSheet, 'quote'>>
    & { quote: Pick<businessMoney.Quote, 'total_text'> };
  /** Where the bank's 3-D Secure page returns to (it finishes with the same confirm step). */
  returnUrl: string;
  /** A guest's purchase (lib/guestPurchase), so a bank's page that comes back in another tab can finish it there. */
  purchaseScope?: string;
  /** The server's confirm: paid once Stripe says so. */
  confirm: () => Promise<T>;
  onPaid: (result: T) => void;
  onCancel?: () => void;
  /** True from the tap on Pay until Stripe and the server have answered: whatever holds the form stays open. */
  onBusy?: (busy: boolean) => void;
  /** Stripe said no: whoever opened the form may look whether what is paid for is still there. */
  onRefused?: () => void;
  /** The payment can't happen any more; the form says so in the server's words. */
  onOver?: () => void;
  /** More of the server's codes that mean so, for what is paid here. */
  overCodes?: readonly string[];
  /** The button's words, where the card is authorized now and charged later ("Pay $12.00" otherwise). */
  payLabel?: string;
  /** Said after the card itself was refused, where that leaves nothing taken ("You weren’t charged."). */
  afterDecline?: string;
  /** Stripe's own form drawn another way (on a dark page, say). */
  appearance?: Appearance;
}

function Form<T>({ sheet, returnUrl, purchaseScope, confirm, onPaid, onCancel, onBusy, onRefused, onOver, overCodes, payLabel, afterDecline }: FormProps<T>) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // Set once Stripe accepted the card: a retry repeats only the confirm, never a second payment.
  const [accepted, setAccepted] = useState(false);
  const [over, setOver] = useState('');
  if (over) {
    return (
      <div className="space-y-3" data-testid="payment-over">
        <p role="alert" className="text-sm text-app-text">{over}</p>
        {onCancel && (
          <button type="button" onClick={onCancel}
            className="w-full rounded-xl border border-app-border py-3 font-semibold text-app-text hover:bg-app-hover">Close</button>
        )}
      </div>
    );
  }
  return (
    <form className="space-y-3" onSubmit={async (event) => {
      event.preventDefault();
      if (busy || !stripe || !elements) return;
      setBusy(true);
      onBusy?.(true);
      setMessage('');
      try {
        if (!accepted) {
          const { error } = await leavingForBank(purchaseScope, () => stripe.confirmPayment({ elements, confirmParams: { return_url: returnUrl }, redirect: 'if_required' }));
          if (error) {
            // No words from Stripe: it may have gone through. A reload isn't suggested, since not every page with this form shows the payment after one.
            const refused = afterDecline && error.type === 'card_error' ? ` ${afterDecline}` : '';
            setMessage(error.message ? `${error.message}${refused}` : 'We couldn’t confirm this payment yet. Check whether it went through before paying again.');
            onRefused?.();
            return;
          }
          setAccepted(true);
        }
        onPaid(await confirm());
      } catch (error) {
        const problem = apiError(error);
        if (problem.code && (OVER.has(problem.code) || overCodes?.includes(problem.code))) { setOver(problem.message); onOver?.(); }
        else setMessage(problem.message);
      } finally {
        setBusy(false);
        onBusy?.(false);
      }
    }}>
      {accepted ? <p className="text-sm text-app-text">Your card was accepted.</p>
        : <PaymentElement options={{ wallets: { applePay: 'auto', googlePay: 'auto' } }}
            onLoadError={() => setMessage('The card form didn’t load. Check your connection, go back and try again.')} />}
      {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
      <div className="flex gap-3">
        {!accepted && onCancel && (
          <button type="button" onClick={onCancel} disabled={busy}
            className="flex-1 rounded-xl border border-app-border py-3 font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">Back</button>
        )}
        <button type="submit" disabled={busy || !stripe || !elements}
          className={`${payLabel ? 'flex-[4] px-4 text-sm' : 'flex-[2]'} rounded-xl bg-emerald-600 py-3 font-bold text-white hover:bg-emerald-700 disabled:opacity-50`}>
          {busy ? 'Confirming…' : accepted ? 'Check payment again' : payLabel ?? `Pay ${sheet.quote.total_text}`}
        </button>
      </div>
    </form>
  );
}

/** Stripe's own payment form (card, Apple Pay, Google Pay) for the server's payment sheet, then the server's confirm. */
export default function PayWithStripe<T>(props: FormProps<T>) {
  return (
    <StripeProvider key={props.sheet.client_secret} clientSecret={props.sheet.client_secret} publishableKey={props.sheet.publishable_key} customAppearance={props.appearance}>
      <Form {...props} />
    </StripeProvider>
  );
}
