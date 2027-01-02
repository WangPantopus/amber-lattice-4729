"use client";

// W8 · E1 — Bookings Inbox. Owner-polymorphic home base: every booking across
// Personal / Home / Business, organized by lifecycle. Scope pills re-scope the
// owner context (accent follows scope); a segmented control switches
// Upcoming / Pending / Past / Cancelled with a warning badge on Pending. Rows
// group under day buckets; pending rows offer inline approve/decline. Every
// fetchable surface ships loading / empty / loaded / error+Retry.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  ChevronLeft,
  History,
  Inbox as InboxIcon,
  Link2,
  Search,
  UserCheck,
  X,
} from "lucide-react";
import clsx from "clsx";
import * as api from "@pantopus/api";
import type { Booking, SchedulingOwnerRef } from "@pantopus/types";
import { ShimmerBlock } from "@/components/ui/Shimmer";
import ErrorState from "@/components/ui/ErrorState";
import { toast } from "@/components/ui/toast-store";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { businessAccessQuery } from "@/components/business/useBusinessData";
import { BOOKING_REQUESTS_KEY } from "@/components/business/home/useBusinessWaiting";
import { businessDashboardPath } from "@/components/business/workspaceTabs";
import AccessNeeded from "@/components/scheduling/AccessNeeded";
import { decodeError } from "@/components/scheduling/decodeError";
import {
  pillarForOwner,
  pillarTokens,
  PRIMARY_BLUE_CLS,
  type Pillar,
} from "@/components/scheduling/pillarTokens";
import MyDay from "@/components/scheduling/bookings/MyDay";
import { WalkInLineLink } from "@/components/scheduling/business/WalkInLine";
import BookingRow, {
  type InboxRow,
} from "@/components/scheduling/bookings/BookingRow";
import ApproveDeclineSheet from "@/components/scheduling/bookings/ApproveDeclineSheet";
import ScopePills from "@/components/scheduling/bookings/ScopePills";
import ShareBookingSheet from "@/components/scheduling/bookings/ShareBookingSheet";
import { SegmentedTabs } from "@/components/scheduling/bookings/primitives";
import { useScopeOwners } from "@/components/scheduling/bookings/useScopeOwners";
import { useBookingNews } from "@/components/scheduling/useBookingNews";
import {
  availablePillars,
  ownerFromQuery,
  ownerQueryString,
  ownersForScope,
  type Scope,
} from "@/components/scheduling/bookings/owners";
import {
  groupBookings,
  viewerTz,
} from "@/components/scheduling/bookings/format";

type Tab = "upcoming" | "pending" | "past" | "cancelled";

/** As long as the pause the iPhone and Android apps make. */
const DOUBLE_CLICK_MS = 600;

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "upcoming", label: "Upcoming" },
  { key: "pending", label: "Pending" },
  { key: "past", label: "Past" },
  { key: "cancelled", label: "Cancelled" },
];

function toRow(
  booking: Booking,
  ownerRef: SchedulingOwnerRef,
  ownerName: string,
  eventNames: Record<string, string>,
): Row {
  const pillar = pillarForOwner(booking.owner_type);
  const assignedLabel =
    // Somebody who may only look isn't told who does a visit: then it says nothing of it, not that nobody does.
    pillar === "business" && booking.host_user_id !== undefined
      ? booking.host_user_id
        ? "Assigned"
        : "Unassigned"
      : null;
  return {
    booking,
    pillar,
    ownerLabel: ownerName,
    eventName:
      booking.service_name ||
      (booking.event_type_id && eventNames[booking.event_type_id]) ||
      (booking.event_type_id ? "Booking" : "Resource booking"),
    assignedLabel,
    ownerRef,
  };
}

interface Row extends InboxRow {
  ownerRef: SchedulingOwnerRef;
}

/** A booking's page. Opened from the person's own list of everything, its Back returns there, not to the business's list. */
function bookingHref(row: Row, fromAll: boolean): string {
  const query = ownerQueryString(row.ownerRef);
  return `/app/scheduling/bookings/${row.booking.id}${query}${query && fromAll ? "&list=all" : ""}`;
}

export default function BookingsInboxPage() {
  const params = useSearchParams();
  // A direct link to a worker's day shouldn't request the full customer list.
  if (params.get("view") === "my-day") {
    const scope = ownerFromQuery((key) => params.get(key));
    if (scope.ownerType !== "business" || !scope.ownerId) {
      return <Link href="/app/scheduling/bookings">Choose a business in Bookings</Link>;
    }
    return <MyDay key={scope.ownerId} businessId={scope.ownerId} />;
  }
  return <BookingsInbox />;
}

