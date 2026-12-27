// W6 · D3 — Booking confirmed / thank-you. Reached returning from Stripe or via
// the email-receipt link, so it loads purely from the manage token (no SSR of
// private data). Success-green hero for confirmed, info-blue hourglass + a
// 3-step timeline for pending-approval; a booking that isn't paid yet, or was
// cancelled or let go meanwhile, says so. Offers AddToCalendar (W0, .ics by token)
// and a manage link. Confetti on mount (suppressed under reduced motion).

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CalendarClock,
  Check,
  CheckCircle2,
  CircleSlash,
  Clock,
  CreditCard,
  Hourglass,
  MailCheck,
  Settings2,
  UserPlus,
} from "lucide-react";
import clsx from "clsx";
import { getAuthToken, guestCheckout, publicBooking } from "@pantopus/api";
import GuestReceiptActions from "@/components/money/GuestReceiptActions";
import type { BookingManageView } from "@pantopus/types";
import { buildBookingEventPath, buildBookingManagePath, buildBookingPagePath } from "@pantopus/utils";
import {
  AddToCalendar,
  decodeError,
  detectTimezone,
  pillarForOwner,
  pillarTokens,
} from "@/components/scheduling";
import SupportLinkedText from "@/components/scheduling/SupportLinkedText";
import { ShimmerBlock } from "@/components/ui/Shimmer";
import { getPaymentStatusLabel } from "@/components/payments/PaymentStatusBadge";
import { authPageHref } from "@/lib/auth-utils";
import BookingMoneyLine from "@/components/scheduling/BookingMoneyLine";
import BookingSummaryCard from "./BookingSummaryCard";
import { bankReturnUrl, checkPayment, dropPayment, guestBooking, guestScope, keptPayment, type PaymentCheck } from "./bookingPayment";
import { renewSignIn } from "./renewSignIn";
import { dropPurchase } from "@/lib/guestPurchase";
import CheckoutPanel from "./CheckoutPanel";
import { formatCents, formatSlotRange, payNowText, reviewCtaLabel } from "./confirmUtils";

// Pillar → border-bg token class (literal strings so Tailwind JIT picks them up)
const PILLAR_BORDER_BG: Record<string, string> = {
  personal: "border-app-personal-bg",
  home: "border-app-home-bg",
  business: "border-app-business-bg",
};

const CONFETTI_COLORS = ["#0284c7", "#059669", "#f59e0b", "#7c3aed", "#38bdf8"];

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function Confetti() {
  const bits = useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => ({
        left: 6 + ((i * 5.6) % 88),
        delay: (i % 8) * 0.12,
        dur: 1.8 + (i % 5) * 0.25,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        w: i % 3 === 0 ? 5 : 6,
        h: i % 2 === 0 ? 9 : 6,
      })),
    [],
  );
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-10 z-0 h-72 overflow-hidden"
    >
      <style>{`@keyframes pp-confetti{0%{opacity:0;transform:translateY(0) rotate(0)}10%{opacity:1}100%{opacity:0;transform:translateY(280px) rotate(420deg)}}`}</style>
      {bits.map((b, i) => (
        <span
          key={i}
          style={{
            position: "absolute",
            top: -14,
            left: `${b.left}%`,
            width: b.w,
            height: b.h,
            borderRadius: 1.5,
            background: b.color,
            opacity: 0,
            animation: `pp-confetti ${b.dur}s cubic-bezier(.3,.5,.5,1) ${b.delay}s forwards`,
          }}
        />
      ))}
    </div>
  );
}

type Outcome = "booked" | "requested" | "unpaid" | "checking" | "closed";

const OUTCOME_ICON = { booked: CheckCircle2, requested: Hourglass, unpaid: CreditCard, checking: Hourglass, closed: CircleSlash };

