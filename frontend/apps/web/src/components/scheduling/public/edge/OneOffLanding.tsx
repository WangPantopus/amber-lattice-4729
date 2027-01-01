"use client";

// One-off / single-use link landing (/book/o/:token). Reuses the W0 SlotPicker
// (slots fetched via getOneOff — offered slots or computed availability), then a
// the booking form → create. Single-use/expired links and 409 conflicts surface
// here (D5/D7). Paid one-offs (what the server says is paid) hand off to the
// Stripe CheckoutPanel. The confirmed page says how it went: booked, or a request.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, Ticket, ArrowLeft } from "lucide-react";
import type {
  BookingSlot,
  PublicEventType,
  PublicBookingHost,
  SlotConflict,
} from "@pantopus/types";
import { authSessionMarker, getAuthToken, publicBooking } from "@pantopus/api";
import {
  SlotPicker,
  TerminalState,
  decodeError,
  asSlotConflict,
  type Pillar,
} from "@/components/scheduling";
import { authPageHref } from "@/lib/auth-utils";
import { useMe } from "@/lib/me";
import HostChoice from "../HostChoice";
import ConflictView from "./ConflictView";
import { bankReturnUrl, bookingSession, checkPayment, confirmedPath, forgetLinkBooking, guestScope as bookingScope, keepGuestBooking, keepLinkBooking, keepPayment, linkBooking, sendsAgain } from "../confirm/bookingPayment";
import { requestId } from "@/components/money/money";
import { dropPurchase, keepPurchase, keptPurchase } from "@/lib/guestPurchase";
import {
  buildBookingInput,
  emptyIntake,
  type IntakeValues,
  payNowText,
  priceLine,
  priceMode,
  readQuestions,
  validateIntake,
} from "../confirm/confirmUtils";
import IntakeForm, { BookingSessionChanged, useBookingActor } from "../confirm/IntakeForm";
import RefundText from "../confirm/RefundText";
import { useHomeAddress } from "../confirm/useHomeAddress";
import StateRouter from "./StateRouter";
import CheckoutPanel from "../confirm/CheckoutPanel";
import {
  durationLabel,
  money,
  formatRange,
  locationIcon,
  viewerTimezone,
} from "./edgeUtils";

type Step = "pick" | "intake" | "conflict" | "checkout" | "used" | "original";

function slotMinutes(slot: BookingSlot) {
  return (Date.parse(slot.end) - Date.parse(slot.start)) / 60_000;
}

function visitKey(slot: BookingSlot, hostId: string | null) {
  return `${hostId ?? ""}/${Date.parse(slot.start)}/${Date.parse(slot.end)}`;
}

interface CreatedState {
  scope: string;
  requestId: string;
  session: string;
  slot: BookingSlot;
  manageToken: string;
  clientSecret: string;
}

/**
 * On the page of a link that is used up: the one whose booking this tab made goes on to it, to finish paying or see it.
 * Once that booking is over there is nothing to go on to.
 */
export function ResumeLinkBooking({ token }: { token: string }) {
  const router = useRouter();
  useEffect(() => {
    const made = linkBooking(token);
    if (!made) return;
    const path = window.location.pathname;
    let here = true;
    void publicBooking.getBookingByToken(made).then(
      ({ booking }) => booking.status === "cancelled" || booking.status === "declined",
      // Not read just now: its own page says so, and tries again.
      () => false,
    ).then((over) => {
      if (!here || path !== window.location.pathname || linkBooking(token) !== made) return;
      if (over) forgetLinkBooking(token);
      else router.replace(confirmedPath(made));
    });
    return () => { here = false; };
  }, [router, token]);
  return null;
}

