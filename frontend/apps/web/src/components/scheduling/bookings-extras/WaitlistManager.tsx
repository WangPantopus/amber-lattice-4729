"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, Users } from "lucide-react";
import clsx from "clsx";
import * as api from "@pantopus/api";
import type { Booking, SchedulingOwnerRef, WaitlistEntry } from "@pantopus/types";
import BottomSheet from "@/components/ui/BottomSheet";
import { toast } from "@/components/ui/toast-store";
import { decodeError } from "@/components/scheduling/decodeError";
import { formatCents } from "@/components/scheduling/public/confirm/confirmUtils";
import type { Pillar } from "@/components/scheduling/pillarTokens";
import { pillarTokens } from "@/components/scheduling/pillarTokens";
import { Avatar, SectionOverline } from "./ui";
import { durationLabel, fmtDate } from "./format";

type Occurrence = {
  booking: Pick<Booking, "id" | "owner_type" | "owner_id" | "event_type_id" | "start_at" | "end_at">;
  open: number;
  canInvite: boolean;
};

function sameTime(a: Occurrence["booking"], b: api.scheduling.WaitlistOpening | Occurrence["booking"]) {
  return a.event_type_id === b.event_type_id && Date.parse(a.start_at) === Date.parse(b.start_at)
    && Date.parse(a.end_at) === Date.parse(b.end_at);
}

// A booking used to open a roster can move while a host is reading the invitation.
async function sameRoster(owner: SchedulingOwnerRef, selected: Occurrence["booking"]) {
  const fresh = await api.scheduling.getBooking(selected.id, owner);
  return !fresh.participant && fresh.booking.id === selected.id
    && fresh.booking.owner_type === selected.owner_type && fresh.booking.owner_id === selected.owner_id
    && sameTime(selected, fresh.booking) && Date.parse(selected.start_at) > Date.now();
}

type Review = {
  entry: WaitlistEntry;
  opening: api.scheduling.WaitlistOpening;
  providerName?: string;
  when: string;
  price: string;
};

// Each check consults the live calendar. Bound the work per tap on long lists.
const CHECKS_PER_TAP = 5;

function noMatchMessage(error: unknown) {
  if ((error as { statusCode?: number } | null)?.statusCode !== 409) return null;
  const failure = decodeError(error);
  return failure.kind === "error" &&
    (failure.code === "NO_OPENING" || failure.code === "WAITLIST_UNAVAILABLE") ? failure.message : null;
}

// Use the service's clock, including the date on each side of an overnight visit.
function preview(entry: WaitlistEntry, opening: api.scheduling.WaitlistOpening, providerName?: string): Review {
  if (opening.requested_host_id !== undefined || providerName !== undefined) {
    if (opening.assignment_mode !== "round_robin" || !opening.requested_host_id?.trim() || !providerName?.trim()) {
      throw new Error("Incomplete provider choice");
    }
  }
  const { start_at, end_at, timezone, currency, price_cents } = opening;
  if (opening.event_type_id !== entry.event_type_id || !opening.service_name?.trim()
    || !timezone || !currency || !Number.isSafeInteger(price_cents) || price_cents < 0
    || !durationLabel(start_at, end_at)) throw new Error("Incomplete opening");
  const clock = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone, weekday: "short", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  return {
    entry, opening, providerName, price: price_cents > 0 ? formatCents(price_cents, currency) : "Free",
    when: clock.formatRange(new Date(start_at), new Date(end_at)),
  };
}

