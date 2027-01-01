// Paying to book: what this tab keeps while someone pays, and what the server says about it. Stripe's own answer, and the
// address a bank's page comes back to, only say that something happened; whether it is paid and booked is the server's.

import { AUTH_SESSION_CHANGE_KEY, hasActiveSession, publicBooking } from "@pantopus/api";
import { buildBookingManagePath } from "@pantopus/utils";
import { decodeError } from "@/components/scheduling";
import { keepPurchase, keptPurchase } from "@/lib/guestPurchase";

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

// Booked without an account: what opens its receipt and confirms its payment, for as long as this tab lives.
export const guestScope = (manageToken: string) => `booking:${manageToken}`;
export function keepGuestBooking(manageToken: string, receiptToken: string, email: string): void {
  keepPurchase(guestScope(manageToken), { requestId: manageToken, what: "", email, name: "", receiptToken });
}
export const guestBooking = (manageToken: string) => {
  const kept = keptPurchase(guestScope(manageToken));
  return kept?.receiptToken ? { receiptToken: kept.receiptToken, email: kept.email } : null;
};

// A link that can be used once reads as used from the moment its booking holds the time: this tab knows which one that is.
const linkKey = (linkToken: string) => `pantopus.calendarly.link.${linkToken}`;
// The tab survives an account switch. Compare the durable sign-in marker so
// a reload in the same session still works, without saving an account ID.
export function bookingSession(): string | null {
  try {
    return JSON.stringify([hasActiveSession(), window.localStorage.getItem(AUTH_SESSION_CHANGE_KEY)]);
  } catch {
    return null;
  }
}

export function keepLinkBooking(linkToken: string, manageToken: string): void {
  try {
    const session = bookingSession();
    if (session) window.sessionStorage.setItem(linkKey(linkToken), JSON.stringify({ manageToken, session }));
  } catch {
    /* The link then says it was used. */
  }
}
export function linkBooking(linkToken: string): string | null {
  try {
    const saved: { manageToken?: unknown; session?: unknown } | null =
      JSON.parse(window.sessionStorage.getItem(linkKey(linkToken)) || "null");
    if (typeof saved?.manageToken !== "string" || typeof saved.session !== "string" || saved.session !== bookingSession()) return null;
    return saved.manageToken;
  } catch {
    return null;
  }
}

/** That booking is over (cancelled, or let go unpaid): the link says for itself whether it can be used again. */
export function forgetLinkBooking(linkToken: string): void {
  try {
    window.sessionStorage.removeItem(linkKey(linkToken));
  } catch {
    /* It goes with the tab. */
  }
}

/** "closed": cancelled, or let go while they paid. "unknown": the check itself didn't work. */
export type PaymentCheck = { state: "paid" | "unpaid" | "closed" | "unknown"; message: string; claimToken?: string };

/** Asks the server whether a booking is paid. Safe to ask again and again. */
export async function checkPayment(manageToken: string): Promise<PaymentCheck> {
  try {
    const answer = await publicBooking.confirmBookingPayment(manageToken, guestBooking(manageToken)?.receiptToken);
    return { state: "paid", message: "", claimToken: answer.claim_token };
  } catch (err) {
    const code = (err as { data?: { error?: string } } | null)?.data?.error;
    const state = code === "PAYMENT_NOT_COMPLETE" ? "unpaid" : code === "BOOKING_CLOSED" ? "closed" : "unknown";
    return { state, message: decodeError(err).message };
  }
}
