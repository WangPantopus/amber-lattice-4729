"use client";

// W8 · E4 — Reschedule / Reassign sheet (local). Wraps the W0 SlotPicker with a
// host slot fetch (bookings/:id/available-slots, tz-aware, excludes this
// booking). Honors the wiring contract: tz on reads, render startLocal, 409
// SLOT_CONFLICT → SlotConflictAlternatives (never a dead end). The new time
// holds at once and the guest is told. Reassign (member picker) is
// business/home only; an invalid assignee returns INVALID_HOST.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowDown,
  Calendar,
  CalendarCheck,
  CalendarClock,
  Users,
} from "lucide-react";
import clsx from "clsx";
import * as api from "@pantopus/api";
import type {
  Booking,
  BookingSlot,
  BookingTeamPerson,
  SchedulingOwnerRef,
  SlotConflict,
} from "@pantopus/types";
import BottomSheet from "@/components/ui/BottomSheet";
import SlotPicker from "@/components/scheduling/SlotPicker";
import SlotConflictAlternatives from "@/components/scheduling/SlotConflictAlternatives";
import { decodeError } from "@/components/scheduling/decodeError";
import {
  pillarTokens,
  type Pillar,
} from "@/components/scheduling/pillarTokens";
import { toast } from "@/components/ui/toast-store";
import { businessTabHref } from "@/components/business/workspaceTabs";
import { useMe } from "@/lib/me";
import { canReassign, ownerQueryString } from "./owners";
import { formatRange, formatTime, initials, viewerTz } from "./format";
import { classPeople } from "../bookings-extras/roster";

interface Member {
  id: string;
  name: string;
}

type HoursMissing = "hours" | "location" | "staff";

/** No day has a time until hours are set: what is missing, and where whoever can set it does that. */
function NoHours({ missing, businessId, hostId, hostName, owner }: {
  missing: HoursMissing;
  businessId: string;
  hostId: string | null;
  hostName?: string;
  owner: SchedulingOwnerRef;
}) {
  const me = useMe();
  // Opening hours are the business's; a person's working hours are only theirs to change.
  const mine = Boolean(hostId && me.data?.id === hostId);
  const who = hostName?.split(/\s+/)[0];
  const locations = businessTabHref(businessId, "locations");
  const said: { title: string; text: string; label?: string; href?: string } = {
    hours: {
      title: "No opening hours yet",
      text: "A visit can’t be moved while your opening hours aren’t set. Add them, and the times show here.",
      label: "Add your hours",
      href: locations,
    },
    location: {
      title: "Your hours need an address",
      text: "Your opening hours are set, but not where they count. Add the address, and the times show here.",
      label: "Add your address",
      href: locations,
    },
    staff: mine && hostId ? {
      title: "You haven’t set your working hours",
      text: "This service goes by the working hours of whoever does it. Set yours, and the times show here.",
      label: "Set your hours",
      href: `/app/scheduling/business/members/${encodeURIComponent(hostId)}/hours${ownerQueryString(owner)}`,
    } : {
      title: "No working hours yet",
      text: who
        ? `This service goes by the working hours of whoever does it, and ${who} hasn’t set any. Only ${who} can.`
        : "This service goes by the working hours of whoever does it, and nobody has set any. Each person sets their own.",
    },
  }[missing];
  return (
    <div role="status" data-testid="reschedule-no-hours"
      className="flex flex-col items-center rounded-xl border border-dashed border-app-border-strong bg-app-surface px-[18px] pb-[18px] pt-6 text-center">
      <p className="text-[15px] font-bold leading-5 tracking-tight text-app-text-strong">{said.title}</p>
      <p className="mt-2 max-w-[290px] text-[13px] leading-[18px] text-app-text-secondary">{said.text}</p>
      {said.href && (
        <Link href={said.href} className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-[11px] border border-app-border bg-app-surface text-sm font-bold text-app-text hover:bg-app-hover">
          {said.label}
        </Link>
      )}
    </div>
  );
}

