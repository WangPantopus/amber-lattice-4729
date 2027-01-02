// W6 · D1 + D2 — the public booking commit flow. Owns the intake → review →
// (payment) → create path. STOPS at create: on success it routes to D3
// (/booking/:token/confirmed); the manage link is the guest's way back (nothing
// is kept in the browser beyond this tab). 409 conflicts surface the W0 SlotConflictAlternatives (never a dead
// end); 400 validation maps to field errors; the paid path (what the server says
// is paid to book) confirms a PaymentIntent before routing.
//
// W6 owns confirm/** ONLY — W5 owns [eventType]/page.tsx (the slot picker that
// hands off here with ?start&end&tz&duration).

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CalendarSearch,
  Check,
  ChevronLeft,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { authSessionMarker } from "@pantopus/api/client";
import { getAuthToken, mailCoupons, publicBooking, scheduling } from "@pantopus/api";
import type {
  BookingSlot,
  PublicPageView,
  SlotConflict,
} from "@pantopus/types";
import { buildBookingEventPath } from "@pantopus/utils";
import { wallTime } from "@/components/quotes/zonedTime";
import {
  asSlotConflict,
  CancellationPolicy,
  decodeError,
  fieldErrors,
  pillarForOwner,
  pillarTokens,
  SlotConflictAlternatives,
  TimezoneSelector,
} from "@/components/scheduling";
import { authPageHref } from "@/lib/auth-utils";
import { fitsFinishBy, writeFinishBy, type FinishBy } from "@/components/quotes/zonedTime";
import { useMe } from "@/lib/me";
import BookingSummaryCard, { type SummaryAnswer } from "./BookingSummaryCard";
import CheckoutPanel from "./CheckoutPanel";
import CreditChoice from "./CreditChoice";
import CouponField from "@/components/money/CouponField";
import { apiError } from "@/components/money/money";
import { creditName, creditsFor } from "@/components/scheduling/packages/credits";
import { bankReturnUrl, checkPayment, confirmedPath, guestScope as bookingScope, keepGuestBooking, dropPayment, keepPayment, sendsAgain } from "./bookingPayment";
import { requestId } from "@/components/money/money";
import { dropPurchase, keepPurchase, keptPurchase } from "@/lib/guestPurchase";
import IntakeForm, { BookingSessionChanged, useBookingActor } from "./IntakeForm";
import RefundText from "./RefundText";
import { useHomeAddress } from "./useHomeAddress";
import ReviewSummary from "./ReviewSummary";
import {
  type AnswerValue,
  buildBookingInput,
  durationLabelFromMinutes,
  formatCents,
  formatSlotRange,
  tzChipLabel,
  emptyIntake,
  type IntakeValues,
  type PublicEventTypeWithQuestions,
  payNowText,
  priceMode,
  readQuestions,
  reviewCtaLabel,
  validateIntake,
} from "./confirmUtils";

type Step = "details" | "review" | "payment";

interface ConfirmFlowProps {
  slug: string;
  eventTypeSlug: string;
  eventType: PublicEventTypeWithQuestions;
  page: PublicPageView;
  hostName: string;
  startAt: string | null;
  endAt: string | null;
  initialTz: string;
  finish?: FinishBy | null;
  durationMin: number | null;
  /** Opened from a mail coupon's "Order" (Wave E): the home's coupon and the offer it is from. */
  coupon?: { redemptionId: string; deliveryId: string } | null;
  /** Who they chose to do it; no name when that person is no longer among the choices (the server then says so). */
  host?: { id: string; name: string | null } | null;
  /** The link they came by was one Pantopus's MCP server gave an AI assistant: the booking says so. */
  source?: "mcp_agent" | null;
  /** What they added to the service: `eventType` is then the service with it, longer and dearer. */
  addOnIds?: string[];
}

const NOTHING_ADDED: string[] = [];

function bookingOptions(service: PublicEventTypeWithQuestions, signedIn: boolean) {
  const cancel = service.allow_invitee_cancel;
  const move = service.allow_invitee_reschedule;
  const where = signedIn ? "in Orders, bookings & rewards" : "in your confirmation email";
  if (cancel == null || move == null) return `Check your booking options ${where}.`;
  if (!cancel && !move) return "You can’t reschedule or cancel this booking yourself.";
  if (!cancel) return "You can reschedule this booking, but you can’t cancel it yourself.";
  if (!move) return "You can cancel this booking, but you can’t reschedule it yourself.";
  return `Check rescheduling and cancellation deadlines ${where}.`;
}

// The smallest card payment, as the server has it: a deposit is taken only when it and the rest both reach it.
const MIN_CARD_CENTS = 50;

