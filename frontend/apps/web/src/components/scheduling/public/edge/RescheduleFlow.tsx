"use client";

// D10 — Invitee reschedule via the manage token. Reads the booking + the
// backend-computed `actions`; if the policy forbids it (window closed / not
// online) it shows the policy-blocked card with a fallback (never a dead end).
// Otherwise it wraps the W0 SlotPicker (manageToken mode → fresh availability,
// current slot excluded), confirms via rescheduleByToken, surfaces 409
// alternatives, and lands on a confirmed state with Add-to-Calendar.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  CalendarClock,
  CalendarCheck,
  CheckCircle2,
  Lock,
} from "lucide-react";
import clsx from "clsx";
import type {
  BookingManageView,
  BookingSlot,
  SlotConflict,
} from "@pantopus/types";
import { publicBooking } from "@pantopus/api";
import {
  buildBookingManagePath,
  buildBookingPagePath,
} from "@pantopus/utils";
import {
  SlotPicker,
  decodeError,
  asSlotConflict,
  pillarForOwner,
  pillarTokens,
  type Pillar,
} from "@/components/scheduling";
import MessageBusiness from "@/components/scheduling/public/confirm/MessageBusiness";
import ErrorState from "@/components/ui/ErrorState";
import BookingSummaryCard from "./BookingSummaryCard";
import ConflictView from "./ConflictView";
import StateRouter from "./StateRouter";
import AddToCalendarPanel from "./AddToCalendarPanel";
import {
  PolicyCard,
  deriveReschedulePolicy,
  reschedulePolicyCopy,
} from "./CutoffPolicyBlocked";
import { formatRange, hostName, viewerTimezone } from "./edgeUtils";

function FlowShell({ token, children }: { token: string; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-md">
      <div className="flex h-12 items-center border-b border-app-border bg-app-surface px-2">
        <Link
          href={buildBookingManagePath(token)}
          aria-label="Back"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-app-text hover:bg-app-hover"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </Link>
        <h1 className="flex-1 text-center text-[15px] font-semibold text-app-text">
          Reschedule
        </h1>
        <span className="h-9 w-9" aria-hidden />
      </div>
      <div className="space-y-4 px-4 py-4">{children}</div>
    </div>
  );
}

