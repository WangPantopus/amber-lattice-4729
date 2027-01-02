"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { CalendarPlus, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { authSessionMarker, onTokenChange, scheduling } from "@pantopus/api";
import { requestId } from "@/components/money/money";
import { useMe } from "@/lib/me";
import ErrorState from "@/components/ui/ErrorState";
import { useBookingNews } from "@/components/scheduling/useBookingNews";
import { useBusinessOwner } from "@/components/scheduling/business/owner";
import { businessAccessQuery } from "@/components/business/useBusinessData";
import { toast } from "@/components/ui/toast-store";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { toISODate } from "@/components/scheduling/availability/format";
import { durationLabel, viewerTz } from "./format";
import { ownerQueryString } from "./owners";
import VisitTimeSheet from "./VisitTimeSheet";

// Dates are local calendar days. Noon keeps the day stable across clock changes.
function localDay(day: string, delta = 0) {
  const d = new Date(day + "T12:00:00");
  d.setDate(d.getDate() + delta);
  return d;
}

function clock(iso: string, day: string) {
  const date = new Date(iso);
  return date.toLocaleTimeString(undefined, {
    hour: "numeric", minute: "2-digit",
    ...(toISODate(date) === day ? {} : { weekday: "short" as const }),
  });
}

const iconButton = "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-app-border text-app-text hover:bg-app-hover";

/** Read the signed-in person's schedule independently of the full business booking list. */
export default function MyDay({ businessId }: { businessId: string }) {
  const viewer = useMe();
  const [session] = useState(authSessionMarker);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    const check = () => { if (authSessionMarker() !== session) setChanged(true); };
    const unsubscribe = onTokenChange(check);
    window.addEventListener("storage", check);
    window.addEventListener("focus", check);
    check();
    return () => {
      unsubscribe();
      window.removeEventListener("storage", check);
      window.removeEventListener("focus", check);
    };
  }, [session]);
  if (changed) {
    return <ErrorState message="Your account changed. Reload to see your schedule." onRetry={() => window.location.reload()} />;
  }
  if (viewer.isPending) return <p role="status">Loading your account…</p>;
  // A later read of the account that fails, as on the way with no signal, leaves the day where it is.
  if (!viewer.data?.id) {
    return <ErrorState message="We couldn’t load your account." onRetry={() => void viewer.refetch()} />;
  }
  return <WorkerDay key={`${viewer.data.id}:${businessId}`} workerId={viewer.data.id} businessId={businessId} session={session} />;
}