function Halo({ outcome }: { outcome: Outcome }) {
  const isSuccess = outcome === "booked";
  const isClosed = outcome === "closed";
  const Icon = OUTCOME_ICON[outcome];
  return (
    <div className="relative flex h-24 w-24 items-center justify-center">
      {!isClosed && <div
        className={clsx(
          "absolute inset-0 rounded-full opacity-50 motion-safe:animate-ping",
          isSuccess ? "bg-app-success-bg" : "bg-app-info-bg",
        )}
      />}
      <div
        className={clsx(
          "relative flex h-20 w-20 items-center justify-center rounded-full border-2",
          isSuccess
            ? "border-app-success-light bg-app-success-bg text-app-success"
            : isClosed
              ? "border-app-border bg-app-surface-sunken text-app-text-secondary"
              : "border-app-info-light bg-app-info-bg text-app-info",
        )}
      >
        <Icon className="h-9 w-9" strokeWidth={1.9} aria-hidden />
      </div>
    </div>
  );
}

function PendingTimeline() {
  const steps = [
    { label: "Submitted", state: "done" as const, sub: "Just now" },
    { label: "Awaiting host", state: "current" as const },
    { label: "Confirmed", state: "pending" as const },
  ];
  return (
    <div className="rounded-2xl border border-app-border bg-app-surface px-2.5 py-4 shadow-sm">
      <div className="relative flex items-start justify-between">
        <div className="absolute left-[16.66%] right-[16.66%] top-3.5 h-0.5 bg-app-border" />
        <div className="absolute left-[16.66%] top-3.5 h-0.5 w-1/3 bg-app-info-solid" />
        {steps.map((s) => (
          <div
            key={s.label}
            className="z-10 flex w-1/3 flex-col items-center gap-1.5"
          >
            <span
              className={clsx(
                "flex h-7 w-7 items-center justify-center rounded-full ring-4",
                s.state === "done"
                  ? "bg-app-success-solid text-white ring-app-success-bg"
                  : s.state === "current"
                    ? "bg-app-info-solid text-white ring-app-info-bg"
                    : "border-[1.5px] border-app-border-strong bg-app-surface ring-transparent",
              )}
            >
              {s.state === "done" && (
                <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
              )}
              {s.state === "current" && (
                <span className="h-2 w-2 rounded-full bg-white" aria-hidden />
              )}
            </span>
            <div className="text-center">
              <p
                className={clsx(
                  "text-[10.5px] leading-3",
                  s.state === "pending"
                    ? "font-medium text-app-text-secondary"
                    : "font-bold text-app-text",
                )}
              >
                {s.label}
              </p>
              {s.sub && (
                <p className="mt-0.5 text-[9px] font-medium text-app-text-secondary">
                  {s.sub}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ConfirmedSkeleton() {
  return (
    <div className="mx-auto w-full max-w-md space-y-4 px-4 py-8">
      <div className="flex flex-col items-center gap-4">
        <ShimmerBlock className="h-24 w-24 rounded-full" />
        <ShimmerBlock className="h-5 w-40 rounded" />
        <ShimmerBlock className="h-3 w-56 rounded" />
      </div>
      <ShimmerBlock className="h-40 w-full rounded-2xl" />
      <ShimmerBlock className="h-12 w-full rounded-xl" />
    </div>
  );
}

export default function ConfirmedView({ token }: { token: string }) {
  const [view, setView] = useState<BookingManageView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(
    null,
  );

  // What the server found about the payment of a booking that isn't confirmed.
  const [check, setCheck] = useState<PaymentCheck | null>(null);
  const [tries, setTries] = useState(0);
  const [asking, setAsking] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  // Why the payment couldn't be had just now.
  const [payProblem, setPayProblem] = useState<string | null>(null);
  // Booked and paid without an account, in this tab: their receipt, and what saves it to one (null once it is saved).
  const [guest, setGuest] = useState<{ receiptToken: string; email: string; claimToken?: string } | null>(null);
  // The card form on this page took a payment, and the booking hasn't been read since.
  const justPaid = useRef(false);

  useEffect(() => {
    let active = true;
    (async () => {
      setAsking(true);
      setError(null);
      try {
        let res = await publicBooking.getBookingByToken(token);
        let found: PaymentCheck | null = null;
        if (res.payment && res.booking.status === "pending") {
          // Just paid, or back from a bank's own page, or left without paying: the server asks Stripe.
          found = await checkPayment(token);
          // The bank said yes a moment ago and the server hasn't heard: it isn't to be paid again.
          const bankSays = new URLSearchParams(window.location.search).get("redirect_status");
          if (found.state === "unpaid" && (bankSays === "succeeded" || bankSays === "processing")) found = { ...found, state: "unknown" };
          res = await publicBooking.getBookingByToken(token);
        }
        // Theirs to finish paying: the payment is the one the server answers now, since the one this tab kept can be an old one.
        let payment: string | null = null;
        let problem: string | null = null;
        if (found?.state === "unpaid") {
          if (await renewSignIn().catch(() => false)) res = await publicBooking.getBookingByToken(token);
          const asGuest = guestBooking(token);
          if (res.money?.pay_now_text || asGuest) {
            try {
              const pay = await publicBooking.payForBooking(token, asGuest?.receiptToken);
              payment = pay.clientSecret;
              if (pay.paid) found = null;
            } catch (err) {
              payment = null;
              problem = decodeError(err).message;
            }
            if (!payment) res = await publicBooking.getBookingByToken(token);
          } else if (!res.money) {
            // The server doesn't speak of this booking's money (a person's, a home's): the payment this tab kept is the way
            // to pay. Where it does and has nothing to pay now, the time to pay ran out or it isn't this person's to pay.
            payment = keptPayment(token);
          }
        }
        // Paid, closed, or no longer waiting: the payment this tab kept has nothing left to do.
        if (found?.state === "paid" || found?.state === "closed" || res.booking.status !== "pending") dropPayment(token);
        // Not waiting to be paid any more: that checkout is finished with, so the same time again is a booking of its own.
        if (res.page?.slug && res.eventType?.slug && (res.booking.status !== "pending" || found?.state === "paid")) {
          dropPurchase(`book:${res.page.slug}/${res.eventType.slug}`);
        }
        // A guest who paid keeps the receipt here, after a reload too: the server says whether it is saved already.
        const paidAsGuest = guestBooking(token);
        let receipt: typeof guest = null;
        if (paidAsGuest && found?.state !== "unpaid" && found?.state !== "unknown" && res.booking.status !== "pending") {
          receipt = await guestCheckout.openReceipt(paidAsGuest.receiptToken)
            .then((r) => ({ ...paidAsGuest, claimToken: r.claim_token }), () => null);
        }
        if (active) {
          justPaid.current = false;
          setGuest(receipt);
          setCheck(found);
          setSecret(payment);
          setPayProblem(problem);
          setView(res);
        }
      } catch (err) {
        if (active) {
          setError(decodeError(err).message);
          // Paid a moment ago and the booking couldn't be read: it isn't to be paid again, only looked at again.
          if (justPaid.current) setCheck({ state: "unknown", message: "" });
        }
      } finally {
        if (active) {
          setLoading(false);
          setAsking(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [token, tries]);

  // Not known yet: it asks again by itself a few times, then leaves it to Check again.
  useEffect(() => {
    if (check?.state !== "unknown" || asking || tries >= 3) return;
    const id = window.setTimeout(() => setTries((n) => n + 1), 2500);
    return () => window.clearTimeout(id);
  }, [check, asking, tries]);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(
        `pantopus.calendarly.justBooked.${token}`,
      );
      if (raw) {
        const parsed = JSON.parse(raw) as {
          celebrate?: boolean;
          confirmationMessage?: string | null;
        };
        if (parsed.celebrate && !prefersReducedMotion()) setCelebrate(true);
        if (parsed.confirmationMessage)
          setConfirmationMessage(parsed.confirmationMessage);
        window.sessionStorage.removeItem(
          `pantopus.calendarly.justBooked.${token}`,
        );
      }
    } catch {
      /* ignore */
    }
  }, [token]);

  if (loading) return <ConfirmedSkeleton />;

  if (!view) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16 text-center">
        <p className="text-sm font-semibold text-app-text">
          We couldn&rsquo;t load this booking
        </p>
        <p className="mt-1 text-xs text-app-text-secondary">
          {error || "This link may be invalid or expired."}
        </p>
        <button type="button" onClick={() => setTries((n) => n + 1)} disabled={asking}
          className="mt-3 text-sm font-bold text-app-text underline disabled:opacity-60">
          {asking ? "Trying…" : "Try again"}
        </button>
      </div>
    );
  }

  const { booking, eventType, page, payment } = view;
  // The public manage payload carries no owner / contact / payment-source
  // fields on the booking (trimmed ManageBookingRow) — pillar comes from the
  // page view, and the confirmation copy stays generic.
  const pillar = pillarForOwner(page?.owner_type);
  const tk = pillarTokens(pillar);
  const hostName = page?.title || "your host";
  const eventName = eventType?.name || "Your booking";
  const tz = booking.invitee_timezone || page?.timezone || detectTimezone();
  const pending = booking.status === "pending";
  const outcome: Outcome = booking.status === "cancelled" || booking.status === "declined" ? "closed"
    : pending && check?.state === "unpaid" ? "unpaid"
      : pending && check?.state === "unknown" ? "checking"
        : pending ? "requested" : "booked";
  const isPending = outcome === "requested";
  const isBooked = outcome === "booked";
  const canPay = outcome === "unpaid" && Boolean(secret && eventType);
  // What this booking takes now is its own, from when it was made; the service's is read only where the server doesn't say.
  const payNow = view.money?.pay_now_text || (eventType ? payNowText(eventType) : "");
  const pickAgain = page ? (eventType?.slug ? buildBookingEventPath(page.slug, eventType.slug) : buildBookingPagePath(page.slug)) : null;
  const title = {
    booked: "You're booked",
    requested: "Request sent",
    unpaid: "Not booked yet",
    checking: "Checking your payment",
    closed: booking.status === "declined" ? "This booking was declined" : "This booking was cancelled",
  }[outcome];
  const words = {
    booked: confirmationMessage || "Your booking is confirmed.",
    requested: confirmationMessage || `${hostName} reviews each request before it's confirmed. We'll let you know the moment it's set.`,
    unpaid: canPay && eventType ? `Pay ${payNow} to book this time.` : payProblem || "It wasn't paid for, so this time isn't yours yet.",
    checking: check?.message || "This can take a moment.",
    closed: view.cancellation_payment?.message
      ? <SupportLinkedText text={view.cancellation_payment.message} url={view.cancellation_payment.support_url} />
      : "This time is no longer reserved.",
  }[outcome];
  const hasPayment = Boolean(payment && payment.amount_total > 0);
  const managePath = buildBookingManagePath(token);

  return (
    <div className="relative mx-auto w-full max-w-md">
      {celebrate && isBooked && <Confetti />}

      <div className="relative z-10 space-y-4 px-4 py-6 pb-10">
        {/* Hero */}
        <div className="flex flex-col items-center gap-4 pt-2 text-center">
          <Halo outcome={outcome} />
          <div>
            <h1 className="text-[21px] font-bold tracking-tight text-app-text">
              {title}
            </h1>
            <p className="mx-auto mt-2 max-w-[16rem] text-[12.5px] leading-[18px] text-app-text-strong" role="status" data-testid="booking-outcome">
              {words}
            </p>
          </div>
        </div>

        {isPending && <PendingTimeline />}
        {isPending && (
          <div className="flex justify-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-app-info-light bg-app-info-bg px-3 py-1.5 text-[11px] font-bold text-app-info">
              <Clock className="h-3 w-3" aria-hidden />
              Hosts usually reply within a day
            </span>
          </div>
        )}

        {outcome === "checking" && (
          <button type="button" onClick={() => setTries((n) => n + 1)} disabled={asking}
            className="h-12 w-full rounded-xl border border-app-border bg-app-surface text-[14.5px] font-bold text-app-text hover:bg-app-hover disabled:opacity-60">
            {asking ? "Checking…" : "Check again"}
          </button>
        )}
        {canPay && secret && eventType && (
          <CheckoutPanel
            clientSecret={secret}
            payLabel={view.money?.pay_now_text ? `Pay ${payNow} & book` : reviewCtaLabel(eventType, true)}
            pillar={pillar}
            returnUrl={bankReturnUrl(token)}
            purchaseScope={guestScope(token)}
            onPaid={async () => {
              const now = await checkPayment(token);
              if (now.state === "unpaid" || now.state === "unknown") throw new Error(now.message);
              justPaid.current = true;
              setTries((n) => n + 1);
            }}
          />
        )}
        {outcome === "unpaid" && payProblem && (
          <button type="button" onClick={() => setTries((n) => n + 1)} disabled={asking} data-testid="pay-again"
            className={clsx("flex h-12 w-full items-center justify-center rounded-xl text-[14.5px] font-bold shadow-sm hover:opacity-95 disabled:opacity-60", tk.bg, tk.textOn)}>
            {asking ? "Trying…" : "Try again"}
          </button>
        )}
        {/* A booking let go while its payment was asked for is closed with a problem said: it still leads to another time. */}
        {pickAgain && (outcome === "closed" || (outcome === "unpaid" && !canPay && !payProblem)) && (
          <Link href={pickAgain} className={clsx("flex h-12 w-full items-center justify-center rounded-xl text-[14.5px] font-bold shadow-sm hover:opacity-95", tk.bg, tk.textOn)}>
            Pick a time again
          </Link>
        )}

        <BookingSummaryCard
          dimmed={outcome === "closed"}
          struck={outcome === "closed"}
          hostName={hostName}
          eventName={eventName}
          pillar={pillar}
          startISO={booking.start_at}
          endISO={booking.end_at}
          tz={tz}
          locationMode={eventType?.location_mode}
          locationDetail={eventType?.location_detail}
          whereText={view.where_text}
          inviteeName={booking.invitee_name}
        />

        {/* Receipt */}
        {view.money ? (
          <BookingMoneyLine money={view.money} canPay />
        ) : hasPayment && payment && (isBooked || isPending) ? (
          <div className="rounded-xl border border-app-success-light bg-app-success-bg px-3.5 py-3">
            <div className="flex items-center gap-2">
              <MailCheck
                className="h-4 w-4 shrink-0 text-app-success"
                aria-hidden
              />
              <span className="flex-1 text-[12px] font-bold text-app-success">
                {["captured_hold", "transfer_scheduled", "transfer_pending", "transferred", "succeeded", "completed"].includes(payment.payment_status)
                  ? "Payment received"
                  : getPaymentStatusLabel(payment.payment_status)}
              </span>
              <span className="text-[15px] font-extrabold tabular-nums text-app-success">
                {formatCents(payment.amount_total, payment.currency)}
              </span>
            </div>
          </div>
        ) : null}

        {/* Add to calendar */}
        {isBooked && (
          <div className="rounded-2xl border border-app-border bg-app-surface px-2 py-1">
            <AddToCalendar
              event={{
                title: eventName,
                start: booking.start_at,
                end: booking.end_at,
                description: `Booking with ${hostName} — ${formatSlotRange(booking.start_at, booking.end_at, tz)}`,
              }}
              icsUrl={publicBooking.getIcsUrl(token)}
            />
          </div>
        )}

        {/* Manage link */}
        <Link
          href={managePath}
          className="flex items-start gap-2 px-1 text-[11.5px] leading-4 text-app-text-secondary"
        >
          <Settings2
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-app-text-muted"
            aria-hidden
          />
          {outcome === "closed" ? (
            <span className={clsx("font-bold", tk.text)}>See this booking</span>
          ) : (
            <span>
              Need to change it?{" "}
              <span className={clsx("font-bold", tk.text)}>
                {outcome === "unpaid" ? "Cancel it" : "Reschedule or cancel"}
              </span>{" "}
              anytime.
            </span>
          )}
        </Link>

        {/* Create-account nudge, for someone without one */}
        {guest && (
          <GuestReceiptActions receiptToken={guest.receiptToken} claimToken={guest.claimToken} email={guest.email}
            saveText="See this booking in Orders, bookings & rewards, keep the receipt, and review the business after your visit." />
        )}
        {!guest && getAuthToken() === null && <Link
          href={authPageHref("/register", "/app/scheduling/my-bookings")}
          className={clsx(
            "flex items-center gap-3 rounded-xl border px-3.5 py-3",
            tk.bgSoft,
            PILLAR_BORDER_BG[pillar],
          )}
        >
          <span
            className={clsx(
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-app-surface",
              tk.text,
              PILLAR_BORDER_BG[pillar],
            )}
          >
            <UserPlus className="h-4 w-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[12px] font-bold text-app-text">
              Create an account to manage your bookings
            </span>
            <span className="block text-[10.5px] text-app-text-secondary">
              Reschedule, cancel, and rebook in one place.
            </span>
          </span>
          <CalendarClock
            className={clsx("h-4 w-4 shrink-0", tk.text)}
            aria-hidden
          />
        </Link>}
      </div>
    </div>
  );
}