export default function WaitlistManager({
  owner,
  pillar,
  eventTypeName,
  waitlist,
  onRefresh,
  seats,
  occurrence,
}: {
  owner: SchedulingOwnerRef;
  pillar: Pillar;
  eventTypeName: string;
  waitlist: WaitlistEntry[];
  onRefresh: () => void;
  seats: number;
  /** Omitted on the service-wide waitlist. A roster always checks its own class. */
  occurrence?: Occurrence;
}) {
  const tk = pillarTokens(pillar);
  const waiting = waitlist.filter((w) => w.status === "waiting");
  // The server orders the queue by join time, then ID, and omits contacts for viewers.
  const candidates = waiting.filter((w) => w.invitee_user_id || w.invitee_email);
  const [checked, setChecked] = useState(0);
  const [finding, setFinding] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [session] = useState(api.authSessionMarker);
  // Only one request at a time. A calendar or service switch unmounts this list.
  const pending = useRef(false);
  useEffect(() => () => { pending.current = false; }, []);

  const invite = async (entry?: WaitlistEntry, confirmed?: Review) => {
    if (pending.current || api.authSessionMarker() !== session) return;
    if (entry && !candidates.includes(entry)) return;
    if (occurrence && (!occurrence.canInvite || occurrence.open < 1 ||
      (entry && entry.event_type_id !== occurrence.booking.event_type_id))) return;
    if (confirmed ? confirmed !== review || confirmed.entry !== entry : review) return;
    pending.current = true;
    setFinding(!entry);
    setPendingId(entry?.id ?? null);
    const current = () => pending.current && api.authSessionMarker() === session;
    let sending = false;
    try {
      const selected = occurrence?.booking;
      if (selected) {
        const unchanged = await sameRoster(owner, selected);
        if (!current()) return;
        if (!unchanged || (confirmed && !sameTime(selected, confirmed.opening))) {
          toast.error("This class changed. No invitation was sent.");
          onRefresh();
          return;
        }
      }
      if (!entry || !confirmed) {
        const start = checked < candidates.length ? checked : 0;
        const batch = entry ? [entry] : candidates.slice(start, start + CHECKS_PER_TAP);
        for (const candidate of batch) {
          if (selected && candidate.event_type_id !== selected.event_type_id) throw new Error("Service changed");
          setPendingId(candidate.id);
          try {
            const { opening, requested_host_name } = await api.scheduling.getWaitlistOpening(candidate.id, owner, selected);
            if (!current()) return;
            if (selected && !sameTime(selected, opening)) throw new Error("A different class was returned");
            setReview(preview(candidate, opening, requested_host_name));
            setChecked(0);
            return;
          } catch (error) {
            if (!current()) return;
            // Only an explicit no-fit answer permits moving on to another customer.
            if (entry || !noMatchMessage(error)) throw error;
          }
        }
        setChecked(start + batch.length);
        return;
      }
      sending = true;
      const result = await api.scheduling.promoteWaitlist(entry.id, owner, confirmed.opening, confirmed.providerName);
      if (!current()) return;
      if (result.ok !== true) throw new Error("Unconfirmed invitation");
      toast.success("Invitation sent. The customer still needs to book.");
      onRefresh();
    } catch (err) {
      if (!current()) return;
      toast.error(noMatchMessage(err) ?? (sending
        ? "We couldn’t confirm the invitation. Check the waitlist before trying again."
        : "We couldn’t check this opening. No invitation was sent."));
      onRefresh();
    } finally {
      if (current()) {
        pending.current = false;
        setFinding(false);
        setPendingId(null);
        if (confirmed) setReview(null);
      }
    }
  };

  if (waiting.length === 0) {
    return (
      <>
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-app-border bg-app-surface px-6 py-14 text-center">
          <span
            className={clsx(
              "flex h-14 w-14 items-center justify-center rounded-full",
              tk.bgSoft,
              tk.text,
            )}
          >
            <Users className="h-6 w-6" aria-hidden />
          </span>
          <p className="text-sm font-semibold text-app-text">
            No one&apos;s waiting for {eventTypeName}
          </p>
          <p className="max-w-xs text-xs text-app-text-muted">
            Only people who ask to hear about an opening will appear here.
          </p>
        </div>
      </>
    );
  }

  return (
    <div>
      {candidates.length > 0 && (!occurrence || (occurrence.canInvite && occurrence.open > 0)) && (
        <section className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-app-border bg-app-surface p-4">
          <div className="min-w-[12rem] flex-1">
            <h2 className="font-bold text-app-text">{occurrence ? "Fill this class" : "Fill my openings"}</h2>
            <p className="mt-1 text-sm text-app-text-secondary" role="status">
              {finding ? "Checking the waitlist against your calendar…"
                : checked >= candidates.length ? "No match right now. Nobody was invited."
                : checked ? `No match in the first ${checked} requests. There are more to check.`
                : "Check the earliest requests first. Review one full-price invitation before you send it."}
            </p>
          </div>
          <button type="button" aria-haspopup="dialog" disabled={finding || !!pendingId || !!review}
            className={clsx("min-h-11 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60", tk.bg, tk.textOn)}
            onClick={() => void invite()}>
            {finding ? "Checking…" : checked >= candidates.length ? "Check again" : checked ? "Keep checking" : "Find a match"}
          </button>
        </section>
      )}
      <SectionOverline className="mb-2">
        {occurrence
          ? `Waitlist · ${waiting.length} · ${occurrence.open ? `${occurrence.open} ${occurrence.open === 1 ? "seat" : "seats"} open` : "No seats open for this class"}`
          : `${waiting.length} waiting · ${seats} ${seats === 1 ? "seat" : "seats"} each time`}
      </SectionOverline>
      <ul className="space-y-2">
        {waiting.map((w, i) => {
          const busy = pendingId === w.id;
          return (
            <li
              key={w.id}
              className="rounded-xl border border-app-border bg-app-surface p-3 shadow-sm"
            >
              <div className="flex items-center gap-3">
                <Avatar name={w.invitee_name} pillar={pillar} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-app-text">
                    {w.invitee_name || w.invitee_email || "Guest"}
                  </p>
                  <p className="truncate text-[11px] text-app-text-muted">
                    #{i + 1} · joined {fmtDate(w.created_at)}
                  </p>
                </div>
                {(!occurrence || occurrence.canInvite) && (w.invitee_user_id || w.invitee_email) && <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => void invite(w)}
                  disabled={finding || !!pendingId || !!review || occurrence?.open === 0}
                  className={clsx(
                    "inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-60",
                    tk.bgSoft,
                    tk.text,
                  )}
                >
                  <CalendarDays className="h-4 w-4" aria-hidden />
                  {busy ? "Checking…" : "Check opening"}
                </button>}
              </div>
            </li>
          );
        })}
      </ul>
      {review && (
        <BottomSheet open title="Check and send" onClose={() => { if (!pending.current) setReview(null); }}>
          <div className="space-y-4 break-words text-sm text-app-text">
            <p>Invite <strong>{review.entry.invitee_name || review.entry.invitee_email || "this customer"}</strong> from the waitlist</p>
            <div className="space-y-2 rounded-xl border border-app-border p-4">
              <h2 className="text-lg font-bold">{review.opening.service_name}</h2>
              {review.providerName && <p>Only with <strong>{review.providerName}</strong></p>}
              <p>{review.when} · {durationLabel(review.opening.start_at, review.opening.end_at)}</p>
              <p className="flex justify-between gap-3"><span>Full price</span><strong>{review.price}</strong></p>
            </div>
            <p className="rounded-xl bg-app-surface-sunken p-3">
              {occurrence
                ? "The customer decides whether to book. Someone else may take the seat first. No seat or money is held."
                : "The customer decides whether to book. This invitation doesn’t reserve the time or hold any money."}
            </p>
            <button type="button" disabled={!!pendingId}
              onClick={(e) => { if (e.detail < 2) void invite(review.entry, review); }}
              className={clsx("min-h-11 w-full rounded-xl px-4 font-semibold disabled:opacity-60", tk.bg, tk.textOn)}>
              {pendingId ? "Sending…" : "Send invitation"}
            </button>
            <button type="button" disabled={!!pendingId} onClick={() => setReview(null)}
              className="min-h-11 w-full font-semibold text-app-text-secondary">Cancel</button>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}
