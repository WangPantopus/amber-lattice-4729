"use client";

import { useState } from "react";
import { publicBooking } from "@pantopus/api";
import { decodeError } from "@/components/scheduling";
import { toast } from "@/components/ui/toast-store";
import { keepPayment } from "./bookingPayment";
import { renewSignIn } from "./renewSignIn";

/**
 * "Pay $60.00" on a customer's own booking that isn't paid for yet, where the server says so (`money.pay_now_text`). It
 * gets the payment, kept for the confirmed page, whose card form and answer are the same as after booking.
 */
export default function FinishPaying({ token, amount, className, onReady, onChanged }: {
  /** The booking's link, or how to get it. */
  token: string | (() => Promise<string>);
  amount: string;
  className: string;
  onReady: (token: string) => void;
  /** It can't be paid any more: read it again. */
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const pay = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await renewSignIn();
      const link = typeof token === "string" ? token : await token();
      const { clientSecret } = await publicBooking.payForBooking(link);
      if (clientSecret) keepPayment(link, clientSecret);
      onReady(link);
    } catch (err) {
      const refused = decodeError(err);
      if (refused.kind === "error" && (refused.code === "BOOKING_CLOSED" || refused.code === "NOTHING_TO_PAY")) {
        toast.error(refused.message);
        onChanged();
      } else setProblem(refused.message);
    }
    setBusy(false);
  };
  return (
    <div>
      <button type="button" onClick={() => void pay()} disabled={busy} data-testid="finish-paying" className={className}>
        {busy ? "Opening…" : problem ? "Try again" : `Pay ${amount}`}
      </button>
      {problem && <p role="alert" className="mt-1.5 text-xs text-app-error">{problem}</p>}
    </div>
  );
}