function BookingsInbox() {
  const {
    owners,
    loading: ownersLoading,
    businessesUnread,
    retry: readOwners,
  } = useScopeOwners();
  const tz = useMemo(() => viewerTz(), []);

  // A business's workspace opens this page on that business alone (?ot=business&oid=); choosing a scope lets it go.
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const focusId = ownerFromQuery((key) => searchParams.get(key)).ownerId ?? null;
  const [chosenScope, setScope] = useState<Scope>("all");
  const focus = focusId
    ? ownersForScope("business", owners).find((t) => t.owner.ownerId === focusId)
    : undefined;
  // The address names a business this person isn't on, or theirs couldn't be read: the page says so, and shows nobody else's.
  const lost = Boolean(focusId) && !ownersLoading && !focus;
  const scope: Scope = focusId ? "business" : chosenScope;
  const targets = useMemo(
    () => (focus ? [focus] : focusId ? [] : ownersForScope(scope, owners)),
    // `focus` is rebuilt on every render: its id and the list it comes from say when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [focus?.owner.ownerId, focusId, scope, owners],
  );
  const waitingForFocus = Boolean(focusId) && ownersLoading;
  // "1 booking request" on a business's Home opens the requests, not what is already agreed.
  const [tab, setTab] = useState<Tab>(searchParams.get("view") === "pending" ? "pending" : "upcoming");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);

  const [phase, setPhase] = useState<"loading" | "error" | "ready">("loading");
  const [rows, setRows] = useState<Row[]>([]);
  const [eventNames, setEventNames] = useState<Record<string, string>>({});
  const [pendingCount, setPendingCount] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // Someone else changed a booking: the list stays while it is read again. With no list on screen it loads as usual.
  const quietly = useRef(false);
  // The list last read: a quiet read is only ever of the same one.
  const lastRead = useRef<unknown[]>([]);
  useBookingNews(() => {
    quietly.current = phase === "ready";
    setReloadKey((k) => k + 1);
  });

  // Saying yes or no to a business's request is for whoever runs its bookings; the others only read them.
  const businessIds = ownersForScope("business", owners).flatMap((t) => t.owner.ownerId ?? []);
  const access = useQueries({ queries: businessIds.map((id) => ({ ...businessAccessQuery(id), enabled: tab === "pending" })) });
  const runs = new Set(businessIds.filter((_, i) => {
    const a = access[i].data;
    return a?.hasAccess && (a.isOwner || a.permissions?.includes("bookings.manage"));
  }));
  const maySayYes = (row: Row) => row.ownerRef.ownerType !== "business" || runs.has(row.ownerRef.ownerId ?? "");
  // Not read yet, or the read failed: neither is "may not". A refusal is an answer, and asking again wouldn't change it.
  const unread = new Set(businessIds.filter((_, i) => access[i].data === undefined
    && (access[i].error as { statusCode?: number } | null)?.statusCode !== 403));
  const failed = new Set(businessIds.filter((id, i) => unread.has(id) && access[i].isError));
  const of = (ids: Set<string>) => (row: Row) => row.ownerRef.ownerType === "business" && ids.has(row.ownerRef.ownerId ?? "");

  // Asking a whole day's customers for another time: for whoever runs this business's bookings, once customers can answer.
  const canAnswer = useFeatureFlag("booking_new_time", { enabled: Boolean(focus) });
  const { data: mine } = useQuery({ ...businessAccessQuery(focusId ?? ""), enabled: Boolean(focus) && canAnswer });
  const movesDays = canAnswer && Boolean(mine?.hasAccess && (mine.isOwner || mine.permissions?.includes("bookings.manage")));

  const pillars = availablePillars(owners);
  const multiOwner = pillars.length > 1;
  const activePillar: Pillar | null = scope === "all" ? null : scope;
  const tk = activePillar ? pillarTokens(activePillar) : null;
  const accentText = tk ? tk.text : "text-primary-700";

  // Debounce the search query.
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(q.trim()), q.trim() ? 300 : 0);
    return () => clearTimeout(id);
  }, [q]);

  // Owner-scoped meta: event-type names (for row subtitles) + pending badge.
  useEffect(() => {
    let alive = true;
    if (waitingForFocus || targets.length === 0) return;
    Promise.allSettled(
      targets.map((t) => api.scheduling.listEventTypes(t.owner)),
    ).then((results) => {
      if (!alive) return;
      const map: Record<string, string> = {};
      for (const r of results) {
        if (r.status === "fulfilled") {
          for (const et of r.value.eventTypes ?? []) map[et.id] = et.name;
        }
      }
      setEventNames(map);
    });
    // Pending badge: the wire summary carries no pendingCount — count the
    // pending list directly (the same query the Pending tab renders).
    Promise.allSettled(
      targets.map((t) =>
        api.scheduling.listBookings({ status: "pending" }, t.owner),
      ),
    ).then((results) => {
      if (!alive) return;
      let n = 0;
      for (const r of results) {
        if (r.status === "fulfilled") n += (r.value.bookings ?? []).length;
      }
      setPendingCount(n);
    });
    return () => {
      alive = false;
    };
  }, [targets, waitingForFocus, reloadKey]);

  // Bookings for the active scope + tab + search.
  useEffect(() => {
    let alive = true;
    // Another tab, scope or search asked for in the same moment is a different list: it loads as usual.
    const list = [targets, tab, debouncedQ];
    const quiet = quietly.current && list.every((v, i) => v === lastRead.current[i]);
    // Only the words changed: the last ones' bookings stay, dimmed, until these are here.
    const otherList = targets !== lastRead.current[0] || tab !== lastRead.current[1];
    quietly.current = false;
    lastRead.current = list;
    if (!quiet) setPhase("loading");
    if (otherList) setRows([]);
    if (waitingForFocus) return;
    if (targets.length === 0) {
      setRows([]);
      setPhase("ready");
      return;
    }
    Promise.allSettled(
      targets.map((t) =>
        api.scheduling
          .listBookings({ status: tab, q: debouncedQ || undefined }, t.owner)
          .then((r) => ({ t, bookings: r.bookings ?? [] })),
      ),
    ).then((results) => {
      if (!alive) return;
      const ok = results.flatMap((r) =>
        r.status === "fulfilled" ? [r.value] : [],
      );
      if (ok.length === 0) {
        if (!quiet) {
          setRows([]);
          setPhase("error");
        }
        return;
      }
      const merged: Row[] = [];
      for (const { t, bookings } of ok) {
        for (const b of bookings)
          merged.push(toRow(b, t.owner, t.name, eventNames));
      }
      const asc = tab === "upcoming" || tab === "pending";
      merged.sort((a, b) =>
        asc
          ? a.booking.start_at.localeCompare(b.booking.start_at)
          : b.booking.start_at.localeCompare(a.booking.start_at),
      );
      setRows(merged);
      setPhase("ready");
    });
    return () => {
      alive = false;
    };
    // eventNames intentionally excluded — it only enriches subtitles and would
    // otherwise refetch the list; rows re-render with names as they arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets, waitingForFocus, tab, debouncedQ, reloadKey]);

  // Re-map subtitles when names resolve without refetching bookings.
  const displayRows = useMemo(
    () =>
      rows.map((r) => ({
        ...r,
        eventName:
          r.booking.service_name ||
          (r.booking.event_type_id && eventNames[r.booking.event_type_id]) ||
          r.eventName,
      })),
    [rows, eventNames],
  );

  // The request being turned down: asked about first, with its reason.
  const [declining, setDeclining] = useState<Row | null>(null);
  const answeredAt = useRef(0);

  /** Its row goes, and the next one moves up under the pointer. */
  const answered = useCallback(
    (row: Row) => {
      answeredAt.current = Date.now();
      void queryClient.invalidateQueries({ queryKey: BOOKING_REQUESTS_KEY });
      setRows((rs) => rs.filter((r) => r.booking.id !== row.booking.id));
      // The count is the server's: its own notice of this may have counted it already.
      quietly.current = true;
      setReloadKey((k) => k + 1);
    },
    [queryClient],
  );

  const approve = useCallback(
    async (row: Row) => {
      // The rest of a double click would approve the next person, and take their payment.
      if (Date.now() - answeredAt.current < DOUBLE_CLICK_MS) return;
      setBusyId(row.booking.id);
      try {
        await api.scheduling.approveBooking(row.booking.id, row.ownerRef, {
          start_at: row.booking.start_at, host_user_id: row.booking.host_user_id ?? null,
        });
        toast.success("Booking approved.");
        answered(row);
      } catch (err) {
        const d = decodeError(err);
        toast.error(d.message);
        // The guest moved it meanwhile: the list shows the new time before anyone says yes again.
        if (d.kind === "error" && d.code === "BOOKING_CHANGED") setReloadKey((k) => k + 1);
      } finally {
        setBusyId(null);
      }
    },
    [answered],
  );

  const past = tab === "past" || tab === "cancelled";
  const groups =
    tab === "pending"
      ? displayRows.length
        ? [{ key: "pending", label: displayRows.some(maySayYes) ? "Needs your approval" : displayRows.some(of(unread)) ? "Pending" : "Waiting for approval", items: displayRows }]
        : []
      : groupBookings(displayRows, (r) => r.booking.start_at, tz, past);

  // hidePending: design Frame 8 hides the Pending segment when the owner has
  // only auto-confirm event types. TODO: derive from event-type config once
  // the API exposes an auto_confirm flag per owner. For now always false.
  const hidePending = false;

  const tabOptions = TABS.filter(
    (t) => !(hidePending && t.key === "pending"),
  ).map((t) => ({
    key: t.key,
    label: t.label,
    badge: t.key === "pending" ? pendingCount : undefined,
  }));

  return (
    <div className="pb-24">
      <header className="mb-4">
        {focus && (
          <Link
            href={businessDashboardPath(focus.owner.ownerId!)}
            className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-violet-600 hover:underline"
            data-testid="bookings-back-to-business"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
            {focus.name}
          </Link>
        )}
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-app-text">Bookings</h1>
            {!lost && <p className="mt-0.5 text-sm text-app-text-secondary">
              {focus
                ? `Every booking with ${focus.name}, organized by lifecycle.`
                : "Every booking across your spaces, organized by lifecycle."}
            </p>}
          </div>
          {focus && (
            <Link href={`/app/scheduling/bookings${ownerQueryString(focus.owner)}&view=my-day`}
              className="ml-auto shrink-0 rounded-xl border border-app-border bg-app-surface px-3 py-2 text-sm font-semibold text-primary-600 hover:bg-app-hover">
              My day
            </Link>
          )}
          {focus && <WalkInLineLink owner={focus.owner} className="hidden sm:block" />}
          {!lost && <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => {
                if (v) setQ("");
                return !v;
              });
            }}
            aria-label={searchOpen ? "Close search" : "Search bookings"}
            aria-pressed={searchOpen}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-app-border bg-app-surface text-app-text-secondary transition hover:bg-app-hover"
          >
            {searchOpen ? (
              <X className="h-4 w-4" aria-hidden />
            ) : (
              <Search className="h-4 w-4" aria-hidden />
            )}
          </button>}
        </div>
        {/* On a phone a row of its own: beside the others it leaves the heading no room. */}
        {focus && <WalkInLineLink owner={focus.owner} className="mt-3 block text-center sm:hidden" />}

        {focus && movesDays && (
          <Link href={`/app/scheduling/bookings/move-day${ownerQueryString(focus.owner)}`}
            className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-600 hover:underline">
            <CalendarClock className="h-4 w-4" aria-hidden />
            Move a day&rsquo;s visits
          </Link>
        )}

        {searchOpen && !lost && (
          <div className="mt-3">
            <input
              autoCorrect="off"
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by name or email"
              aria-label="Search by name or email"
              className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text placeholder:text-app-text-muted focus:border-app-border-strong focus:outline-none"
            />
          </div>
        )}

        {multiOwner && (
          <div className="mt-4">
            <ScopePills
              scope={lost ? null : scope}
              onScope={(next) => {
                setScope(next);
                if (focusId) router.replace("/app/scheduling/bookings");
              }}
              owners={owners}
            />
          </div>
        )}

        {/* MemberBanner — shown when viewer is a member (Frame 9).
            TODO: wire isMember from API owner role once backend provides it.
            Currently no viewer_role field exists on SchedulingOwnerRef.
            Scaffold is present so it renders immediately once field is added. */}
        {false /* isMember */ && (
          <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-app-info-light bg-app-info-bg px-3 py-2.5">
            <UserCheck className="h-4 w-4 shrink-0 text-app-info" aria-hidden />
            <span className="text-[11px] font-semibold leading-[15px] text-app-text-secondary">
              You&apos;re seeing bookings assigned to you
            </span>
          </div>
        )}

        {!lost && <div className="mt-3">
          <SegmentedTabs
            options={tabOptions}
            value={tab}
            onChange={(k) => setTab(k as Tab)}
            accentText={accentText}
          />
        </div>}
      </header>

      {lost && (
        <AccessNeeded
          problem={businessesUnread ? "unread" : "refused"}
          onRetry={readOwners}
          above={multiOwner}
        />
      )}

      {!lost && phase === "loading" && groups.length === 0 && (
        <div className="flex flex-col gap-2">
          <ShimmerBlock className="mb-1 h-3 w-20 rounded" />
          {[0, 1, 2].map((i) => (
            <ShimmerBlock key={i} className="h-[84px] rounded-2xl" />
          ))}
        </div>
      )}

      {!lost && phase === "error" && (
        <ErrorState
          message="We couldn't load your bookings."
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      )}

      {!lost && phase === "ready" && groups.length === 0 && (
        debouncedQ ? (
          <Empty
            icon={Search}
            title={`No bookings match “${debouncedQ}” here`}
            body="Only this tab was searched. Look in another tab, or check the spelling."
          />
        ) : <EmptyInbox tab={tab} onShare={() => setShareOpen(true)} />
      )}

      {phase !== "error" && groups.length > 0 && (
        <div className="kept-results flex flex-col gap-5" aria-busy={phase === "loading"}>
          {groups.map((g) => (
            <section key={g.key}>
              <h2 className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-app-text-muted">
                {g.label}
              </h2>
              <div className="flex flex-col gap-2">
                {g.items.map((row) => (
                  <BookingRow
                    key={row.booking.id}
                    row={row}
                    tz={tz}
                    href={bookingHref(row, !focus)}
                    unread={tab === "pending"}
                    quickActions={tab === "pending" && maySayYes(row)}
                    busy={busyId === row.booking.id}
                    onApprove={() => approve(row)}
                    onDecline={() => setDeclining(row)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {declining && (
        <ApproveDeclineSheet
          open
          onClose={() => setDeclining(null)}
          booking={declining.booking}
          eventName={declining.eventName}
          owner={declining.ownerRef}
          pillar={declining.pillar}
          initialMode="decline"
          onDone={() => {
            toast.success("Request declined.");
            answered(declining);
          }}
        />
      )}

      {/* Approve and Decline wait on what this person may do for the business: unread, the page says so. */}
      {phase === "ready" && tab === "pending" && displayRows.some(of(failed)) && (
        <p role="alert" className="mt-6 text-center text-sm text-app-text-secondary" data-testid="bookings-access-unread">
          We couldn&rsquo;t load everything you can do here.{" "}
          <button type="button" onClick={() => access.forEach((a, i) => failed.has(businessIds[i]) && void a.refetch())} disabled={access.some((a) => a.isFetching)}
            className="font-semibold text-app-text underline disabled:opacity-60">
            Try again
          </button>
        </p>
      )}

      {/* Share-link FAB — fixed PRIMARY blue regardless of active scope; it shares the link of whoever's list this is,
          so not before that is known */}
      {!lost && !waitingForFocus && <button
        type="button"
        onClick={() => setShareOpen(true)}
        className={clsx(
          "fixed bottom-[calc(1.5rem+var(--fab-lift,0px))] right-6 z-30 inline-flex h-12 items-center gap-2 rounded-full px-5 text-sm font-bold shadow-lg transition",
          PRIMARY_BLUE_CLS.bg,
          PRIMARY_BLUE_CLS.textOn,
        )}
      >
        <Link2 className="h-4 w-4" strokeWidth={2.4} aria-hidden />
        Share booking link
      </button>}

      <ShareBookingSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        owner={targets[0]?.owner ?? { ownerType: "user" }}
        pillar={activePillar ?? "personal"}
      />
    </div>
  );
}

function EmptyInbox({ tab, onShare }: { tab: Tab; onShare: () => void }) {
  if (tab === "pending") {
    return (
      <Empty
        icon={InboxIcon}
        title="You're all caught up"
        body="No requests are waiting for your approval."
      />
    );
  }
  if (tab === "past") {
    return (
      <Empty
        icon={History}
        title="Nothing in your history yet"
        body="Completed and past bookings collect here once you've met with someone."
      />
    );
  }
  if (tab === "cancelled") {
    return (
      <Empty
        icon={History}
        title="No cancelled bookings"
        body="Cancelled and declined bookings show up here."
      />
    );
  }
  return (
    <Empty
      icon={CalendarClock}
      title="No bookings yet"
      body="When people book time with you, they show up here."
      cta="Share your booking link"
      onCta={onShare}
    />
  );
}

function Empty({
  icon: Icon,
  title,
  body,
  cta,
  onCta,
}: {
  icon: typeof InboxIcon;
  title: string;
  body: string;
  cta?: string;
  onCta?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary-50 text-primary-600">
        <Icon className="h-7 w-7" strokeWidth={1.8} aria-hidden />
      </span>
      <h2 className="mb-1.5 text-base font-semibold text-app-text">{title}</h2>
      <p className="mb-5 max-w-xs text-sm leading-relaxed text-app-text-secondary">
        {body}
      </p>
      {cta && onCta && (
        <button
          type="button"
          onClick={onCta}
          className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-700"
        >
          <Link2 className="h-4 w-4" strokeWidth={2.2} aria-hidden />
          {cta}
        </button>
      )}
    </div>
  );
}
