'use client';

import { useState } from 'react';
import { PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import type { businessMoney } from '@pantopus/api';
import StripeProvider from '@/components/payments/StripeProvider';
import { apiError } from './money';

interface FormProps<T> {
  sheet: businessMoney.PaymentSheet;
  /** Where the bank's 3-D Secure page returns to (it finishes with the same confirm step). */
  returnUrl: string;
  /** The server's confirm: paid once Stripe says so. */
  confirm: () => Promise<T>;
  onPaid: (result: T) => void;
  onCancel?: () => void;
  /** True from the tap on Pay until Stripe and the server have answered: whatever holds the form stays open. */
  onBusy?: (busy: boolean) => void;
}

function Form<T>({ sheet, returnUrl, confirm, onPaid, onCancel, onBusy }: FormProps<T>) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // Set once Stripe accepted the card: a retry repeats only the confirm, never a second payment.
  const [accepted, setAccepted] = useState(false);
  return (
    <form className="space-y-3" onSubmit={async (event) => {
      event.preventDefault();
      if (busy || !stripe || !elements) return;
      setBusy(true);
      onBusy?.(true);
      setMessage('');
      try {
        if (!accepted) {
          const { error } = await stripe.confirmPayment({ elements, confirmParams: { return_url: returnUrl }, redirect: 'if_required' });
          if (error) {
            setMessage(error.message || 'Your card was not charged. Check it and try again.');
            return;
          }
          setAccepted(true);
        }
        onPaid(await confirm());
      } catch (error) {
        setMessage(apiError(error).message);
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
          className="flex-[2] rounded-xl bg-emerald-600 py-3 font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
          {busy ? 'Confirming…' : accepted ? 'Check payment again' : `Pay ${sheet.quote.total_text}`}
        </button>
      </div>
    </form>
  );
}

/** Stripe's own payment form (card, Apple Pay, Google Pay) for the server's payment sheet, then the server's confirm. */
export default function PayWithStripe<T>(props: FormProps<T>) {
  return (
    <StripeProvider key={props.sheet.client_secret} clientSecret={props.sheet.client_secret} publishableKey={props.sheet.publishable_key}>
      <Form {...props} />
    </StripeProvider>
  );
}
