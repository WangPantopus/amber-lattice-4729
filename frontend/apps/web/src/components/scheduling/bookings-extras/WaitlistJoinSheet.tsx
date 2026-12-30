"use client";

// E13 — Waitlist Join (invitee). The bottom sheet a visitor opens from "Get
// notified when times open" on a public booking page. Self-contained +
// reusable: the public event-type page mounts it with a real `onJoin`
// (POST /api/public/book/:slug/:eventTypeSlug/waitlist, email required, name
// optional); the host waitlist page mounts it in `preview` mode so the host
// can see exactly what visitors get. The host promotes people by hand, and a
// promotion emails the visitor, or notifies them in the app when they joined
// signed in with their account's email. Shows join → joined states.

import { useEffect, useRef, useState } from "react";
import { Check, Clock, UserPlus } from "lucide-react";
import type { PublicEventType } from "@pantopus/types";
import { dateFromToday, wallTime } from "@/components/quotes/zonedTime";
import { formatCents, tzChipLabel } from "@/components/scheduling/public/confirm/confirmUtils";
import BottomSheet from "@/components/ui/BottomSheet";
import type { Pillar } from "@/components/scheduling/pillarTokens";
import { pillarTokens } from "@/components/scheduling/pillarTokens";
import { Field, InlineError, TextInput } from "./ui";
import { zoneLabel } from "@/components/scheduling/TimezoneSelector";
import { fmtDate, fmtTime } from "./format";