function WorkerDay({ workerId, businessId, session }: { workerId: string; businessId: string; session: string }) {
  const business = useBusinessOwner();
  const [now, setNow] = useState<Date | null>(null);
  const [stop, openStop] = useState<{ opening: string; id: string; start: string; end: string } | null>(null);
  const [selected, select] = useState<string | null>(null);
  // Another time for one visit: only for someone who may run this business's bookings. Closes when that stops being true.
  const [asking, ask] = useState<{ id: string; service_name: string; start_at: string; end_at: string } | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const askOn = useFeatureFlag("business_ask_actions");
  const access = useQuery({
    ...businessAccessQuery(businessId),
    enabled: askOn && business.active?.id === businessId,
    refetchInterval: asking ? 15_000 : 60_000,
  });
  const mayMove = askOn && (access.error as { statusCode?: number } | null)?.statusCode !== 403 &&
    Boolean(access.data?.hasAccess && (access.data.isOwner || access.data.permissions?.includes("bookings.manage")));
  useEffect(() => { if (!mayMove) ask(null); }, [mayMove]);
  const stopAsking = () => {
    ask(null);
    // The list was read again meanwhile, so the button that opened this can be gone.
    window.setTimeout(() => { if (document.activeElement === document.body) title.current?.focus(); });
  };
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const interval = window.setInterval(tick, 30_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", tick);
    };
  }, []);
  useEffect(() => {
    if (!stop) return;
    const close = () => openStop(null);
    const hide = () => { if (document.hidden) close(); };
    const left = Date.parse(stop.end) - Date.now();
    const timer = left > 0 && left < 2_147_483_647 ? window.setTimeout(close, left) : undefined;
    window.addEventListener("pagehide", close);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", close);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [stop]);
  const date = selected ?? (now ? toISODate(now) : "");
  const tz = viewerTz();
  const owner = { ownerType: "business" as const, ownerId: businessId };
  const day = useQuery({
    queryKey: ["scheduling", "my-day", businessId, workerId, session, business.active?.role, date, tz, stop?.id, stop?.opening],
    queryFn: async () => {
      const result = await scheduling.getMyDay({ date, tz, visit_id: stop?.id }, businessId).catch((error: unknown) => {
        // A clear no takes the place of what an open visit showed, so a lost signal after it can't bring the address back.
        const refused = (error as { statusCode?: number } | null)?.statusCode;
        if (!stop || (refused !== 403 && refused !== 404)) throw error;
        return { date, timezone: tz, visits: [], busy: [], brief: undefined, refused };
      });
      if (session !== authSessionMarker() || result.date !== date || result.timezone !== tz ||
        !Array.isArray(result.visits) || !Array.isArray(result.busy)) {
        throw new Error("Day unavailable");
      }
      return result;
    },
    enabled: Boolean(date) && business.active?.id === businessId,
    retry: false,
    gcTime: 0,
    // Refresh permissions and assignments even if a calendar notification is missed.
    refetchInterval: stop ? 15_000 : 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  useBookingNews(() => { if (date && business.active?.id === businessId) void day.refetch(); });

  const rows = day.data && !day.isError && !day.isFetching && !day.isPaused
    ? [...day.data.visits.map(row => ({ ...row, kind: "visit" as const })),
       ...day.data.busy.map(row => ({ ...row, kind: "busy" as const }))].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))
    : null;
  const laterDay = Boolean(now && date > toISODate(now));
  const upcoming = rows?.find(row =>
    row.kind === "visit" && toISODate(new Date(row.start_at)) === date &&
    Date.parse(row.start_at) > (now?.getTime() ?? 0),
  );
  // A boundary can pass while the screen is open. Keep the calendar even
  // when the summary no longer matches this worker’s selected day.
  const brief = day.data?.brief;
  const showBrief = rows && day.data && brief && brief.date === date && brief.timezone === tz &&
    brief.confirmed_visits === day.data.visits.length &&
    brief.next?.start_at === upcoming?.start_at && brief.next?.end_at === upcoming?.end_at &&
    Array.isArray(brief.busy) && brief.busy.length === day.data.busy.length &&
    brief.busy.every((block, index) => block?.start_at === day.data?.busy[index]?.start_at &&
      block?.end_at === day.data?.busy[index]?.end_at);
  const denied = (day.error as { statusCode?: number } | null)?.statusCode === 403;
  const move = (delta: number) => {
    const next = localDay(date, delta);
    if (next.getFullYear() >= 1000 && next.getFullYear() <= 9999) select(toISODate(next));
  };

  if (business.loading) return <p role="status">Loading your team…</p>;
  if (business.active?.id !== businessId) {
    return <ErrorState message={business.problem === "unread" ? "We couldn’t load your team." : "This team isn’t available to you."}
      onRetry={business.retry} />;
  }

  if (stop) {
    // Once it was read, an open visit stays through a lost signal or a failed read until it ends or the page is left. The
    // next good answer decides again.
    const read = day.data;
    const visit = read?.visits.find(row => row.id === stop.id && row.start_at === stop.start && row.end_at === stop.end);
    const unchecked = day.isError || day.isPaused;
    return (
      <div className="mx-auto max-w-2xl pb-24">
        <button type="button" className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary-600"
          onClick={() => openStop(null)}>
          <ChevronLeft className="h-4 w-4" aria-hidden /> My day
        </button>
        <h1 className="break-words text-2xl font-bold text-app-text">
          {visit?.service_name || "Visit"}
        </h1>
        <p className="mt-2 inline-block max-w-full break-words rounded-full bg-primary-50 px-3 py-1 text-xs font-semibold text-primary-700">
          {business.active.name}
        </p>
        {visit && unchecked && (
          <p role="status" className="mt-3 text-sm text-app-text-secondary">
            No connection. Last checked {clock(new Date(day.dataUpdatedAt).toISOString(), toISODate(new Date()))}.
          </p>
        )}
        {read && "refused" in read && read.refused === 403 ? (
          <ErrorState message="You don’t have access to this team’s schedule." onRetry={() => void day.refetch()} />
        ) : !read && unchecked ? (
          <ErrorState message="We couldn’t check this visit." onRetry={() => void day.refetch()} />
        ) : !read ? (
          <p role="status" className="py-6 text-sm text-app-text-secondary">Checking this visit…</p>
        ) : !visit ? (
          <p role="status" className="py-6 text-sm text-app-text-secondary">This visit has changed. Check My day for the latest schedule.</p>
        ) : (
          <section aria-label="Visit details" className="mt-5 space-y-4 rounded-2xl border border-app-border bg-app-surface p-5">
            <div>
              <p className="text-sm text-app-text-secondary">
                {localDay(date).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}
              </p>
              <h2 className="mt-1 text-lg font-semibold tabular-nums text-app-text">
                <time dateTime={stop.start}>{clock(stop.start, date)}</time> – <time dateTime={stop.end}>{clock(stop.end, date)}</time>
              </h2>
              <p className="mt-1 text-sm text-app-text-secondary">
                {durationLabel(stop.start, stop.end)} · {tz.replaceAll("_", " ")}
              </p>
            </div>
            {visit.where_text && Date.parse(stop.end) > (now?.getTime() ?? Infinity) && (
              <div className="flex gap-4 border-t border-app-border pt-4 text-sm">
                <span className="text-app-text-secondary">Where</span>
                <p className="min-w-0 flex-1 break-words text-right font-semibold text-app-text">{visit.where_text}</p>
              </div>
            )}
            <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-600"
              onClick={() => void day.refetch()}><RefreshCw className="h-4 w-4" aria-hidden /> Refresh visit</button>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl pb-24">
      <Link href={"/app/scheduling/bookings" + ownerQueryString(owner)}
        className="inline-flex items-center gap-1 py-2 text-sm font-semibold text-primary-600">
        <ChevronLeft className="h-4 w-4" aria-hidden /> Bookings
      </Link>
      <h1 ref={title} tabIndex={-1} className="text-xl font-bold text-app-text outline-none">My day</h1>
      <p className="mt-2 break-words font-semibold text-app-text">{business.active.name}</p>
      <p className="mt-1 text-sm text-app-text-secondary">
        {showBrief ? (
          <>{brief.confirmed_visits} confirmed {brief.confirmed_visits === 1 ? "visit" : "visits"} · {brief.busy.length} other busy {brief.busy.length === 1 ? "period" : "periods"}</>
        ) : "Your confirmed visits here and other time marked busy."}
      </p>
      {date && <div className="mb-4 mt-5 flex flex-wrap items-center gap-2">
        <button type="button" className={iconButton} onClick={() => move(-1)} aria-label="Previous day">
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </button>
        <input type="date" aria-label="Choose date" value={date} min="1000-01-01" max="9999-12-31"
          className="h-11 min-w-0 flex-1 rounded-xl border border-app-border bg-app-surface px-2 text-sm font-semibold text-app-text sm:flex-none"
          onChange={e => { if (e.target.validity.valid && e.target.value) select(e.target.value); }} />
        <button type="button" className={iconButton} onClick={() => move(1)} aria-label="Next day">
          <ChevronRight className="h-5 w-5" aria-hidden />
        </button>
        <button type="button" onClick={() => select(null)} className="px-2 py-3 text-sm font-semibold text-primary-600">Today</button>
        <div className="flex w-full items-center justify-between gap-2 sm:ml-auto sm:w-auto">
          <span className="text-xs text-app-text-secondary">{tz.replaceAll("_", " ")}</span>
          <button type="button" onClick={() => void day.refetch()} disabled={day.isFetching}
            className={iconButton} aria-label="Refresh day">
            <RefreshCw className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>}
      {date && (
        <h2 aria-live="polite" className="mb-3 font-semibold text-app-text">
          {localDay(date).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}
        </h2>
      )}
      {day.isError || day.isPaused ? (
        <ErrorState message={denied ? "You don’t have access to this team’s schedule." : "We couldn’t load your day. Check your connection and try again."}
          onRetry={() => void day.refetch()} />
      ) : !rows ? (
        <p role="status" className="py-6 text-sm text-app-text-secondary">Loading your day…</p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <section aria-label="Schedule" className="divide-y divide-app-border rounded-2xl border border-app-border bg-app-surface">
            {rows.length === 0 && <p className="p-5 text-sm text-app-text-secondary">No confirmed visits or busy time to show for this day.</p>}
            {rows.map(row => (
              <div key={row.kind === "visit" ? row.id : row.start_at} className="relative flex items-center gap-3 p-4">
                <time dateTime={row.start_at} className="w-24 shrink-0 text-sm font-semibold tabular-nums text-app-text">
                  {clock(row.start_at, date)}
                </time>
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-semibold text-app-text">{row.kind === "visit" ? row.service_name || "Visit" : "Busy"}</p>
                  <p className="mt-1 text-xs text-app-text-secondary">Until <time dateTime={row.end_at}>{clock(row.end_at, date)}</time></p>
                  {row.kind === "visit" && mayMove && Date.parse(row.start_at) > (now?.getTime() ?? Infinity) && (
                    <button type="button" className="relative z-10 inline-flex min-h-11 items-center text-left text-sm font-semibold text-primary-600 hover:underline"
                      aria-label={`Suggest another time for ${row.service_name || "visit"} at ${clock(row.start_at, date)}`}
                      onClick={() => ask({ id: row.id, service_name: row.service_name, start_at: row.start_at, end_at: row.end_at })}>
                      Suggest another time
                    </button>
                  )}
                </div>
                {row.kind === "visit" && (
                  <button type="button" className="order-last flex h-11 items-center text-app-text-secondary after:absolute after:inset-0 hover:text-primary-600"
                    aria-label={`Open ${row.service_name || "visit"} at ${clock(row.start_at, date)}`}
                    onClick={() => openStop({ opening: requestId(), id: row.id, start: row.start_at, end: row.end_at })}>
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </button>
                )}
                {row === upcoming && <span className="rounded-full bg-primary-50 px-2 py-1 text-xs font-semibold text-primary-700">{laterDay ? "First" : "Next"}</span>}
              </div>
            ))}
          </section>
          <aside className="space-y-3">
            {upcoming?.kind === "visit" && (
              <div className="rounded-2xl border border-app-border bg-app-surface p-4">
                <p className="text-xs font-semibold text-primary-600">{laterDay ? "First visit" : "Next visit"}</p>
                <p className="mt-2 break-words font-semibold text-app-text">{upcoming.service_name || "Visit"}</p>
                <p className="mt-1 text-sm text-app-text-secondary">
                  {clock(upcoming.start_at, date)} – {clock(upcoming.end_at, date)}
                </p>
                {showBrief && (
                  <button type="button" className="mt-2 min-h-11 text-sm font-semibold text-primary-600 hover:underline"
                    onClick={() => openStop({ opening: requestId(), id: upcoming.id, start: upcoming.start_at, end: upcoming.end_at })}>
                    Open {laterDay ? "first" : "next"} visit
                  </button>
                )}
              </div>
            )}
            <Link href={`/app/scheduling/availability/blocks?date=${encodeURIComponent(date)}`} className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 text-sm font-semibold text-app-text hover:bg-app-hover">
              <CalendarPlus className="h-5 w-5 text-primary-600" aria-hidden /> Add busy time
            </Link>
          </aside>
        </div>
      )}
      {asking && mayMove && (
        <VisitTimeSheet key={asking.id} businessId={businessId} visit={asking} tz={tz} onClose={stopAsking}
          onRefused={message => { stopAsking(); toast.error(message); void access.refetch(); void day.refetch(); }}
          onChanged={() => void day.refetch()} />
      )}
    </div>
  );
}
