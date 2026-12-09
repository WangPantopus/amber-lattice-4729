// Paying to book: what this tab keeps while someone pays, and what the server says about it. Stripe's own answer, and the
// address a bank's page comes back to, only say that something happened; whether it is paid and booked is the server's.

import { publicBooking } from "@pantopus/api";
import { buildBookingManagePath } from "@pantopus/utils";
import { decodeError } from "@/components/scheduling";

/** The page that says how it went, and where a bank's own page comes back to. */
export const confirmedPath = (manageToken: string) => `${buildBookingManagePath(manageToken)}/confirmed`;
export const bankReturnUrl = (manageToken: string) => `${window.location.origin}${confirmedPath(manageToken)}?payment=complete`;

const key = (manageToken: string) => `pantopus.calendarly.pay.${manageToken}`;

/** Someone back from their bank without paying can still pay: this tab kept the payment. */
export function keepPayment(manageToken: string, clientSecret: string): void {
  try {
    window.sessionStorage.setItem(key(manageToken), clientSecret);
  } catch {
    /* They pick a time again instead. */
  }
}

export function keptPayment(manageToken: string): string | null {
  try {
    return window.sessionStorage.getItem(key(manageToken));
  } catch {
    return null;
  }
}

/** Paid for, or closed: this tab stops keeping the payment. */
export function dropPayment(manageToken: string): void {
  try {
    window.sessionStorage.removeItem(key(manageToken));
  } catch {
    /* It goes with the tab. */
  }
}

/**
 * Whether sending the same booking again is the thing to do: the answer was lost on the way, or the server is still making
 * it. Sent again, it answers the booking that was made, never a second one.
 */
export function sendsAgain(err: unknown): boolean {
  const e = err as { statusCode?: number; data?: { error?: string } } | null;
  return typeof e?.statusCode !== "number" || e.data?.error === "BOOKING_IN_PROGRESS";
}

/** "closed": cancelled, or let go while they paid. "unknown": the check itself didn't work. */
export type PaymentCheck = { state: "paid" | "unpaid" | "closed" | "unknown"; message: string };

/** Asks the server whether a booking is paid. Safe to ask again and again. */
export async function checkPayment(manageToken: string): Promise<PaymentCheck> {
  try {
    await publicBooking.confirmBookingPayment(manageToken);
    return { state: "paid", message: "" };
  } catch (err) {
    const code = (err as { data?: { error?: string } } | null)?.data?.error;
    const state = code === "PAYMENT_NOT_COMPLETE" ? "unpaid" : code === "BOOKING_CLOSED" ? "closed" : "unknown";
    return { state, message: decodeError(err).message };
  }
}