export default function OneOffLanding({
  token,
  eventType,
  pillar = "personal",
}: {
  token: string;
  eventType: PublicEventType;
  pillar?: Pillar;
}) {
  const router = useRouter();
  const [tz, setTz] = useState<string>(() => viewerTimezone());
  const [visit, showVisit] = useState<{ step: Step }>({ step: "pick" });
  const { step } = visit;
  // Reopening the same step after Back is a new visit. An earlier answer
  // must not change this screen or finish a different checkout.
  const visible = useRef<{ token: string; path: string; visit: typeof visit } | null>(null);
  useEffect(() => {
    visible.current = { token, path: window.location.pathname, visit };
    return () => { visible.current = null; };
  }, [token, visit]);
  const setStep = (next: Step) => {
    visible.current = null;
    showVisit({ step: next });
  };
  const stillHere = () => visible.current?.token === token
    && visible.current.path === window.location.pathname && visible.current.visit === visit;
  const [picked, setPicked] = useState<BookingSlot | null>(null);
  const [values, setValues] = useState<IntakeValues>(emptyIntake);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState<SlotConflict | null>(null);
  const [created, setCreated] = useState<CreatedState | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [termsChanged, setTermsChanged] = useState(false);
  // This email address has had its share of bookings as a guest: an account books on.
  const [emailFull, setEmailFull] = useState(false);
  const [tryAgain, setTryAgain] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const LocationIcon = locationIcon(eventType.location_mode);
  const priced = priceMode(eventType) !== "free";
  const questions = useMemo(() => readQuestions(eventType), [eventType]);
  const addressNeeded = Boolean(eventType.address_needed);

  // Someone signed in books as themselves: the booking, and any money, is theirs only under the account's own email.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { setSignedIn(getAuthToken() !== null); }, []);
  const profile = useMe({ enabled: signedIn === true }).data;
  const me = signedIn ? profile : undefined;
  const { changed, setChanged, current, reviewer } = useBookingActor(signedIn, me?.id);
  const [someoneElse, setSomeoneElse] = useState(false);
  useEffect(() => {
    if (!me?.email || someoneElse) return;
    setValues((v) => (v.email ? v : { ...v, firstName: v.firstName || me.firstName || "", lastName: v.lastName || me.lastName || "", email: me.email, phone: v.phone || me.phoneNumber || "" }));
  }, [me, someoneElse]);
  const homeAddress = useHomeAddress(addressNeeded && signedIn === true && !someoneElse);
  useEffect(() => {
    if (homeAddress) setValues((v) => (v.address ? v : { ...v, address: homeAddress }));
  }, [homeAddress]);
  const bookingAs = Boolean(me?.email && me.firstName && me.lastName && !someoneElse && values.email === me.email);
  // Paying to book without an account, where the server takes it.
  const [guestsOff, setGuestsOff] = useState(false);
  const asGuest = priced && signedIn === false && !guestsOff && eventType.guest_checkout?.available === true;
  const mustSignIn = priced && signedIn === false && !asGuest;
  const signIn = () => router.push(authPageHref("/login", window.location.pathname));

  // Who does it, where the customer may choose: the times are then the ones that person is free.
  const [lengths, setLengths] = useState<number[]>([]);
  const [hosts, setHosts] = useState<PublicBookingHost[]>([]);
  const [hostId, setHostId] = useState<string | null>(null);
  const [rejected, setRejected] = useState<{ slots: Set<string>; day: string } | null>(null);
  const fetchSlots = useMemo(
    () => async (range: { from: string; to: string; tz: string }) => {
      const res = await publicBooking.getOneOff(token, range);
      setHosts(res.hosts ?? []);
      // An invitation can keep listing an unavailable time. Exclude only
      // the rejected length and host, even after a second conflict.
      const slots = (res.slots ?? []).filter((slot) =>
        (!hostId || slot.host_ids?.includes(hostId)) && !rejected?.slots.has(visitKey(slot, hostId)));
      const available = [...new Map(slots.map((slot) => [visitKey(slot, hostId), slot])).values()];
      setLengths([...new Set(available.map(slotMinutes).filter((minutes) => Number.isInteger(minutes) && minutes > 0))]);
      return available;
    },
    [token, hostId, rejected],
  );

  const create = async (slot: BookingSlot) => {
    if (submitting) return;
    const durationMin = slotMinutes(slot);
    if (!Number.isInteger(durationMin) || durationMin <= 0 ||
        !(eventType.durations ?? [eventType.default_duration]).includes(durationMin)) {
      setSubmitError("That visit length is no longer offered. Please ask the provider for another time.");
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    setEmailFull(false);
    setTryAgain(false);
    setConflict(null);
    const session = authSessionMarker();
    try {
      const actor = await reviewer();
      if (!stillHere()) return;
      if (actor === undefined) {
        setSubmitting(false);
        return;
      }
      const body = {
        ...buildBookingInput(values, { startAt: slot.start, durationMin, timezone: tz, questions, addressNeeded }),
        expected_actor_id: actor,
        ...(eventType.terms_revision ? { terms_revision: eventType.terms_revision } : {}),
        ...(hostId ? { requested_host_id: hostId } : {}),
      };
      // Keep retries with this visit and sign-in without storing contact details.
      const guest = asGuest && actor === null;
      const scope = `book:o/${token}:${Date.parse(slot.start)}`;
      const what = bookingSession();
      const kept = guest && what ? keptPurchase(scope) : null;
      const guestRequestId = kept && kept.what === what ? kept.requestId : requestId();
      if (guest && what) keepPurchase(scope, { requestId: guestRequestId, what, email: "", name: "" });
      const res = await publicBooking.createOneOffBooking(token, guest ? { ...body, guest_email: body.email, client_request_id: guestRequestId }
        : priced && me?.email ? { ...body, email: me.email } : body);
      // A replay can refer to an older appointment at the same start.
      // Keep payment, the receipt and the return link tied to the reviewed visit.
      if (!current()) return;
      const booking = res?.booking;
      if (!booking?.id || !res.manageToken || res.eventType?.id !== eventType.id ||
          (booking.status !== "confirmed" && booking.status !== "pending") ||
          Date.parse(booking.start_at) !== Date.parse(slot.start) ||
          Date.parse(booking.end_at) !== Date.parse(slot.end)) {
        if (!stillHere()) return;
        setStep("original");
        setSubmitting(false);
        return;
      }
      if (guest && res.guest_receipt_token) keepGuestBooking(res.manageToken, res.guest_receipt_token, body.email);
      keepLinkBooking(token, res.manageToken);
      if (res.clientSecret && priced) {
        keepPayment(res.manageToken, res.clientSecret);
        // Preserve the original checkout for a deliberate return after Back.
        if (!stillHere()) return;
        setCreated({ slot, scope, requestId: guestRequestId, session, manageToken: res.manageToken, clientSecret: res.clientSecret });
        setStep("checkout");
        setSubmitting(false);
      } else {
        // Booked, and the next page is on its way: the button stays off, or a second press would book again.
        if (stillHere()) router.replace(confirmedPath(res.manageToken));
      }
    } catch (err) {
      if (!stillHere()) return;
      setSubmitting(false);
      if (!current()) return;
      const d = decodeError(err);
      if (d.kind === "error" && d.code === "BOOKING_TERMS_CHANGED") {
        setTermsChanged(true);
        return;
      }
      if (d.kind === "error" && d.code === "BOOKING_SESSION_CHANGED") {
        setChanged(true);
        return;
      }
      if (d.kind === "error" && d.code === "BOOKING_CHANGED") {
        setStep("original");
        return;
      }
      const c = asSlotConflict(d);
      if (c) {
        if (created) {
          setStep("original");
          return;
        }
        const slots = new Set(rejected?.slots).add(visitKey(slot, hostId));
        setRejected({ slots, day: (slot.startLocal || slot.start).slice(0, 10) });
        setPicked(null);
        setLengths([]);
        setConflict({
          ...c,
          alternatives: c.alternatives.filter((alt) => !slots.has(visitKey(alt, hostId))),
        });
        setStep("conflict");
        return;
      }
      if (
        d.kind === "expired" || d.kind === "not_found" ||
        (d.kind === "error" && d.code === "LINK_USED")
      ) {
        setStep("used");
        return;
      }
      if (d.kind === "error" && (d.code === "ADDRESS_REQUIRED" || d.code === "ADDRESS_TOO_LONG")) {
        setErrors({ address: d.message });
        return;
      }
      if (d.kind === "error" && (d.code === "PAYMENT_REQUIRES_SIGNIN" || d.code === "GUEST_CHECKOUT_OFF")) {
        if (signedIn) setChanged(true);
        setGuestsOff(true);
        return;
      }
      setSubmitError(d.message);
      setEmailFull(d.kind === "error" && d.code === "TOO_MANY_BOOKINGS_FOR_EMAIL");
      setTryAgain(sendsAgain(err));
    }
  };

  const submitIntake = () => {
    const next = validateIntake(values, questions, addressNeeded);
    setErrors(next);
    if (Object.keys(next).length || !picked) return;
    create(picked);
  };

  if (changed) return <BookingSessionChanged />;

  if (termsChanged) {
    return (
      <div role="alert" className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-sm font-semibold text-app-text">This service changed</h1>
        <p className="mt-1 text-xs text-app-text-secondary">
          Review the current price, terms and available times before booking.
        </p>
        <button type="button" onClick={() => window.location.reload()} className="mt-4 text-sm font-semibold text-app-personal underline">
          Review invitation
        </button>
      </div>
    );
  }

  if (step === "original") {
    return (
      <TerminalState
        icon={Ticket}
        pillar={pillar}
        title="Check your original booking"
        body={signedIn
          ? "Check the time and payment status in My bookings before trying again."
          : "Check your confirmation email or ask the provider before trying again."}
      >
        {signedIn && (
          <button type="button" onClick={() => router.push("/app/scheduling/my-bookings")}
            className="text-sm font-semibold text-app-personal underline">See my bookings</button>
        )}
      </TerminalState>
    );
  }

  if (step === "used") {
    return (
      <StateRouter
        state="expired"
        pillar={pillar}
        message="This invitation is no longer available. If you already submitted a booking, check your bookings or email before trying again."
      />
    );
  }

  // ── Checkout (paid) ───────────────────────────────────────────────────
  if (step === "checkout" && created) {
    const sameCheckout = () => {
      if (!stillHere() || !current()) return false;
      if (created.session === authSessionMarker()) return true;
      setStep("original");
      return false;
    };
    return (
      <div className="mx-auto w-full max-w-md px-4 py-6">
        {/* Their time is held: their details can still be corrected. */}
        <button
          type="button"
          onClick={() => setStep("intake")}
          className="mb-3 inline-flex items-center gap-1 text-xs font-bold text-app-personal"
        >
          <ArrowLeft className="h-3 w-3" aria-hidden />
          Your details
        </button>
        <h1 className="text-lg font-bold text-app-text-strong">
          Complete your payment
        </h1>
        <p className="mt-1 text-sm text-app-text-muted">
          {eventType.name} · {payNowText(eventType)}
        </p>
        <p className="mt-1 text-sm font-semibold text-app-text">
          {formatRange(created.slot.start, created.slot.end, tz)}
        </p>
        <div className="mt-4 space-y-3">
          <RefundText eventType={eventType} />
          <CheckoutPanel
            clientSecret={created.clientSecret}
            payLabel={`Pay ${payNowText(eventType)}`}
            pillar={pillar}
            returnUrl={bankReturnUrl(created.manageToken)}
            purchaseScope={bookingScope(created.manageToken)}
            onPaymentStart={sameCheckout}
            // Stripe has the card; the server says whether it's paid, and the next page says whether it's booked.
            onPaid={async () => {
              if (!sameCheckout()) return;
              const check = await checkPayment(created.manageToken);
              if (!sameCheckout()) return;
              if (check.state === "unpaid" || check.state === "unknown") throw new Error(check.message);
              const held = keptPurchase(created.scope);
              if (held?.requestId === created.requestId && held.what === bookingSession()) dropPurchase(created.scope);
              router.replace(confirmedPath(created.manageToken));
            }}
          />
        </div>
      </div>
    );
  }

  // ── Pick / intake / conflict ──────────────────────────────────────────
  const price = priceLine(eventType) || (eventType.price_cents > 0 ? money(eventType.price_cents, eventType.currency) : null);
  const minutes = picked && step === "intake" ? [slotMinutes(picked)] : lengths;
  const summary = (
    <div className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-3 py-3 shadow-sm">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-app-personal-bg text-app-personal">
        <LocationIcon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-app-text">
          {eventType.name}
        </p>
        {minutes.length > 0 && (
          <p className="mt-0.5 text-xs text-app-text-secondary">
            {minutes.map(durationLabel).join(" · ")}
          </p>
        )}
        {price && <p className="mt-0.5 text-xs font-medium text-app-text">{price}</p>}
      </div>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-app-surface-muted px-2 py-1 text-[10px] font-bold uppercase text-app-text-muted">
        <Ticket className="h-3 w-3" aria-hidden />
        Invite
      </span>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-md">
      <div className="flex h-12 items-center border-b border-app-border bg-app-surface px-2">
        {step === "intake" ? (
          <button
            type="button"
            disabled={submitting}
            aria-label={created ? "Back to payment" : "Back to times"}
            onClick={() => setStep(created ? "checkout" : "pick")}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-app-text hover:bg-app-hover"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </button>
        ) : (
          <span className="h-9 w-9" aria-hidden />
        )}
        <h1 className="flex-1 text-center text-[15px] font-semibold text-app-text">
          {step === "intake" ? "Your details" : "Pick a time"}
        </h1>
        <span className="h-9 w-9" aria-hidden />
      </div>

      <div className="space-y-4 px-4 py-4">
        {summary}

        {mustSignIn ? (
          <div className="rounded-xl border border-app-border bg-app-surface px-4 py-4 text-center" data-testid="booking-sign-in">
            <p className="text-sm font-semibold text-app-text">Sign in to book</p>
            <p className="mt-1 text-xs text-app-text-secondary">This one is paid by card, so it needs your account.</p>
            <button type="button" onClick={signIn}
              className="mt-3 h-10 w-full rounded-lg bg-app-personal-solid text-sm font-semibold text-white">Sign in</button>
          </div>
        ) : step === "conflict" && conflict ? (
          <ConflictView
            conflict={conflict}
            pillar={pillar}
            onPick={(slot) => {
              setPicked(slot);
              setConflict(null);
              setStep("intake");
            }}
            onPickAnother={() => {
              setConflict(null);
              setStep("pick");
            }}
          />
        ) : step === "intake" ? (
          <div className="space-y-3">
            {picked && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-app-personal-bg px-3 py-2.5">
                <span className="text-[13px] font-semibold text-app-text">
                  {formatRange(picked.start, picked.end, tz)}
                </span>
                {/* A time that is held is the link's one booking: the link has no others to offer. */}
                {!created && <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setStep("pick")}
                  className="inline-flex items-center gap-1 text-xs font-bold text-app-personal"
                >
                  <ArrowLeft className="h-3 w-3" aria-hidden />
                  Change
                </button>}
              </div>
            )}
            <IntakeForm
              values={values}
              errors={errors}
              questions={questions}
              onPatch={(patch) => setValues((v) => ({ ...v, ...patch }))}
              onAnswer={(key, value) => setValues((v) => ({ ...v, answers: { ...v.answers, [key]: value } }))}
              disabled={submitting}
              addressNeeded={addressNeeded}
              isPrefilled={bookingAs}
              prefilledName={[me?.firstName, me?.lastName].filter(Boolean).join(" ")}
              prefilledEmail={me?.email}
              // Paid bookings stay the account's own.
              onSwitchAccount={priced ? undefined : () => { setSomeoneElse(true); setValues((v) => ({ ...v, firstName: "", lastName: "", email: "", address: "" })); }}
            />

            {submitError && (
              <div className="rounded-xl border border-app-error-light bg-app-error-bg p-3 text-xs font-semibold text-app-error">
                {submitError}
                {emailFull && signedIn === false && (
                  <button type="button" onClick={signIn} className="mt-1.5 block text-[13px] font-bold underline">Sign in</button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={submitIntake}
              disabled={submitting}
              className="w-full rounded-xl bg-app-personal-solid px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
            >
              {submitting
                ? "Booking…"
                : tryAgain
                  ? "Try again"
                : priced
                  ? `Continue to payment`
                  : "Confirm booking"}
            </button>
          </div>
        ) : (
          <>
          <HostChoice hosts={hosts} value={hostId} onChange={setHostId} pillar={pillar} />
          <SlotPicker
            fetchSlots={fetchSlots}
            initialDay={rejected?.day}
            pillar={pillar}
            tz={tz}
            onTzChange={setTz}
            selected={picked}
            onPick={(slot) => {
              setSubmitError(null);
              setPicked(slot);
              setStep("intake");
            }}
          />
          </>
        )}
      </div>
    </div>
  );
}
