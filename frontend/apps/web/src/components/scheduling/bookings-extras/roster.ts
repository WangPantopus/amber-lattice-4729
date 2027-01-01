// E8 — Group roster & seats: capacity math derived from a booking's attendees
// and the event type's seat cap. Pure + unit-testable. RSVP status drives the
// seat counts (a declined RSVP frees its seat); the waitlist count comes from
// the event-type waitlist read.

import type { Booking, BookingAttendee } from "@pantopus/types";

/**
 * Who is in a class: each person has a booking of their own at that start, as the apps count them. `id` is that
 * booking's. A no-show gave the seat up, so it reads "declined"; cancelled and declined ones aren't in the class.
 */
export function classPeople(bookings: Booking[]): BookingAttendee[] {
  const RSVP: Partial<Record<Booking["status"], BookingAttendee["rsvp_status"]>> = {
    confirmed: "going",
    completed: "going",
    pending: "pending",
    no_show: "declined",
  };
  return bookings.flatMap((b) => {
    const rsvp_status = RSVP[b.status];
    return rsvp_status
      ? [{ id: b.id, booking_id: b.id, user_id: b.invitee_user_id ?? null, email: b.invitee_email ?? null, name: b.invitee_name ?? null, rsvp_status }]
      : [];
  });
}

export interface Capacity {
  /** Configured seats (>= 1). */
  total: number;
  /** Seats currently held (going + maybe + pending — everything but declined). */
  filled: number;
  /** Attendees who said yes. */
  confirmed: number;
  /** Attendees still to respond / tentative. */
  pending: number;
  /** Attendees who declined (seat freed). */
  declined: number;
  /** Free seats. */
  open: number;
  /** Whether every seat is taken. */
  full: boolean;
  /** Fill percentage, clamped 0–100, for the capacity bar. */
  pct: number;
  /** People waiting (from the event-type waitlist). */
  waiting: number;
}

export function computeCapacity(
  attendees: BookingAttendee[],
  seatCap: number,
  waitingCount = 0,
): Capacity {
  const total = Math.max(1, Math.floor(seatCap) || 1);
  let confirmed = 0;
  let pending = 0;
  let declined = 0;
  for (const a of attendees) {
    switch (a.rsvp_status) {
      case "going":
        confirmed++;
        break;
      case "maybe":
      case "pending":
        pending++;
        break;
      case "declined":
        declined++;
        break;
      default:
        pending++;
    }
  }
  const filled = confirmed + pending;
  const open = Math.max(0, total - filled);
  const full = filled >= total;
  const pct = Math.min(100, Math.max(0, Math.round((filled / total) * 100)));
  return {
    total,
    filled,
    confirmed,
    pending,
    declined,
    open,
    full,
    pct,
    waiting: Math.max(0, waitingCount),
  };
}

/** A waitlist entry can be promoted only while a seat is open. */
export function canPromote(capacity: Pick<Capacity, "open">): boolean {
  return capacity.open > 0;
}
