"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, Users } from "lucide-react";
import clsx from "clsx";
import * as api from "@pantopus/api";
import type { SchedulingOwnerRef, WaitlistEntry } from "@pantopus/types";
import { formatCurrency } from "@pantopus/utils";
import BottomSheet from "@/components/ui/BottomSheet";
import { toast } from "@/components/ui/toast-store";
import { decodeError } from "@/components/scheduling/decodeError";
import type { Pillar } from "@/components/scheduling/pillarTokens";
import { pillarTokens } from "@/components/scheduling/pillarTokens";
import { Avatar, SectionOverline } from "./ui";
import { durationLabel, fmtDate } from "./format";

type Review = {
  entry: WaitlistEntry;
  opening: api.scheduling.WaitlistOpening;
  when: string;
  price: string;
};

// Use the service's clock, including the date on each side of an overnight visit.
function preview(entry: WaitlistEntry, opening: api.scheduling.WaitlistOpening): Review {
  const { start_at, end_at, timezone, currency, price_cents } = opening;
  if (opening.event_type_id !== entry.event_type_id || !opening.service_name?.trim()
    || !timezone || !currency || !Number.isSafeInteger(price_cents) || price_cents < 0
    || !durationLabel(start_at, end_at)) throw new Error("Incomplete opening");
  const clock = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone, weekday: "short", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  return {
    entry, opening, price: formatCurrency(price_cents / 100, currency),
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
}: {
  owner: SchedulingOwnerRef;
  pillar: Pillar;
  eventTypeName: string;
  waitlist: WaitlistEntry[];
  onRefresh: () => void;
  /** How many it seats each time. They wait for the service, not for one date, so no date's seats are counted here. */
  seats: number;
}) {
  const tk = pillarTokens(pillar);
  const waiting = waitlist.filter((w) => w.status === "waiting");
  const [review, setReview] = useState<Review | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [session] = useState(api.authSessionMarker);
  // Only one request at a time. A calendar or service switch unmounts this list.
  const pending = useRef(false);
  useEffect(() => () => { pending.current = false; }, []);

  const invite = async (entry: WaitlistEntry, confirmed?: Review) => {
    if (pending.current || api.authSessionMarker() !== session) return;
    if (confirmed ? confirmed !== review || confirmed.entry !== entry : review) return;
    pending.current = true;
    setPendingId(entry.id);
    const current = () => pending.current && api.authSessionMarker() === session;
    try {
      if (!confirmed) {
        const { opening } = await api.scheduling.getWaitlistOpening(entry.id, owner);
        if (current()) setReview(preview(entry, opening));
        return;
      }
      const result = await api.scheduling.promoteWaitlist(entry.id, owner, confirmed.opening);
      if (!current()) return;
      if (result.ok !== true) throw new Error("Unconfirmed invitation");
      toast.success("Invitation sent. The customer still needs to book.");
      onRefresh();
    } catch (err) {
      if (!current()) return;
      const failure = decodeError(err);
      const changed = failure.kind === "error" &&
        (failure.code === "NO_OPENING" || failure.code === "WAITLIST_UNAVAILABLE");
      toast.error(changed ? failure.message : confirmed
        ? "We couldn’t confirm the invitation. Check the waitlist before trying again."
        : "We couldn’t check this opening. No invitation was sent.");
      onRefresh();
    } finally {
      if (current()) {
        pending.current = false;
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
            When this event type is fully booked, invitees can join the waitlist
            and they&apos;ll appear here.
          </p>
        </div>
      </>
    );
  }

  return (
    <div>
      <SectionOverline className="mb-2">
        {waiting.length} waiting · {seats} {seats === 1 ? "seat" : "seats"} each time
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
                {(w.invitee_user_id || w.invitee_email) && <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => void invite(w)}
                  disabled={!!pendingId}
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
              <p>{review.when} · {durationLabel(review.opening.start_at, review.opening.end_at)}</p>
              <p className="flex justify-between gap-3"><span>Full price</span><strong>{review.price}</strong></p>
            </div>
            <p className="rounded-xl bg-app-surface-sunken p-3">
              The customer decides whether to book. This invitation doesn’t reserve the time or hold any money.
            </p>
            <button type="button" disabled={!!pendingId}
              onClick={() => void invite(review.entry, review)}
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
