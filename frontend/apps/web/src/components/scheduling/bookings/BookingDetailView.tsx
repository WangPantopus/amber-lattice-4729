"use client";

// W8 · E2 — the scrollable booking-detail body: header + identity strip, a
// status-specific banner, requester / assigned / location / intake cards, and a
// lifecycle timeline. The sticky action dock + overflow + sheets live in the
// page; this is the read surface.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  ChevronDown,
  CircleSlash,
  HelpCircle,
  Mail,
  DoorOpen,
  MapPin,
  MessageCircle,
  Phone,
  Receipt,
  RotateCw,
  User,
  UserRound,
  UserX,
  Video,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import clsx from "clsx";
import { businessIam } from "@pantopus/api";
import type { BookingDetail, EventTypeLocationMode } from "@pantopus/types";
import {
  pillarTokens,
  type Pillar,
} from "@/components/scheduling/pillarTokens";
import {
  Avatar,
  Banner,
  IdentityStrip,
  InfoRow,
  SectionCard,
  Timeline,
  type TimelineStep,
} from "./primitives";
import {
  durationLabel,
  formatRange,
  formatWhen,
  inviteeDisplay,
} from "./format";
import { isPast } from "./bookingActions";
import BookingMoneyLine from "@/components/scheduling/BookingMoneyLine";
import SupportLinkedText from "@/components/scheduling/SupportLinkedText";
import { isUnsettled } from "./CancelRefundSheet";

const LOCATION: Record<
  EventTypeLocationMode,
  { icon: LucideIcon; label: string }
> = {
  video: { icon: Video, label: "Video call" },
  phone: { icon: Phone, label: "Phone call" },
  in_person: { icon: MapPin, label: "In person" },
  custom: { icon: MapPin, label: "Custom location" },
  ask: { icon: HelpCircle, label: "Location to be decided" },
};

