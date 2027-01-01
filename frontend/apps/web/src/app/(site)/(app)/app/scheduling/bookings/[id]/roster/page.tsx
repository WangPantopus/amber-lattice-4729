"use client";

// W9 · E8 — Group Event Roster & Seats. Loads the booking + its event type
// (for the seat cap) + the event-type waitlist, derives capacity, and renders
// the roster: seated attendees, the class waitlist, "Message all" (E11
// group nudge), and a seat-cap stepper. 1:1 bookings (seat cap ≤ 1) get a calm
// "not a group event" state rather than an empty roster.

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarDays, CloudOff, RotateCw } from "lucide-react";
import * as api from "@pantopus/api";
import type {
  BookingAttendee,
  BookingDetail,
  EventType,
  SchedulingOwnerRef,
} from "@pantopus/types";
import { ShimmerBlock } from "@/components/ui/Shimmer";
import { toast } from "@/components/ui/toast-store";
import {
  ownerFromQuery,
  ownerKey,
  ownerQueryString,
} from "@/components/scheduling/bookings/owners";
import { pillarForOwner } from "@/components/scheduling/pillarTokens";
import { decodeError } from "@/components/scheduling/decodeError";
import WaitlistManager from "@/components/scheduling/bookings-extras/WaitlistManager";
import RosterSeats from "@/components/scheduling/bookings-extras/RosterSeats";
import NudgeSheet from "@/components/scheduling/bookings-extras/NudgeSheet";
import { PillarBadge } from "@/components/scheduling/bookings-extras/ui";
import { classPeople, computeCapacity } from "@/components/scheduling/bookings-extras/roster";
import { fmtDateTime } from "@/components/scheduling/bookings-extras/format";
import { businessAccessQuery } from "@/components/business/useBusinessData";

const SEARCH_PATH = "/app/scheduling/bookings/search";

export default function RosterPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const id = params?.id;
  // Owner context is carried from the inbox/search row via ?ot=&oid= so a
  // home/business group booking loads under the right owner (not personal).
  const ownerType = searchParams?.get("ot") ?? null;
  const ownerId = searchParams?.get("oid") ?? null;
  const owner = useMemo(
    () =>
      ownerFromQuery((k) =>
        k === "ot" ? ownerType : k === "oid" ? ownerId : null,
      ),
    [ownerType, ownerId],
  );
  if (!id) return null;
  return <ClassRoster key={JSON.stringify([ownerKey(owner), id])} id={id} owner={owner} />;
}

