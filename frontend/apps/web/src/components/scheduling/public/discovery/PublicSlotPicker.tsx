"use client";

// C6 — Date + time slot picker for a chosen event type. Wraps the W0 SlotPicker
// (which owns the calendar, the timezone chip → C7 TimezoneSelector sheet, the
// per-month loading / no-availability / fully-booked states — C8) and adds the
// event-type summary header. Slots are fetched client-side (no-store) by the W0
// picker. tz defaults to the browser zone, is user-overridable, and is threaded
// into the slot reads + the handoff. Picking a slot STOPS here and hands off to
// W6 via the [eventType]/confirm route (carrying the chosen start/end/tz).
// A day or month with no open times offers "Get notified when times open", which
// opens the E13 waitlist sheet and joins the event type's waitlist.

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { MapPin } from "lucide-react";
import type { FinishBy } from "@/components/quotes/zonedTime";
import type { BookingSlot, PublicEventType, PublicBookingHost, PublicSlotsResponse } from "@pantopus/types";
import { authSessionMarker, hasActiveSession, onTokenChange, publicBooking, scheduling } from "@pantopus/api";
import { buildBookingEventPath } from "@pantopus/utils";
import {
  SlotPicker,
  detectTimezone,
  pillarTokens,
  type Pillar,
} from "@/components/scheduling";
import WaitlistJoinSheet from "@/components/scheduling/bookings-extras/WaitlistJoinSheet";
import { formatCents, priceLine } from "@/components/scheduling/public/confirm/confirmUtils";
import HostChoice from "@/components/scheduling/public/HostChoice";
import { durationLabel, locationIcon } from "./discoveryUtils";
import { fetchMe } from "@/lib/me";
import { safeZone, uniqueWallTime, wallTime } from "@/components/quotes/zonedTime";

interface PublicSlotPickerProps {
  slug: string;
  eventTypeSlug: string;
  eventType: PublicEventType;
  listed: boolean;
  hostName: string;
  pillar: Pillar;
  /** The clock at the business or home it is booked with. */
  placeTimezone?: string | null;
  requestedHost?: string | null;
  preferredDay?: string | null;
  initialFinish?: FinishBy | null;
}

/** Two zones whose clocks read the same now (Los Angeles and Vancouver). */
function sameClock(a: string, b: string): boolean {
  const now = new Date();
  const read = (timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "short", timeStyle: "short" }).format(now);
  try {
    return read(a) === read(b);
  } catch {
    return true;
  }
}

// The page can outlive its service, price or duration. A different service behind the same
// URL must not inherit a calendar choice or appear to have an empty waitlist.
function checkedSlots(res: PublicSlotsResponse, service: PublicEventType, tz: string, hostId: string | null, minutes = service.default_duration) {
  const current = res.eventType;
  if (res.status !== "active" || res.timezone !== tz || current?.id !== service.id
    || !(current.durations ?? [current.default_duration]).includes(minutes)
    || current.name !== service.name || current.default_duration !== service.default_duration
    || current.terms_revision !== service.terms_revision
    || current.currency !== service.currency || current.price_cents !== service.price_cents
    || current.price_text !== service.price_text || current.pay_text !== service.pay_text
    || current.pay_now_cents !== service.pay_now_cents) {
    throw new Error("This service changed. Reload the page to check the latest details.");
  }
  if (hostId && !res.hosts?.some((person) => person.id === hostId)) return [];
  return res.slots.filter((slot) => Date.parse(slot.end) - Date.parse(slot.start) === minutes * 60_000
    && (!hostId || slot.host_ids?.includes(hostId)));
}

function fitsDeadline(at: number, end: number, tz: string, finishBy: string | null) {
  if (finishBy === null) return true;
  const cutoff = uniqueWallTime(wallTime(new Date(at), tz).date, finishBy, tz);
  return cutoff !== null && end <= cutoff;
}

const DAY_MS = 24 * 60 * 60_000;

