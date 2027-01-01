// W6 · D2 (paid) — the checkout panel. Reuses the read-only components/payments/StripeProvider and
// the Stripe PaymentElement (the web equivalent of the native PaymentSheet — we
// never hand-draw a card form). The booking is created first (status pending
// payment); this panel confirms the PaymentIntent with the returned
// clientSecret. We NEVER mark paid client-side — on success/processing we route
// to the confirmed screen, which reads payment state from the server.

"use client";

import { useState } from "react";
import { CloudOff, Lock, RotateCcw } from "lucide-react";
import clsx from "clsx";
import {
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import StripeProvider from "@/components/payments/StripeProvider";
import { leavingForBank } from "@/lib/guestPurchase";
import { pillarTokens, type Pillar } from "@/components/scheduling";

interface CheckoutInnerProps {
  payLabel: string;
  pillar: Pillar;
  /** Stripe took the card: ask the server. A rejection's message is shown and Pay stays. */
  onPaid: () => Promise<void>;
  onPaymentStart?: () => boolean | Promise<boolean>;
  /** Where a bank's own page returns to. */
  returnUrl: string;
  /** A guest's purchase (lib/guestPurchase), so a bank's page that comes back in another tab can finish it there. */
  purchaseScope?: string;
  cardError: string | null;
  setCardError: (v: string | null) => void;
}

function CheckoutInner({
  payLabel,
  pillar,
  onPaid,
  onPaymentStart,
  returnUrl,
  purchaseScope,
  cardError,
  setCardError,
}: CheckoutInnerProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  // Once Stripe has the card, pressing again only asks the server: never a second payment.
  const [accepted, setAccepted] = useState(false);
  const tk = pillarTokens(pillar);

  const finish = async () => {
    try {
      await onPaid();
    } catch (err) {
      setCardError(
        err instanceof Error && err.message
          ? err.message
          : "We couldn't check the payment. Try again in a moment.",
      );
      setSubmitting(false);
    }
  };

  const handlePay = async () => {
    if (!stripe || !elements || submitting) return;
    setSubmitting(true);
    setCardError(null);
    if (accepted) {
      await finish();
      return;
    }
    if (onPaymentStart) {
      try {
        if (!await onPaymentStart()) {
          setSubmitting(false);
          return;
        }
      } catch {
        setCardError("We couldn’t check your sign-in. Try again.");
        setSubmitting(false);
        return;
      }
    }
    try {
      const { error, paymentIntent } = await leavingForBank(purchaseScope, () => stripe.confirmPayment({
        elements,
        confirmParams: { return_url: returnUrl },
        redirect: "if_required",
      }));
      if (error) {
        setCardError(
          error.message || "We couldn't confirm the payment. Try another card.",
        );
        setSubmitting(false);
        return;
      }
      const status = paymentIntent?.status;
      if (
        status === "succeeded" ||
        status === "processing" ||
        status === "requires_capture"
      ) {
        setAccepted(true);
        await finish();
        return;
      }
      // requires_action handled by Stripe (3DS) within confirmPayment; any
      // other terminal state → surface a retry.
      setCardError(
        "Your card needs another step. Check the card or try a different one.",
      );
      setSubmitting(false);
    } catch {
      setCardError(
        "Something went wrong taking the payment. Your time is still held.",
      );
      setSubmitting(false);
    }
  };

  return (
    <section>
      <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-app-text-secondary">
        Payment
      </p>

      {cardError && (
        <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-app-warning-light bg-app-warning-bg px-3 py-2.5">
          <RotateCcw
            className="mt-0.5 h-4 w-4 shrink-0 text-app-warning"
            aria-hidden
          />
          <div className="min-w-0">
            <p className="text-[12px] font-bold text-app-warning">
              {accepted ? "Your card was accepted" : "Your card needs another step"}
            </p>
            <p className="mt-0.5 text-[11px] leading-4 text-app-warning">
              {cardError}
            </p>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-app-border bg-app-surface p-3">
        <PaymentElement options={{ layout: "tabs" }} />
      </div>

      <button
        type="button"
        onClick={handlePay}
        disabled={!stripe || !elements || submitting}
        className={clsx(
          "mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[14.5px] font-bold transition",
          submitting || !stripe
            ? "cursor-not-allowed bg-app-surface-sunken text-app-text-muted"
            : clsx(tk.bg, tk.textOn, "shadow-sm hover:opacity-95"),
        )}
      >
        {submitting ? (
          "Confirming your booking…"
        ) : (
          <>
            <Lock className="h-4 w-4" aria-hidden />
            {accepted ? "Check again" : payLabel}
          </>
        )}
      </button>

      <div className="mt-2.5 flex items-center justify-center gap-1.5">
        <Lock className="h-3 w-3 text-app-text-muted" aria-hidden />
        <span className="text-[10.5px] font-medium text-app-text-muted">
          Payments secured by Stripe
        </span>
      </div>
    </section>
  );
}

export default function CheckoutPanel({
  clientSecret,
  payLabel,
  pillar,
  onPaid,
  onPaymentStart,
  returnUrl,
  purchaseScope,
}: {
  clientSecret: string;
  payLabel: string;
  pillar: Pillar;
  onPaid: () => Promise<void>;
  onPaymentStart?: () => boolean | Promise<boolean>;
  returnUrl: string;
  purchaseScope?: string;
}) {
  const [cardError, setCardError] = useState<string | null>(null);

  if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
    // Stripe unavailable / not configured — your time is held; don't dead-end.
    return (
      <div className="flex items-start gap-2.5 rounded-xl border border-app-info-light bg-app-info-bg px-3 py-3">
        <CloudOff
          className="mt-0.5 h-4 w-4 shrink-0 text-app-info"
          aria-hidden
        />
        <div className="min-w-0">
          <p className="text-[12px] font-bold text-app-info">
            Card payments are briefly unavailable
          </p>
          <p className="mt-0.5 text-[11px] leading-4 text-app-text-secondary">
            Your time is held — we&rsquo;ll keep it while you wait. Try again in
            a moment, no need to start over.
          </p>
        </div>
      </div>
    );
  }

  return (
    <StripeProvider clientSecret={clientSecret}>
      <CheckoutInner
        payLabel={payLabel}
        pillar={pillar}
        onPaid={onPaid}
        onPaymentStart={onPaymentStart}
        returnUrl={returnUrl}
        purchaseScope={purchaseScope}
        cardError={cardError}
        setCardError={setCardError}
      />
    </StripeProvider>
  );
}