/** The number a tap dials: the first one written, without an extension or other words after it. None, and it isn't a link. */
const dialable = (phone: string) => /\+?\(?\d[\d\s().-]*/.exec(phone)?.[0].replace(/[^\d+]/g, "") ?? null;

export default function BookingDetailView({
  detail,
  pillar,
  tz,
  ownerLabel,
  onRespond,
  savingResponse = false,
  responseError,
  onMessage,
  onRetryRefund,
  retryingRefund = false,
}: {
  detail: BookingDetail;
  pillar: Pillar;
  tz: string;
  ownerLabel: string;
  onRespond?: (status: "going" | "maybe" | "declined") => void;
  savingResponse?: boolean;
  responseError?: string | null;
  /** A business's chat with its customer; a guest is emailed instead. */
  onMessage?: (() => void) | null;
  /** Asks again for what a cancelled booking's customer paid to go back (the cancel, sent once more). */
  onRetryRefund?: (() => void) | null;
  retryingRefund?: boolean;
}) {
  if (detail.participant) {
    const { booking, eventType, participant } = detail;
    const labels = { going: "Going", maybe: "Maybe", declined: "Not going", pending: "Not answered" };
    return (
      <div className="space-y-3">
        <div>
          <h1 className="text-xl font-bold leading-tight text-app-text-strong">{eventType?.name || "Booking"}</h1>
          <p className="mt-1 text-sm font-medium text-app-text-secondary">{formatRange(booking.start_at, booking.end_at, tz)}</p>
        </div>
        <SectionCard overline="Your participation" icon={UserRound} accentClass="text-app-text-muted">
          <p className="font-semibold text-app-text">{participant.role === "assigned_host" ? "You're the assigned host" : "You're an attendee"}</p>
          <p className="mt-2 text-sm text-app-text-secondary">Only your participation details are shown.</p>
          {participant.is_required !== null && (
            <div className="mt-3 space-y-2">
              <p className="text-sm text-app-text">Your response: {labels[participant.rsvp_status ?? "pending"]}</p>
              {(booking.status === "pending" || booking.status === "confirmed") && onRespond && (
                <div className="flex flex-wrap gap-2">
                  {(["going", "maybe", "declined"] as const).map((value) => (
                    <button key={value} type="button" disabled={savingResponse} onClick={() => onRespond(value)} className="rounded-lg border border-app-border px-3 py-2 text-sm font-medium text-app-text hover:bg-app-hover disabled:opacity-50">{labels[value]}</button>
                  ))}
                </div>
              )}
              {savingResponse && <p role="status" className="text-sm text-app-text-secondary">Saving your response…</p>}
              {responseError && <p role="alert" className="text-sm text-app-error">{responseError}</p>}
            </div>
          )}
        </SectionCard>
      </div>
    );
  }
  const { booking, eventType } = detail;
  const tk = pillarTokens(pillar);
  const dial = booking.invitee_phone ? dialable(booking.invitee_phone) : null;
  const past = isPast(booking);
  const title = eventType?.name || booking.service_name?.trim() || "Booking";
  const contact = clsx(
    "flex h-9 w-9 items-center justify-center rounded-lg border border-app-border bg-app-surface transition hover:bg-app-hover",
    tk.text,
  );
  const mode = eventType?.location_mode;
  // A business's place is the server's words, or nothing.
  const loc = detail.where_text
    ? { icon: MapPin, label: detail.where_text }
    : mode && !(booking.owner_type === "business" && (mode === "in_person" || mode === "ask"))
      ? LOCATION[mode]
      : null;
  const intakeEntries = booking.intake_answers
    ? Object.entries(booking.intake_answers)
    : [];

  return (
    <div className="space-y-3">
      {/* Header */}
      <div>
        <h1 className="text-xl font-bold leading-tight text-app-text-strong">
          {title}
        </h1>
        {/* The name counts them from two on; whoever does it needs to know which. */}
        {(booking.add_ons?.length ?? 0) > 1 && (
          <p className="mt-1 break-words text-sm text-app-text" data-testid="booking-add-ons">With {booking.add_ons?.map((one) => one.name).join(", ")}</p>
        )}
        <p className="mt-1 text-sm font-medium text-app-text-secondary">
          {formatRange(booking.start_at, booking.end_at, tz)}
        </p>
        <div className="mt-2.5">
          <IdentityStrip pillar={pillar} label={ownerLabel} />
        </div>
      </div>

      {/* Status banner */}
      {booking.status === "cancelled" && (
        <Banner tone="neutral" icon={CircleSlash}>
          {booking.cancelled_by && booking.cancelled_by === booking.invitee_user_id
            ? `Cancelled by ${booking.invitee_name || "the customer"}`
            : "Cancelled"}
          {booking.cancel_reason ? ` · ${booking.cancel_reason}` : ""}
        </Banner>
      )}
      {/* What the customer paid hasn't gone back, or couldn't be checked: the server's sentence for the business, as the
          cancel sheet said it, with Try again while the refund is still being sent. */}
      {detail.cancellation_payment && isUnsettled(detail.cancellation_payment) && detail.cancellation_payment.business_message && (
        <Banner
          tone={detail.cancellation_payment.status === "needs_review" ? "error" : "warning"}
          icon={AlertCircle}
          action={onRetryRefund && detail.cancellation_payment.can_retry ? (
            <button
              type="button"
              onClick={onRetryRefund}
              disabled={retryingRefund}
              data-testid="booking-refund-retry"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-current px-2 py-1 text-xs font-bold disabled:opacity-60"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden />
              {retryingRefund ? "Trying" : "Try again"}
            </button>
          ) : null}
        >
          <span data-testid="booking-refund-text">
            <SupportLinkedText text={detail.cancellation_payment.business_message} url={detail.cancellation_payment.support_url} />
          </span>
        </Banner>
      )}
      {/* Dedicated Refund card for cancelled bookings (design Frame 4) */}
      {booking.status === "cancelled" && booking.refund_issued && !detail.money && (
        <SectionCard overline="Refund" icon={Receipt} accentClass="text-app-text-muted">
          <div className="flex items-center justify-between">
            <span className="text-sm text-app-text-secondary">
              Refunded to card
            </span>
            <span className="text-sm font-bold text-app-success tabular-nums">
              Refunded
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-app-text-muted">
            Full refund issued · within free-cancellation window
          </p>
        </SectionCard>
      )}

      {booking.status === "declined" && (
        <Banner tone="neutral" icon={CircleSlash}>
          Request declined
          {booking.cancel_reason ? ` · ${booking.cancel_reason}` : ""}
        </Banner>
      )}
      {booking.status === "no_show" && (
        <Banner tone="error" icon={UserX}>
          Marked no-show
          {booking.no_show_fee_applied ? " · no-show fee applied" : ""}
        </Banner>
      )}

      {detail.money && <BookingMoneyLine money={detail.money} />}

      {/* Requester */}
      <SectionCard overline="Requester" icon={User} accentClass={tk.text}>
        <div className="flex items-center gap-3">
          <Avatar pillar={pillar} name={booking.invitee_name} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold text-app-text">
              {inviteeDisplay(booking.invitee_name)}
            </div>
            {booking.invitee_email && (
              <div className="truncate text-xs text-app-text-muted">
                {booking.invitee_email}
              </div>
            )}
            {booking.invitee_phone && (dial ? (
              <a href={`tel:${dial}`} data-testid="booking-phone" className={clsx("block w-fit max-w-full truncate py-0.5 text-xs font-semibold hover:underline", tk.text)}>
                {booking.invitee_phone}
              </a>
            ) : (
              <div data-testid="booking-phone" className="truncate py-0.5 text-xs text-app-text-muted">{booking.invitee_phone}</div>
            ))}
          </div>
          {onMessage ? (
            <button type="button" onClick={onMessage} aria-label={`Message ${inviteeDisplay(booking.invitee_name)}`} className={contact}>
              <MessageCircle className="h-4 w-4" aria-hidden />
            </button>
          ) : booking.invitee_email && !(booking.owner_type === "business" && booking.invitee_user_id) && (
            <a href={`mailto:${booking.invitee_email}`} aria-label={`Email ${inviteeDisplay(booking.invitee_name)}`} className={contact}>
              <Mail className="h-4 w-4" aria-hidden />
            </a>
          )}
        </div>
      </SectionCard>

      {/* Assigned member (business/home, when assigned). The booking names them itself for someone who can change it
          (null: it's with nobody on the team); anyone else reads the team as before. */}
      {pillar !== "personal" && booking.host_user_id && (detail.assigned_member === undefined || detail.assigned_member) && (
        <SectionCard
          overline="Assigned member"
          icon={UserRound}
          accentClass={tk.text}
        >
          {detail.assigned_member ? (
            <InfoRow icon={UserRound} value={detail.assigned_member.name || "Team member"} label="Assigned" accentClass={tk.text} />
          ) : (
            <AssignedMember
              businessId={booking.owner_type === "business" ? booking.owner_id : null}
              userId={booking.host_user_id}
              accentClass={tk.text}
            />
          )}
        </SectionCard>
      )}

      {/* Location */}
      {loc && (
        <SectionCard overline="Location" icon={loc.icon} accentClass={tk.text}>
          <InfoRow
            icon={loc.icon}
            value={loc.label}
            label={
              durationLabel(booking.start_at, booking.end_at) ||
              "Details on confirm"
            }
            accentClass={tk.text}
          />
        </SectionCard>
      )}

      {/* The rooms and equipment it holds: its business's own, never the customer's. */}
      {detail.reserved_text && (
        <SectionCard overline="Reserved" icon={DoorOpen} accentClass={tk.text}>
          <InfoRow
            icon={DoorOpen}
            value={detail.reserved_text}
            label="Held for this visit"
            accentClass={tk.text}
          />
        </SectionCard>
      )}

      {/* Intake answers */}
      {intakeEntries.length > 0 && (
        <SectionCard>
          <IntakeAnswers entries={intakeEntries} />
        </SectionCard>
      )}

      {/* Lifecycle timeline */}
      <SectionCard overline="Status" icon={Activity} accentClass={tk.text}>
        <Timeline steps={buildTimeline(detail, tz, past)} />
      </SectionCard>
    </div>
  );
}

/** Who does it, from the business's own team list; someone whose role can't read that sees "Team member". */
function AssignedMember({
  businessId,
  userId,
  accentClass,
}: {
  businessId: string | null;
  userId: string;
  accentClass: string;
}) {
  const members = useQuery({
    queryKey: ["business-members", businessId],
    queryFn: async () => (await businessIam.getTeamMembers(businessId!)).members,
    enabled: businessId !== null,
    staleTime: 60_000,
    retry: false,
  }).data;
  const user = members?.find((m) => m.user?.id === userId)?.user;
  return (
    <InfoRow
      icon={UserRound}
      value={user?.name || user?.username || "Team member"}
      label="Assigned"
      accentClass={accentClass}
    />
  );
}

function IntakeAnswers({ entries }: { entries: Array<[string, unknown]> }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-app-surface-sunken">
          <Receipt className="h-4 w-4 text-app-text-secondary" aria-hidden />
        </span>
        <span className="flex-1 text-left">
          <span className="block text-sm font-semibold text-app-text">
            Their answers
          </span>
          <span className="block text-xs text-app-text-muted">
            {entries.length} {entries.length === 1 ? "answer" : "answers"}
          </span>
        </span>
        <ChevronDown
          className={clsx(
            "h-[18px] w-[18px] text-app-text-muted transition-transform",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>
      {open && (
        <dl className="mt-3 space-y-2.5 border-t border-app-border pt-3">
          {entries.map(([key, value]) => (
            <div key={key}>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-app-text-muted">
                {key}
              </dt>
              <dd className="mt-0.5 text-sm text-app-text">
                {formatAnswer(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function formatAnswer(value: unknown): string {
  if (value == null || value === "") return "—";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

function buildTimeline(
  detail: Exclude<BookingDetail, { participant: unknown }>,
  tz: string,
  past: boolean,
): TimelineStep[] {
  const { booking } = detail;
  const steps: TimelineStep[] = [
    {
      label: "Requested",
      time: formatWhen(booking.created_at, tz),
      done: true,
    },
  ];

  if (booking.status === "pending") {
    // One that needs no yes is waiting for its customer to pay.
    const unpaid = detail.actions?.cancel || booking.policy_snapshot?.requires_approval === false;
    steps.push({ label: unpaid ? "Waiting to be paid for" : "Awaiting approval", done: false });
  } else if (booking.status === "declined") {
    steps.push({ label: "Declined", done: true, tone: "error" });
    return steps;
  } else if (booking.status === "cancelled") {
    steps.push({ label: "Confirmed", done: true });
    steps.push({ label: "Cancelled", done: true, tone: "error" });
    return steps;
  } else {
    steps.push({ label: "Confirmed", done: true });
  }

  const met = past && booking.status !== "pending";
  steps.push({
    label: met ? "Met" : "Meeting",
    time: formatWhen(booking.start_at, tz),
    done: met && booking.status !== "no_show",
  });

  if (booking.status === "no_show") {
    steps.push({ label: "No-show", done: true, tone: "error" });
  }

  return steps;
}