export default function RescheduleFlow({ token }: { token: string }) {
  const [view, setView] = useState<BookingManageView | null>(null);
  const [loadError, setLoadError] = useState<{
    notFound: boolean;
    message: string;
  } | null>(null);
  const [tz, setTz] = useState<string>(() => viewerTimezone());
  const [picked, setPicked] = useState<BookingSlot | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState<SlotConflict | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [done, setDone] = useState<BookingSlot | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [calendar, setCalendar] = useState<{ revision: number; day: string | null }>({
    revision: 0,
    day: null,
  });

  useEffect(() => {
    let cancelled = false;
    setView(null);
    setLoadError(null);
    publicBooking
      .getBookingByToken(token)
      .then((res) => {
        if (!cancelled) setView(res);
      })
      .catch((err) => {
        if (cancelled) return;
        const d = decodeError(err);
        setLoadError({
          notFound: d.kind === "not_found" || d.kind === "expired",
          message: d.message,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey]);

  // The public manage payload carries no owner fields on the booking — the
  // page view is the only pillar source (personal fallback when hidden).
  const pillar: Pillar = useMemo(
    () => pillarForOwner(view?.page?.owner_type ?? null),
    [view],
  );

  if (loadError) {
    if (loadError.notFound)
      return <StateRouter state="expired" message={loadError.message} />;
    return (
      <FlowShell token={token}>
        <ErrorState
          message={loadError.message}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      </FlowShell>
    );
  }

  if (!view) {
    return (
      <FlowShell token={token}>
        <div className="h-28 animate-pulse rounded-2xl bg-app-surface-muted" />
        <div className="h-64 animate-pulse rounded-2xl bg-app-surface-muted" />
      </FlowShell>
    );
  }

  const { booking, actions, eventType, page } = view;
  const host = hostName(page?.title);
  // A request the business hasn't said yes to: moving it asks for another time.
  const waiting = booking.status === "pending" && Boolean(booking.policy_snapshot?.requires_approval ?? eventType?.requires_approval);

  // Terminal booking statuses → no reschedule.
  if (
    booking.status === "cancelled" ||
    booking.status === "declined" ||
    booking.status === "no_show"
  ) {
    return (
      <StateRouter
        state="cancelled"
        pillar={pillar}
        bookAgainHref={page ? buildBookingPagePath(page.slug) : buildBookingManagePath(token)}
      />
    );
  }

  // Success state.
  if (done) {
    return (
      <FlowShell token={token}>
        <div className="py-4 text-center">
          <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-app-success-bg">
            <CheckCircle2 className="h-8 w-8 text-app-success" aria-hidden />
          </span>
          <h2 className="text-xl font-bold text-app-text-strong">
            Your time was changed
          </h2>
          <p className="mx-auto mt-2 max-w-xs text-sm text-app-text-muted">
            {waiting
              ? `You asked for ${formatRange(done.start, done.end, tz)}. ${host} still has to say yes.`
              : `You’re now booked for ${formatRange(done.start, done.end, tz)}. We’ve let ${host} know.`}
          </p>
        </div>
        {!waiting && (
          <AddToCalendarPanel
            event={{
              title: eventType?.name || "Booking",
              start: done.start,
              end: done.end,
            }}
            tz={tz}
            icsUrl={publicBooking.getIcsUrl(token)}
          />
        )}
        <Link
          href={buildBookingManagePath(token)}
          className="block w-full rounded-xl border border-app-border bg-app-surface px-4 py-3 text-center text-sm font-bold text-app-text hover:bg-app-hover"
        >
          View your booking
        </Link>
      </FlowShell>
    );
  }

  const policy = deriveReschedulePolicy(actions);

  const currentBookedFor = formatRange(booking.start_at, booking.end_at, tz);

  const submit = async () => {
    if (!picked || submitting) return;
    setSubmitting(true);
    setActionError(null);
    setConflict(null);
    try {
      await publicBooking.rescheduleByToken(token, { start_at: picked.start });
      setDone(picked);
    } catch (err) {
      const decoded = decodeError(err);
      const c = asSlotConflict(decoded);
      if (c) {
        // The month was loaded before someone else took this time. Reopen
        // the same local day with fresh availability, even on a second conflict.
        const start = Date.parse(picked.start);
        setPicked(null);
        setConflict({
          ...c,
          alternatives: c.alternatives.filter((slot) => Date.parse(slot.start) !== start),
        });
        setCalendar((previous) => ({
          revision: previous.revision + 1,
          day: (picked.startLocal || picked.start).slice(0, 10),
        }));
      } else {
        setActionError(decoded.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  // It can't be moved here any more: say so, with Message for whoever can use it, and no times to pick.
  const isCutoff = policy.kind !== "open";

  return (
    <FlowShell token={token}>
      {/* Frame 8: WARN banner when cutoff */}
      {isCutoff && (
        <div
          className="flex items-start gap-2.5 rounded-xl border px-3 py-3"
          style={{ background: "#FFFBEB", borderColor: "#FDE68A" }}
        >
          <Lock
            className="mt-0.5 h-[15px] w-[15px] shrink-0"
            style={{ color: "#B45309" }}
            aria-hidden
          />
          <div>
            <p
              className="text-[12px] font-bold leading-[16px]"
              style={{ color: "#92400E" }}
            >
              This booking can't be moved anymore
            </p>
            <p
              className="mt-0.5 text-[11px] leading-[15px]"
              style={{ color: "#B45309" }}
            >
              {policy.kind === "closed" && "It's past the reschedule cutoff. "}Ask {host} if you need to change it.
            </p>
          </div>
        </div>
      )}

      {/* Frame 7: INFO banner when in reschedule mode (open policy) */}
      {!isCutoff && (
        <div
          className="flex items-start gap-2.5 rounded-xl border px-3 py-3"
          style={{ background: "#F0F9FF", borderColor: "#BAE6FD" }}
        >
          <CalendarClock
            className="mt-0.5 h-[15px] w-[15px] shrink-0"
            style={{ color: "#0369A1" }}
            aria-hidden
          />
          <div>
            <p
              className="text-[12px] font-bold leading-[16px]"
              style={{ color: "#0C4A6E" }}
            >
              {waiting ? "You asked for" : "Currently booked for"} {currentBookedFor}
              {booking.selected_host_name && ` with ${booking.selected_host_name}`}
            </p>
            <p
              className="mt-0.5 text-[11px] leading-[15px]"
              style={{ color: "#0369A1" }}
            >
              {booking.policy_snapshot?.selected_host_only === true && "Only times with the person you chose are shown. "}
              {waiting
                ? `Pick a new time below. ${host} still has to say yes.`
                : "Pick a new time below — your old slot is released once you confirm."}
            </p>
          </div>
        </div>
      )}

      <BookingSummaryCard
        booking={booking}
        eventType={eventType}
        page={page}
        tz={tz}
        pillar={pillar}
      />

      {conflict && (
        <ConflictView
          conflict={conflict}
          pillar={pillar}
          detailsSaved={false}
          onPick={(slot) => {
            setConflict(null);
            setPicked(slot);
          }}
          onPickAnother={() => setConflict(null)}
        />
      )}

      {actionError && (
        <div className="rounded-xl border border-app-error-light bg-app-error-bg p-3 text-xs font-semibold text-app-error">
          {actionError}
        </div>
      )}

      {!isCutoff && (
        <SlotPicker
          key={calendar.revision}
          manageToken={token}
          initialDay={calendar.day}
          disabled={submitting}
          pillar={pillar}
          tz={tz}
          onNavigate={() => setPicked(null)}
          onTzChange={(zone) => {
            setPicked(null);
            setTz(zone);
          }}
          onPick={(slot) => {
            setConflict(null);
            setPicked(slot);
          }}
          selected={picked?.start ?? null}
        />
      )}

      {/* Frame 7: confirm CTA (shown only when policy is open) */}
      {!isCutoff && (
        <button
          type="button"
          onClick={submit}
          disabled={!picked || submitting}
          className={clsx(
            "flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold disabled:opacity-50",
            pillarTokens(pillar).bg,
            pillarTokens(pillar).textOn,
          )}
        >
          <CalendarCheck className="h-4 w-4" aria-hidden />
          {submitting ? "Saving…" : "Confirm new time"}
        </button>
      )}

      {isCutoff && view.business && <MessageBusiness business={view.business} pillar={pillar} />}
    </FlowShell>
  );
}