export default function ConfirmFlow({
  slug,
  eventTypeSlug,
  eventType,
  page,
  hostName,
  startAt,
  endAt,
  initialTz,
  finish = null,
  durationMin,
  coupon: broughtCoupon = null,
  host = null,
  source = null,
  addOnIds = NOTHING_ADDED,
}: ConfirmFlowProps) {
  // How long the visit is: the service's own length, which is what is sent, and what they added.
  const ownMinutes = durationMin ?? eventType.default_duration;
  const visitMinutes = ownMinutes + ((eventType.total_duration_min ?? eventType.default_duration) - eventType.default_duration);
  // The one they came with, or one they pick on the last step.
  const [coupon, setCoupon] = useState(broughtCoupon);
  const router = useRouter();
  const pillar = pillarForOwner(page.owner_type);
  const tk = pillarTokens(pillar);
  const questions = useMemo(() => readQuestions(eventType), [eventType]);
  // Something is paid to book it, as the server says.
  const asksPayment = priceMode(eventType) !== "free";

  // The business comes to the customer: it needs to know where.
  const addressNeeded = Boolean(eventType.address_needed);

  const [step, setStep] = useState<Step>("details");
  const [values, setValues] = useState<IntakeValues>(emptyIntake);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [tz, setTz] = useState(initialTz || "UTC");
  const [tzOpen, setTzOpen] = useState(false);
  const [slot, setSlot] = useState<{ start: string; end: string }>({
    start: startAt ?? "",
    end: endAt ?? "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState<SlotConflict | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasConflict = useRef(false);
  useEffect(() => {
    if (conflict || wasConflict.current) heading.current?.focus();
    wasConflict.current = Boolean(conflict);
  }, [conflict]);
  const [panel, setPanel] = useState<{ secret: string; path: string } | null>(null);
  const [manageToken, setManageToken] = useState<string | null>(null);
  const [checkOriginal, setCheckOriginal] = useState<"booking" | "coupon" | null>(null);
  const [termsChanged, setTermsChanged] = useState<string | null>(null);
  // Asked for again after its price changed: the booking they have, at the price they agreed to. `held`, its link, while it isn't paid: to finish or to let go.
  const [theirs, setTheirs] = useState<{ message: string; path: string; held: string | null; requested?: boolean } | null>(null);
  const [lettingGo, setLettingGo] = useState(false);
  const [stillHeld, setStillHeld] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // This email address has had its share of bookings as a guest: an account books on.
  const [emailFull, setEmailFull] = useState(false);
  // Its answer was lost, or it is still being made: the button sends the same booking again.
  const [tryAgain, setTryAgain] = useState(false);
  const [checkoutNotice, setCheckoutNotice] = useState<{ title: string; message: string } | null>(null);
  // The server asked for an account after all.
  const [guestsOff, setGuestsOff] = useState(false);
  const guestScope = `book:${slug}/${eventTypeSlug}`;
  // Known after mount (the server renders this page signed out).
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { setSignedIn(getAuthToken() !== null); }, []);
  const profile = useMe({ enabled: signedIn === true }).data;
  const me = signedIn ? profile : undefined;
  const { changed, setChanged, current, reviewer } = useBookingActor(signedIn, me?.id);
  const [someoneElse, setSomeoneElse] = useState(false);

  // ── A package they bought from this business: one session can pay for it (also for what is paid after the visit) ──
  const mayUseCredit = signedIn === true && !coupon && !someoneElse && (asksPayment || Boolean(eventType.price_text));
  const packages = useQuery({
    queryKey: ["scheduling", "my-packages", "booking", slug],
    queryFn: () => scheduling.getMyPackages(),
    enabled: mayUseCredit,
    retry: false,
    staleTime: 0,
  });
  const held = useMemo(
    () => (mayUseCredit ? creditsFor(packages.data?.credits ?? [], slug, eventType.id) : []),
    [mayUseCredit, packages.data, slug, eventType.id],
  );
  // A session pays for the service alone.
  const credits = useMemo(() => (addOnIds.length ? [] : held), [addOnIds, held]);
  // Already paid for, so a session is used unless they say otherwise; undefined until they choose.
  const [creditPick, setCreditPick] = useState<string | null | undefined>(undefined);
  const credit = credits.find((c) => c.id === (creditPick === undefined ? credits[0]?.id : creditPick)) ?? null;
  // Their packages are still being read: what the button does isn't known yet.
  const waitingForCredits = mayUseCredit && packages.isLoading;
  const paidEnabled = asksPayment && !credit;
  const refetchPackages = packages.refetch;

  // ── A mail coupon on this booking: what it takes off, asked of the server (nothing is held until booking) ──
  const [couponOff, setCouponOff] = useState<mailCoupons.OfferPreview | null>(null);
  const [couponNote, setCouponNote] = useState<string | null>(null);
  const couponDelivery = coupon?.deliveryId ?? null;
  const needsCouponPreview = Boolean(couponDelivery && signedIn === true && paidEnabled && !eventType.requires_approval);
  const [couponPreviewPending, setCouponPreviewPending] = useState(false);
  // The check failed: the coupon stays chosen, and nothing is booked and it can't be taken off until the server answers.
  // A booking already made with it, whose answer was lost, would hold it.
  const [couponUnread, setCouponUnread] = useState(false);
  const [couponAsked, setCouponAsked] = useState(0);
  useEffect(() => {
    setCouponUnread(false);
    if (!couponDelivery || signedIn !== true) { setCouponPreviewPending(false); return; }
    // The server takes a coupon only on a business's service paid for when it is booked.
    if (!paidEnabled) { setCouponPreviewPending(false); setCouponNote("Your coupon can't be used on this booking: it isn't paid for here. Use it on the bill, or in store."); return; }
    if (eventType.requires_approval) { setCouponPreviewPending(false); setCouponNote("This business confirms each booking itself, so your coupon isn't taken off here. Use it on the bill, or in store."); return; }
    let cancelled = false;
    setCouponPreviewPending(true);
    mailCoupons.previewOffer(couponDelivery, { subtotal_cents: eventType.price_cents, page_slug: slug, event_type_slug: eventTypeSlug, ...(addOnIds.length ? { add_on_ids: addOnIds } : {}) })
      .then((answer) => {
        if (cancelled) return;
        setCouponPreviewPending(false);
        // With add-ons the sums are the server's alone: without its terms for this visit the coupon isn't taken off here.
        const told = !addOnIds.length || Boolean(answer.booking);
        setCouponOff(told ? answer : null);
        setCouponNote(told ? null : "Your coupon wasn't taken off: it can't be used on this visit as it is shown here.");
      })
      .catch((err) => {
        if (cancelled) return;
        setCouponOff(null);
        setCouponPreviewPending(false);
        // A reload can meet this very booking's hold. A preview gives us
        // neither permission to release it nor a new price to charge.
        const problem = apiError(err);
        if (problem.code === "COUPON_IN_USE") {
          setCheckOriginal("coupon");
          return;
        }
        // Nothing can be booked with them: the same screen as when booking says so.
        if (problem.code === "ADD_ONS_CHANGED" || problem.code === "ADD_ONS_TOO_LONG") {
          setTermsChanged(problem.message);
          return;
        }
        if (
          !problem.status ||
          problem.status === 408 ||
          problem.status === 429 ||
          problem.status >= 500
        ) {
          setCouponNote(null);
          setCouponUnread(true);
          return;
        }
        setCouponNote(`Your coupon wasn't taken off: ${problem.message}`);
      });
    return () => { cancelled = true; };
  }, [couponDelivery, signedIn, paidEnabled, eventType.requires_approval, eventType.price_cents, slug, eventTypeSlug, addOnIds, couponAsked]);
  const waitingForCoupon = Boolean(couponDelivery && (signedIn === null || (needsCouponPreview && (couponPreviewPending || (!couponOff && !couponNote)))));
  // The service at its price less the coupon, as the server will book it (a deposit stays a deposit while both
  // parts can still be put on a card).
  const priced = useMemo(() => {
    if (!couponOff) return eventType;
    const net = couponOff.net_cents;
    // The server says what this booking charges and gives back with the coupon on it: the refund line names what is
    // paid now and what a late cancel returns, and both change with the price.
    const told = couponOff.booking;
    if (told) {
      return {
        ...eventType, price_cents: net, pay_now_cents: told.pay_now_cents ?? net, pay_now_text: told.pay_now_text ?? undefined,
        balance_cents: told.balance_cents ?? 0, balance_text: told.balance_text ?? undefined, refund_text: told.refund_text,
      };
    }
    // A server that doesn't say: worked out here, and the refund line with the price in it reads the price less the coupon.
    const deposit = eventType.deposit_cents ?? 0;
    const now = deposit >= MIN_CARD_CENTS && net - deposit >= MIN_CARD_CENTS ? deposit : net;
    const list = formatCents(eventType.price_cents, eventType.currency);
    const refund_text = eventType.refund_text ? eventType.refund_text.split(list).join(formatCents(net, eventType.currency)) : eventType.refund_text;
    return { ...eventType, price_cents: net, pay_now_cents: now, pay_now_text: undefined, balance_cents: net - now, balance_text: undefined, refund_text };
  }, [eventType, couponOff]);

  const added = (eventType.price_lines ?? []).filter((line) => line.key === "add_on");
  const eventName = [eventType.name, ...added.map((line) => line.label)].join(" + ");
  const durLabel = durationLabelFromMinutes(ownMinutes);
  const lineLabel = [eventType.name, durLabel].filter(Boolean).join(" · ");

  // When the handoff didn't carry a tz, default to the invitee's browser zone
  // after mount (avoids an SSR/CSR hydration mismatch from detecting on render).
  useEffect(() => {
    if (!initialTz) {
      try {
        setTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
      } catch {
        /* keep UTC */
      }
    }
  }, [initialTz]);

  const liveErrors = useMemo(
    () => validateIntake(values, questions, addressNeeded),
    [values, questions, addressNeeded],
  );
  const isValid = Object.keys(liveErrors).length === 0;

  const onPatch = useCallback((patch: Partial<IntakeValues>) => {
    setValues((v) => ({ ...v, ...patch }));
  }, []);
  const onAnswer = useCallback((key: string, value: AnswerValue) => {
    setValues((v) => ({ ...v, answers: { ...v.answers, [key]: value } }));
  }, []);

  // Someone signed in books as themselves: the booking is theirs (My bookings) only under the account's own email.
  const accountName = [me?.firstName, me?.lastName].filter(Boolean).join(" ");
  useEffect(() => {
    if (!me?.email || someoneElse) return;
    setValues((v) => (v.email ? v : {
      ...v,
      firstName: v.firstName || me.firstName || "",
      lastName: v.lastName || me.lastName || "",
      email: me.email,
      phone: v.phone || me.phoneNumber || "",
    }));
  }, [me, someoneElse]);
  // Their own home's address, to change or keep; once, so clearing the field leaves it clear.
  const homeAddress = useHomeAddress(addressNeeded && signedIn === true && !someoneElse);
  useEffect(() => {
    if (homeAddress) setValues((v) => (v.address ? v : { ...v, address: homeAddress }));
  }, [homeAddress]);
  const bookingAs = Boolean(me?.email && me.firstName && me.lastName && !someoneElse && values.email === me.email);
  // Paying to book without an account, where the server takes it. A coupon or a package is an account's.
  const asGuest = paidEnabled && signedIn === false && !coupon && !guestsOff && eventType.guest_checkout?.available === true;
  // Otherwise it needs one: the money, and any refund, belong to someone.
  const mustSignIn = paidEnabled && signedIn === false && !asGuest;
  const signIn = () =>
    router.push(authPageHref("/login", `${window.location.pathname}${window.location.search}`));

  // Only a new signed-in booking can return the version of its own coupon hold.
  // A second tab or a refreshed page cannot infer this from a preview or receipt.
  const hold = useRef<{
    delivery: string;
    redemption: string;
    version: string;
    bookingId: string;
    session: string;
  } | null>(null);
  const writing = useRef(false);
  const releasing = useRef(false);
  // Releasing the coupon stops being safe as soon as payment starts. The
  // checkout still belongs to the original session through every retry.
  const paymentSession = useRef<{ token: string; bookingId: string; session: string; guest: boolean; actor: string | null; panel: typeof panel } | null>(null);
  const paymentStarted = useRef<string | null>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      hold.current = null;
      paymentSession.current = null;
    };
  }, []);

  const accountChanged = useCallback(() => {
    hold.current = null;
    paymentSession.current = null;
    setCheckoutNotice({ title: "Your account changed", message: "Check your booking before trying again." });
  }, []);

  const currentPayment = () => {
    const saved = paymentSession.current;
    if (!active.current || !saved || saved.token !== manageToken || checkoutNotice) return false;
    if (saved.session !== authSessionMarker() || (!saved.guest && !getAuthToken())) {
      accountChanged();
      return false;
    }
    return true;
  };

  // Even a retry of this same booking can open another payment form. A late
  // answer belongs only to the one that asked, including after Edit and Back.
  const currentPanel = () => panel !== null && paymentSession.current?.panel === panel
    && window.location.pathname + window.location.search === panel.path && currentPayment();

  const closePanel = () => {
    if (paymentSession.current) paymentSession.current.panel = null;
    setPanel(null);
  };

  // A cookie can change without a storage event. Check the signed-in reviewer
  // again before using the card, and discard replies from a panel left during that read.
  const samePayer = async () => {
    const saved = paymentSession.current;
    if (!saved || !currentPanel()) return false;
    const actor = await reviewer();
    if (saved !== paymentSession.current || !currentPanel()) return false;
    if (actor === saved.actor) return true;
    accountChanged();
    return false;
  };

  const beginPayment = async () => {
    if (releasing.current || !await samePayer()) return false;
    if (releasing.current || !currentPanel() || !paymentSession.current) return false;
    // A lost response or bank redirect can still lead to a charge. Never undo
    // that checkout on Back, even if an immediate server read says unpaid.
    paymentStarted.current = paymentSession.current.bookingId;
    hold.current = null;
    return true;
  };

  const confirmPaid = async () => {
    // An accepted card retries only the server check. The account can also
    // change while waiting for either the processor or the server.
    const started = paymentStarted.current;
    if (!manageToken || !started || started !== paymentSession.current?.bookingId || !await samePayer()) return;
    const check = await checkPayment(manageToken);
    if (started !== paymentSession.current?.bookingId || !await samePayer()) return;
    if (check.state === "paid" || check.state === "closed") dropPurchase(guestScope);
    if (check.state === "closed") {
      setCheckoutNotice({ title: "This time was let go", message: check.message });
      return;
    }
    if (check.state !== "paid") throw new Error(check.message);
    router.push(confirmedPath(manageToken));
  };

  const leaveCheckout = async () => {
    if (writing.current || releasing.current || !active.current) return false;
    if (paymentSession.current && !checkoutNotice && !currentPayment()) return false;
    const saved = hold.current;
    if (!saved) return true;
    hold.current = null;
    if (saved.session !== authSessionMarker() || !getAuthToken()) {
      accountChanged();
      return false;
    }
    if (paymentStarted.current === saved.bookingId || saved.bookingId !== paymentSession.current?.bookingId
      || saved.delivery !== coupon?.deliveryId || saved.redemption !== coupon.redemptionId) return true;
    releasing.current = true;
    try {
      const payment = paymentSession.current;
      const actor = await reviewer();
      if (!active.current || payment !== paymentSession.current) return false;
      if (!actor || actor !== payment.actor || !currentPayment()) {
        accountChanged();
        return false;
      }
      const result = await mailCoupons.releaseOffer(saved.delivery, saved.version);
      if (!result.released) throw new Error("Release not confirmed");
    } catch {
      // The server may have already consumed, replaced or released it. Do not retry without a version.
      if (active.current) {
        setCheckoutNotice({
          title: "We couldn’t confirm the coupon was released",
          message: "Check your booking before trying again.",
        });
      }
      return false;
    } finally {
      releasing.current = false;
    }
    if (!active.current) return false;
    if (saved.session !== authSessionMarker()) {
      accountChanged();
      return false;
    }
    return true;
  };

  // They don't want the time they hold at the price it was: it is given back, and the times show the price there is now.
  const letGo = async () => {
    const held = theirs?.held;
    if (!held || lettingGo) return;
    setLettingGo(true);
    setStillHeld(null);
    try {
      await publicBooking.letGoByToken(held);
      dropPayment(held);
      dropPurchase(guestScope);
      hold.current = null;
      if (active.current) await goBackToPicker();
    } catch (err) {
      if (!active.current) return;
      const refused = decodeError(err);
      if (refused.kind === "error" && refused.code === "ALREADY_PAID") setTheirs({ message: refused.message, path: confirmedPath(held), held: null });
      else setStillHeld(refused.message);
    } finally {
      if (active.current) setLettingGo(false);
    }
  };

  const removeCoupon = async () => {
    if (!(await leaveCheckout())) return;
    setCoupon(null);
    setCouponOff(null);
    setCouponNote(null);
  };

  const toPicker = async (withCoupon: boolean) => {
    if (!(await leaveCheckout())) return;
    closePanel();
    const base = buildBookingEventPath(slug, eventTypeSlug);
    const qs = new URLSearchParams();
    if (withCoupon && coupon && !checkoutNotice) {
      qs.set("coupon", coupon.redemptionId);
      qs.set("offer", coupon.deliveryId);
    }
    writeFinishBy(qs, finish);
    if (host) qs.set("host", host.id);
    if (source) qs.set("source", source);
    if (addOnIds.length) qs.set("add_ons", addOnIds.join(","));
    // Returning from a review uses the day actually chosen, including a replacement after a conflict.
    if (new URLSearchParams(window.location.search).has("preferredDay") && Number.isFinite(Date.parse(slot.start))) {
      qs.set("preferredDay", wallTime(new Date(slot.start), initialTz).date);
    }
    router.push(qs.size ? `${base}?${qs.toString()}` : base);
  };
  const goBackToPicker = () => toPicker(true);

  const answersSummary: SummaryAnswer[] = useMemo(
    () =>
      questions
        .map((q, i) => {
          const v = values.answers[q.id || `q${i}`];
          if (v == null || v === "" || (Array.isArray(v) && v.length === 0))
            return null;
          return {
            label: q.label,
            value: Array.isArray(v)
              ? v.join(", ")
              : v === true
                ? "Yes"
                : String(v),
          };
        })
        .filter((x): x is SummaryAnswer => x !== null),
    [questions, values.answers],
  );

  const submit = useCallback(
    async () => {
      if (checkoutNotice || conflict || submitting || waitingForCoupon || waitingForCredits || writing.current || releasing.current) return;
      const session = authSessionMarker();
      if (couponOff && couponOff.offer_redemption_id !== coupon?.redemptionId) {
        setErrorMsg("Your coupon changed. Open it again to review the price.");
        return;
      }
      writing.current = true;
      setSubmitting(true);
      setErrorMsg(null);
      setEmailFull(false);
      setTryAgain(false);
      try {
        const body = buildBookingInput(values, {
          startAt: slot.start,
          durationMin: durationMin ?? undefined,
          timezone: tz,
          questions,
          addressNeeded,
        });
        const actor = await reviewer();
        if (!active.current) return;
        if (actor === undefined || !current() || (couponOff && !actor)) {
          setChanged(true);
          setSubmitting(false);
          return;
        }
        // One checkout per time in this tab: a retry, or the same again after a refresh, is the same booking, and a
        // corrected email or another person changes the one that holds the time.
        const guest = asGuest && actor === null;
        const what = slot.start;
        const kept = keptPurchase(guestScope);
        const guestRequestId = kept?.what === what ? kept.requestId : requestId();
        if (guest) keepPurchase(guestScope, { requestId: guestRequestId, what, email: body.email, name: body.name });
        const res = await publicBooking.createPublicBooking(
          slug,
          eventTypeSlug,
          // Paying is the account's, whatever was typed.
          {
            ...(paidEnabled && me?.email ? { ...body, email: me.email } : body),
            expected_actor_id: actor,
            ...(eventType.terms_revision ? { terms_revision: eventType.terms_revision } : {}),
            ...(couponOff ? { offer_redemption_id: couponOff.offer_redemption_id } : {}),
            // A session is the account's too.
            ...(credit ? { credit_id: credit.id, ...(me?.email ? { email: me.email } : {}) } : {}),
            ...(host ? { requested_host_id: host.id } : {}),
            ...(source ? { source } : {}),
            // With the two sums on this page: another one by now books nothing.
            ...(addOnIds.length ? {
              add_on_ids: addOnIds, expected_now_cents: priced.pay_now_cents ?? 0,
              expected_total_cents: couponOff ? couponOff.net_cents : eventType.total_cents,
            } : {}),
            ...(guest ? { guest_email: body.email, client_request_id: guestRequestId } : {}),
          },
        );
        if (!active.current || !current()) return;
        // Older servers can replay a booking for the same start but a different duration.
        // Never offer payment or celebrate until the receipt matches the reviewed visit.
        const booking = res?.booking;
        if (!booking?.id || !res.manageToken || res.eventType?.id !== eventType.id ||
          (booking.status !== "confirmed" && booking.status !== "pending") ||
          Date.parse(booking.start_at) !== Date.parse(slot.start) ||
          Date.parse(booking.end_at) !== Date.parse(slot.end) ||
          Date.parse(booking.end_at) - Date.parse(booking.start_at) !== visitMinutes * 60_000) {
          setCheckOriginal("booking");
          setSubmitting(false);
          return;
        }
        setManageToken(res.manageToken);
        if (res.guest_receipt_token) keepGuestBooking(res.manageToken, res.guest_receipt_token, body.email);
        // Stash one-shot context for the confirmed screen (confetti + message).
        try {
          window.sessionStorage.setItem(
            `pantopus.calendarly.justBooked.${res.manageToken}`,
            JSON.stringify({
              confirmationMessage: res.page?.confirmation_message ?? null,
              celebrate: true,
            }),
          );
        } catch {
          /* ignore */
        }

        if (paidEnabled && res.clientSecret) {
          const bookingId = res.booking.id;
          const nextPanel = { secret: res.clientSecret, path: window.location.pathname + window.location.search };
          paymentSession.current = { token: res.manageToken, bookingId, session, guest, actor, panel: nextPanel };
          // Editing details can return another manage link for the same unpaid booking.
          // Only this checkout can keep its original version through that replay.
          const version = res.coupon_reservation_version;
          const saved = hold.current;
          if (!bookingId || guest || !coupon || !couponOff || paymentStarted.current === bookingId) {
            hold.current = null;
          } else if (typeof version === "string" && version.trim()) {
            hold.current = {
              delivery: coupon.deliveryId, redemption: coupon.redemptionId,
              version, bookingId, session,
            };
          } else if (!saved || saved.bookingId !== bookingId || saved.session !== session
            || saved.delivery !== coupon.deliveryId || saved.redemption !== coupon.redemptionId) {
            hold.current = null;
          }
          keepPayment(res.manageToken, res.clientSecret);
          setPanel(nextPanel);
          setStep("payment");
          setSubmitting(false);
          return;
        }
        hold.current = null;
        router.push(confirmedPath(res.manageToken));
      } catch (err) {
        if (!active.current || !current()) return;
        const decoded = decodeError(err);
        const c = asSlotConflict(decoded);
        if (decoded.kind === "error" && decoded.code === "BOOKING_SESSION_CHANGED") {
          setChanged(true);
        } else if (decoded.kind === "error" && decoded.code === "BOOKED_AT_AGREED_PRICE") {
          const way = (err as { data?: { state?: "held" | "requested" | "booked"; manageToken?: string | null; guest_receipt_token?: string } }).data;
          if (way?.manageToken && way.guest_receipt_token) keepGuestBooking(way.manageToken, way.guest_receipt_token, values.email.trim());
          setTheirs({ message: decoded.message, held: way?.state === "held" ? way.manageToken ?? null : null, requested: way?.state === "requested", path: way?.manageToken ? confirmedPath(way.manageToken) : "/app/scheduling/my-bookings" });
        } else if (decoded.kind === "error" && decoded.code === "BOOKING_CHANGED") {
          setCheckOriginal("booking");
        } else if (decoded.kind === "error" && ["BOOKING_TERMS_CHANGED", "ADD_ONS_CHANGED", "ADD_ONS_TOO_LONG"].includes(decoded.code ?? "")) {
          setTermsChanged(decoded.message);
        } else if (host && decoded.kind === "error" && decoded.code === "HOST_NOT_OFFERED") {
          setConflict({ error: "HOST_UNAVAILABLE", message: decoded.message, alternatives: [] });
        } else if (c) {
          // Keep the duration and the original finish clock, even if the review now displays another zone.
          const minutes = visitMinutes;
          const alternatives = c.alternatives.filter((alt) => {
            const start = Date.parse(alt?.start);
            const end = Date.parse(alt?.end);
            return start !== Date.parse(slot.start) && end - start === minutes * 60_000
              && (!finish || fitsFinishBy(start, end, finish));
          });
          setConflict({ ...c, alternatives });
        } else if (decoded.kind === "validation") {
          setErrors(fieldErrors(decoded));
          setShowErrors(true);
          setStep("details");
          setErrorMsg(decoded.message);
        } else if (decoded.kind === "error" && (decoded.code === "ADDRESS_REQUIRED" || decoded.code === "ADDRESS_TOO_LONG")) {
          setErrors({ address: decoded.message });
          setShowErrors(true);
          setStep("details");
        } else if (decoded.kind === "error" && (decoded.code === "PAYMENT_REQUIRES_SIGNIN" || decoded.code === "GUEST_CHECKOUT_OFF")) {
          // They were signed out on the way here, or guests can't pay now: Sign in, in place of Pay.
          if (signedIn) setChanged(true);
          setGuestsOff(true);
        } else {
          // Their packages changed meanwhile (the last session was used, or it ran out): read again.
          if (credit && decoded.kind === "error" && /CREDIT|PAYMENT_NOT_CONFIRMED/.test(decoded.code ?? "")) void refetchPackages();
          setErrorMsg(decoded.message);
          setEmailFull(decoded.kind === "error" && decoded.code === "TOO_MANY_BOOKINGS_FOR_EMAIL");
          setTryAgain(sendsAgain(err));
        }
        setSubmitting(false);
      } finally {
        writing.current = false;
        if (active.current && session !== authSessionMarker()) {
          setSubmitting(false);
          accountChanged();
        }
      }
    },
    [
      slot,
      accountChanged,
      checkoutNotice,
      finish,
      conflict,
      submitting,
      visitMinutes,
      addOnIds,
      priced.pay_now_cents,
      eventType.total_cents,
      coupon,
      eventType.terms_revision,
      eventType.id,
      values,
      durationMin,
      tz,
      questions,
      addressNeeded,
      slug,
      eventTypeSlug,
      paidEnabled,
      me,
      router,
      couponOff,
      waitingForCoupon,
      waitingForCredits,
      credit,
      refetchPackages,
      host,
      source,
      asGuest,
      guestScope,
      reviewer,
      current,
      setChanged,
      signedIn,
    ],
  );

  const handlePrimary = () => {
    if (step === "details") {
      setShowErrors(true);
      setErrors(liveErrors);
      if (!isValid) return;
      setStep("review");
      return;
    }
    if (step === "review") {
      void submit();
    }
  };

  const handlePickAlternative = (alt: BookingSlot) => {
    if (!conflict?.alternatives.includes(alt)) return;
    if (finish && !fitsFinishBy(Date.parse(alt.start), Date.parse(alt.end), finish)) return;
    // Choosing a replacement changes the review. Only the confirm button books it.
    const url = new URL(window.location.href);
    url.searchParams.set("start", alt.start);
    url.searchParams.set("end", alt.end);
    url.searchParams.set("tz", tz);
    window.history.replaceState(window.history.state, "", url);
    setSlot({ start: alt.start, end: alt.end });
    setConflict(null);
    setStep("review");
  };

  const shownErrors = showErrors ? errors : {};

  if (changed) return <BookingSessionChanged />;

  if (theirs) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16 text-center" role="alert" data-testid="already-theirs">
        <CalendarSearch className="mx-auto h-8 w-8 text-app-text-muted" aria-hidden />
        <h1 className="mt-3 text-sm font-semibold text-app-text">{theirs.held ? "This time is held for you" : theirs.requested ? "You already sent this request" : "You already have this booking"}</h1>
        <p className="mt-1 text-xs text-app-text-secondary">{theirs.message}</p>
        <button
          type="button"
          onClick={() => router.push(theirs.path)}
          className={clsx("mt-4 rounded-lg px-4 py-2 text-sm font-semibold", tk.bg, tk.textOn)}
        >
          {theirs.held ? "Finish paying" : theirs.requested ? "See your request" : "See your booking"}
        </button>
        {theirs.held && (
          <button
            type="button"
            onClick={() => void letGo()}
            disabled={lettingGo}
            className={clsx("mx-auto mt-2 flex min-h-11 items-center px-3 text-sm font-semibold hover:underline disabled:opacity-60", tk.text)}
          >
            Let this time go
          </button>
        )}
        {stillHeld && <p className="mt-1 text-xs text-app-text">{stillHeld}</p>}
      </div>
    );
  }

  if (checkOriginal) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16 text-center" role="alert">
        <CalendarSearch className="mx-auto h-8 w-8 text-app-text-muted" aria-hidden />
        <h1 className="mt-3 text-sm font-semibold text-app-text">Check your original booking</h1>
        <p className="mt-1 text-xs text-app-text-secondary">
          {checkOriginal === "coupon"
            ? "Your coupon is being used in another checkout right now. If you already booked, it’s in My bookings. To book without the coupon, at the full price, choose a time again."
            : `We couldn’t match this request to your booking. ${signedIn
              ? "Check the time and payment status in My bookings before trying again."
              : "Check your confirmation email or ask the provider before trying again."}`}
        </p>
        {signedIn && (
          <button
            type="button"
            onClick={() => router.push("/app/scheduling/my-bookings")}
            className={clsx("mt-4 rounded-lg px-4 py-2 text-sm font-semibold", tk.bg, tk.textOn)}
          >
            See my bookings
          </button>
        )}
        {/* The offer's own way here brings the coupon along every time: this one leaves it out. */}
        {checkOriginal === "coupon" && (
          <button type="button" onClick={() => void toPicker(false)} data-testid="book-without-coupon"
            className={clsx("mx-auto mt-2 block min-h-11 px-4 text-sm font-semibold", tk.text)}>
            Book without the coupon
          </button>
        )}
      </div>
    );
  }

  // A changed offer requires a fresh choice, never a retry of the old review.
  if (termsChanged || !slot.start || !slot.end) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16 text-center">
        <CalendarSearch
          className="mx-auto h-8 w-8 text-app-text-muted"
          aria-hidden
        />
        <p className="mt-3 text-sm font-semibold text-app-text">
          {termsChanged ? "Review the service again" : "Pick a time first"}
        </p>
        <p className="mt-1 text-xs text-app-text-secondary">
          {termsChanged || "Choose a slot and we’ll bring your details here."}
        </p>
        <button
          type="button"
          onClick={goBackToPicker}
          className={clsx(
            "mt-4 rounded-lg px-4 py-2 text-sm font-semibold",
            tk.bg,
            tk.textOn,
          )}
        >
          {termsChanged ? "Review service and times" : "See available times"}
        </button>
      </div>
    );
  }

  const title =
    step === "details"
      ? "Your details"
      : step === "payment"
        ? "Payment"
        : "Review & confirm";
  const ctaLabel = step === "details"
    ? "Review booking"
    : tryAgain ? "Try again" : credit ? "Use 1 session & book" : reviewCtaLabel(priced, paidEnabled);

  const topBar = (
    <div className="flex h-12 items-center border-b border-app-border bg-app-surface px-2">
      <button
        type="button"
        aria-label="Back"
        disabled={submitting}
        onClick={() =>
          !conflict && !checkoutNotice && step === "review" ? setStep("details") : void goBackToPicker()
        }
        className="flex h-9 w-9 items-center justify-center rounded-lg text-app-text hover:bg-app-hover"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden />
      </button>
      <h1 ref={heading} tabIndex={-1} className="flex-1 focus:outline-none text-center text-[15px] font-semibold text-app-text">
        {conflict ? eventName : title}
      </h1>
      <span className="h-9 w-9" aria-hidden />
    </div>
  );

  // A refused release or a change of account ends this review. Don't keep
  // the old invitee's answers or an actionable coupon behind the warning.
  if (checkoutNotice) {
    return (
      <div className="mx-auto w-full max-w-md">
        {topBar}
        <div className="m-4 rounded-xl border border-app-warning-light bg-app-warning-bg px-3 py-3" role="alert">
          <p className="text-sm font-bold text-app-warning">{checkoutNotice.title}</p>
          <p className="mt-0.5 text-xs leading-4 text-app-warning">{checkoutNotice.message}</p>
          <button type="button" onClick={goBackToPicker} className={clsx("mt-2.5 rounded-lg px-4 py-2 text-sm font-semibold", tk.bg, tk.textOn)}>Pick a time again</button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-md">
      {topBar}
      {conflict && (
        <SlotConflictAlternatives
          className="p-4"
          conflict={conflict}
          pillar={pillar}
          detailsSaved={false}
          review={{
            unavailable: formatSlotRange(slot.start, slot.end, tz),
            context: [host?.name, tzChipLabel(tz, slot.start)].filter(Boolean).join(" · "),
            range: (alt) => formatSlotRange(alt.start, alt.end, tz),
          }}
          onPick={handlePickAlternative}
          onPickAnother={goBackToPicker}
        />
      )}

      <div hidden={!!conflict} className="space-y-3.5 px-4 py-4 pb-28">
        {mustSignIn && (
          <div className="rounded-xl border border-app-border bg-app-surface px-4 py-4 text-center" data-testid="booking-sign-in">
            <p className="text-sm font-semibold text-app-text">Sign in to book</p>
            <p className="mt-1 text-xs text-app-text-secondary">This one is paid by card, so it needs your account.</p>
            <button type="button" onClick={signIn} className={clsx("mt-3 h-10 w-full rounded-lg text-sm font-semibold", tk.bg, tk.textOn)}>Sign in</button>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-start gap-2.5 rounded-xl border border-app-error-light bg-app-error-bg px-3 py-2.5">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-app-error"
              aria-hidden
            />
            <div>
              <p className="text-[12px] leading-4 text-app-error">{errorMsg}</p>
              {emailFull && signedIn === false && (
                <button type="button" onClick={signIn} className="mt-1.5 text-[13px] font-bold text-app-error underline">Sign in</button>
              )}
            </div>
          </div>
        )}

        <BookingSummaryCard
          hostName={host?.name ? `${host.name} · ${hostName}` : hostName}
          eventName={eventName}
          pillar={pillar}
          startISO={slot.start}
          endISO={slot.end}
          tz={tz}
          locationMode={eventType.location_mode}
          locationDetail={eventType.location_detail}
          whereText={eventType.where_text}
          whereDetail={addressNeeded && step !== "details" ? values.address.trim() : null}
          inviteeName={
            step !== "details" && (values.firstName || values.lastName)
              ? `${values.firstName} ${values.lastName}`.trim()
              : undefined
          }
          guests={step !== "details" ? values.guests : []}
          answers={step !== "details" ? answersSummary : []}
          onEdit={
            step !== "details" ? () => {
              closePanel();
              setStep("details");
            } : goBackToPicker
          }
          onChangeTz={() => setTzOpen(true)}
        />

        {step === "details" && asGuest && (
          <p className="px-0.5 text-xs text-app-text-secondary" data-testid="booking-as-guest">
            No account needed: your booking and receipt go to your email.{" "}
            <button type="button" onClick={signIn} className="font-semibold text-app-text underline">Sign in instead</button>
          </p>
        )}

        {step === "details" && !mustSignIn && (
          <IntakeForm
            values={values}
            errors={shownErrors}
            questions={questions}
            onPatch={onPatch}
            onAnswer={onAnswer}
            disabled={submitting}
            addressNeeded={addressNeeded}
            isPrefilled={bookingAs}
            prefilledName={accountName}
            prefilledEmail={me?.email}
            accentText={tk.text}
            // Paid bookings stay the account's own.
            onSwitchAccount={asksPayment || credit ? undefined : () => { setSomeoneElse(true); setValues((v) => ({ ...v, firstName: "", lastName: "", email: "", address: "" })); }}
          />
        )}

        {step === "review" && (
          <>
            <CreditChoice
              credits={credits}
              value={credit?.id ?? null}
              onChange={(id) => { setCreditPick(id); setErrorMsg(null); }}
              otherText={asksPayment ? `Pay ${payNowText(eventType)} now` : eventType.pay_text || "Pay after the visit"}
              pillar={pillar}
              disabled={submitting}
            />
            <ReviewSummary
              eventType={priced}
              lineLabel={lineLabel}
              pillar={pillar}
              creditName={credit ? creditName(credit) : null}
              lines={added.length ? eventType.price_lines : undefined}
              coupon={couponOff ? { label: couponOff.label, discountCents: couponOff.discount_cents, listCents: couponOff.subtotal_cents } : null}
            />
            {addOnIds.length > 0 && held.length > 0 && (
              <p className="px-0.5 text-xs text-app-text-secondary" data-testid="credit-with-add-ons">A session from your package is for the service alone. Take the add-ons off to use one.</p>
            )}
            {asksPayment && signedIn === true && !credit && !someoneElse && !eventType.requires_approval && !coupon ? (
              <CouponField
                disabled={submitting}
                // The booking page doesn't name its business: the server says which of their coupons fit this service.
                fits={{
                  what: [`${slug}/${eventTypeSlug}`, ...addOnIds].join("+"),
                  check: (saved) => mailCoupons.previewOffer(saved.delivery_id, { subtotal_cents: eventType.price_cents, page_slug: slug, event_type_slug: eventTypeSlug, ...(addOnIds.length ? { add_on_ids: addOnIds } : {}) }).then((answer) => Boolean(answer.booking)),
                }}
                onUse={(taken) => { setErrorMsg(null); setCoupon({ redemptionId: taken.redemptionId, deliveryId: taken.deliveryId }); }}
              />
            ) : null}
            {couponUnread ? (
              <p className="rounded-xl border border-app-warning-light bg-app-warning-bg px-3 py-2 text-xs leading-4 text-app-warning" role="alert" data-testid="booking-coupon-unread">
                We couldn’t check your coupon, so the price above is without it.{" "}
                <button type="button" onClick={() => setCouponAsked((n) => n + 1)} className="font-semibold underline">Try again</button>
              </p>
            ) : null}
            {coupon && couponOff && !submitting ? (
              <button type="button" onClick={() => void removeCoupon()} data-testid="remove-coupon"
                className="px-0.5 text-xs font-semibold text-app-text-secondary underline">Remove the coupon</button>
            ) : null}
            {couponNote ? (
              <p className="rounded-xl border border-app-warning-light bg-app-warning-bg px-3 py-2 text-xs leading-4 text-app-warning" role="status" data-testid="booking-coupon-note">
                {couponNote}
              </p>
            ) : null}
            {paidEnabled && eventType.refund_text ? (
              <>
                <RefundText eventType={priced} />
                {eventType.allow_invitee_reschedule === false && (
                  <p className="text-xs text-app-text-secondary">You can’t reschedule this booking yourself.</p>
                )}
              </>
            ) : paidEnabled && eventType.refund_text === undefined && page.cancellation_policy ? (
              <CancellationPolicy policy={page.cancellation_policy} />
            ) : (
              <div className="flex items-center gap-1.5">
                <ShieldCheck
                  className="h-3.5 w-3.5 shrink-0 text-app-text-muted"
                  aria-hidden
                />
                <span className="text-[11px] text-app-text-secondary">
                  {bookingOptions(eventType, bookingAs)}
                </span>
              </div>
            )}
            {paidEnabled && (
              <p className="flex items-center justify-center gap-1.5 text-[10px] text-app-text-muted">
                <RefreshCw className="h-3 w-3" aria-hidden />
                {eventType.requires_approval
                  ? `Your card isn't charged until ${hostName} says yes.`
                  : <>We&rsquo;ll confirm once payment clears.</>}
              </p>
            )}
          </>
        )}

        {step === "payment" && panel && (
          <>
            <RefundText eventType={priced} />
            <CheckoutPanel
              clientSecret={panel.secret}
              payLabel={reviewCtaLabel(priced, true)}
              pillar={pillar}
              onPaid={confirmPaid}
              onPaymentStart={beginPayment}
              returnUrl={bankReturnUrl(manageToken ?? "")}
              purchaseScope={manageToken ? bookingScope(manageToken) : undefined}
            />
          </>
        )}
      </div>

      {/* Sticky CTA — hidden on the payment step (CheckoutPanel owns its button) */}
      {!conflict && step !== "payment" && !mustSignIn && (
        <div className="sticky bottom-[var(--fab-lift,0px)] border-t border-app-border bg-app-surface/95 px-4 py-3 pb-5 backdrop-blur">
          {submitting ? (
            <div className="flex h-12 w-full items-center justify-center rounded-xl bg-app-surface-sunken text-[13px] font-semibold text-app-text-muted">
              Submitting your booking…
            </div>
          ) : (
            <button
              type="button"
              onClick={handlePrimary}
              disabled={(step === "details" && !isValid) || (step === "review" && (waitingForCoupon || waitingForCredits))}
              className={clsx(
                "flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-bold transition",
                (step === "details" && !isValid) || (step === "review" && (waitingForCoupon || waitingForCredits))
                  ? "cursor-not-allowed bg-app-surface-sunken text-app-text-muted"
                  : clsx(tk.bg, tk.textOn, "shadow-sm hover:opacity-95"),
              )}
            >
              {step === "review" &&
                !waitingForCoupon &&
                priceMode(eventType) === "free" && (
                  <Check className="h-4 w-4" aria-hidden />
                )}
              {step === "review" && waitingForCoupon ? (couponUnread ? "Check your coupon first" : "Checking coupon…") : ctaLabel}
            </button>
          )}
        </div>
      )}

      <TimezoneSelector
        open={tzOpen}
        value={tz}
        onClose={() => setTzOpen(false)}
        onSelect={setTz}
        pillar={pillar}
      />
    </div>
  );
}
