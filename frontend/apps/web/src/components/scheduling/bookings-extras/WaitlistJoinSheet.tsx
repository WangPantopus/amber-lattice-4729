"use client";

// E13 — Waitlist Join (invitee). The bottom sheet a visitor opens from "Get
// notified when times open" on a public booking page. Self-contained +
// reusable: the public event-type page mounts it with a real `onJoin`
// (email for general requests, account-only for a chosen provider).
// The host waitlist page mounts it in `preview` mode so the host
// can see exactly what visitors get. The public join returns a receipt.
// A host can send an invitation later and the customer can leave elsewhere.

import { useRef, useState } from "react";
import Link from "next/link";
import { Check, UserPlus } from "lucide-react";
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

/** Only known refusals before a save allow another attempt. */
function retryMessage(status?: number, code?: string): string | null {
  // Only this explicit pre-insert refusal makes a 5xx safe to retry.
  if (status === 503 && code === "AUTH_UNAVAILABLE") {
    return "We couldn’t check your sign-in. Your request wasn’t saved. Please try again in a moment.";
  }
  if (status === 409 && code === "WAITLIST_ACCOUNT_CHANGED") {
    return "Your request wasn’t saved. Check your sign-in and use the email on your account.";
  }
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
  provider,
  day = "",
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  pillar = "personal",
  preview = false,
  defaultEmail,
  accountOnly = false,
  defaultName,
  onJoin,
}: {
  open: boolean;
  onClose: () => void;
  hostName?: string;
  eventTypeName?: string;
  service?: WaitlistService;
  provider?: { name: string; minutes: number; finishBy: string | null; signedIn: boolean; ready: boolean };
  day?: string;
  timezone?: string;
  pillar?: Pillar;
  preview?: boolean;
  /** A signed-in visitor's email, filled in when the field is still empty. */
  defaultEmail?: string;
  accountOnly?: boolean;
  /** A signed-in visitor's name, filled in when the field is still empty. */
  defaultName?: string;
  onJoin?: (data: {
    client_request_id: string;
    email: string;
    name: string;
    desired_from?: string;
    desired_to?: string;
  }) => Promise<WaitlistJoinResult>;
}) {
  const tk = pillarTokens(pillar);
  const [draftEmail, setEmail] = useState<string>();
  const [draftName, setName] = useState<string>();
  const email = draftEmail ?? defaultEmail ?? "";
  const name = draftName ?? defaultName ?? "";
  const [date, setDate] = useState(day);
  const [from, setFrom] = useState("");
  const [by, setBy] = useState(provider?.finishBy ?? "");
  const [anyTime, setAnyTime] = useState(false);
  const [consent, setConsent] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // They already have every booking this service allows: nothing to wait for, and nothing was saved.
  const [hasAll, setHasAll] = useState(false);
  const [receipt, setReceipt] = useState<{ service: string; windowLabel: string } | null>(null);
  // State updates land after the click that set them, so a second click in the
  // same moment would still see `submitting === false`. The ref blocks it.
  const inFlight = useRef(false);
  // This sheet is keyed by account, service and time zone. Keep the attempt in memory only.
  const attempt = useRef<{ draft: string; id: string } | null>(null);

  if (!open) return null;

  const host = hostName || "the host";
  // Pay-at-visit services show their price in price_text and charge zero today.
  const price = service?.price_text || (service && service.price_cents > 0 && service.currency
    ? formatCents(service.price_cents, service.currency) : null);
  const disabled = preview || submitting || uncertain || (!!provider && !provider.ready);
  const canSubmit = !disabled && consent && (anyTime || (date && by)) && (!!provider || EMAIL_SHAPE.test(email.trim())) && !!onJoin;

  const submit = async () => {
    if (!onJoin || !canSubmit || !service || inFlight.current) return;
    const range = anyTime ? null : requestWindow(date, from, by, timezone,
      provider ? { ...service, durations: [provider.minutes] } : service);
    if (!anyTime && !range) {
      setError("Choose a future window long enough for the visit. Avoid times the clock skips or repeats.");
      return;
    }
    const input = { email: provider ? "" : email.trim(), name: provider ? "" : name.trim(), ...range };
    const draft = JSON.stringify(input);
    if (attempt.current?.draft !== draft) {
      if (!globalThis.crypto?.randomUUID) {
        setError("Your browser couldn’t start a waitlist request. Please open this page in a secure browser.");
        return;
      }
      attempt.current = { draft, id: crypto.randomUUID() };
    }
    inFlight.current = true;
    // Keep the submitted fields for a manual retry, even if the account loads late.
    setEmail(email);
    setName(name);
    setSubmitting(true);
    setError(null);
    try {
      await onJoin({ ...input, client_request_id: attempt.current.id });
      const windowLabel = range
        ? [
            fmtDate(range.desired_to, timezone),
            from && `from ${fmtTime(range.desired_from, timezone)}`,
            `done by ${fmtTime(range.desired_to, timezone)}`,
            tzChipLabel(timezone, range.desired_to),
          ].filter(Boolean).join(" · ")
        : "Any date and time";
      setReceipt({ service: `${eventTypeName || "Service"} · ${host}${provider ? ` · Only ${provider.name} · ${provider.minutes} min · ${price}` : ""}`, windowLabel });
    } catch (err) {
      const { statusCode, data } = (err ?? {}) as { statusCode?: number; data?: { error?: string } };
      if (statusCode === 422 && data?.error === "PER_BOOKER_CAP_REACHED") {
        setHasAll(true);
        return;
      }
      const message = provider && data?.error === "HOST_NOT_OFFERED"
        ? "This person is no longer available for this service. Go back and check other times."
        : provider && (data?.error === "WAITLIST_ACCOUNT_CHANGED" || statusCode === 401)
          ? "Check your sign-in and reopen the booking page."
          : provider && statusCode === 400 ? "Check the service and time window."
            : retryMessage(statusCode, data?.error);
      // Older servers ignore the request ID. Never resend after an uncertain reply.
      setUncertain(!message);
      if (statusCode === 409 && data?.error === "WAITLIST_SERVICE_CHANGED") {
        setError("The service changed. Refresh the page and check the service before joining.");
      } else if (statusCode === 409 && data?.error === "WAITLIST_REQUEST_CHANGED") {
        setError("This waitlist request has changed or ended. Please don’t send it again.");
      } else {
        setError(message ?? "We couldn’t confirm your request. You may already be on the list. Please don’t send it again.");
      }
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  // A reopened receipt cannot tell us whether the request is still active.
  if (receipt) {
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
            className="flex items-center justify-center rounded-full bg-app-success-bg ring-1 ring-app-success/30 text-app-success"
            style={{ width: 74, height: 74 }}
          >
            <Check className="h-9 w-9" strokeWidth={2.6} aria-hidden />
          </span>
          <div role="status">
            <p className="text-lg font-bold text-app-text">Waitlist request received</p>
            <p className="mx-auto mt-2 max-w-xs break-words text-sm leading-relaxed text-app-text-secondary">
              <span className="block">{receipt.service}</span>
              <span className="mb-1 block">{receipt.windowLabel}</span>
              You asked for a notice if a time opens. This request didn’t book or hold a time.
              {provider && <span className="mt-2 block">Keep other plans open. You can leave the list in My bookings.</span>}
            </p>
          </div>
        </div>
      </BottomSheet>
    );
  }

  if (hasAll) {
    return (
      <BottomSheet
        open={open}
        title="Waitlist"
        onClose={onClose}
        footer={
          <Link
            href="/app/scheduling/my-bookings"
            className={`flex w-full items-center justify-center rounded-lg px-4 py-3 text-sm font-semibold transition ${tk.bg} ${tk.textOn}`}
          >
            See my bookings
          </Link>
        }
      >
        <div role="status" className="px-2 py-4 text-center">
          <p className="text-lg font-bold text-app-text">You already have this booked</p>
          <p className="mx-auto mt-2 max-w-xs break-words text-sm leading-relaxed text-app-text-secondary">
            You have as many bookings of {eventTypeName || "this service"} as {host} allows at a time, so you aren’t on the
            waitlist. To get another time, move or cancel a booking you have.
          </p>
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
          {provider ? (
            <span className="block font-semibold text-app-text">Only {provider.name} · {provider.minutes} min</span>
          ) : <span className="block">Check the latest price before booking.</span>}
        </p>

        {provider && (
          <>
            <button type="button" onClick={onClose} disabled={submitting} className={`min-h-11 text-sm font-semibold ${tk.text}`}>
              Back to provider choices
            </button>
            {!provider.ready && (
              <p role="status" className="mb-2 text-sm text-app-text-secondary">
                {provider.signedIn ? "We need to confirm your account. If this takes too long, reopen the booking page."
                  : "Sign in, then reopen this page to join this person’s waitlist."}
              </p>
            )}
          </>
        )}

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
          {!provider && (
            <>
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
              {accountOnly && (
                <p className="text-xs text-app-text-secondary">
                  {pillar === "business"
                    ? "Use your account email so you can manage this request in My bookings."
                    : "Use the email on your account."}
                </p>
              )}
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
            </>
          )}
        </fieldset>

        <div className="mt-4 rounded-xl border border-app-border bg-app-surface p-3 text-sm">
          <p className="font-semibold text-app-text">If a time opens</p>
          <p className="mt-1 text-app-text-secondary">
            {provider ? `Only ${provider.name}, at the full price of ${price}.` : "Any available provider."} Others may hear too. Joining is free. Nothing is booked or held.
            {provider && " Your request ends at the finish time you choose. Leave any time in My bookings."}
          </p>
          <label className="mt-1 flex min-h-11 items-center gap-3 font-semibold text-app-text">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={consent} disabled={disabled}
              onChange={(e) => setConsent(e.target.checked)} />
            {provider ? "Notify me in Pantopus if a time fits." : "Notify me in Pantopus or by email if a time fits."}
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
