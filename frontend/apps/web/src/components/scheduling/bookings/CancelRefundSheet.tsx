"use client";

// W8 · E5 — Cancel & refund sheet (local, destructive). Reason chips + note +
// notify. The refund affordance only shows behind webFeatureFlags.schedulingPaid
// when the booking was paid (else cancel-only). Surfaces the response's
// refund_issued, and the guarded states: ALREADY_CANCELLED (read-only terminal),
// PAST_DEADLINE (policy-blocked), REFUND_FAILED (banner + retry).
// A paid booking is cancelled with a 200 even when what was paid for it hasn't gone
// back yet: the answer's cancellation_payment says so, and the sheet stays to say it.
// Credit-redeemed path: CreditSwitch replaces the RefundSection when the
// booking was paid with a package credit.

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CircleSlash,
  Receipt,
  RotateCw,
  XCircle,
} from "lucide-react";
import * as api from "@pantopus/api";
import type { Booking, BookingManageView, QuoteVisitCancelChoice, QuoteVisitCancelIntent, SchedulingOwnerRef } from "@pantopus/types";
import BottomSheet from "@/components/ui/BottomSheet";
import { toast } from "@/components/ui/toast-store";
import { decodeError } from "@/components/scheduling/decodeError";
import { formatCents } from "@/components/money/money";
import SupportLinkedText from "@/components/scheduling/SupportLinkedText";
import type { Pillar } from "@/components/scheduling/pillarTokens";
import { Banner, ReasonChips } from "./primitives";
import { formatWhen, inviteeDisplay, viewerTz } from "./format";

const CANCEL_REASONS = [
  "Changed plans",
  "Emergency",
  "Found someone else",
  "Other",
];

type CancelOutcome = NonNullable<BookingManageView["cancellation_payment"]>;

/** True while what the customer paid is still on its way back, or couldn't be checked. */
export const isUnsettled = (outcome: CancelOutcome) => !["succeeded", "not_required"].includes(outcome.status);

// A business's booking has the server's own sentence for whoever cancelled it (`business_message`). A person's or a home's
// doesn't, unless Pantopus is looking at the refund: the server's `message` is for the customer ("your refund"), so these are for whoever cancelled on them.
function unsettledText(outcome: CancelOutcome): string {
  if (outcome.status === "pending") {
    if (outcome.operation === "release") return "The hold on their card hasn't come off yet. We'll keep trying, and you can try again here.";
    const refund = outcome.amount_cents ? `${formatCents(outcome.amount_cents)} refund` : "refund";
    return `Their ${refund} hasn't gone through yet. We'll keep trying, and you can try again here.`;
  }
  if (outcome.status === "unavailable") return "We couldn't check what they paid just now.";
  return "There's a problem with what they paid. Contact Pantopus support.";
}

// Design-spec refund presets
type RefundPreset = "Full" | "Partial" | "Per policy";