export default function RescheduleReassignSheet({
  open,
  onClose,
  booking,
  owner,
  pillar = "personal",
  onDone,
  assigned,
  candidates,
  seats = 1,
}: {
  open: boolean;
  onClose: () => void;
  booking: Booking;
  owner: SchedulingOwnerRef;
  pillar?: Pillar;
  onDone: () => void;
  /** The booking's own answer (a business's, for someone who can change it): who it is with now. */
  assigned?: BookingTeamPerson | null;
  /** The booking's own answer: who it can be given to. The picker is this list; undefined from a server that doesn't say. */
  candidates?: BookingTeamPerson[];
  /** How many people can share this booking's start: more than one in a class. */
  seats?: number;
}) {
  const tk = pillarTokens(pillar);
  const reassignable = canReassign(owner);

  const [tz, setTz] = useState<string>(viewerTz);
  const [selected, setSelected] = useState<BookingSlot | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [host, setHost] = useState<string | null>(booking.host_user_id ?? null);
  const [conflict, setConflict] = useState<SlotConflict | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoursMissing, setHoursMissing] = useState<HoursMissing | null>(null);

  useEffect(() => {
    if (!open) return;
    setTz(viewerTz());
    setSelected(null);
    setConflict(null);
    setError(null);
    setSubmitting(false);
    setHost(booking.host_user_id ?? null);
    if (!reassignable) {
      setMembers([]);
      return;
    }
    // The server's list: who it is with, then who may take it (never viewers, nor anyone who doesn't do the service).
    if (candidates) {
      setMembers([
        ...(assigned ? [{ id: assigned.id, name: assigned.name || "Current" }] : []),
        ...candidates.map((c) => ({ id: c.id, name: c.name || "Team member" })),
      ]);
      return;
    }
    let alive = true;
    // Best-effort names for the reassign picker. The team-insights payload
    // carries host ids only (no names), so the business members endpoint is
    // the names source; reassign still works by id if this is empty.
    const load = async (): Promise<Member[]> => {
      if (owner.ownerType === "business" && owner.ownerId) {
        const res = await api.businessIam.getTeamMembers(owner.ownerId);
        return (res.members ?? []).map((m) => ({
          id: m.user.id,
          name: m.user.name || m.user.username,
        }));
      }
      return [];
    };
    load()
      .then((list) => {
        if (alive) setMembers(list);
      })
      .catch(() => {
        if (alive) setMembers([]);
      });
    return () => {
      alive = false;
    };
  }, [open, owner, reassignable, booking.id, booking.host_user_id, assigned, candidates]);

  const fetchSlots = useCallback(
    async (range: { from: string; to: string; tz: string }) => {
      const res = await api.scheduling.getBookingAvailableSlots(
        booking.id,
        { from: range.from, to: range.to, tz: range.tz },
        owner,
      );
      setHoursMissing(res.hours_missing ?? null);
      return res.slots ?? [];
    },
    [booking.id, owner],
  );

  // In a class, each person has a booking of their own: this moves one of them, and the class stays for the others.
  const [others, setOthers] = useState(0);
  const { id: bookingId, event_type_id, start_at } = booking;
  useEffect(() => {
    setOthers(0);
    if (!open || seats <= 1 || !event_type_id) return;
    let alive = true;
    api.scheduling
      .listBookings({ event_type_id, from: start_at, to: start_at }, owner)
      .then((res) => {
        if (alive)
          setOthers(
            classPeople(res.bookings).filter(
              (one) => one.id !== bookingId && one.rsvp_status !== "declined",
            ).length,
          );
      })
      // Only a note: the times are right without it.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, owner, seats, bookingId, event_type_id, start_at]);

  const hostChanged = !!host && host !== (booking.host_user_id ?? null);
  const canSubmit = !!selected || hostChanged;

  // Show the current assignee in the picker even if insights didn't return it.
  const memberList: Member[] = (() => {
    const list = [...members];
    if (
      booking.host_user_id &&
      !list.some((m) => m.id === booking.host_user_id)
    ) {
      list.unshift({ id: booking.host_user_id, name: "Current" });
    }
    return list;
  })();

  const ctaLabel = selected ? "Reschedule" : "Reassign";
  const ctaIcon = selected ? CalendarCheck : Users;

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    setConflict(null);
    const hostArg = hostChanged ? host! : undefined;
    // What this sheet shows as the booking now: the yes is for that one only.
    const reviewed = { start_at: booking.start_at, host_user_id: booking.host_user_id ?? null };
    try {
      if (selected) {
        const moved = await api.scheduling.rescheduleBooking(
          booking.id,
          { start_at: selected.start, host_user_id: hostArg, reviewed },
          owner,
        );
        // A move takes the person picked only where the team shares the service round; elsewhere it stays with whoever
        // had it, so the one picked is asked for by name (as on Android). It has moved either way.
        let handed = true;
        if (hostArg && moved.booking?.host_user_id !== hostArg) {
          try {
            await api.scheduling.reassignBooking(
              booking.id,
              {
                host_user_id: hostArg,
                reviewed: { start_at: moved.booking.start_at, host_user_id: moved.booking.host_user_id ?? null },
              },
              owner,
            );
          } catch {
            handed = false;
          }
        }
        if (handed) toast.success("Booking rescheduled.");
        else {
          const name = memberList.find((m) => m.id === hostArg)?.name ?? "them";
          toast.error(`Moved, but it couldn't go to ${name}.`);
        }
      } else {
        await api.scheduling.reassignBooking(
          booking.id,
          { host_user_id: host!, reviewed },
          owner,
        );
        toast.success("Booking reassigned.");
      }
      onDone();
      onClose();
    } catch (err) {
      const d = decodeError(err);
      if (d.kind === "error" && d.code === "BOOKING_CHANGED") {
        // Someone else changed it first: back to the booking, read again.
        toast.error(d.message);
        onDone();
        onClose();
        return;
      }
      if (d.kind === "conflict") setConflict(d.conflict);
      else setError(d.message);
      setSubmitting(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={() => !submitting && onClose()}
      title={reassignable ? "Reschedule & reassign" : "Pick a new time"}
    >
        <div className="space-y-4">
          {/* Current → new */}
          <div>
            <div className="flex items-center gap-2.5 rounded-xl bg-app-surface-sunken px-3 py-2.5">
              <Calendar className="h-4 w-4 text-app-text-muted" aria-hidden />
              <span className="text-[13px] text-app-text-muted line-through">
                {formatRange(booking.start_at, booking.end_at, tz)}
              </span>
            </div>
            <div className="flex justify-center py-1">
              <ArrowDown className="h-4 w-4 text-app-text-muted" aria-hidden />
            </div>
            <div
              className={clsx(
                "flex items-center gap-2.5 rounded-xl border px-3 py-2.5",
                selected
                  ? clsx(tk.border, tk.bgSoft)
                  : "border-dashed border-app-border-strong bg-app-surface",
              )}
            >
              <CalendarClock
                className={clsx(
                  "h-4 w-4",
                  selected ? tk.text : "text-app-text-muted",
                )}
                aria-hidden
              />
              <span
                className={clsx(
                  "text-[13px]",
                  selected ? "font-bold text-app-text" : "text-app-text-muted",
                )}
              >
                {selected
                  ? formatRange(selected.start, selected.end, tz)
                  : "Pick a new time"}
              </span>
            </div>
          </div>

          {/* Reassign member picker (business / home only) */}
          {reassignable && (candidates ? candidates.length > 0 : memberList.length > 0) && (
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-app-text-muted">
                Assign to
              </p>
              <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
                {memberList.map((m) => {
                  const on = host === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setHost(m.id)}
                      aria-pressed={on}
                      className="flex shrink-0 flex-col items-center gap-1.5"
                    >
                      <span
                        className={clsx(
                          "flex h-11 w-11 items-center justify-center rounded-full text-[13px] font-bold ring-2",
                          tk.bg,
                          tk.textOn,
                          on ? tk.ring : "ring-transparent",
                        )}
                      >
                        {initials(m.name)}
                      </span>
                      <span
                        className={clsx(
                          "max-w-[56px] truncate text-[10px] font-semibold",
                          on ? tk.text : "text-app-text-muted",
                        )}
                      >
                        {m.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Conflict (409) → nearest open times */}
          {conflict && (
            <SlotConflictAlternatives
              conflict={conflict}
              detailsSaved={false}
              pillar={pillar}
              onPick={(slot) => {
                setSelected(slot);
                setConflict(null);
              }}
              onPickAnother={() => setConflict(null)}
            />
          )}

          {others > 0 && !conflict && (
            <p className="text-[13px] leading-[18px] text-app-text-secondary">
              {`This moves one person. ${others === 1 ? "The other one stays" : "The others stay"} at ${formatTime(booking.start_at, tz)}, so times that overlap the class aren’t shown.`}
            </p>
          )}

          {!conflict && (
            <SlotPicker
              fetchSlots={fetchSlots}
              tz={tz}
              onTzChange={setTz}
              onPick={setSelected}
              selected={selected?.start ?? null}
              pillar={pillar}
              noTimes={hoursMissing && owner.ownerType === "business" && owner.ownerId
                ? <NoHours missing={hoursMissing} businessId={owner.ownerId} hostId={booking.host_user_id ?? null}
                    hostName={members.find((m) => m.id === booking.host_user_id && m.name !== "Current")?.name} owner={owner} />
                : undefined}
            />
          )}

          {error && (
            <div className="rounded-xl border border-app-error-light bg-app-error-bg px-3 py-2.5">
              <p className="flex items-center gap-2 text-xs font-medium text-app-error">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
                {error}
              </p>
            </div>
          )}

          <button
            type="button"
            disabled={!canSubmit || submitting}
            onClick={submit}
            className={clsx(
              "inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold transition disabled:opacity-50",
              tk.bg,
              tk.textOn,
            )}
          >
            {submitting ? (
              <span
                className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
                aria-hidden
              />
            ) : (
              (() => {
                const Icon = ctaIcon;
                return <Icon className="h-[18px] w-[18px]" aria-hidden />;
              })()
            )}
            {submitting ? "Saving" : ctaLabel}
          </button>
        </div>
    </BottomSheet>
  );
}