export interface WaitlistJoinResult {
  position?: number | null;
  alreadyJoined?: boolean;
  /** ISO date string when the invitee joined (if already on waitlist). */
  joinedAt?: string | null;
  /** How a promotion reaches them: in the app when the join was linked to
   *  their signed-in account, otherwise by email. */
  notifyVia?: "email" | "app";
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Plain copy for the statuses the join endpoint returns. */
function joinErrorMessage(err: unknown): string | null {
  const status = (err as { statusCode?: number } | null)?.statusCode;
  if (status === 400) return "Check your email address and try again.";
  if (status === 404) return "This booking page isn’t available anymore.";
  if (status === 429) return "Too many tries. Wait a few minutes, then try again.";
  if (status === 422) return "Check the date and times. This service may no longer be taking requests.";
  if (status === 403) return "This service isn’t taking waitlist requests right now.";
  return null;
}

type WaitlistService = Pick<PublicEventType, "price_text" | "price_cents" | "currency" | "durations" | "default_duration">;

// A wall time can describe zero or two instants on a clock-change day. Try the
// offsets on both sides of that day and require exactly one round trip.
function uniqueTime(day: string, time: string, zone: string): number | null {
  const local = Date.parse(`${day}T${time}:00Z`);
  if (!Number.isFinite(local)) return null;
  const matches = new Set<number>();
  for (const offset of [-1, 0, 1]) {
    const sample = local + offset * 86_400_000;
    const shown = wallTime(new Date(sample), zone);
    const at = local + sample - Date.parse(`${shown.date}T${shown.time}:00Z`);
    const check = wallTime(new Date(at), zone);
    if (check.date === day && check.time === time) matches.add(at);
  }
  return matches.size === 1 ? [...matches][0] : null;
}

function requestWindow(day: string, from: string, by: string, zone: string, service: WaitlistService) {
  try {
    // Display helpers fall back to the device zone. Never use that fallback for a request.
    if (!zone) return null;
    Intl.DateTimeFormat("en-US", { timeZone: zone });
    const start = uniqueTime(day, from || "00:00", zone);
    const end = uniqueTime(day, by, zone);
    if (start == null || end == null) return null;
    const lengths = service.durations ?? [service.default_duration];
    const room = end - Math.max(Date.now(), start);
    if (!lengths.some((n) => Number.isInteger(n) && n > 0 && n * 60_000 <= room)) return null;
    return { desired_from: new Date(start).toISOString(), desired_to: new Date(end).toISOString() };
  } catch {
    return null;
  }
}

export default function WaitlistJoinSheet({
  open,
  onClose,
  hostName,
  eventTypeName,
  service,
  day = "",
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  pillar = "personal",
  preview = false,
  defaultEmail,
  defaultName,
  onJoin,
}: {
  open: boolean;
  onClose: () => void;
  hostName?: string;
  eventTypeName?: string;
  service?: WaitlistService;
  day?: string;
  timezone?: string;
  pillar?: Pillar;
  preview?: boolean;
  /** A signed-in visitor's email, filled in when the field is still empty. */
  defaultEmail?: string;
  /** A signed-in visitor's name, filled in when the field is still empty. */
  defaultName?: string;
  onJoin?: (data: {
    email: string;
    name: string;
    desired_from?: string;
    desired_to?: string;
  }) => Promise<WaitlistJoinResult>;
}) {
  const tk = pillarTokens(pillar);
  const [email, setEmail] = useState(defaultEmail ?? "");
  const [name, setName] = useState(defaultName ?? "");
  const [date, setDate] = useState(day);
  const [from, setFrom] = useState("");
  const [by, setBy] = useState("");
  const [anyTime, setAnyTime] = useState(false);
  const [consent, setConsent] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<(WaitlistJoinResult & { windowLabel: string }) | null>(null);
  // State updates land after the click that set them, so a second click in the
  // same moment would still see `submitting === false`. The ref blocks it.
  const inFlight = useRef(false);

  useEffect(() => {
    if (defaultEmail) setEmail((v) => v || defaultEmail);
  }, [defaultEmail]);
  useEffect(() => {
    if (defaultName) setName((v) => v || defaultName);
  }, [defaultName]);

  if (!open) return null;

  const host = hostName || "the host";
  const price = service?.price_text || (service && service.price_cents > 0 && service.currency
    ? formatCents(service.price_cents, service.currency) : null);
  const disabled = preview || submitting || uncertain;
  const canSubmit = !disabled && consent && (anyTime || (date && by)) && EMAIL_SHAPE.test(email.trim()) && !!onJoin;

  const submit = async () => {
    if (!onJoin || !canSubmit || !service || inFlight.current) return;
    const range = anyTime ? null : requestWindow(date, from, by, timezone, service);
    if (!anyTime && !range) {
      setError("Choose a future window long enough for the visit. Avoid times the clock skips or repeats.");
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const r = await onJoin({
        email: email.trim(),
        name: name.trim(),
        ...range,
      });
      const windowLabel = range
        ? [
            fmtDate(range.desired_to, timezone),
            from && `from ${fmtTime(range.desired_from, timezone)}`,
            `done by ${fmtTime(range.desired_to, timezone)}`,
            tzChipLabel(timezone, range.desired_to),
          ].filter(Boolean).join(" · ")
        : "Any date and time";
      setResult({ ...r, windowLabel });
    } catch (err) {
      const message = joinErrorMessage(err);
      setUncertain(!message);
      setError(message ?? "We couldn’t confirm your request. You may already be on the list. Please don’t send it again.");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  // Joined / already-on-waitlist confirmation
  if (result) {
    const already = result.alreadyJoined;
    const notifyLine =
      result.notifyVia === "app"
        ? `We’ll notify you in Pantopus if ${host} opens a spot.`
        : result.notifyVia === "email"
          ? `We’ll email you if ${host} opens a spot.`
          : `${host} can notify you if a time opens.`;
    const alreadySubtitle = result.joinedAt
      ? `You joined this waitlist on ${fmtDate(result.joinedAt)}. ${notifyLine}`
      : notifyLine;
    return (
      <BottomSheet
        open={open}
        title="Waitlist"
        onClose={onClose}
        footer={
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg border border-app-border bg-app-surface px-4 py-3 text-sm font-semibold text-app-text-strong transition hover:bg-app-hover"
          >
            Done
          </button>
        }
      >
        <div className="flex flex-col items-center gap-4 px-2 py-4 text-center">
          <span
            className={
              already
                ? `flex items-center justify-center rounded-full ${tk.bgSoft} ${tk.text}`
                : "flex items-center justify-center rounded-full bg-app-success-bg ring-1 ring-app-success/30 text-app-success"
            }
            style={{ width: 74, height: 74 }}
          >
            {already ? (
              <Clock className="h-8 w-8" strokeWidth={1.8} aria-hidden />
            ) : (
              <Check className="h-9 w-9" strokeWidth={2.6} aria-hidden />
            )}
          </span>
          <div role="status">
            <p className="text-lg font-bold text-app-text">
              {already ? "You’re already waiting" : "You’re on the waitlist"}
            </p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-app-text-secondary">
              <span className="mb-1 block">{result.windowLabel}</span>
              {already ? alreadySubtitle : notifyLine} You don’t have an appointment yet.
            </p>
          </div>
          {typeof result.position === "number" && result.position > 0 && (
            <span
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 ${tk.bgSoft}`}
            >
              <span className={`text-sm font-extrabold ${tk.text}`}>
                #{result.position}
              </span>
              <span className="text-xs font-semibold text-app-text-secondary">
                in line
              </span>
            </span>
          )}
        </div>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet
      open={open}
      title="Join the waitlist"
      tall
      onClose={() => {
        if (!submitting) onClose();
      }}
      footer={
        <button
          type="button"
          onClick={submit}
          disabled={!canSubmit || submitting}
          className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:bg-app-surface-sunken disabled:text-app-text-muted ${tk.bg} ${tk.textOn}`}
        >
          <UserPlus className="h-4 w-4" aria-hidden />
          {preview
            ? "Join waitlist (preview)"
            : submitting
              ? "Joining…"
              : "Join waitlist"}
        </button>
      }
    >
      <div className="break-words px-1">
        <h3 className="text-base font-bold text-app-text">
          {eventTypeName || "Service"}
        </h3>
        <p className="mt-1.5 text-sm leading-relaxed text-app-text-secondary">
          {host} · {price ? `Listed price ${price}` : "Price not listed"}
          <span className="block">Check the latest price before booking.</span>
        </p>

        {preview && (
          <p className="mt-3 rounded-lg bg-app-surface-sunken px-3 py-2 text-xs font-medium text-app-text-muted">
            Preview only. You can’t join from here.
          </p>
        )}

        <fieldset
          className="mt-4 min-w-0 space-y-3"
          disabled={disabled}
          onChange={() => { setConsent(false); setError(null); }}
        >
          <legend className="font-semibold text-app-text">Which times would work?</legend>
          {!anyTime && (
            <>
              <p className="text-sm text-app-text-secondary">Times in {zoneLabel(timezone)}</p>
              <Field label="Date">
                <TextInput type="date" min={dateFromToday(0, timezone)} required value={date}
                  className="min-h-11 min-w-0 max-w-full" onChange={(e) => setDate(e.target.value)} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="From (optional)">
                  <TextInput type="time" value={from} className="min-h-11 min-w-0 max-w-full" onChange={(e) => setFrom(e.target.value)} />
                </Field>
                <Field label="Done by">
                  <TextInput type="time" required value={by} className="min-h-11 min-w-0 max-w-full" onChange={(e) => setBy(e.target.value)} />
                </Field>
              </div>
            </>
          )}
          <label className="flex min-h-11 items-center gap-3 text-sm text-app-text">
            <input type="checkbox" checked={anyTime} onChange={(e) => setAnyTime(e.target.checked)} className="h-5 w-5" />
            Any date and time
          </label>
          <Field label="Email">
            <TextInput
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              inputMode="email"
              required
              className="min-h-11"
              disabled={disabled}
            />
          </Field>
          <Field label="Your name">
            <TextInput
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Optional"
              autoComplete="name"
              className="min-h-11"
              disabled={disabled}
            />
          </Field>
        </fieldset>

        <div className="mt-4 rounded-xl border border-app-border bg-app-surface p-3 text-sm">
          <p className="font-semibold text-app-text">If a time opens</p>
          <p className="mt-1 text-app-text-secondary">
            Any available provider. Others may hear too. Joining is free. Nothing is booked or held.
          </p>
          <label className="mt-1 flex min-h-11 items-center gap-3 font-semibold text-app-text">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={consent} disabled={disabled}
              onChange={(e) => setConsent(e.target.checked)} />
            Notify me in Pantopus or by email if a time fits.
          </label>
        </div>

        {error && (
          <div role="alert" className="mt-4">
            <InlineError message={error} />
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