function offeredTime(eventType: PublicEventType, start: string, minutes: number) {
  const at = Date.parse(start);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(start)
    && Number.isFinite(at) && new Date(at).toISOString().slice(0, 19) === start.slice(0, 19)
    && Number.isInteger(minutes) && minutes >= 5 && minutes <= 1440
    && (eventType.durations ?? [eventType.default_duration]).includes(minutes);
}

// The link suggests a time, never a reservation. Read the ordinary public calendar
// on arrival and again when the customer chooses to continue to the review.
function LinkedOpening({ slug, eventType, start, minutes, hostId, tz, finishBy, recipient, session, onReview }: {
  slug: string;
  eventType: PublicEventType;
  start: string;
  minutes: number;
  hostId: string | null;
  tz: string;
  finishBy: string | null;
  recipient: string | null;
  session: string;
  onReview: (slot: BookingSlot, minutes: number) => void;
}) {
  const [phase, setPhase] = useState<"checking" | "available" | "reviewing" | "gone" | "error">("checking");
  const at = Date.parse(start);
  const end = at + minutes * 60_000;
  const valid = offeredTime(eventType, start, minutes) && fitsDeadline(at, end, tz, finishBy);
  const [provider, setProvider] = useState("");
  const [offer, setOffer] = useState<"none" | "eligible" | "saving" | "waiting" | "uncertain">("none");
  const [deadline, setDeadline] = useState("");
  const saving = useRef(false);
  const present = useRef(false);
  const service = eventType.id;
  const revision = eventType.terms_revision;
  const receipt = useCallback((action: "read" | "stay") => {
    if (!recipient || !revision || !hostId || authSessionMarker() !== session || !hasActiveSession()) return;
    return scheduling.checkWaitlistOpening({
      expected_actor_id: recipient, event_type_id: service, requested_host_id: hostId,
      start_at: start, duration_min: minutes, terms_revision: revision,
    }, action);
  }, [recipient, revision, hostId, session, service, start, minutes]);

  useEffect(() => {
    if (!valid) return;
    present.current = true;
    let live = true;
    receipt("read")?.then((result) => {
      if (!live || authSessionMarker() !== session || !Number.isFinite(Date.parse(result.desired_to))) return;
      setDeadline(result.desired_to);
      setOffer(result.waiting ? "waiting" : "eligible");
    }).catch(() => {
      // A shared public link can still show the ordinary calendar.
    });
    return () => { live = false; present.current = false; };
  }, [receipt, session, valid]);

  const stay = async () => {
    if (!valid || saving.current || offer !== "eligible" || phase === "reviewing") return;
    saving.current = true;
    setOffer("saving");
    try {
      const result = await receipt("stay");
      if (present.current && authSessionMarker() === session) {
        setOffer(result?.waiting && result.desired_to === deadline ? "waiting" : "uncertain");
      }
    } catch {
      if (present.current && authSessionMarker() === session) setOffer("uncertain");
    } finally {
      saving.current = false;
    }
  };

  useEffect(() => {
    if (!valid || (phase !== "checking" && phase !== "reviewing")) return;
    let active = true;
    // Include adjacent visits and their buffers, even for a non-default length.
    const range: { from: string; to: string; tz: string; duration_min: number } = {
      from: new Date(at - DAY_MS).toISOString(),
      to: new Date(end + DAY_MS).toISOString(),
      tz, duration_min: minutes,
    };
    publicBooking.getPublicSlots(slug, eventType.slug, range)
      .then((res) => {
        if (!active) return;
        const person = hostId ? res.hosts?.find((host) => host.id === hostId) : null;
        const match = checkedSlots(res, eventType, tz, hostId, minutes)
          .find((slot) => Date.parse(slot.start) === at && Date.parse(slot.end) === end);
        if (!match || at <= Date.now() || (hostId && !person?.name)) {
          setPhase("gone");
        } else if (phase === "reviewing") {
          onReview(match, minutes);
        } else {
          setProvider(person?.name ?? "");
          setPhase("available");
        }
      })
      .catch(() => { if (active) setPhase("error"); });
    return () => { active = false; };
  }, [valid, phase, slug, eventType, at, end, minutes, hostId, tz, onReview]);

  const answer = offer === "none" || session !== authSessionMarker() ? null : (
    <div className="space-y-2 text-sm text-app-text">
      {offer === "uncertain" ? (
        <p role="status">We couldn’t confirm your request. Check Waiting in My bookings before trying again.</p>
      ) : (
        <p role="status">
          {offer === "waiting" ? "You’re still on the list" : "You can keep waiting"} for the same person and service until{" "}
          {new Intl.DateTimeFormat(undefined, { timeZone: tz, month: "short", day: "numeric", hour: "numeric",
            minute: "2-digit", timeZoneName: "short" }).format(new Date(deadline))}.
        </p>
      )}
      {(offer === "saving" || offer === "eligible") && (
        <button type="button" className="min-h-11 w-full rounded-xl border border-app-border px-4 font-semibold text-primary-700 disabled:opacity-60"
          disabled={offer === "saving" || phase === "reviewing"} onClick={stay}>
          {offer === "saving" ? "Checking…" : phase === "gone" ? "Stay on the list" : "No, stay on the list"}
        </button>
      )}
    </div>
  );

  if (answer && (offer === "waiting" || offer === "uncertain")) {
    return (
      <section className="space-y-2 rounded-2xl border border-app-border bg-app-surface p-4">
        <h2 className="text-lg font-bold">Waitlist</h2>
        {answer}
        <p className="text-sm text-app-text-secondary">No appointment was made here. Check other days below.</p>
      </section>
    );
  }
  if (!valid || phase === "gone") {
    return (
      <section className="space-y-3 rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text">
        <p role="status">This opening is no longer available as shown. Nothing was booked or charged. Check other times below.</p>
        {answer}
      </section>
    );
  }
  if (phase === "error") {
    return (
      <div className="rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text">
        <p role="status">We couldn’t check this opening. Nothing was booked.</p>
        <button type="button" className="min-h-11 font-semibold text-app-info" onClick={() => setPhase("checking")}>
          Check again
        </button>
      </div>
    );
  }
  if (phase === "checking") return <p role="status" className="text-sm text-app-text-secondary">Checking the opening…</p>;
  const clock = new Intl.DateTimeFormat(undefined, {
    timeZone: tz, weekday: "short", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  return (
    <section className="space-y-2 rounded-2xl border border-app-border bg-app-surface p-4 text-sm text-app-text">
      <h2 className="text-lg font-bold">A time opened</h2>
      <p className="font-semibold">{clock.formatRange(new Date(at), new Date(end))}</p>
      <p className="break-words">{eventType.name} · {durationLabel(minutes)}{provider && ` · with ${provider}`}</p>
      <p className="flex justify-between gap-2">Full price <strong>{eventType.price_text ?? formatCents(eventType.price_cents, eventType.currency)}</strong></p>
      <p className="rounded-xl bg-app-info-bg p-3">Someone else may book this time first. Nothing is held while you review it.</p>
      {eventType.refund_text && <p className="text-app-text-secondary">{eventType.refund_text}</p>}
      <button type="button" className="min-h-11 w-full rounded-xl bg-primary-600 px-4 font-semibold text-white disabled:opacity-60"
        disabled={phase === "reviewing" || offer === "saving"} onClick={() => setPhase("reviewing")}>
        {phase === "reviewing" ? "Checking the opening…" : "Review this opening"}
      </button>
      {answer}
    </section>
  );
}

export default function PublicSlotPicker({
  slug,
  eventTypeSlug,
  eventType,
  listed,
  hostName,
  pillar,
  placeTimezone,
  requestedHost = null,
  preferredDay = null,
  initialFinish = null,
}: PublicSlotPickerProps) {
  const router = useRouter();
  const query = useSearchParams();
  const openingLink = query?.has("opening") || query?.has("minutes");
  const isolated = query?.getAll("opening").length === 1 && query.getAll("minutes").length === 1
    && (!query.has("host") || (query.getAll("host").length === 1 && !!query.get("host")))
    && !["slot", "coupon", "offer", "source", "start", "end", "duration"].some((key) => query.has(key));
  const start = isolated ? query.get("opening") ?? "" : "";
  const minutesText = isolated ? query.get("minutes") ?? "" : "";
  const minutes = /^\d{1,4}$/.test(minutesText) ? Number(minutesText) : 0;
  // The regular calendar, its alternatives and the notice must all offer the same length.
  const linkedMinutes = offeredTime(eventType, start, minutes) ? minutes : null;
  const calendarMinutes = linkedMinutes ?? eventType.default_duration;
  const tk = pillarTokens(pillar);
  // What happens at a place goes by the clock there: somebody booking from far away arrives by that one. A call goes by
  // the visitor's own. Either can be changed in the picker.
  // A day passed from the provider's calendar uses that zone even for a visit at the customer's home.
  const placeTz = (preferredDay || eventType.location_mode === "in_person") && placeTimezone ? placeTimezone : null;
  const [tz, setTz] = useState(() => {
    // Back removes the suggested instant but keeps the clock the visitor chose.
    const chosen = !preferredDay && safeZone(query.get("slot_tz"));
    return initialFinish?.zone || chosen || placeTz || detectTimezone();
  });
  const [missedSlot, setMissedSlot] = useState(false);
  // Known in the browser only: the server that draws the page first has a clock of its own.
  const [elsewhere, setElsewhere] = useState(false);
  useEffect(() => { setElsewhere(placeTz !== null && tz === placeTz && !sameClock(placeTz, detectTimezone())); }, [placeTz, tz]);
  const [picked, setPicked] = useState<string | null>(null);
  const [finishBy, setFinishBy] = useState<string | null>(initialFinish?.time ?? null);
  const recipientLink = listed && !!linkedMinutes && !!requestedHost && query.get("host")?.toLowerCase() === requestedHost;
  const [waitlistOpen, setWaitlistOpen] = useState(false);
  const [accountOnly, setAccountOnly] = useState(false);
  const [waitlistDay, setWaitlistDay] = useState("");
  const [session, setSession] = useState(authSessionMarker);
  const [viewer, setViewer] = useState<{ id: string; email?: string; name?: string } | null>(
    null,
  );
  const LocationIcon = eventType.where_text ? MapPin : locationIcon(eventType.location_mode);
  const dur = durationLabel(calendarMinutes);
  const price = priceLine(eventType);

  // Never carry a prefilled address or consent into another account.
  useEffect(() => {
    const checkSession = () => {
      const current = authSessionMarker();
      if (current === session) return;
      setWaitlistOpen(false);
      setViewer(null);
      setSession(current);
    };
    const unsubscribe = onTokenChange(checkSession);
    window.addEventListener("storage", checkSession);
    window.addEventListener("focus", checkSession);
    return () => {
      unsubscribe();
      window.removeEventListener("storage", checkSession);
      window.removeEventListener("focus", checkSession);
    };
  }, [session]);

  useEffect(() => {
    if ((!recipientLink && !(waitlistOpen && accountOnly)) || viewer || authSessionMarker() !== session || !hasActiveSession()) return;
    let alive = true;
    fetchMe()
      .then((me) => {
        if (!alive || authSessionMarker() !== session) return;
        setViewer({
          id: me.id,
          email: me.email || undefined,
          name: me.name?.trim() || undefined,
        });
      })
      .catch(() => {
        // The customer can still enter their account email. The server checks it.
      });
    return () => {
      alive = false;
    };
  }, [waitlistOpen, accountOnly, viewer, session, recipientLink]);

  // Opened from a mail coupon's "Order" (Wave E); read after mount, the server renders this page without it.
  const [hasCoupon, setHasCoupon] = useState(false);
  useEffect(() => {
    const here = new URLSearchParams(window.location.search);
    setHasCoupon(Boolean(here.get("coupon") && here.get("offer")));
  }, []);

  // Who does it, where the customer may choose: the times are then the ones that person is free.
  const [hosts, setHosts] = useState<PublicBookingHost[] | null>(null);
  const [hostId, setHostId] = useState(requestedHost);
  const hostMissing = hostId && hosts && !hosts.some((host) => host.id === hostId);
  const provider = hosts?.find((person) => person.id === hostId);
  const canRequestProvider = !!provider?.name.trim() && !!eventType.terms_revision
    && eventType.waitlist_with_provider === true && !hasCoupon;
  const latestRead = useRef(0);
  const opened = useRef(false);
  const fetchSlots = useCallback(async (range: { from: string; to: string; tz: string }) => {
    const read = ++latestRead.current;
    const asked = opened.current ? undefined : "page";
    opened.current = true;
    const res = await publicBooking.getPublicSlots(slug, eventTypeSlug, {
      ...range, ...(asked ? { asked } : {}), ...(linkedMinutes ? { duration_min: linkedMinutes } : {}),
    });
    const slots = checkedSlots(res, eventType, range.tz, hostId, calendarMinutes);
    if (read === latestRead.current) setHosts(res.hosts ?? []);
    return slots;
  }, [slug, eventTypeSlug, eventType, hostId, linkedMinutes, calendarMinutes]);

  // What the person last chose themself, and whether this page is still on screen: the answer to a link's time
  // (below) comes late, and must not move someone who has left or has chosen another time meanwhile.
  const choice = useRef({ hostId: requestedHost, tz, finishBy, changed: false, picked: false });
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const joinWaitlist = async ({
    client_request_id,
    email,
    name,
    desired_from,
    desired_to,
  }: {
    client_request_id: string;
    email: string;
    name: string;
    desired_from?: string;
    desired_to?: string;
  }) => {
    const current = choice.current;
    if (!onScreen.current || !listed || authSessionMarker() !== session || current.hostId !== hostId
      || current.tz !== tz || current.finishBy !== finishBy) {
      throw new Error("Waitlist context changed");
    }
    let result;
    if (hostId) {
      if (!canRequestProvider || !eventType.terms_revision || !accountOnly || !viewer?.id
        || !hasActiveSession() || !desired_from || !desired_to) throw new Error("Check the provider request");
      result = await publicBooking.joinProviderWaitlist(slug, eventTypeSlug, {
        client_request_id,
        expected_actor_id: viewer.id,
        expected_event_type_id: eventType.id,
        terms_revision: eventType.terms_revision,
        requested_host_id: hostId,
        duration_min: calendarMinutes,
        desired_from,
        desired_to,
      });
    } else {
      result = await publicBooking.joinWaitlistPublic(slug, eventTypeSlug, {
        client_request_id,
        expected_event_type_id: eventType.id,
        ...(eventType.terms_revision ? { terms_revision: eventType.terms_revision } : {}),
        email,
        ...(accountOnly ? { account_only: true } : {}),
        name: name || null,
        desired_from,
        desired_to,
      });
    }
    if (!result.waitlist?.id || result.waitlist.status !== "waiting" || authSessionMarker() !== session) {
      throw new Error("Waitlist not confirmed");
    }
    // The receipt records this request. Membership can change after the response.
    return {};
  };

  // A day tapped that has no time: the business learns which days people want, never who asked.
  const askDay = useCallback((day: string) => {
    const at = Date.parse(`${day}T12:00:00Z`);
    const range = { from: new Date(at - 36 * 3_600_000).toISOString(), to: new Date(at + 36 * 3_600_000).toISOString(), tz };
    publicBooking.getPublicSlots(slug, eventTypeSlug, {
      ...range, asked: day, ...(linkedMinutes ? { duration_min: linkedMinutes } : {}),
    }).catch(() => {
      /* Only a count. */
    });
  }, [slug, eventTypeSlug, tz, linkedMinutes]);

  const changeHost = (id: string | null) => {
    // Even choosing the current person by hand cancels an outstanding assistant suggestion.
    choice.current.changed = true;
    if (id === hostId) return;
    // Invalidate a pending review immediately. The new provider must be checked at this same instant and length.
    choice.current = { ...choice.current, hostId: id, changed: true, picked: false };
    setWaitlistOpen(false);
    setHostId(id);
    setPicked(null);
    const here = new URL(window.location.href);
    if (!linkedMinutes) {
      here.searchParams.delete("opening");
      here.searchParams.delete("minutes");
    }
    if (id) here.searchParams.set("host", id);
    else here.searchParams.delete("host");
    window.history.replaceState(window.history.state, "", here);
  };

  const handlePick = useCallback((slot: BookingSlot, reviewedMinutes?: number) => {
    // A manual choice wins over a late opening or assistant lookup.
    const current = choice.current;
    if (!onScreen.current || current.hostId !== hostId || current.tz !== tz || current.finishBy !== finishBy) return;
    if (reviewedMinutes !== undefined && (current.picked || reviewedMinutes !== linkedMinutes)) return;
    if (hostId && !slot.host_ids?.includes(hostId)) return;
    const start = Date.parse(slot.start);
    const end = Date.parse(slot.end);
    if (end - start !== calendarMinutes * 60_000 || end <= start || !fitsDeadline(start, end, tz, finishBy)) return;
    choice.current = { ...current, changed: true, picked: true };
    setMissedSlot(false);
    setPicked(slot.start);
    const params = new URLSearchParams({
      ...(finishBy === null ? {} : { finish_by: finishBy, finish_tz: tz }),
      start: slot.start,
      end: slot.end,
      tz,
      duration: String(calendarMinutes),
    });
    if (hostId) params.set("host", hostId);
    if (preferredDay && tz === placeTz) params.set("preferredDay", preferredDay);
    // Opened from a mail coupon (Wave E): the coupon goes on to the checkout.
    const here = new URLSearchParams(window.location.search);
    for (const key of ["coupon", "offer"]) {
      const value = here.get(key);
      if (value) params.set(key, value);
    }
    // Opened from a link Pantopus's MCP server gave an AI assistant: the booking says so, as an order does.
    if (here.get("source") === "mcp_agent") params.set("source", "mcp_agent");
    router.push(
      `${buildBookingEventPath(slug, eventTypeSlug)}/confirm?${params.toString()}`,
    );
  }, [calendarMinutes, linkedMinutes, eventTypeSlug, hostId, router, slug, tz, finishBy, preferredDay, placeTz]);

  // A link from the embedded calendar or MCP can suggest a time. Only a fresh exact
  // match opens the form. The customer still reviews and confirms the booking.
  const slotRead = useRef(false);
  useEffect(() => {
    if (slotRead.current) return;
    slotRead.current = true;
    const here = new URL(window.location.href);
    if (here.searchParams.has("opening") || here.searchParams.has("minutes")) return;
    const asked = here.searchParams.get("slot");
    if (!asked) return;
    // Taken out of the address, so coming back to this page shows the times instead of leaving again.
    const duration = here.searchParams.get("duration");
    here.searchParams.delete("slot");
    here.searchParams.delete("duration");
    try {
      window.history.replaceState(window.history.state, "", `${here.pathname}${here.search}${here.hash}`);
    } catch {
      /* The address keeps it. */
    }
    const at = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(asked) ? Date.parse(asked) : NaN;
    if (!Number.isFinite(at) || at <= Date.now()) return;
    // A day on each side of the time, not the time alone: what blocks it may lie outside it (a booking beside it
    // with a buffer, the day's limit of bookings), and the server reads only what is in the range asked for.
    publicBooking
      .getPublicSlots(slug, eventTypeSlug, {
        from: new Date(at - DAY_MS).toISOString(),
        to: new Date(at + DAY_MS + eventType.default_duration * 60_000).toISOString(),
        tz,
      })
      .then((res) => {
        // Gone from this page, or a time chosen by hand while this was read: the link's time is let go.
        if (!onScreen.current || choice.current.changed) return;
        const slot = checkedSlots(res, eventType, tz, hostId).find((candidate) => Date.parse(candidate.start) === at);
        if (slot && (duration === null || duration === String(eventType.default_duration))) handlePick(slot);
        else setMissedSlot(true);
      })
      .catch(() => {
        if (onScreen.current && !choice.current.changed) setMissedSlot(true);
      });
    // Read once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-3">
      {openingLink && !picked && (
        <LinkedOpening key={JSON.stringify([slug, eventType.id, eventType.terms_revision, start, minutes, hostId, tz, finishBy, session])}
          session={session} recipient={recipientLink && hostId === requestedHost ? viewer?.id ?? null : null}
          slug={slug} eventType={eventType} start={start} minutes={minutes} hostId={hostId} tz={tz} finishBy={finishBy} onReview={handlePick} />
      )}
      {hasCoupon ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" role="status" data-testid="booking-coupon-hint">
          Pick a time. Your coupon is taken off before you pay.
        </p>
      ) : null}
      {/* Event-type summary */}
      <div className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-3 py-3 shadow-sm">
        <span
          className={clsx(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
            tk.bgSoft,
            tk.text,
          )}
        >
          <LocationIcon className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-app-text">
            {eventType.name}
          </p>
          <p className="mt-0.5 text-xs text-app-text-secondary">
            {[openingLink && "Calendar", dur, `with ${hostName}`].filter(Boolean).join(" · ")}
          </p>
          {eventType.where_text && (
            <p className="mt-0.5 break-words text-xs text-app-text-secondary">{eventType.where_text}</p>
          )}
          {price && <p className="mt-0.5 text-xs font-medium text-app-text">{price}</p>}
        </div>
      </div>

      {missedSlot && (
        <p role="status" className="rounded-xl bg-app-surface-muted px-4 py-3 text-sm text-app-text">
          We couldn’t confirm that time. Choose from the latest openings below.
        </p>
      )}

      {hostMissing ? (
        <div className="space-y-2 rounded-xl border border-app-border bg-app-surface p-3">
          <p className="text-sm text-app-text" role="status">We couldn’t confirm times with the person you chose.</p>
          <button
            type="button"
            onClick={() => changeHost(null)}
            className={clsx("min-h-11 text-sm font-semibold hover:underline", tk.text)}
          >
            See times with anyone
          </button>
        </div>
      ) : (
        <HostChoice hosts={hosts ?? []} value={hostId} onChange={changeHost} pillar={pillar} />
      )}

      {elsewhere && (
        <p className="px-4 pt-3 text-xs text-app-text-secondary">
          These are the times where it takes place, not where you are now.
        </p>
      )}

      <SlotPicker
        initialDay={tz === placeTz ? preferredDay : null}
        finishBy={finishBy}
        onFinishByChange={(time) => {
          choice.current = { ...choice.current, finishBy: time, changed: true };
          setFinishBy(time);
        }}
        onNavigate={() => { choice.current.changed = true; }}
        fetchSlots={fetchSlots}
        pillar={pillar}
        tz={tz}
        onTzChange={(next) => {
          choice.current = { ...choice.current, tz: next, changed: true };
          setTz(next);
        }}
        onPick={handlePick}
        selected={picked}
        waitlistProvider={canRequestProvider ? provider?.name : undefined}
        onNotifyMe={!listed || (hostId && !canRequestProvider) ? undefined : (day) => {
          choice.current.changed = true;
          // Pin the choice when the form opens, even if sign-in expires before submit.
          setAccountOnly(hasActiveSession());
          setWaitlistDay(day ?? "");
          setWaitlistOpen(true);
        }}
        onAskDay={askDay}
      />

      <WaitlistJoinSheet
        key={JSON.stringify([session, accountOnly, slug, eventTypeSlug, eventType.id, hostId, provider?.name, calendarMinutes, eventType.terms_revision, tz, waitlistDay, finishBy, eventType.price_text, eventType.price_cents, eventType.currency])}
        open={listed && waitlistOpen && (!hostId || canRequestProvider)}
        provider={hostId && provider ? {
          name: provider.name,
          minutes: calendarMinutes,
          finishBy,
          signedIn: accountOnly,
          ready: !!viewer?.id,
        } : undefined}
        day={waitlistDay}
        timezone={tz}
        service={eventType}
        onClose={() => setWaitlistOpen(false)}
        hostName={hostName}
        eventTypeName={eventType.name}
        pillar={pillar}
        accountOnly={accountOnly}
        defaultEmail={accountOnly ? viewer?.email : undefined}
        defaultName={accountOnly ? viewer?.name : undefined}
        onJoin={joinWaitlist}
      />
    </div>
  );
}
