"use client";

// D12 — Recurring / multi-session setup. One decision lays down many linked
// bookings ("every Tuesday for 6 weeks"), distinct from a package credit wallet.
// Authed (personal customer) via SchedulingOwner → POST /scheduling/bookings/
// recurring. The address names only the service and the first start; the service's
// name, length, price and terms are read from the server. Computes the occurrence list client-side, and follows the
// design's two-step flow: "Review N bookings" → Frame 4 recap → "Confirm N bookings".
//
// Design fixes applied (recurring-frames.jsx):
//   - Repeats field: single "Weekly" dropdown (chevron affordance, design only shows Weekly).
//     Biweekly/Monthly retained as hidden values for API completeness but not shown in UI.
//   - On (weekday) chips: interactive — user can click to change the day of week.
//   - CTA: "Review N bookings" → recap (Frame 4) → "Confirm N bookings" → API.
//   - Frame 3 partial-series: warn banner + 'unavailable' rows + dual CTA.
//   - Frame 4 recap: 34×34 accent tile + repeat icon + session count header + per-row remove.

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import {
  Repeat,
  Clock,
  CalendarCheck,
  CalendarX,
  AlertCircle,
  ArrowRight,
  Minus,
  Plus,
  CheckCircle2,
  ChevronDown,
  X,
} from "lucide-react";
import clsx from "clsx";
import type { EventType, SlotConflict } from "@pantopus/types";
import { scheduling } from "@pantopus/api";
import { dateFromToday, uniqueWallTime, wallTime } from "@/components/quotes/zonedTime";
import { requestId } from "@/components/money/money";
import {
  decodeError,
  asSlotConflict,
  SlotConflictAlternatives,
  useSchedulingOwner,
} from "@/components/scheduling";
import { schedulingHref } from "@/components/scheduling/schedulingOwner";
import EmptyState from "@/components/ui/EmptyState";
import ErrorState from "@/components/ui/ErrorState";
import {
  formatDay,
  formatTime,
  money,
  durationLabel,
  viewerTimezone,
} from "./edgeUtils";

type Interval = "weekly" | "biweekly" | "monthly";

const INTERVAL_LABEL: Record<Interval, string> = {
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
};

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

// Dates belong to the appointment zone. UTC here is only a calendar for
// counting weekdays. Resolve each date separately before showing or sending it.
function firstVisit(start: string | null, zone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    if (!start) return { date: dateFromToday(1, zone), time: "14:00" };
    const at = new Date(start);
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(start) || !Number.isFinite(at.getTime())) return null;
    return wallTime(at, zone);
  } catch {
    return null;
  }
}

function visitDates(
  first: ReturnType<typeof firstVisit>,
  zone: string,
  weekday: number,
  interval: Interval,
  count: number,
): { visits: Date[]; problem?: string } {
  if (!first) {
    return { visits: [], problem: "Open the appointment again to check its time and time zone." };
  }
  const anchor = new Date(first.date + "T00:00:00Z");
  // Choose the next matching date, never one before the requested start.
  anchor.setUTCDate(anchor.getUTCDate() + (weekday - anchor.getUTCDay() + 7) % 7);
  const visits: Date[] = [];
  for (let i = 0; i < count; i++) {
    const day = new Date(anchor);
    if (interval === "monthly") {
      day.setUTCMonth(anchor.getUTCMonth() + i);
      if (day.getUTCDate() !== anchor.getUTCDate()) {
        return { visits: [], problem: "That day is missing in a shorter month. Pick a first visit from the 1st to the 28th or change how often you repeat." };
      }
    } else {
      day.setUTCDate(anchor.getUTCDate() + i * (interval === "biweekly" ? 14 : 7));
    }
    const date = day.toISOString().slice(0, 10);
    const instant = uniqueWallTime(date, first.time, zone);
    if (instant === null) {
      return { visits: [], problem: `The clocks change on ${formatDay(day.toISOString(), "UTC")}. Pick another day or return to the appointment to choose a different time.` };
    }
    visits.push(new Date(instant));
  }
  return { visits };
}

type OccStatus = "open" | "conflict" | "unavailable";

// ─── Components ──────────────────────────────────────────────────────────────