function ClassRoster({ id, owner }: { id: string; owner: SchedulingOwnerRef }) {
  const router = useRouter();
  const backToBookings = `${SEARCH_PATH}${ownerQueryString(owner)}`;
  const pillar = pillarForOwner(owner.ownerType);
  // The roster's controls are for who the server lets use them: adding, messaging and promoting for whoever runs a
  // business's bookings, the capacity for whoever edits its catalog. Each goes only once the server has said this
  // person can't; while that isn't known, the server decides.
  const businessId = owner.ownerType === "business" ? owner.ownerId ?? null : null;
  const accessRead = useQuery({ ...businessAccessQuery(businessId ?? ""), enabled: businessId !== null });
  const access = accessRead.data;
  const accessRefused = (accessRead.error as { statusCode?: number } | null)?.statusCode === 403;
  const may = (permission: string) => businessId === null || (access === undefined
    ? !accessRefused
    : Boolean(access.hasAccess && (access.isOwner || access.permissions?.includes(permission))));
  const runsBookings = may("bookings.manage");

  const [phase, setPhase] = useState<"loading" | "error" | "ready">("loading");
  const [detail, setDetail] = useState<Exclude<BookingDetail, { participant: unknown }> | null>(null);
  const [eventType, setEventType] = useState<EventType | null>(null);
  const [attendees, setAttendees] = useState<BookingAttendee[]>([]);
  const [waitlist, setWaitlist] = useState<api.scheduling.HostWaitlistEntry[]>([]);
  const [revision, setRevision] = useState(0);
  const [nudgeOpen, setNudgeOpen] = useState(false);

  const load = () => {
    setPhase("loading");
    setDetail(null);
    setRevision((n) => n + 1);
  };

  useEffect(() => {
    let alive = true;
    api.scheduling
      .getBooking(id, owner)
      .then(async (d) => {
        if (!alive) return;
        // The participant detail capability never grants roster/owner access.
        if (d.participant || d.booking.id !== id) throw new Error("Owner access is required for the roster.");
        setDetail(d);
        const etId = d.booking.event_type_id;
        if (etId) {
          const { start_at: start } = d.booking;
          const [etDetail, wl, sameClass] = await Promise.all([
            api.scheduling.getEventType(etId, owner).catch(() => null),
            api.scheduling
              .getEventTypeWaitlist(etId, owner)
              .catch(() => ({ waitlist: [] })),
            api.scheduling.listBookings({ event_type_id: etId, from: start, to: start }, owner),
          ]);
          if (!alive) return;
          if (etDetail && etDetail.eventType.id !== etId) throw new Error("The class has changed.");
          setEventType(etDetail?.eventType ?? null);
          // This list belongs to the service. Only show requests whose window fits this whole class.
          const first = Date.parse(start);
          const last = Date.parse(d.booking.end_at);
          setWaitlist((wl.waitlist ?? []).filter((entry) => entry.event_type_id === etId
            && entry.status === "waiting"
            && (!entry.desired_from || Date.parse(entry.desired_from) <= first)
            && (!entry.desired_to || Date.parse(entry.desired_to) >= last)));
          setAttendees(classPeople(sameClass.bookings ?? []));
        } else {
          setEventType(null);
          setWaitlist([]);
          setAttendees([]);
        }
        setPhase("ready");
      })
      .catch(() => {
        if (alive) setPhase("error");
      });
    return () => {
      alive = false;
    };
  }, [id, owner, revision]);

  const adjustCapacity = async (next: number) => {
    if (!eventType) return;
    const prev = eventType.seat_cap;
    setEventType({ ...eventType, seat_cap: next });
    try {
      await api.scheduling.updateEventType(
        eventType.id,
        { seat_cap: next },
        owner,
      );
      toast.success("Capacity updated.");
    } catch (err) {
      setEventType((et) => (et ? { ...et, seat_cap: prev } : et));
      toast.error(decodeError(err).message);
    }
  };

  const seatCap = eventType?.seat_cap ?? 1;
  const capacity = computeCapacity(attendees, seatCap, waitlist.length);
  const isGroup = seatCap > 1;
  const title = detail?.eventType?.name ?? "Booking";

  return (
    <div>
      <header className="mb-5">
        <button
          type="button"
          onClick={() => router.push(backToBookings)}
          className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-app-text-secondary transition hover:text-app-text"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Bookings
        </button>
        <div className="mb-2">
          <PillarBadge pillar={pillar} />
        </div>
        <h1 className="text-xl font-bold text-app-text">Roster</h1>
        {detail && (
          <p className="mt-0.5 text-sm text-app-text-secondary">
            {title} ·{" "}
            {fmtDateTime(detail.booking.start_at)}
          </p>
        )}
      </header>

      {phase === "loading" && (
        <div className="flex flex-col gap-3">
          <ShimmerBlock className="h-28 rounded-2xl" />
          <ShimmerBlock className="h-10 w-40 rounded-lg" />
          {[0, 1, 2].map((i) => (
            <ShimmerBlock key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      )}

      {phase === "error" && (
        <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
          <span className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-app-error-bg text-app-error">
            <CloudOff className="h-8 w-8" strokeWidth={1.8} aria-hidden />
          </span>
          <div>
            <h3 className="text-base font-bold text-app-text">
              Couldn&apos;t load the roster
            </h3>
            <p className="mt-1.5 max-w-xs text-sm text-app-text-secondary">
              Check your connection and try again.
            </p>
          </div>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-2 rounded-xl border border-app-border bg-app-surface px-4 py-2.5 text-sm font-semibold text-app-text transition hover:bg-app-hover"
          >
            <RotateCw className="h-4 w-4" aria-hidden />
            Try again
          </button>
        </div>
      )}

      {phase === "ready" && !isGroup && (
        <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-app-surface-sunken text-app-text-muted">
            <CalendarDays className="h-7 w-7" strokeWidth={1.7} aria-hidden />
          </span>
          <h2 className="mb-1.5 text-base font-semibold text-app-text">
            This isn’t a group event
          </h2>
          <p className="mb-5 max-w-xs text-sm text-app-text-secondary">
            Rosters and seats apply to events with more than one seat. This is a
            one-on-one booking.
          </p>
          <button
            type="button"
            onClick={() => router.push(backToBookings)}
            className="rounded-lg border border-app-border bg-app-surface px-4 py-2 text-sm font-semibold text-primary-700 transition hover:bg-app-hover"
          >
            Back to bookings
          </button>
        </div>
      )}

      {phase === "ready" && isGroup && detail && (
        <RosterSeats
          pillar={pillar}
          capacity={capacity}
          attendees={attendees}
          waitlist={waitlist.length > 0 && eventType && (
            <WaitlistManager
              key={JSON.stringify([id, eventType.id, detail.booking.start_at, detail.booking.end_at, capacity.open, runsBookings])}
              owner={owner}
              pillar={pillar}
              eventTypeName={title}
              waitlist={waitlist}
              seats={seatCap}
              occurrence={{ booking: detail.booking, open: capacity.open, canInvite: runsBookings && eventType.assignment_mode === "group" }}
              onRefresh={load}
            />
          )}
          onMessageAll={runsBookings ? () => setNudgeOpen(true) : undefined}
          onAdjustCapacity={may("catalog.edit") ? adjustCapacity : undefined}
          onAddAttendee={runsBookings ? () => {
            // The manual booking wizard (E12) handles the full invite flow.
            router.push(`/app/scheduling/bookings/manual${ownerQueryString(owner)}`);
          } : undefined}
        />
      )}

      {detail && (
        <NudgeSheet
          open={nudgeOpen}
          onClose={() => setNudgeOpen(false)}
          booking={{
            id: detail.booking.id,
            title,
            subtitle: `${title} · ${capacity.filled} ${capacity.filled === 1 ? "attendee" : "attendees"}`,
            inviteeName: detail.booking.invitee_name,
            attendees,
          }}
          owner={owner}
        />
      )}
    </div>
  );
}
