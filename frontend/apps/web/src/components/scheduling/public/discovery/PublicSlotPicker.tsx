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
import { authSessionMarker, hasActiveSession, onTokenChange, publicBooking } from "@pantopus/api";
import { buildBookingEventPath } from "@pantopus/utils";
import {
  SlotPicker,
  detectTimezone,
  pillarTokens,
  type Pillar,
} from "@/components/scheduling";
import WaitlistJoinSheet from "@/components/scheduling/bookings-extras/WaitlistJoinSheet";
import { priceLine } from "@/components/scheduling/public/confirm/confirmUtils";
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
function checkedSlots(res: PublicSlotsResponse, service: PublicEventType, tz: string, hostId: string | null) {
  const current = res.eventType;
  if (res.status !== "active" || res.timezone !== tz || current?.id !== service.id
    || current.name !== service.name || current.default_duration !== service.default_duration
    || current.terms_revision !== service.terms_revision
    || current.currency !== service.currency || current.price_cents !== service.price_cents
    || current.price_text !== service.price_text || current.pay_text !== service.pay_text
    || current.pay_now_cents !== service.pay_now_cents) {
    throw new Error("This service changed. Reload the page to check the latest details.");
  }
  if (hostId && !res.hosts?.some((person) => person.id === hostId)) return [];
  return res.slots.filter((slot) => Date.parse(slot.end) - Date.parse(slot.start) === service.default_duration * 60_000
    && (!hostId || slot.host_ids?.includes(hostId)));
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
  const tk = pillarTokens(pillar);
  // What happens at a place goes by the clock there: somebody booking from far away arrives by that one. A call goes by
  // the visitor's own. Either can be changed in the picker.
  // A day passed from the provider's calendar uses that zone even for a visit at the customer's home.
  const placeTz = (preferredDay || eventType.location_mode === "in_person") && placeTimezone ? placeTimezone : null;
  const query = useSearchParams();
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
  const [waitlistOpen, setWaitlistOpen] = useState(false);
  const [accountOnly, setAccountOnly] = useState(false);
  const [waitlistDay, setWaitlistDay] = useState("");
  const [session, setSession] = useState(authSessionMarker);
  const [viewer, setViewer] = useState<{ email?: string; name?: string } | null>(
    null,
  );
  const LocationIcon = eventType.where_text ? MapPin : locationIcon(eventType.location_mode);
  const dur = durationLabel(eventType.default_duration);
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
    if (!waitlistOpen || !accountOnly || viewer || authSessionMarker() !== session || !hasActiveSession()) return;
    let alive = true;
    fetchMe()
      .then((me) => {
        if (!alive || authSessionMarker() !== session) return;
        setViewer({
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
  }, [waitlistOpen, accountOnly, viewer, session]);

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
  const latestRead = useRef(0);
  const opened = useRef(false);
  const fetchSlots = useCallback(async (range: { from: string; to: string; tz: string }) => {
    const read = ++latestRead.current;
    const asked = opened.current ? undefined : "page";
    opened.current = true;
    const res = await publicBooking.getPublicSlots(slug, eventTypeSlug, { ...range, ...(asked ? { asked } : {}) });
    const slots = checkedSlots(res, eventType, range.tz, hostId);
    if (read === latestRead.current) setHosts(res.hosts ?? []);
    return slots;
  }, [slug, eventTypeSlug, eventType, hostId]);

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
    if (!listed || hostId || authSessionMarker() !== session) throw new Error("Waitlist context changed");
    const result = await publicBooking.joinWaitlistPublic(slug, eventTypeSlug, {
      client_request_id,
      expected_event_type_id: eventType.id,
      ...(eventType.terms_revision ? { terms_revision: eventType.terms_revision } : {}),
      email,
      ...(accountOnly ? { account_only: true } : {}),
      name: name || null,
      desired_from,
      desired_to,
    });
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
    publicBooking.getPublicSlots(slug, eventTypeSlug, { ...range, asked: day }).catch(() => {
      /* Only a count. */
    });
  }, [slug, eventTypeSlug, tz]);

  // What the person last chose themself, and whether this page is still on screen: the answer to a link's time
  // (below) comes late, and must not move someone who has left or has chosen another time meanwhile.
  const choice = useRef({ hostId: requestedHost, tz, finishBy, changed: false });
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const changeHost = (id: string | null) => {
    // Ignore any pending link lookup once the customer has made a choice by hand.
    choice.current = { ...choice.current, hostId: id, changed: true };
    setHostId(id);
    setPicked(null);
    const here = new URL(window.location.href);
    if (id) here.searchParams.set("host", id);
    else here.searchParams.delete("host");
    window.history.replaceState(window.history.state, "", here);
  };

  const handlePick = (slot: BookingSlot) => {
    // Recheck at handoff too. A link can finish loading after the customer changed the clock or provider.
    const current = choice.current;
    if (!onScreen.current || current.hostId !== hostId || current.tz !== tz || current.finishBy !== finishBy) return;
    if (hostId && !slot.host_ids?.includes(hostId)) return;
    const start = Date.parse(slot.start);
    const end = Date.parse(slot.end);
    if (end - start !== eventType.default_duration * 60_000 || end <= start) return;
    if (finishBy !== null) {
      const cutoff = uniqueWallTime(wallTime(new Date(start), tz).date, finishBy, tz);
      if (cutoff === null || end > cutoff) return;
    }
    choice.current.changed = true;
    setMissedSlot(false);
    setPicked(slot.start);
    const params = new URLSearchParams({
      ...(finishBy === null ? {} : { finish_by: finishBy, finish_tz: tz }),
      start: slot.start,
      end: slot.end,
      tz,
      duration: String(eventType.default_duration),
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
  };

  // A link from the embedded calendar or MCP can suggest a time. Only a fresh exact
  // match opens the form. The customer still reviews and confirms the booking.
  const slotRead = useRef(false);
  useEffect(() => {
    if (slotRead.current) return;
    slotRead.current = true;
    const here = new URL(window.location.href);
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
    const DAY_MS = 24 * 60 * 60_000;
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
            {[dur, `with ${hostName}`].filter(Boolean).join(" · ")}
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

      {/* Waitlists cover listed services only and cannot promise a named person. */}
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
        onNotifyMe={!listed || hostId ? undefined : (day) => {
          choice.current.changed = true;
          // Pin the choice when the form opens, even if sign-in expires before submit.
          setAccountOnly(hasActiveSession());
          setWaitlistDay(day ?? "");
          setWaitlistOpen(true);
        }}
        onAskDay={askDay}
      />

      <WaitlistJoinSheet
        key={JSON.stringify([session, accountOnly, slug, eventTypeSlug, eventType.id, tz, waitlistDay, eventType.price_text, eventType.price_cents, eventType.currency])}
        open={listed && waitlistOpen && !hostId}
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