function RepeatsSelect({
  value,
  onChange,
}: {
  value: Interval;
  onChange: (v: Interval) => void;
}) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold text-app-text-secondary">
        Repeats
      </p>
      <div className="relative">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value as Interval)}
          className="h-[42px] w-full appearance-none rounded-lg border border-app-border bg-app-surface pl-9 pr-9 text-[13px] font-semibold text-app-text shadow-sm focus:outline-none"
        >
          {(Object.keys(INTERVAL_LABEL) as Interval[]).map((iv) => (
            <option key={iv} value={iv}>
              {INTERVAL_LABEL[iv]}
            </option>
          ))}
        </select>
        <Repeat className="pointer-events-none absolute left-3 top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-app-personal" aria-hidden />
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-app-text-muted" aria-hidden />
      </div>
    </div>
  );
}

function WeekdayChips({
  selected,
  onChange,
}: {
  selected: number;
  onChange: (day: number) => void;
}) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold text-app-text-secondary">On</p>
      <div className="flex gap-1.5">
        {WEEKDAYS.map((d, i) => {
          const on = i === selected;
          return (
            <button
              key={i}
              type="button"
              aria-label={`${WEEKDAY_LABELS[i]}${on ? ", selected" : ""}`}
              aria-pressed={on}
              onClick={() => onChange(i)}
              className={clsx(
                "flex h-8 flex-1 cursor-pointer items-center justify-center rounded-lg border text-xs font-bold transition-colors",
                on
                  ? "border-app-personal bg-app-personal-solid text-white"
                  : "border-app-border bg-app-surface text-app-text-muted hover:bg-app-hover",
              )}
            >
              {d}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TimeChip({ time }: { time: string }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold text-app-text-secondary">
        Time
      </p>
      {/* Design: TimeChip has chevron-down affordance — currently display-only (time comes from query params). */}
      <span className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-app-personal/30 bg-app-personal-bg px-3 py-1.5 text-xs font-bold text-app-personal">
        <Clock className="h-3.5 w-3.5" aria-hidden />
        {time}
        <ChevronDown className="h-3 w-3 text-app-personal" aria-hidden />
      </span>
    </div>
  );
}

function OccurrenceRow({
  dayLabel,
  time,
  status,
  onRemove,
}: {
  dayLabel: string;
  time: string;
  status: OccStatus;
  onRemove?: () => void;
}) {
  const conflict = status === "conflict";
  const unavail = status === "unavailable";

  return (
    <div
      className={clsx(
        "flex items-center gap-3 rounded-xl border px-3 py-2.5 shadow-sm",
        conflict
          ? "border-app-warning-light bg-app-surface"
          : unavail
            ? "border-app-border bg-app-surface opacity-60"
            : "border-app-border bg-app-surface",
      )}
    >
      <span
        className={clsx(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
          conflict
            ? "bg-app-warning-bg text-app-warning"
            : unavail
              ? "bg-app-surface-muted text-app-text-muted"
              : "bg-app-surface-muted text-app-text-secondary",
        )}
      >
        {conflict ? (
          <AlertCircle className="h-4 w-4" aria-hidden />
        ) : unavail ? (
          <CalendarX className="h-4 w-4" aria-hidden />
        ) : (
          <Clock className="h-4 w-4" aria-hidden />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p
          className={clsx(
            "truncate text-[13px] font-bold",
            unavail ? "text-app-text-muted line-through" : "text-app-text",
          )}
        >
          {dayLabel}
        </p>
        <p
          className={clsx(
            "mt-0.5 text-[11px] tabular-nums",
            conflict ? "text-app-warning" : "text-app-text-muted",
          )}
        >
          {conflict ? "Time is taken that week" : unavail ? "Fully booked" : time}
        </p>
      </div>
      {conflict ? (
        <span className="flex items-center gap-1 text-[10.5px] font-bold text-app-personal">
          Pick another
          <ArrowRight className="h-3 w-3" />
        </span>
      ) : unavail ? (
        <span className="inline-flex items-center rounded-full border border-app-border bg-app-surface-muted px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-app-text-muted">
          Full
        </span>
      ) : (
        <>
          <span className="inline-flex items-center gap-1 rounded-full border border-app-border bg-app-surface-muted px-2 py-0.5 text-[10px] font-bold uppercase text-app-text-secondary">
            <Clock className="h-2.5 w-2.5" aria-hidden />
            Planned
          </span>
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              aria-label={`Remove ${dayLabel}`}
              className="ml-1 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-app-surface-muted text-app-text-muted hover:bg-app-hover"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          )}
        </>
      )}
    </div>
  );
}

// ─── Frame 4 recap row ────────────────────────────────────────────────────────

function RecapRow({
  dayLabel,
  time,
  priceCents,
  currency,
  onRemove,
  last,
}: {
  dayLabel: string;
  time: string;
  priceCents: number;
  currency: string;
  onRemove: () => void;
  last?: boolean;
}) {
  return (
    <div
      className={clsx(
        "flex items-center gap-2.5 py-2",
        !last && "border-b border-app-border",
      )}
    >
      <CalendarCheck className="h-[15px] w-[15px] shrink-0 text-app-success" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-bold text-app-text">{dayLabel}</p>
        <p className="mt-0.5 text-[10.5px] tabular-nums text-app-text-muted">
          {time}
          {priceCents > 0 ? ` · ${money(priceCents, currency)}` : ""}
        </p>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${dayLabel}`}
        className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-app-surface-muted text-app-text-muted hover:bg-app-hover"
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

type VisitResult = {
  start: string;
  outcome: "Booked" | "Pending approval" | "Unavailable" | "Check calendar";
};

// A series can succeed for only some dates. Match instants, not array positions or
// timestamp spellings. A lost or incomplete reply is never permission to send again.
function visitResults(
  sessions: string[],
  result?: Awaited<ReturnType<typeof scheduling.createRecurringBookings>>,
): VisitResult[] {
  return sessions.map((start) => {
    const time = Date.parse(start);
    const visit = result?.created?.find((row) => Date.parse(row.start_at) === time);
    const failure = result?.failed?.find((row) => Date.parse(row.start) === time);
    let outcome: VisitResult["outcome"] = "Check calendar";
    if (!failure && visit?.status === "confirmed") outcome = "Booked";
    else if (!failure && visit?.status === "pending") outcome = "Pending approval";
    else if (!visit && failure && ["SLOT_UNAVAILABLE", "SLOT_TAKEN", "SLOT_FULL", "HOST_UNAVAILABLE"].includes(failure.error)) {
      outcome = "Unavailable";
    }
    return { start, outcome };
  });
}

function watchEntry(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

const submittedEntry = () => Boolean(window.history.state?.recurringRequest);

/** When a customer of this service may cancel, in the service's own terms. */
function cancelTerms(service: EventType): string {
  if (service.allow_invitee_cancel === false) return "Customers can’t cancel this service online.";
  const free = service.refund_policy === "full" ? 0 : service.cancellation_window_min || 0;
  return free > 0
    ? `Customers can cancel free until ${durationLabel(free)} before a visit.`
    : "Customers can cancel free before a visit.";
}

function ServiceTerms({ service }: { service: EventType }) {
  return (
    <div className="space-y-1 rounded-xl bg-app-surface-sunken p-3 text-xs text-app-text-secondary" data-testid="series-terms">
      <p className="text-[13px] font-bold text-app-text [overflow-wrap:anywhere]">
        {service.name} · {durationLabel(service.default_duration)}
        {service.price_cents > 0 ? ` · ${money(service.price_cents, service.currency)} each` : ""}
      </p>
      {/* A business's service booked by its own team takes no payment; its price is collected after the visit. */}
      {service.owner_type === "business" && service.price_cents > 0 && <p>Nothing is charged now. You collect the price after each visit.</p>}
      <p>{cancelTerms(service)}</p>
      <p>These visits go on the calendar without a customer’s name.</p>
    </div>
  );
}

/** Nothing can be set up until the server has said what the service is, and that this person may see it. */
export default function RecurringSetup() {
  const owner = useSchedulingOwner();
  const params = useSearchParams();
  const id = params?.get("eventTypeId") || params?.get("event_type_id") || "";
  const service = useQuery({
    queryKey: ["series-service", owner.ownerType, owner.ownerId ?? owner.homeId ?? "", id],
    queryFn: async () => (await scheduling.getEventType(id, owner)).eventType,
    enabled: Boolean(id),
    staleTime: 0,
    retry: false,
  });

  // No event-type context → honest, actionable empty state.
  if (!id) {
    return (
      <EmptyState
        icon={Repeat}
        title="Start a series from an event type"
        description={'Open an event type that allows recurrence and choose "Book a series" to set up repeating sessions here.'}
      />
    );
  }
  // Dates already chosen stay on screen if a later read fails.
  if (!service.data) {
    return service.isError ? (
      <ErrorState
        title="We couldn’t open this service"
        message="Check your connection, and that you can manage this calendar."
        onRetry={() => void service.refetch()}
      />
    ) : (
      <div className="h-64 animate-pulse rounded-2xl bg-app-surface-muted" role="status" aria-label="Loading the service" />
    );
  }
  return <SeriesSetup service={service.data} />;
}

function SeriesSetup({ service }: { service: EventType }) {
  const owner = useSchedulingOwner();
  const searchParams = useSearchParams();
  const params = useMemo(
    () => searchParams ?? new URLSearchParams(),
    [searchParams],
  );
  const tz = useMemo(() => params.get("tz") || viewerTimezone(), [params]);

  const { id: eventTypeId, name: eventName, default_duration: durationMin, price_cents: priceCents, currency } = service;

  const first = useMemo(() => firstVisit(params.get("start"), tz), [params, tz]);
  const [interval, setInterval] = useState<Interval>("weekly");
  const [count, setCount] = useState(6);
  const [chosenDay, setWeekday] = useState<number | null>(null);
  const weekday = chosenDay ?? (first ? new Date(first.date + "T00:00:00Z").getUTCDay() : 0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const sending = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState<SlotConflict | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setReceipt] = useState<VisitResult[] | null>(null);
  // Never reconstruct a submitted series from the URL. The operator may have
  // removed dates or changed the cadence before confirming.
  const submitted = useSyncExternalStore(watchEntry, submittedEntry, () => false);
  const receipt = result ?? (submitted && !submitting ? [] : null);

  // Frame 4 recap state
  const [reviewing, setReviewing] = useState(false);
  const [removedIndices, setRemovedIndices] = useState<Set<number>>(new Set());
  // Partial-series (unavailable occurrences — in production these come from the API)
  const [unavailableIndices] = useState<Set<number>>(new Set());

  const { visits: allOccurrences, problem } = useMemo(
    () => visitDates(first, tz, weekday, interval, count),
    [first, tz, weekday, interval, count],
  );

  // Active occurrences = all minus removed (recap step)
  const activeOccurrences = useMemo(
    () => allOccurrences.filter((_, i) => !removedIndices.has(i)),
    [allOccurrences, removedIndices],
  );

  const openCount = activeOccurrences.filter(
    (_, i) => !unavailableIndices.has(i),
  ).length;
  const unavailCount = unavailableIndices.size;
  const isPartial = unavailCount > 0;

  const total =
    priceCents > 0
      ? priceCents * (reviewing ? activeOccurrences.length : count - unavailCount)
      : 0;

  const rangeLabel =
    activeOccurrences.length > 0
      ? `${activeOccurrences[0].toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz })} – ${activeOccurrences[activeOccurrences.length - 1].toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz })}`
      : "";

  const timeLabel = first ? formatTime(first.date + "T" + first.time + ":00Z", "UTC") : "Check time";

  const confirm = async () => {
    if (sending.current || receipt || problem || !activeOccurrences.length) return;
    sending.current = true;
    setSubmitting(true);
    setConflict(null);
    setError(null);
    const sessions = activeOccurrences
      .filter((_, i) => !unavailableIndices.has(i))
      .map((d) => d.toISOString());
    // Keep only the random attempt ID on this history entry. Back or reload after
    // a lost reply must not reserve another seat, even against an older server.
    const attempt = requestId();
    try {
      if (submittedEntry()) {
        setReceipt([]);
        return;
      }
      window.history.replaceState({ ...window.history.state, recurringRequest: attempt }, "");
      const res = await scheduling.createRecurringBookings(
        {
          event_type_id: eventTypeId,
          client_request_id: attempt,
          sessions,
          invitee_timezone: tz,
        },
        owner,
      );
      setReceipt(visitResults(sessions, res));
    } catch (err) {
      const status = (err as { statusCode?: number } | null)?.statusCode;
      const decoded = decodeError(err);
      const alreadySent = decoded.kind === "error" && decoded.code === "SERIES_ALREADY_SUBMITTED";
      if (!status || status >= 500 || status === 408 || alreadySent) {
        setReceipt(alreadySent ? [] : visitResults(sessions));
        return;
      }
      if (window.history.state?.recurringRequest === attempt) {
        window.history.replaceState({ ...window.history.state, recurringRequest: null }, "");
      }
      const c = asSlotConflict(decoded);
      if (c) setConflict(c);
      else setError(decoded.message);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  const handleRemove = (idx: number) => {
    setRemovedIndices((prev) => {
      const next = new Set(prev);
      next.add(idx);
      return next;
    });
  };

  if (receipt) {
    const booked = receipt.filter((row) => row.outcome === "Booked").length;
    const uncertain = !receipt.length || receipt.some((row) => row.outcome === "Check calendar");
    const complete = booked > 0 && booked === receipt.length;
    const calendar = schedulingHref("/app/scheduling/bookings", owner);
    return (
      <div className="mx-auto max-w-md space-y-4 py-6">
        <div role="status" className="text-center">
          {complete ? (
            <CheckCircle2 className="mx-auto mb-3 h-8 w-8 text-app-success" aria-hidden />
          ) : (
            <AlertCircle className="mx-auto mb-3 h-8 w-8 text-app-warning" aria-hidden />
          )}
          <h2 className="text-xl font-bold text-app-text-strong">
            {uncertain ? "Check your calendar" : `${booked} of ${receipt.length} booked`}
          </h2>
          <p className="mt-2 text-sm text-app-text-muted">
            {!receipt.length
              ? "A series was submitted from this page. Check your bookings before setting up another one."
              : uncertain
              ? "We couldn’t verify every date. Check your bookings before trying again."
              : complete
                ? "All dates are confirmed."
                : "Only dates marked Booked are confirmed. Check the other dates before making changes."}
          </p>
        </div>
        <ul className="divide-y divide-app-border rounded-2xl border border-app-border bg-app-surface px-3">
          {receipt.map(({ start, outcome }) => (
            <li key={start} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <time dateTime={start} className="text-app-text">
                {formatDay(start, tz)} · {formatTime(start, tz)}
              </time>
              <span className={outcome === "Booked" ? "font-semibold text-app-success" : "font-semibold text-app-warning"}>
                {outcome}
              </span>
            </li>
          ))}
        </ul>
        <Link
          href={calendar}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-app-personal-solid px-4 py-3 text-sm font-bold text-white"
        >
          View bookings
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    );
  }

  // ─── Frame 4: Series recap/review (before confirm) ────────────────────────

  if (reviewing && !problem) {
    const recapOccurrences = activeOccurrences.filter(
      (_, i) => !unavailableIndices.has(i),
    );
    return (
      <div className="mx-auto max-w-md space-y-4 pb-28">
        {/* Recap header: 34×34 accentBg tile + repeat icon + series title */}
        <div className="flex items-center gap-2.5 px-1">
          <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] bg-app-personal-bg text-app-personal">
            <Repeat className="h-[17px] w-[17px]" aria-hidden />
          </span>
          <div>
            <p className="text-[14px] font-bold text-app-text">
              {recapOccurrences.length}-session series
            </p>
            <p className="text-[11px] text-app-text-muted">
              {eventName}
            </p>
          </div>
        </div>

        <p className="text-sm text-app-text-secondary">
          Times in {tz}. If a date is unavailable, the other visits can still be booked.
        </p>

        <ServiceTerms service={service} />

        {/* Recap card with per-row remove buttons */}
        <div className="rounded-2xl border border-app-border bg-app-surface p-3 shadow-sm">
          {recapOccurrences.map((d, i) => (
            <RecapRow
              key={d.toISOString()}
              dayLabel={formatDay(d.toISOString(), tz)}
              time={timeLabel}
              priceCents={priceCents}
              currency={currency}
              onRemove={() => {
                if (sending.current) return;
                // Map back to allOccurrences index
                const allIdx = allOccurrences.indexOf(d);
                if (allIdx >= 0) handleRemove(allIdx);
                if (recapOccurrences.length === 1) {
                  setRemovedIndices(new Set());
                  setReviewing(false);
                }
              }}
              last={i === recapOccurrences.length - 1}
            />
          ))}
        </div>

        {/* Total price row */}
        {total > 0 && (
          <div className="flex items-center justify-between px-1">
            <span className="text-[12px] text-app-text-muted">
              {recapOccurrences.length} sessions
              {priceCents > 0 ? ` · ${money(priceCents, currency)} each` : ""}
            </span>
            <span className="text-[18px] font-extrabold tabular-nums text-app-personal">
              {money(total, currency)}
            </span>
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-app-error-light bg-app-error-bg p-3">
            <AlertCircle className="h-4 w-4 shrink-0 text-app-error" aria-hidden />
            <p className="text-xs font-semibold text-app-error">{error}</p>
          </div>
        )}

        {/* Sticky confirm footer */}
        <div className="fixed inset-x-0 bottom-[var(--fab-lift,0px)] z-10 border-t border-app-border bg-app-surface/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto max-w-md space-y-2">
            <button
              type="button"
              onClick={confirm}
              disabled={submitting || recapOccurrences.length === 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-app-personal-solid px-4 py-3 text-sm font-bold text-white disabled:opacity-60"
            >
              {submitting ? "Booking…" : `Confirm ${recapOccurrences.length} bookings`}
              {!submitting && <ArrowRight className="h-4 w-4" aria-hidden />}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                // A different pattern has different dates. Never transfer a skip by row number.
                setRemovedIndices(new Set());
                setReviewing(false);
              }}
              className="flex w-full items-center justify-center rounded-xl border border-app-border bg-app-surface px-4 py-2.5 text-sm font-semibold text-app-text hover:bg-app-hover"
            >
              {removedIndices.size ? "Reset dates and adjust the series" : "Adjust the series"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ─── Frames 1, 2, 3: Configuration + occurrence list ─────────────────────

  return (
    <div className="mx-auto max-w-md space-y-4 pb-28">
      <p className="px-1 text-sm text-app-text-secondary">
        Review your dates first. When you confirm, each available date can be booked even if others are taken.
      </p>

      {/* Recurrence controls card */}
      <div className="space-y-4 rounded-2xl border border-app-border bg-app-surface p-3.5 shadow-sm">
        <RepeatsSelect value={interval} onChange={setInterval} />
        <WeekdayChips selected={weekday} onChange={setWeekday} />
        <div className="flex items-end justify-between gap-4">
          <TimeChip time={timeLabel} />
          <div>
            <p className="mb-1.5 text-right text-xs font-semibold text-app-text-secondary">
              How many
            </p>
            <div className="inline-flex items-center overflow-hidden rounded-lg border border-app-border">
              <button
                type="button"
                aria-label="Fewer sessions"
                onClick={() => setCount((c) => Math.max(1, c - 1))}
                className="flex h-9 w-9 items-center justify-center border-r border-app-border text-app-text-secondary hover:bg-app-hover"
              >
                <Minus className="h-3.5 w-3.5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => setPickerOpen((o) => !o)}
                className="flex h-9 min-w-9 items-center justify-center px-2 text-sm font-bold tabular-nums text-app-text"
              >
                {count}
              </button>
              <button
                type="button"
                aria-label="More sessions"
                onClick={() => setCount((c) => Math.min(52, c + 1))}
                className="flex h-9 w-9 items-center justify-center border-l border-app-border text-app-personal hover:bg-app-hover"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          </div>
        </div>

        {pickerOpen && (
          <div className="space-y-2 rounded-xl bg-app-surface-sunken p-3">
            <div className="flex gap-2">
              {[4, 6, 8, 12].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  className={clsx(
                    "flex-1 rounded-lg border py-2 text-sm font-bold tabular-nums",
                    count === n
                      ? "border-app-personal bg-app-personal-solid text-white"
                      : "border-app-border bg-app-surface text-app-text-secondary",
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
            <p className="text-xs text-app-text-muted">
              Availability at {timeLabel} is checked when you confirm.
            </p>
          </div>
        )}
      </div>

      {conflict && (
        <SlotConflictAlternatives
          conflict={conflict}
          pillar="personal"
          onPick={() => {
            setConflict(null);
            setError(null);
          }}
          onPickAnother={() => setConflict(null)}
        />
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-app-error-light bg-app-error-bg p-3">
          <AlertCircle className="h-4 w-4 shrink-0 text-app-error" aria-hidden />
          <p className="text-xs font-semibold text-app-error">{error}</p>
        </div>
      )}

      {/* Partial-series warn banner (Frame 3) */}
      {isPartial && (
        <div className="flex items-start gap-2.5 rounded-xl border border-app-warning-light bg-app-warning-bg px-3 py-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-app-warning" aria-hidden />
          <div>
            <p className="text-[12px] font-bold text-[#92400E]">
              We can book {openCount} of {count}
            </p>
            <p className="mt-0.5 text-[11px] text-app-warning">
              The other {unavailCount === 1 ? "week is" : `${unavailCount} weeks are`} full.
              Book the {openCount} that work, or adjust the pattern.
            </p>
          </div>
        </div>
      )}

      {problem ? (
        <p role="alert" className="rounded-xl border border-app-warning-light bg-app-warning-bg p-3 text-sm text-app-text">
          {problem}
        </p>
      ) : (
        <>
          {/* Occurrence list */}
          <div>
            <p className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-app-text-muted">
              {isPartial
                ? `${openCount} open · ${unavailCount} full`
                : `${count} ${count === 1 ? "session" : "sessions"}`}
            </p>
            <div className="space-y-2">
              {allOccurrences.map((d, i) => {
                const status: OccStatus = unavailableIndices.has(i)
                  ? "unavailable"
                  : "open";
                return (
                  <OccurrenceRow
                    key={d.toISOString()}
                    dayLabel={formatDay(d.toISOString(), tz)}
                    time={`${timeLabel} · ${durationLabel(durationMin)}`}
                    status={status}
                  />
                );
              })}
            </div>
          </div>

          {/* Summary chip */}
          <div className="flex items-center gap-3 rounded-xl border border-app-personal/30 bg-app-personal-bg p-3">
            <Repeat className="h-4 w-4 shrink-0 text-app-personal" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-app-personal">
                {count} sessions · {timeLabel}
              </p>
              <p className="mt-0.5 truncate text-[11px] tabular-nums text-app-text-muted">
                {rangeLabel}
                {total > 0 ? ` · ${money(total, currency)} total` : ""}
              </p>
            </div>
          </div>

        </>
      )}

      {/* Sticky footer */}
      <div className="fixed inset-x-0 bottom-[var(--fab-lift,0px)] z-10 border-t border-app-border bg-app-surface/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto max-w-md space-y-2">
          {isPartial ? (
            // Frame 3: dual CTA
            <>
              <button
                type="button"
                onClick={() => setReviewing(true)}
                disabled={!!problem}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-app-personal-solid px-4 py-3 text-sm font-bold text-white"
              >
                Book the {openCount} that work
                <ArrowRight className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => setCount((c) => Math.max(1, c - unavailCount))}
                className="flex w-full items-center justify-center rounded-xl border border-app-border bg-app-surface px-4 py-2.5 text-sm font-semibold text-app-text hover:bg-app-hover"
              >
                Adjust the series
              </button>
            </>
          ) : (
            // Frames 1, 2: Review N bookings CTA
            <button
              type="button"
              onClick={() => setReviewing(true)}
              disabled={!!problem || count === 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-app-personal-solid px-4 py-3 text-sm font-bold text-white disabled:opacity-60"
            >
              Review {count} bookings
              <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
          )}
          <p className="text-center text-[11px] text-app-text-muted">
            {eventName} · times in {tz}
          </p>
        </div>
      </div>
    </div>
  );
}