export default function CancelRefundSheet({
  open,
  onClose,
  booking,
  eventName,
  owner,
  paid,
  cancelText,
  quoteChoices,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  booking: Booking;
  eventName: string;
  owner: SchedulingOwnerRef;
  pillar?: Pillar;
  paid: boolean;
  /** What the customer gets back, in the server's words; undefined from a server that doesn't say. */
  cancelText?: string | null;
  /** A quote's visit: Cancel is a choice of unscheduling it (the job stays on) or cancelling the job. */
  quoteChoices?: QuoteVisitCancelChoice[] | null;
  onDone: () => void;
}) {
  const tz = viewerTz();
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refundFailed, setRefundFailed] = useState(false);
  const [alreadyCancelled, setAlreadyCancelled] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [refundIssued, setRefundIssued] = useState(false);
  // Cancelled, and what they paid isn't back: what the server says of it.
  const [unsettled, setUnsettled] = useState<CancelOutcome | null>(null);
  // The page hasn't read the booking since it was cancelled: it does when this closes.
  const doneOwed = useRef(false);
  // Refund section state
  const [refundPreset, setRefundPreset] = useState<RefundPreset>("Full");
  // A quote's visit: what Cancel means here (the server's two choices), and which one was picked.
  const [choices, setChoices] = useState<QuoteVisitCancelChoice[]>([]);
  const [intent, setIntent] = useState<QuoteVisitCancelIntent | null>(null);
  const [supportUrl, setSupportUrl] = useState<string | null>(null);

  // Detect payment context.
  const refundable = paid && !!booking.payment_id;

  useEffect(() => {
    if (open) {
      setReason(null);
      setNote("");
      setError(null);
      setRefundFailed(false);
      setAlreadyCancelled(false);
      setSucceeded(false);
      setRefundIssued(false);
      setUnsettled(null);
      doneOwed.current = false;
      setSubmitting(false);
      setRefundPreset("Full");
      setChoices(quoteChoices ?? []);
      setIntent(null);
      setSupportUrl(null);
    }
  }, [open, quoteChoices]);
  const picked = choices.find((c) => c.key === intent) ?? null;

  const confirmLabel = cancelText === undefined && refundable ? "Cancel & refund" : "Cancel booking";

  const submit = async () => {
    if (choices.length > 0 && !picked) return;
    setSubmitting(true);
    setError(null);
    setSupportUrl(null);
    setRefundFailed(false);
    const combined =
      [reason === "Other" ? null : reason, note.trim()]
        .filter(Boolean)
        .join(" — ") ||
      reason ||
      undefined;
    try {
      const res = await api.scheduling.cancelBooking(
        booking.id,
        combined,
        owner,
        picked?.key,
        // The booking this sheet shows: one a teammate moved meanwhile isn't cancelled on this yes.
        { start_at: booking.start_at, host_user_id: booking.host_user_id ?? null },
      );
      // A quote's visit: unscheduled (the job stays on) or the job called off. The page reads the booking again.
      if (picked) {
        setSubmitting(false);
        toast.success(picked.key === "unschedule" ? "Visit unscheduled." : "Job cancelled.");
        onClose();
        onDone();
        return;
      }
      const issued = !!res.booking?.refund_issued;
      const outcome = res.booking?.cancellation_payment;
      const waits = outcome && isUnsettled(outcome) ? outcome : null;
      setRefundIssued(issued);
      setUnsettled(waits);
      setSucceeded(true);
      setSubmitting(false);
      // onDone reads the booking again, which takes this sheet away: not before it has said what isn't back.
      doneOwed.current = Boolean(waits);
      if (!waits) onDone();
    } catch (err) {
      const d = decodeError(err);
      const data = (err as { data?: { cancel_choices?: QuoteVisitCancelChoice[]; support_url?: string | null } } | null)?.data;
      if (d.kind === "error" && d.code === "QUOTE_VISIT_CHOICE" && Array.isArray(data?.cancel_choices)) {
        // A quote's visit this page didn't know was one: the server's question, then its two choices.
        setChoices(data.cancel_choices);
        setIntent(null);
        setError(d.message);
      } else if (d.kind === "error" && d.code === "BOOKING_CHANGED") {
        toast.error(d.message);
        setSubmitting(false);
        onDone();
        onClose();
        return;
      } else if (picked) {
        // The job's own refusals (a deposit refund that hasn't gone through yet, one only support can make): the same
        // press tries again, and "Contact Pantopus support" opens what the server names.
        setError(d.message);
        setSupportUrl(data?.support_url ?? null);
      } else if (d.kind === "error" && d.code === "ALREADY_CANCELLED") {
        setAlreadyCancelled(true);
      } else if (d.kind === "error" && d.code === "REFUND_FAILED") {
        setRefundFailed(true);
        setError(
          "Refund couldn't be processed — try again or contact support",
        );
      } else if (d.kind === "error" && d.code === "PAST_DEADLINE") {
        setError(
          "This booking is past the cancellation cutoff — you can still message the invitee.",
        );
      } else {
        setError(d.message);
      }
      setSubmitting(false);
    }
  };

  const close = () => {
    if (submitting) return;
    onClose();
    if (doneOwed.current) {
      doneOwed.current = false;
      onDone();
    }
  };

  // ── Terminal: already-cancelled or succeeded ──────────────────────────────
  const terminalState = alreadyCancelled
    ? "already"
    : succeeded
      ? "done"
      : null;

  return (
    <BottomSheet
      open={open}
      onClose={close}
      title="Cancel booking"
    >
      {terminalState ? (
        <div className="flex flex-col items-center gap-4 px-6 py-8 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-app-surface-sunken text-app-text-muted">
            <CircleSlash className="h-7 w-7" aria-hidden />
          </span>
          <div>
            <h3 className="text-base font-bold text-app-text">
              {terminalState === "already"
                ? "Already cancelled"
                : "Booking cancelled"}
            </h3>
            <p className="mt-1.5 max-w-xs text-sm text-app-text-secondary">
              {terminalState === "already"
                ? "This booking has already been cancelled."
                : unsettled
                  // What the business reads of the payment is the server's sentence (`business_message`), as on the phones.
                  ? <>The booking has been cancelled.{" "}<SupportLinkedText text={unsettled.business_message || unsettledText(unsettled)} url={unsettled.business_message ? unsettled.support_url : null} /></>
                  : refundIssued
                    ? "The booking has been cancelled and a refund has been issued to the card on file."
                    : "The booking has been cancelled."}
            </p>
          </div>

          {terminalState === "done" && unsettled && error && (
            <Banner tone="error" icon={AlertCircle}>
              {error}
            </Banner>
          )}
          {/* Cancelling a cancelled booking again is how the server is asked to send it once more. */}
          {terminalState === "done" && unsettled && unsettled.status !== "needs_review" && (
            <button
              type="button"
              disabled={submitting}
              onClick={submit}
              data-testid="booking-cancel-retry"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-app-border text-sm font-bold text-app-text transition hover:bg-app-hover disabled:opacity-70"
            >
              <RotateCw className="h-4 w-4" aria-hidden />
              {submitting ? "Trying" : unsettled.status === "pending" ? "Try again" : "Check again"}
            </button>
          )}

          {/* Refund row in terminal (for success with refund) */}
          {terminalState === "done" && refundIssued && (
            <div className="w-full rounded-2xl border border-app-border bg-app-surface p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm text-app-text-secondary">
                  Refunded to card
                </span>
                <span className="text-sm font-bold text-app-success">
                  Refunded
                </span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={close}
            disabled={submitting}
            className="h-11 w-full rounded-xl border border-app-border text-sm font-bold text-app-text transition hover:bg-app-hover disabled:opacity-70"
          >
            Done
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <h3 className="text-base font-bold text-app-text">
              Cancel this booking?
            </h3>
            <p className="mt-1 text-xs text-app-text-muted">
              {eventName} · {inviteeDisplay(booking.invitee_name)} ·{" "}
              {formatWhen(booking.start_at, tz)}
            </p>
          </div>

          {choices.length > 0 && (
            <div className="space-y-2" data-testid="quote-visit-choices">
              {choices.map((c) => {
                const on = intent === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    disabled={!c.available || submitting}
                    onClick={() => setIntent(c.key)}
                    aria-pressed={on}
                    data-testid={`quote-visit-choice-${c.key}`}
                    className={`w-full rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-60 ${on ? "border-app-error bg-app-error-bg" : "border-app-border bg-app-surface hover:bg-app-hover"}`}
                  >
                    <span className="block text-sm font-bold text-app-text">{c.label}</span>
                    {(c.available ? c.detail : c.why_not) && (
                      <span className="mt-0.5 block text-xs text-app-text-secondary">{c.available ? c.detail : c.why_not}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div>
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-app-text-muted">
              Reason
            </p>
            <ReasonChips
              options={CANCEL_REASONS}
              value={reason}
              onChange={setReason}
              tone="error"
            />
          </div>

          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              reason === "Other"
                ? "Tell the invitee what happened"
                : "Note to the invitee (optional)"
            }
            rows={2}
            className="w-full resize-none rounded-lg border border-app-border bg-app-surface-sunken px-3 py-2.5 text-[13px] text-app-text placeholder:text-app-text-muted focus:border-app-border-strong focus:outline-none"
          />

          {/* Refund section — full UI (paid card path) */}
          {cancelText && !refundFailed && (
            <p className="rounded-xl border border-app-border bg-app-surface px-3 py-2.5 text-sm text-app-text" data-testid="booking-cancel-text">{cancelText}</p>
          )}
          {/* The server says what goes back: there is nothing to choose. */}
          {refundable && !refundFailed && cancelText === undefined && (
            <div className="rounded-2xl border border-app-border bg-app-surface p-3">
              <div className="mb-2.5 flex items-center gap-1.5">
                <Receipt
                  className="h-3.5 w-3.5 text-app-text-muted"
                  aria-hidden
                />
                <span className="text-[11px] font-bold uppercase tracking-wider text-app-text-muted">
                  Refund
                </span>
              </div>
              {/* Segmented preset control */}
              <div className="mb-2.5 flex gap-0.5 rounded-[9px] bg-app-surface-sunken p-0.5">
                {(["Full", "Partial", "Per policy"] as RefundPreset[]).map(
                  (p) => {
                    const on = refundPreset === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setRefundPreset(p)}
                        className={`h-[30px] flex-1 rounded-[6px] text-[11px] font-${on ? "bold" : "semibold"} transition ${on ? "bg-app-surface text-app-text shadow-sm" : "text-app-text-muted"}`}
                      >
                        {p}
                      </button>
                    );
                  },
                )}
              </div>
              {/* Money rows */}
              <div className="flex items-center justify-between py-1.5">
                <span className="text-[12.5px] text-app-text-secondary">
                  Paid
                </span>
                <span className="text-[13px] font-bold text-app-text tabular-nums">
                  —
                </span>
              </div>
              <div className="my-0.5 h-px bg-app-border" />
              <div className="flex items-center justify-between py-1.5">
                <span className="text-[13.5px] font-bold text-app-text">
                  Refund to card
                </span>
                <span
                  className={`text-[15px] font-bold tabular-nums ${refundPreset === "Per policy" ? "text-app-success" : "text-app-success"}`}
                >
                  {refundPreset === "Per policy" ? "Per policy" : "—"}
                </span>
              </div>
              <p className="mt-2 text-[10.5px] leading-[15px] text-app-text-muted">
                {refundPreset === "Full"
                  ? "Full refund issued per your cancellation policy."
                  : refundPreset === "Partial"
                    ? "Partial refund issued per your cancellation policy."
                    : "Refund calculated per your cancellation policy."}
              </p>
            </div>
          )}

          {/* Refund failed — error banner + refund section shown for retry */}
          {refundFailed && refundable && (
            <div className="rounded-2xl border border-app-border bg-app-surface p-3">
              <div className="mb-2.5 flex items-center gap-1.5">
                <Receipt
                  className="h-3.5 w-3.5 text-app-text-muted"
                  aria-hidden
                />
                <span className="text-[11px] font-bold uppercase tracking-wider text-app-text-muted">
                  Refund
                </span>
              </div>
              <p className="text-xs text-app-text-secondary">
                Booking was cancelled. The refund will be retried.
              </p>
            </div>
          )}

          {error && (
            <Banner tone="error" icon={AlertCircle}>
              <SupportLinkedText text={error} url={supportUrl} />
            </Banner>
          )}

          <button
            type="button"
            disabled={submitting || (choices.length > 0 && !picked)}
            onClick={submit}
            data-testid="booking-cancel-submit"
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-app-error-solid text-sm font-bold text-white transition disabled:opacity-70"
          >
            {submitting ? (
              <span
                className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
                aria-hidden
              />
            ) : refundFailed ? (
              <RotateCw className="h-[18px] w-[18px]" aria-hidden />
            ) : (
              <XCircle className="h-[18px] w-[18px]" aria-hidden />
            )}
            {submitting
              ? "Cancelling"
              : refundFailed
                ? "Retry refund"
                : picked?.label ?? confirmLabel}
          </button>
        </div>
      )}
    </BottomSheet>
  );
}
