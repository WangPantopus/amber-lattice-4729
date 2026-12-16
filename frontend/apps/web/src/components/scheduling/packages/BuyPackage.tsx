"use client";

// W15 · G10 — Buy Package (public / customer). Checkout reusing the read-only
// components/payments/StripeProvider + PaymentElement (never a hand-drawn card
// form), exactly like the W6 booking checkout — only the order reference
// differs. Flow: summary → POST /packages/:id/buy (creates the PackageCredit +
// returns a Stripe TEST clientSecret when priced) → confirm the PaymentIntent →
// credits granted. Free packages skip straight to success.
//
// Signed out, a priced package is bought with an email address (the server may
// ask for an account instead; a free one always needs it), and its sessions are
// booked once it is saved to an account. The price shown is the server's, and it is sent with the purchase: when the
// business has changed it meanwhile nothing is charged, and the page shows the new one.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import {
  BadgeCheck,
  CheckCircle2,
  CloudOff,
  Lock,
  LogIn,
  RotateCcw,
  Ticket,
  TicketCheck,
} from "lucide-react";
import {
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import * as api from "@pantopus/api";
import type {
  CancellationPolicyValue,
  SchedulingOwnerRef,
} from "@pantopus/types";
import StripeProvider from "@/components/payments/StripeProvider";
import {
  CancellationPolicy,
  pillarTokens,
  type Pillar,
} from "@/components/scheduling";
import { decodeError } from "@/components/scheduling/decodeError";
import GuestDetails, { guestEmailOk, type GuestPerson } from "@/components/money/GuestDetails";
import GuestReceiptActions from "@/components/money/GuestReceiptActions";
import { apiError, requestId } from "@/components/money/money";
import { renewSignIn } from "@/components/scheduling/public/confirm/renewSignIn";
import { authPageHref } from "@/lib/auth-utils";
import { dropPurchase, keepPurchase, keptPurchase, leavingForBank } from "@/lib/guestPurchase";
import { creditProgress } from "@/components/scheduling/packages/credits";
import {
  formatCents,
  perSessionLabel,
} from "@/components/scheduling/packages/money";

export interface BuyPackageProps {
  packageId: string;
  ownerRef: SchedulingOwnerRef;
  name: string;
  sessionsCount: number;
  priceCents: number;
  currency: string;
  ownerName: string;
  ownerSubtitle: string | null;
  pillar: Pillar;
  eligibleLabel: string | null;
  /** Wire value — object or string; the CancellationPolicy renderer tolerates both. */
  policy: CancellationPolicyValue | null;
  returnPath: string;
}

type Phase = "summary" | "checkout" | "success" | "signin" | "owned";

export default function BuyPackage(props: BuyPackageProps) {
  const {
    packageId,
    ownerRef,
    name,
    sessionsCount,
    priceCents,
    currency,
    ownerName,
    ownerSubtitle,
    pillar,
    eligibleLabel,
    policy,
    returnPath,
  } = props;

  const tk = pillarTokens(pillar);
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("summary");
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [grantedSessions, setGrantedSessions] = useState(sessionsCount);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Pre-purchase credit detection: inline upsell if credits already exist.
  const [existingCredits, setExistingCredits] = useState<number | null>(null);
  // One purchase until it is paid or over: a retry (a lost reply, a second tap, a reload) reuses this id, so
  // the server answers with the pack it already granted instead of granting another.
  const purchaseRequestId = useRef<string | null>(null);

  // ── Without an account ──
  const scope = `package:${packageId}`;
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [person, setPerson] = useState<GuestPerson>({ email: "", name: "" });
  // The purchase this tab started: what confirms it and opens its receipt.
  const [guestBuy, setGuestBuy] = useState<{ creditId: string; receiptToken: string } | null>(null);
  const [claimToken, setClaimToken] = useState<string | undefined>();
  const [myCreditId, setMyCreditId] = useState<string | null>(null);
  const asGuest = signedIn === false && priceCents > 0;
  // Back from a bank's page, or reloaded while paying, until the server says what became of the payment: nothing is
  // bought again meanwhile.
  const [checking, setChecking] = useState(false);

  const confirmAsGuest = async (buy: { creditId: string; receiptToken: string }) => {
    const paid = await api.guestCheckout.confirmPackage(buy.creditId, buy.receiptToken);
    setGrantedSessions(paid.credit.remaining);
    setClaimToken(paid.claim_token);
    setPhase("success");
  };

  // A signed-in person's purchase, kept until it is known to be paid: its request id, and which credit it pays for.
  const mineScope = `package-mine:${packageId}`;
  const endMine = () => {
    dropPurchase(mineScope);
    purchaseRequestId.current = null;
  };
  const confirmAsMe = async (creditId: string) => {
    const paid = await api.scheduling.confirmPackage(creditId, ownerRef);
    setGrantedSessions(creditProgress(paid.credit).left);
    endMine();
    setPhase("success");
  };

  // Who this is; and the purchase this tab started: a refresh, or the bank's own page coming back, asks the server about
  // it (nothing is charged by asking).
  useEffect(() => {
    let alive = true;
    void (async () => {
      await renewSignIn().catch(() => false);
      if (!alive) return;
      const here = api.getAuthToken() !== null;
      setSignedIn(here);
      const kept = keptPurchase(scope);
      if (kept) setPerson({ email: kept.email, name: kept.name });
      const query = new URLSearchParams(window.location.search);
      const back = query.has("payment_intent");
      // The bank said yes a moment ago: the server can need a little longer to hear it.
      const bankSaidYes = ["succeeded", "processing"].includes(query.get("redirect_status") ?? "");
      const mine = here ? keptPurchase(mineScope)?.what : null;
      const ask = async (confirm: () => Promise<void>) => {
        for (let tries = bankSaidYes ? 3 : 1; alive; tries -= 1) {
          const problem = await confirm().then(() => null, apiError);
          if (!problem) return;
          if (tries <= 1 || problem.code !== "PAYMENT_NOT_COMPLETE") {
            // Not this account's (someone else signed in here since): nothing of theirs to go on with.
            if (mine && problem.status === 404) { endMine(); return; }
            if (alive && (back || problem.code !== "PAYMENT_NOT_COMPLETE")) setError(problem.message);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 2500));
        }
      };
      const buy = !here && kept?.receiptToken && kept.what ? { creditId: kept.what, receiptToken: kept.receiptToken } : null;
      if (buy) setGuestBuy(buy);
      if (mine || buy) {
        setChecking(back || Boolean(mine));
        await ask(() => (mine ? confirmAsMe(mine) : confirmAsGuest(buy!)));
        if (alive) setChecking(false);
      }
      if (alive && back) window.history.replaceState(window.history.state, "", returnPath);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    api.scheduling
      .getMyPackages(ownerRef)
      .then((res) => {
        if (!alive) return;
        const credits = (res.credits ?? []).filter(
          (c) => c.package_id === packageId && creditProgress(c).left > 0,
        );
        if (credits.length > 0) {
          setExistingCredits(
            credits.reduce(
              (sum, c) => sum + creditProgress(c).left,
              0,
            ),
          );
        }
      })
      .catch(() => {
        /* best-effort; gate stays hidden if unavailable */
      });
    return () => {
      alive = false;
    };
  }, [ownerRef, packageId, signedIn]);

  const perSession = perSessionLabel(priceCents, sessionsCount, currency);
  const totalLabel = formatCents(priceCents, currency);

  const startPurchase = async () => {
    // A free package goes to an account: there is nothing else to keep it by.
    if (signedIn === false && !asGuest) {
      setPhase("signin");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (asGuest) {
        const email = person.email.trim();
        const name = person.name.trim();
        const kept = keptPurchase(scope);
        const purchase = { requestId: kept?.requestId ?? requestId(), what: kept?.what ?? "", email, name, receiptToken: kept?.receiptToken };
        keepPurchase(scope, purchase);
        const started = await api.guestCheckout.buyPackage(packageId, { guest_email: email, ...(name ? { guest_name: name } : {}),
          client_request_id: purchase.requestId, expected_price_cents: priceCents });
        keepPurchase(scope, { ...purchase, what: started.credit.id, receiptToken: started.guest_receipt_token });
        const buy = { creditId: started.credit.id, receiptToken: started.guest_receipt_token };
        setGuestBuy(buy);
        if (!started.clientSecret) { await confirmAsGuest(buy); return; }
        setClientSecret(started.clientSecret);
        setPhase("checkout");
        return;
      }
      setGuestBuy(null);
      const started = keptPurchase(mineScope);
      purchaseRequestId.current = started?.requestId ?? purchaseRequestId.current ?? requestId();
      keepPurchase(mineScope, { requestId: purchaseRequestId.current, what: started?.what ?? "", email: "", name: "" });
      const res = await api.scheduling.buyPackage(packageId, ownerRef, purchaseRequestId.current, priceCents);
      const granted = res.credit?.remaining ?? res.credit?.remaining_sessions;
      if (granted != null) setGrantedSessions(granted);
      if (res.clientSecret) {
        keepPurchase(mineScope, { requestId: purchaseRequestId.current, what: res.credit.id, email: "", name: "" });
        setMyCreditId(res.credit.id);
        setClientSecret(res.clientSecret);
        setPhase("checkout");
      } else {
        endMine();
        setPhase("success");
      }
    } catch (err) {
      const decoded = decodeError(err);
      const code = decoded.kind === "error" ? decoded.code : null;
      if (code === "ALREADY_OWNED") {
        setPhase("owned");
      } else if (code === "PRICE_CHANGED") {
        // A purchase of its own at the new price: the one started at the old price is let go.
        dropPurchase(scope);
        endMine();
        setError(decoded.message);
        router.refresh();
      } else if (code === "PURCHASE_CLOSED" || code === "PURCHASE_REQUEST_REUSED") {
        // That purchase is over: the next press starts one of its own.
        dropPurchase(scope);
        endMine();
        setError(decoded.message);
      } else if (apiError(err).status === 429) {
        // Too many tries for now. Its words offer signing in too, but the form stays, so another email can be tried.
        setError(decoded.message);
      } else if (
        code === "GUEST_CHECKOUT_OFF" ||
        code === "PACKAGE_NEEDS_ACCOUNT" ||
        code === "UNAUTHORIZED" ||
        /sign in|log in|unauthor|not authenticated/i.test(decoded.message)
      ) {
        setPhase("signin");
      } else {
        setError(decoded.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (phase === "success") {
    return (
      <Shell pillar={pillar}>
        <div className="flex flex-col items-center py-8 text-center">
          <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-app-success-bg text-app-success">
            <CheckCircle2 className="h-8 w-8" aria-hidden />
          </span>
          <h1 className="text-lg font-bold text-app-text">
            You&apos;re all set
          </h1>
          <p className="mt-1.5 max-w-xs text-sm text-app-text-secondary">
            {grantedSessions} {grantedSessions === 1 ? "credit" : "credits"} for{" "}
            <span className="font-semibold text-app-text">{name}</span>{" "}
            {grantedSessions === 1 ? "is" : "are"} {guestBuy ? "paid for" : "ready to use"}.
          </p>
          {!guestBuy && <Link
            href="/app/scheduling/my-packages"
            className="mt-6 inline-flex items-center justify-center rounded-xl bg-primary-600 px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-primary-700"
          >
            View my packages
          </Link>}
        </div>
        {guestBuy && (
          <GuestReceiptActions receiptToken={guestBuy.receiptToken} claimToken={claimToken} email={person.email}
            saveText="Save it to Pantopus to book your sessions." />
        )}
        {guestBuy && (
          <button
            type="button"
            onClick={() => {
              dropPurchase(scope);
              setGuestBuy(null);
              setClaimToken(undefined);
              setClientSecret(null);
              setPhase("summary");
            }}
            className="mx-auto mt-1 text-sm font-semibold text-app-text underline"
          >
            Buy it again
          </button>
        )}
      </Shell>
    );
  }

  if (phase === "signin") {
    return (
      <Shell pillar={pillar}>
        <div className="flex flex-col items-center py-8 text-center">
          <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-app-surface-sunken text-app-text-secondary">
            <LogIn className="h-7 w-7" aria-hidden />
          </span>
          <h1 className="text-lg font-bold text-app-text">Sign in to buy</h1>
          <p className="mt-1.5 max-w-xs text-sm text-app-text-secondary">
            We&apos;ll send your receipt and credits to your account. Sign in to
            finish buying{" "}
            <span className="font-semibold text-app-text">{name}</span>.
          </p>
          <Link
            href={authPageHref("/login", returnPath)}
            className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-primary-600 px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-primary-700"
          >
            <LogIn className="h-4 w-4" aria-hidden />
            Sign in
          </Link>
        </div>
      </Shell>
    );
  }

  if (phase === "checkout" && clientSecret) {
    return (
      <Shell pillar={pillar}>
        <OwnerCard name={ownerName} subtitle={ownerSubtitle} pillar={pillar} />
        <SummaryCard
          name={name}
          sessionsCount={sessionsCount}
          perSession={perSession}
          total={totalLabel}
        />
        <Checkout
          clientSecret={clientSecret}
          payLabel={`Pay ${totalLabel}`}
          pillar={pillar}
          returnUrl={`${window.location.origin}${returnPath}`}
          purchaseScope={guestBuy ? scope : mineScope}
          onPaid={async () => {
            if (guestBuy) await confirmAsGuest(guestBuy);
            else if (myCreditId) await confirmAsMe(myCreditId);
            else setPhase("success");
          }}
        />
      </Shell>
    );
  }

  // ── Summary ──────────────────────────────────────────────────
  // When ALREADY_OWNED is returned post-click, treat same as inline upsell.
  const displayedCredits =
    phase === "owned" ? (existingCredits ?? 1) : existingCredits;

  const free = priceCents <= 0;
  return (
    <Shell pillar={pillar}>
      <p className="text-[12px] leading-4 text-app-text-secondary">
        Save by buying {sessionsCount} sessions up front.
      </p>

      <OwnerCard name={ownerName} subtitle={ownerSubtitle} pillar={pillar} />

      {displayedCredits != null && displayedCredits > 0 && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-app-info-light bg-app-info-bg p-3">
          <div className="flex items-start gap-2.5">
            <Ticket
              className="mt-0.5 h-4 w-4 shrink-0 text-app-info"
              aria-hidden
            />
            <span className="text-[11.5px] font-semibold leading-4 text-app-text-secondary">
              You already have {displayedCredits}{" "}
              {displayedCredits === 1 ? "credit" : "credits"} left on this
              package.
            </span>
          </div>
          <Link
            href="/app/scheduling/my-packages"
            className="flex h-9 w-full items-center justify-center rounded-[9px] border border-app-border-strong bg-app-surface text-[12.5px] font-bold text-app-text transition hover:bg-app-hover"
          >
            Use a credit instead
          </Link>
        </div>
      )}

      <SummaryCard
        name={name}
        sessionsCount={sessionsCount}
        perSession={perSession}
        total={totalLabel}
      />

      {eligibleLabel && (
        <div
          className={clsx("flex items-start gap-2.5 rounded-xl p-3", tk.bgSoft)}
        >
          <TicketCheck
            className={clsx("mt-0.5 h-4 w-4 shrink-0", tk.text)}
            aria-hidden
          />
          <div className="min-w-0">
            <p className="text-[11.5px] font-bold text-app-text">
              Use credits on
            </p>
            <p className="mt-0.5 text-[11px] leading-4 text-app-text-secondary">
              {eligibleLabel}
            </p>
          </div>
        </div>
      )}

      {policy && <CancellationPolicy policy={policy} />}

      {asGuest && <GuestDetails value={person} onChange={setPerson} disabled={submitting} signInHref={authPageHref("/login", returnPath)} />}

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-app-error-light bg-app-error-bg px-3 py-2.5">
          <RotateCcw
            className="mt-0.5 h-4 w-4 shrink-0 text-app-error"
            aria-hidden
          />
          <p className="text-[11.5px] font-medium leading-4 text-app-error">
            {error}
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={startPurchase}
        disabled={submitting || checking || signedIn === null || (asGuest && !guestEmailOk(person.email))}
        className={clsx(
          "flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[14.5px] font-bold transition disabled:cursor-not-allowed disabled:opacity-60",
          tk.bg,
          tk.textOn,
          "shadow-sm hover:opacity-95",
        )}
      >
        {submitting || checking ? (
          checking ? "Checking your payment…" : "Starting checkout…"
        ) : (
          <>
            <Lock className="h-4 w-4" aria-hidden />
            {free ? "Get package" : `Pay ${totalLabel}`}
          </>
        )}
      </button>
    </Shell>
  );
}

function Shell({ children }: { pillar: Pillar; children: React.ReactNode }) {
  return (
    <main className="mx-auto min-h-screen w-full max-w-md px-4 py-8">
      <div className="flex flex-col gap-3">{children}</div>
    </main>
  );
}

function OwnerCard({
  name,
  subtitle,
  pillar,
}: {
  name: string;
  subtitle: string | null;
  pillar: Pillar;
}) {
  const tk = pillarTokens(pillar);
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-3 shadow-sm">
      <span
        className={clsx(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[15px] font-bold text-white",
          tk.bg,
        )}
        aria-hidden
      >
        {name.charAt(0).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[13.5px] font-bold text-app-text">
            {name}
          </span>
          <BadgeCheck
            className={clsx("h-3.5 w-3.5 shrink-0", tk.text)}
            aria-hidden
          />
        </div>
        {subtitle && (
          <p className="truncate text-[11px] text-app-text-muted">{subtitle}</p>
        )}
      </div>
    </div>
  );
}

function SummaryCard({
  name,
  sessionsCount,
  perSession,
  total,
}: {
  name: string;
  sessionsCount: number;
  perSession: string | null;
  total: string;
}) {
  return (
    <div className="rounded-2xl border border-app-border bg-app-surface p-4 shadow-sm">
      <p className="mb-2 text-[14px] font-bold text-app-text">{name}</p>
      <Line
        label={`${sessionsCount} ${sessionsCount === 1 ? "session" : "sessions"}`}
        value={total}
      />
      {perSession && (
        <Line label="Per session" value={perSession.replace(" each", "")} />
      )}
      <div className="my-2 h-px bg-app-border" />
      <Line label="Total" value={total} strong />
    </div>
  );
}

function Line({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-center justify-between py-1">
      <span
        className={clsx(
          strong
            ? "text-[13.5px] font-bold text-app-text"
            : "text-[12.5px] font-medium text-app-text-secondary",
        )}
      >
        {label}
      </span>
      <span
        className={clsx(
          "tabular-nums",
          strong
            ? "text-[16px] font-extrabold text-app-text"
            : "text-[13px] font-bold text-app-text",
        )}
      >
        {value}
      </span>
    </div>
  );
}

// ─── Stripe checkout (mirrors W6 CheckoutPanel) ─────────────────────────

function Checkout({
  clientSecret,
  payLabel,
  pillar,
  onPaid,
  returnUrl,
  purchaseScope,
}: {
  clientSecret: string;
  payLabel: string;
  pillar: Pillar;
  onPaid: () => Promise<void>;
  /** Where a bank's own page returns to. */
  returnUrl: string;
  /** What this tab keeps of the purchase (lib/guestPurchase). */
  purchaseScope: string;
}) {
  const [cardError, setCardError] = useState<string | null>(null);

  if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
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
            Your package is reserved — try again in a moment, no need to start
            over.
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
        returnUrl={returnUrl}
        purchaseScope={purchaseScope}
        cardError={cardError}
        setCardError={setCardError}
      />
    </StripeProvider>
  );
}

function CheckoutInner({
  payLabel,
  pillar,
  onPaid,
  returnUrl,
  purchaseScope,
  cardError,
  setCardError,
}: {
  payLabel: string;
  pillar: Pillar;
  onPaid: () => Promise<void>;
  returnUrl: string;
  purchaseScope: string;
  cardError: string | null;
  setCardError: (v: string | null) => void;
}) {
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
      setCardError(`Your card was accepted. ${apiError(err).message}`);
      setSubmitting(false);
    }
  };

  const handlePay = async () => {
    if (!stripe || !elements) return;
    setSubmitting(true);
    setCardError(null);
    if (accepted) {
      await finish();
      return;
    }
    try {
      const { error, paymentIntent } = await leavingForBank(purchaseScope, () => stripe.confirmPayment({
        elements,
        confirmParams: { return_url: returnUrl },
        redirect: "if_required",
      }));
      if (error) {
        setCardError(
          error.message || "That payment didn't go through. Try another card.",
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
      setCardError(
        "Your card needs another step. Check the card or try a different one.",
      );
      setSubmitting(false);
    } catch {
      setCardError(
        "Something went wrong taking the payment. Your package is still reserved.",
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
        <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-app-error-light bg-app-error-bg px-3 py-2.5">
          <RotateCcw
            className="mt-0.5 h-4 w-4 shrink-0 text-app-error"
            aria-hidden
          />
          <p className="text-[11.5px] font-medium leading-4 text-app-error">
            {cardError}
          </p>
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
          "Confirming payment…"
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
