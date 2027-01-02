// ============================================================
// CALENDARLY SCHEDULING TYPES
// Shared contract for the Calendarly scheduling feature (web + mobile).
// Generated from the backend route handlers + Joi schemas on
// `feature/calendarly` (migrations 159–165). See
// reference/calendarly-backend-api.md for the authoritative shapes.
//
// NOTE: `Assignment` is already exported by ./gig, so the scheduling
// assignment config is named `EventTypeAssignment` to avoid a duplicate
// barrel export.
// ============================================================

import type { BusinessHours } from './business';
import type { BusinessLocation } from './index';

// ─── Owner context ──────────────────────────────────────────
// On /api/scheduling/* the caller declares whose schedule they mean.
//   personal → omit owner fields (signed-in user)
//   business → owner_type:'business' + owner_id:<business_user_id>
//   home     → call the /api/homes/:homeId/scheduling/* alias
// The api layer + SchedulingOwner helper inject this into every call.

export type SchedulingOwnerType = "user" | "business" | "home";

export interface SchedulingOwnerRef {
  ownerType: SchedulingOwnerType;
  /** business_user_id when ownerType==='business' */
  ownerId?: string | null;
  /** home id when ownerType==='home' (routes to /api/homes/:homeId/scheduling) */
  homeId?: string | null;
}

// ─── Booking page ───────────────────────────────────────────

export type BookingPageVisibility = "listed" | "unlisted";

/** First-class public page/link states (rendered by the W0 state views). */
export type SchedulingPageState =
  | "active"
  | "paused"
  | "secret"
  | "expired"
  | "unavailable";

export type RefundPolicy = "full" | "partial" | "none" | "deposit_only";

/** Cancellation/refund policy object stored on the booking page (flexible). */
export interface CancellationPolicy {
  /** Minutes before start when free cancellation closes. */
  cutoff_min?: number | null;
  /** Minutes before start when rescheduling closes. */
  reschedule_cutoff_min?: number | null;
  refund_policy?: RefundPolicy;
  notes?: string | null;
  [key: string]: unknown;
}

/**
 * `cancellation_policy` as stored on the wire (jsonb since migration 166):
 * either the structured object above, or a plain string — the iOS presets
 * 'flexible' | 'moderate' | 'strict', or a free-text blurb. Consumers must
 * tolerate both shapes.
 */
export type CancellationPolicyValue = CancellationPolicy | string;

export interface BookingPage {
  id: string;
  owner_type: SchedulingOwnerType;
  owner_id: string;
  slug: string;
  is_live: boolean;
  is_paused: boolean;
  title: string | null;
  tagline: string | null;
  avatar_url: string | null;
  intro: string | null;
  confirmation_message: string | null;
  timezone: string | null;
  reminder_minutes: number[];
  cancellation_policy: CancellationPolicyValue | null;
  visibility: BookingPageVisibility;
  branding: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  created_by?: string | null;
}

/** Body for PUT /booking-page (all optional, partial update). */
export interface BookingPageInput {
  title?: string;
  tagline?: string | null;
  avatar_url?: string | null;
  intro?: string | null;
  confirmation_message?: string | null;
  timezone?: string;
  is_live?: boolean;
  is_paused?: boolean;
  reminder_minutes?: number[];
  cancellation_policy?: CancellationPolicyValue | null;
  visibility?: BookingPageVisibility;
  branding?: Record<string, unknown>;
}

/** GET /booking-page/check-slug response. */
export interface SlugCheckResult {
  available: boolean;
  suggestions: string[];
  error?: string;
  message?: string;
}

// ─── Event types ────────────────────────────────────────────

export type EventTypeLocationMode =
  | "video"
  | "phone"
  | "in_person"
  | "custom"
  | "ask";

export type AssignmentMode =
  | "one_on_one"
  | "collective"
  | "round_robin"
  | "group";

export type EventTypeVisibility = "public" | "secret";

export type IntakeQuestionFieldType =
  | "text"
  | "textarea"
  | "select"
  | "multiselect"
  | "checkbox"
  | "phone";

/** Location config slice of an event type. */
export interface EventTypeLocation {
  location_mode: EventTypeLocationMode;
  location_detail: string | null;
}

/** Pricing/refund config slice of an event type (paid surfaces gated by flag). */
export interface EventTypePricing {
  price_cents: number;
  currency: string;
  deposit_cents: number;
  deposit_refundable: boolean;
  no_show_fee_cents: number;
  refund_policy: RefundPolicy;
}

export interface EventType extends EventTypeLocation, EventTypePricing {
  id: string;
  page_id?: string | null;
  owner_type: SchedulingOwnerType;
  owner_id: string;
  name: string;
  slug: string;
  description: string | null;
  color: string | null;
  durations: number[];
  default_duration: number;
  assignment_mode: AssignmentMode;
  requires_approval: boolean;
  visibility: EventTypeVisibility;
  buffer_before_min: number;
  buffer_after_min: number;
  min_notice_min: number;
  max_horizon_days: number;
  slot_interval_min: number;
  daily_cap: number | null;
  per_booker_cap: number | null;
  seat_cap: number;
  cancellation_window_min: number | null;
  reschedule_cutoff_min: number | null;
  allow_invitee_cancel: boolean;
  allow_invitee_reschedule: boolean;
  schedule_id: string | null;
  is_active: boolean;
  sort_order?: number | null;
  /** Active assignee count, aggregated by GET /event-types for the list's
   *  "N hosts" pill (design event-types-frames.jsx EventRow). Absent on
   *  single-row responses. */
  assignee_count?: number;
  created_at: string;
  updated_at: string;
}

/** Intake question (a.k.a. EventTypeQuestion). */
export interface IntakeQuestion {
  id?: string;
  event_type_id?: string;
  label: string;
  field_type: IntakeQuestionFieldType;
  options: string[];
  required: boolean;
  sort_order: number;
}

export type AssigneeSubjectType = "user" | "business_team";

/** A single assignee row on an event type. */
export interface EventTypeAssignee {
  id?: string;
  event_type_id?: string;
  subject_id: string;
  subject_type: AssigneeSubjectType;
  weight: number;
  priority: number;
  is_active: boolean;
}

/** Round-robin / collective assignment config (named to avoid the gig `Assignment`). */
export interface EventTypeAssignment {
  assignment_mode: AssignmentMode;
  assignees: EventTypeAssignee[];
}

/** GET /event-types/:id response. */
export interface EventTypeDetail {
  eventType: EventType;
  assignees: EventTypeAssignee[];
  questions: IntakeQuestion[];
  /** A business's: what it needs of the rooms and equipment. Absent from older servers, and when it couldn't be read. */
  needs?: ServiceNeeds;
}

/** One of a business's rooms, chairs or pieces of equipment. Only its own team reads these. */
export interface BusinessResource {
  id: string;
  name: string;
  kind: string;
  kind_label: string | null;
  /** How many of it there are. */
  count: number;
  location_id: string;
  place: string | null;
  needed_by: { event_type_id: string; name: string }[];
  /** Visits to come that hold one. */
  coming_visits: number;
}

export interface BusinessResourceList {
  resources: BusinessResource[];
  kinds: { key: string; label: string }[];
  places: { id: string; name: string }[];
  can_change: boolean;
  max_count: number;
}

/** The walk-in line at one place, for the team members who manage bookings. The texts are shown as they come. */
export interface WalkInLine {
  place: { id: string; name: string };
  places: { id: string; name: string }[];
  day_text: string;
  now_text: string;
  open: boolean;
  waiting: number;
  /** "3 waiting, about 25 min" */
  headline: string;
  /** `minutes` is null when no time is left today. */
  wait: { minutes: number | null; set_by_shop: boolean; text: string };
  with: {
    booking_id: string;
    host: string | null;
    name: string;
    service: string | null;
    since_text: string;
    until_text: string;
  }[];
  people: WalkInPerson[];
  services: { id: string; name: string; minutes: number }[];
}

export interface WalkInPerson {
  id: string;
  /** Where they stand; sent back with "Skip". */
  line_at: string;
  number: number;
  name: string;
  service: string;
  event_type_id: string;
  joined_text: string;
  /** "here"; a word this app doesn't know shows nothing. */
  state: string;
}

export interface BusinessResourceInput {
  name?: string;
  kind?: string;
  location_id?: string;
  count?: number;
}

/** What one service needs, each thing with how many of it, and what it can need where it is done. */
export interface ServiceNeeds {
  needs: { id: string; count: number }[];
  resources: { id: string; name: string; kind: string; count: number; location_id: string; place: string | null }[];
  available: boolean;
  why_not: string | null;
  /** It is done at another place now, so customers see no times until this is chosen again. */
  moved: boolean;
}

/** A visit that stands in the way of a change: the business opens it from there. */
export interface VisitInTheWay {
  id: string;
  start_at: string;
  service: string | null;
  when: string;
}

/** Body for POST /event-types (create). PUT uses Partial<EventTypeInput>. */
export interface EventTypeInput {
  name: string;
  slug: string;
  description?: string;
  color?: string;
  durations?: number[];
  default_duration?: number;
  location_mode?: EventTypeLocationMode;
  location_detail?: string;
  assignment_mode?: AssignmentMode;
  requires_approval?: boolean;
  visibility?: EventTypeVisibility;
  buffer_before_min?: number;
  buffer_after_min?: number;
  min_notice_min?: number;
  max_horizon_days?: number;
  slot_interval_min?: number;
  daily_cap?: number | null;
  per_booker_cap?: number | null;
  seat_cap?: number;
  price_cents?: number;
  currency?: string;
  deposit_cents?: number;
  deposit_refundable?: boolean;
  cancellation_window_min?: number;
  reschedule_cutoff_min?: number;
  no_show_fee_cents?: number;
  refund_policy?: RefundPolicy;
  allow_invitee_cancel?: boolean;
  allow_invitee_reschedule?: boolean;
  schedule_id?: string | null;
  is_active?: boolean;
  /** Catalog position (reorder mode persists PUT /event-types/:id {sort_order}). */
  sort_order?: number;
}

// ─── Availability ───────────────────────────────────────────

export interface AvailabilitySchedule {
  id: string;
  user_id: string;
  name: string;
  timezone: string;
  is_default: boolean;
  /** Hours everybody is given at first; their person hasn't saved anything on them. */
  never_set?: boolean;
  /** They were made in New York time and moved to the zone of this person's home; true until they have seen it. */
  zone_moved?: boolean;
  created_at: string;
  updated_at: string;
}

/** Weekday slot rule. weekday: 0=Sunday … 6=Saturday; times 'HH:MM[:SS]'. */
export interface AvailabilityRule {
  id?: string;
  schedule_id?: string;
  weekday: number;
  start_time: string;
  end_time: string;
}
/** Alias used by the weekly-hours editor (W3). */
export type WeeklyHours = AvailabilityRule;

/** Date-level override. is_unavailable=true → blocked all day. */
export interface AvailabilityOverride {
  id?: string;
  schedule_id?: string;
  date: string;
  is_unavailable: boolean;
  start_time?: string | null;
  end_time?: string | null;
}
/** Alias used by the date-overrides editor (W3). */
export type DateOverride = AvailabilityOverride;

/** Time-block (vacation, lunch, etc.). */
export interface AvailabilityBlock {
  id: string;
  user_id: string;
  title: string | null;
  start_at: string;
  end_at: string;
  recurrence_rule: string | null;
  created_at: string;
}

/** GET /availability response bundle. */
export interface AvailabilityBundle {
  schedules: AvailabilitySchedule[];
  rules: AvailabilityRule[];
  overrides: AvailabilityOverride[];
}

/** Booking caps — these persist on the EVENT TYPE (B7 is a thin surface). */
export interface BookingLimits {
  daily_cap: number | null;
  per_booker_cap: number | null;
  seat_cap: number;
}

/** Notice / buffer / horizon rules — also persist on the EVENT TYPE. */
export interface NoticeRules {
  min_notice_min: number;
  max_horizon_days: number;
  buffer_before_min: number;
  buffer_after_min: number;
  slot_interval_min: number;
}

// ─── Notification preferences ───────────────────────────────
// Flexible object — round-trip unknown keys (object.unknown(true)).

export interface NotificationPreferences {
  reminder_minutes?: number[];
  [key: string]: unknown;
}

// ─── Bookings ───────────────────────────────────────────────

/**
 * Matches the Postgres Booking.status enum (migration 159). There is NO
 * 'rescheduled' status — a reschedule keeps the booking 'confirmed' and marks
 * it via `previous_start_at != null`.
 */
export type BookingStatus =
  | "pending"
  | "confirmed"
  | "declined"
  | "cancelled"
  | "completed"
  | "no_show";

/**
 * How a booking was created — matches the DB check constraint
 * Booking_created_via_chk (migration 160). Public-link bookings write
 * 'public_link', resource + in-app host bookings 'in_app', recurring series
 * 'manual', one-off links 'one_off'.
 */
export type BookingSource = "public_link" | "in_app" | "manual" | "one_off";

export type RsvpStatus = "going" | "maybe" | "declined" | "pending";

export interface Invitee {
  invitee_name: string | null;
  invitee_email: string | null;
  invitee_user_id: string | null;
  invitee_timezone: string | null;
  invitee_phone?: string | null;
}

/** A single answer to an intake question. */
export interface BookingAnswer {
  label?: string;
  field_type?: IntakeQuestionFieldType;
  value: string | string[] | boolean | null;
}

/** The last new time a business suggested for a visit, and what became of it. Until a yes, the old time stands. */
export interface AskedNewTime {
  state: "asked" | "not_told" | "agreed" | "moved" | "kept" | "taken" | "unanswered" | "canceled";
  from: string;
  to: string;
}

export interface Booking extends Invitee {
  /** On a business's list, for whoever runs its bookings. */
  asked?: AskedNewTime | null;
  /** Another time the business suggested, to take or not (contract 14, section 9). Every word is the server's. */
  new_time?: { title: string; line: string; facts: string[]; nothing_line: string | null; start_at: string;
    /** `booking_new_time_yes` ("Take Monday") and `booking_new_time_no` ("Keep Thursday"). */
    actions: { kind: string; label: string; style: string; booking_id: string; start_at: string }[] } | null;
  id: string;
  owner_type: SchedulingOwnerType;
  owner_id: string;
  event_type_id: string | null;
  host_user_id?: string | null;
  status: BookingStatus;
  start_at: string;
  end_at: string;
  intake_answers?: Record<string, unknown> | null;
  payment_id?: string | null;
  package_credit_id?: string | null;
  created_via?: BookingSource;
  previous_start_at?: string | null;
  cancel_reason?: string | null;
  /** Who cancelled it, when they were signed in. */
  cancelled_by?: string | null;
  refund_issued?: boolean | null;
  no_show_fee_applied?: boolean | null;
  policy_snapshot?: Record<string, unknown> | null;
  requires_approval?: boolean;
  /** GET /my-bookings only: the booking page's slug while it is live, for "Book again". */
  page_slug?: string | null;
  /** What was paid and what is left, in words for this viewer (Wave C); null when no money is involved. */
  money?: BookingMoney | null;
  /** A business's booking: where it is, for this viewer; the next two in GET /my-bookings only. */
  where_text?: string | null;
  /** On a business's booking, for its team: filled in again when it books the same person. */
  location_mode?: EventTypeLocationMode | null;
  location_detail?: string | null;
  service_name?: string | null;
  /** What was added to the service, as it was when it was booked. Absent when nothing was. */
  add_ons?: { name: string; minutes: number }[];
  with_name?: string | null;
  created_at: string;
  updated_at: string;
}

/** Something a customer can add to a business's service when they book it. `minutes_text` is null when it takes no longer. */
export interface ServiceAddOn {
  id: string;
  name: string;
  minutes: number;
  minutes_text: string | null;
  price_cents: number;
  price_text: string;
}

/** One line of a price with add-ons, drawn as it comes: the service, each add-on, the coupon. They add up to it. */
export interface BookingPriceLine {
  key: "service" | "add_on" | "coupon";
  label: string;
  cents: number;
  text: string;
}

/** A booking's money, from the server: clients draw the texts and never add amounts up. */
export interface BookingMoney {
  price_cents: number;
  price_text: string;
  paid_cents: number;
  paid_text: string;
  refunded_cents: number;
  refunded_text: string | null;
  balance_cents: number;
  balance_text: string;
  balance_state: "none" | "not_billed" | "billed" | "paid";
  /** The bill for what is left, once sent: opens the invoice screen. */
  balance_invoice_id: string | null;
  /** Where a customer with no account pays the payment link they were sent, instead of that. */
  pay_url?: string | null;
  /** "$60.00": the customer's own booking isn't paid for yet, and they can pay it now. */
  pay_now_text?: string | null;
  /** One line for this viewer: "$60.00 deposit paid · $160.00 to pay after". */
  text: string;
  /** What the price is made of, for a booking with add-ons only. */
  lines?: BookingPriceLine[];
}

/** What the signed-in team member may do to a booking now. A missing one means no. */
export interface BookingActions {
  approve?: boolean;
  decline?: boolean;
  cancel?: boolean;
  reschedule?: boolean;
  reassign?: boolean;
  no_show?: boolean;
  complete?: boolean;
  collect_balance?: boolean;
  /** Instead of collect_balance, when the customer has no account to bill. */
  pay_link?: boolean;
}

export type QuoteVisitCancelIntent = "unschedule" | "cancel_job";

/** One of the two things Cancel on a quote's visit can mean, in the server's words. */
export interface QuoteVisitCancelChoice {
  key: QuoteVisitCancelIntent;
  label: string;
  detail: string | null;
  available: boolean;
  why_not: string | null;
}

export interface BookingAttendee {
  id: string;
  booking_id: string;
  user_id: string | null;
  email: string | null;
  name: string | null;
  rsvp_status: RsvpStatus;
  updated_at?: string;
}

/** A business's teammate on a booking, by the name the business sees in its chats. */
export interface BookingTeamPerson {
  id: string;
  name: string | null;
  avatar_url: string | null;
}

/** GET /bookings/:id response. */
export interface OwnerBookingDetail {
  booking: Booking;
  attendees: BookingAttendee[];
  eventType: (Pick<EventType, "id" | "name" | "location_mode"> & Partial<Pick<EventType, "seat_cap">>) | null;
  /** A quote's visit: its job, and what Cancel on it can mean (empty while it can't be cancelled). Null otherwise. */
  quote_visit?: { quote_id: string; room_id: string | null; cancel_choices: QuoteVisitCancelChoice[] } | null;
  /** The next three are absent from older servers. */
  money?: BookingMoney | null;
  actions?: BookingActions;
  /** For the cancel confirmation: "Priya gets $60.00 back." */
  cancel_text?: string | null;
  /** A cancelled or declined business booking that took a payment: where that payment is now. */
  cancellation_payment?: BookingManageView["cancellation_payment"];
  where_text?: string | null;
  /** What was added to the service, as it was when it was booked. Absent when nothing was. */
  add_ons?: { name: string; minutes: number }[];
  /** What a payment link would ask for; null when `actions.pay_link` is false. */
  pay_link?: {
    booking_id?: string;
    amount_cents: number;
    label: string;
    /** A walk-in, whom no link can be sent to: the code is shown at the shop. */
    at_shop?: boolean;
  } | null;
  /** The rooms and equipment a business's booking holds, for its team ("Room 2"). Absent from older servers. */
  reserved_text?: string | null;
  /** For someone who can change bookings: who it is with now (null: nobody on the team). Absent for anyone else. */
  assigned_member?: BookingTeamPerson | null;
  /** For someone who can change bookings: who it can be given to, in order (the reassign picker). Absent for anyone else. */
  reassign_candidates?: BookingTeamPerson[];
  participant?: never;
}

/** Exact signed-in participant whitelist; no owner, invitee or payment fields. */
export interface ParticipantBookingDetail {
  booking: Pick<Booking, "id" | "status" | "start_at" | "end_at">;
  eventType: Pick<EventType, "name"> | null;
  participant: {
    role: "assigned_host" | "attendee";
    rsvp_status: RsvpStatus | null;
    is_required: boolean | null;
  };
}

export type BookingDetail = OwnerBookingDetail | ParticipantBookingDetail;

/**
 * GET /bookings/summary — drives the A5 summary card.
 * Exact payload of bookingMetricsService.getSummary.
 */
export interface BookingsSummary {
  /** Bookings created this calendar month (pending/confirmed/completed/no-show). */
  bookingsThisMonth: number;
  /** Same tally for the previous calendar month. */
  bookingsLastMonth: number;
  /** Month-over-month change, integer percent (100 when last month was 0 but this month isn't). */
  deltaPct: number;
  /** Confirmed bookings with a future start. */
  upcomingCount: number;
  /** No-shows with start_at in this calendar month. */
  noShowCount: number;
  /** Daily created-booking counts for the trailing 30 days, oldest first. */
  sparkline: Array<{ date: string; count: number }>;
  /** Created-booking counts per event type over the same window, descending. */
  byEventType: Array<{ event_type_id: string; count: number }>;
}

/** Body for POST /bookings (manual host create). */
export interface BookingCreateInput {
  event_type_id: string;
  start_at: string;
  duration_min?: number;
  invitee_name?: string;
  invitee_email?: string;
  invitee_phone?: string;
  invitee_timezone?: string;
  intake_answers?: Record<string, unknown>;
  /** The customer's, kept when a business's service is done there. */
  address?: string;
  /** Booking the same person in again: the earlier booking. While the email is unchanged, their account comes along. */
  from_booking_id?: string;
  /** What is added to the service, with the whole price that was on the page. `duration_min` stays the service's own. */
  add_on_ids?: string[];
  expected_total_cents?: number;
}

// ─── Slots & conflicts ──────────────────────────────────────

export interface BookingSlot {
  start: string;
  end: string;
  startLocal: string;
  /** Internal host eligibility (host-side reads only). */
  eligibleHosts?: string[];
  /** Who is free then, as ids of the answer's `hosts` (public reads of a service shared out among people). */
  host_ids?: string[];
}

/** Someone a customer can choose for a service. `id` is made for that service only; it is not a user id. */
export interface PublicBookingHost {
  id: string;
  name: string;
  avatar_url: string | null;
}

export type SlotConflictCode = "SLOT_TAKEN" | "SLOT_UNAVAILABLE" | "SLOT_FULL" | "HOST_UNAVAILABLE";

/** 409 conflict body — surfaced via SlotConflictAlternatives, never a dead end. */
export interface SlotConflict {
  error: SlotConflictCode;
  message?: string;
  alternatives: BookingSlot[];
}

// ─── One-off links ──────────────────────────────────────────

/** POST /booking-page/one-off-links response. */
export interface OneOffLink {
  token: string;
  path: string;
  expires_at: string;
  single_use: boolean;
}

export interface OneOffLinkInput {
  event_type_id: string;
  expires_in_min?: number;
  single_use?: boolean;
  offered_slots?: Array<{ start: string; end: string }>;
}

// ─── Public booking flow ────────────────────────────────────

/** publicEventTypeView returned by the public endpoints. */
export interface PublicEventType {
  allow_invitee_cancel?: boolean;
  allow_invitee_reschedule?: boolean;
  /** Public business service as shown for review. Absent on older servers. */
  terms_revision?: string;
  id: string;
  /** Whether someone without an account can pay for it. Absent from older servers. */
  guest_checkout?: { available: boolean };
  name: string;
  slug: string;
  description: string | null;
  color: string | null;
  durations: number[];
  default_duration: number;
  location_mode: EventTypeLocationMode;
  location_detail: string | null;
  price_cents: number;
  currency: string;
  deposit_cents: number;
  deposit_refundable: boolean;
  refund_policy: RefundPolicy;
  cancellation_window_min: number | null;
  reschedule_cutoff_min: number | null;
  requires_approval: boolean;
  /** What is paid to book, in the server's words; null when nothing is paid online, absent from older servers. */
  pay_now_cents?: number | null;
  pay_now_text?: string | null;
  balance_cents?: number | null;
  balance_text?: string | null;
  pay_text?: string | null;
  /** What it costs, whenever it is paid (`price_cents` is 0 for one paid after the visit). Absent from older servers. */
  price_text?: string | null;
  /** What cancelling gives back, in the server's words, for someone about to pay; null when nothing is paid now. */
  refund_text?: string | null;
  /** A business's: where it is done ("They come to you"), and whether booking it needs the customer's address. */
  where_text?: string | null;
  address_needed?: boolean;
  /** What can be added to it. Only in GET .../slots, and only when there is something. */
  add_ons?: ServiceAddOn[];
  /**
   * Asked for with add-ons (`add_ons` of GET .../slots): `durations` stay the service's own, and these say what it takes and
   * costs in all. The other prices and words on this service already include them.
   */
  total_duration_min?: number;
  total_cents?: number;
  price_lines?: BookingPriceLine[];
}

/** publicPageView returned by GET /public/book/:slug. */
export interface PublicPageView {
  slug: string;
  title: string | null;
  tagline: string | null;
  avatar_url: string | null;
  intro: string | null;
  timezone: string | null;
  branding: Record<string, unknown> | null;
  owner_type: SchedulingOwnerType;
  cancellation_policy: CancellationPolicyValue | null;
}

/** GET /public/book/:slug response. */
/** A session package as its buyer sees it, at today's price. */
export interface PublicPackage {
  id: string;
  name: string;
  sessions_count: number;
  price_cents: number;
  currency: string;
  /** The one service it is for; null is any of the page's. */
  event_type: { id: string; name: string; slug: string } | null;
}

export interface PublicBookingPage {
  page: PublicPageView;
  status: SchedulingPageState;
  eventTypes: PublicEventType[];
  /** A business's packages that can be bought now. Absent from older servers. */
  packages?: PublicPackage[];
  /** Present on 404/unavailable. */
  error?: string;
  message?: string;
}

/** GET /public/book/:slug/:eventTypeSlug/slots response. */
export interface PublicSlotsResponse {
  eventType: PublicEventType;
  timezone: string;
  status: SchedulingPageState;
  /** Empty unless two or more people share the service. Absent from older servers. */
  hosts?: PublicBookingHost[];
  slots: BookingSlot[];
  /** While it is paused: what else the business offers for this service. The same stands beside the 404 of one switched off. */
  other_ways?: OtherServiceWays;
}

/**
 * One thing a customer can do with a service, where its business chose more than booking: `book`, `request_time`, `walk_in`, `estimate`,
 * `call` or `provider_page`. Drawn in the order and the words they come in; a key the page doesn't know is left out.
 */
export interface ServiceWay {
  key: string;
  label: string;
  detail: string | null;
  needs_sign_in: boolean;
  /** `book`, `request_time`: the booking page. `provider_page`: the business's own website. */
  url?: string | null;
  phone?: string | null;
  /** `walk_in`: which of the page's own locations. */
  location_ids?: string[];
}

/** What a link that can't be booked now still offers. The places are only those of `walk_in`, in the business page's own shape. */
export interface OtherServiceWays {
  service: string;
  /** `id` and `item_id` are absent from a server that doesn't send them: an estimate then starts on the business's page. */
  business: { id?: string; name: string; username: string };
  item_id?: string;
  ways: ServiceWay[];
  locations: BusinessLocation[];
  hours: BusinessHours[];
  special_hours: { id?: string; location_id?: string; date: string; label?: string | null; open_time?: string | null; close_time?: string | null; is_closed?: boolean }[];
}

/** GET /public/book/o/:token response. */
export interface PublicOneOff {
  eventType: PublicEventType;
  single_use: boolean;
  hosts?: PublicBookingHost[];
  slots: BookingSlot[];
  status?: SchedulingPageState;
  error?: string;
  message?: string;
}

/** Body for POST /public/book/:slug/:eventTypeSlug (and the one-off variant). */
export interface PublicBookingInput {
  /** The account reviewing the booking, even for someone else. Explicit null means signed out. */
  expected_actor_id?: string | null;
  /** Echo the reviewed service on regular bookings and one-off invitations. A change returns 409 BOOKING_TERMS_CHANGED. */
  terms_revision?: string;
  start_at: string;
  duration_min?: number;
  name: string;
  email: string;
  phone?: string | null;
  timezone?: string | null;
  answers?: Record<string, unknown>;
  /** Where a business should come to, when its event type says `address_needed`. */
  address?: string;
  /**
   * A clipped mail coupon to take off a business's service (Wave E; `mailCoupons.clipOffer` answers its id, and
   * `mailCoupons.previewOffer` what it takes off). Only for a service paid for when it is booked and confirmed at once,
   * by a signed-in customer. The booking then costs its price less the coupon. Refusals (`error` is the code):
   * 404 COUPON_NOT_FOUND, 409 COUPON_NOT_APPLICABLE | COUPON_IN_USE | ALREADY_REDEEMED | COUPON_OTHER_BUSINESS |
   * COUPON_IN_STORE_ONLY, 410 COUPON_EXPIRED, 422 COUPON_MIN_PURCHASE | COUPON_COVERS_SALE.
   */
  offer_redemption_id?: string | null;
  /** Paying without an account (the event type says `guest_checkout.available`), with a `client_request_id`. */
  guest_email?: string;
  /** One UUID per checkout; the same one again answers the same booking. */
  client_request_id?: string;
  /** Signed in: use one session of a package; nothing is charged. Never with a coupon. */
  credit_id?: string | null;
  /** The `?source=` of the link the customer came by, when it was one from Pantopus's MCP server. */
  source?: 'mcp_agent';
  /** Who does it: an id from `hosts`. Left out: anyone. 409 HOST_UNAVAILABLE has `alternatives`. */
  requested_host_id?: string | null;
  /**
   * What is added to the service, with the two sums that were on the page: to pay now, and in all (less a coupon). `duration_min`
   * stays the service's own. 409 ADD_ONS_CHANGED | BOOKING_TERMS_CHANGED: nothing was booked.
   */
  add_on_ids?: string[];
  expected_now_cents?: number;
  expected_total_cents?: number;
}

/**
 * Trimmed booking returned by the PUBLIC endpoints — the backend hand-builds
 * these payloads and never exposes the full Booking row to invitees (no
 * owner/invitee-contact/payment fields).
 */
export type PublicBookingSummary = Pick<
  Booking,
  "id" | "status" | "start_at" | "end_at"
> & {
  /** POST /public/book/:slug/:eventTypeSlug only — true when status is 'pending'. */
  requires_approval?: boolean;
  /** Cancellation/refund terms frozen at booking time (null when none). */
  policy_snapshot?: Record<string, unknown> | null;
};

/**
 * Trimmed booking on GET /public/booking/:token (manage view) — everything in
 * PublicBookingSummary plus the fields the manage screens render. This is the
 * ONLY public payload carrying location + reschedule/cancel context.
 */
export type ManageBookingRow = PublicBookingSummary &
  Pick<
    Booking,
    "invitee_name" | "invitee_timezone" | "previous_start_at" | "cancel_reason"
  > & {
    /** The public service name of the person the guest picked, while still visible. */
    selected_host_name?: string | null;
    location_mode: EventTypeLocationMode | null;
    location_detail: string | null;
    /** Another time the business suggested; absent with the switch off, or for a booking that isn't a business's. */
    new_time?: Booking["new_time"];
  };

/** POST /public/book/... success body. Persist `manageToken`. */
export interface CreatePublicBookingResult {
  booking: PublicBookingSummary;
  eventType: PublicEventType;
  page?: { confirmation_message: string | null; timezone: string | null };
  manageToken: string;
  clientSecret: string | null;
  /** Only the first signed-in checkout response identifies the coupon hold for this payment. */
  coupon_reservation_version?: string;
  /** Someone paying without an account: confirms the payment and reopens the receipt. Never put it in an address. */
  guest_receipt_token?: string;
  /** Who was chosen. */
  host_name?: string | null;
  /** The package session this used; nothing was charged. */
  credit?: { id: string; remaining: number } | null;
}

/** Computed actions on GET /public/booking/:token. */
export interface BookingManageActions {
  can_cancel: boolean;
  can_reschedule: boolean;
  invitee_cancel_allowed: boolean;
  invitee_reschedule_allowed: boolean;
  reschedule_deadline?: string | null;
  free_cancel_until?: string | null;
  refund_estimate_cents?: number | null;
  /** A business's: what cancelling now gives back, in words, for the confirmation; absent when there is nothing to say. */
  cancel_text?: string | null;
}

export interface BookingPayment {
  amount_total: number;
  currency: string;
  payment_status: string;
  paid_at: string | null;
}

/** GET /public/booking/:token response (manage view). */
export interface BookingManageView {
  booking: ManageBookingRow;
  actions: BookingManageActions;
  payment: BookingPayment | null;
  money?: BookingMoney | null;
  /** A business's booking: where it is; the customer's own address only for them, signed in. */
  where_text?: string | null;
  /** What was added to the service, as it was when it was booked. Absent when nothing was. */
  add_ons?: { name: string; minutes: number }[];
  /** The business, for the customer who booked it, signed in, to write to. */
  business?: { id: string; name: string } | null;
  /** A quote's visit, for its customer signed in: its job, and Cancel job & get refund once the business dropped the visit. */
  quote_job?: {
    quote_id: string;
    room_id: string | null;
    visit_text: string | null;
    refund_deadline: string | null;
    cancel_job: boolean;
    cancel_job_text: string | null;
    cancel_text: string | null;
  } | null;
  cancellation_payment?: {
    status:
      | "pending"
      | "succeeded"
      | "not_required"
      | "unavailable"
      | "needs_review";
    operation?: "release" | "refund";
    amount_cents?: number;
    can_retry: boolean;
    message: string;
    /** The same, for the business that cancelled it (a business's booking): the one wording every app draws. */
    business_message?: string | null;
    /** Where "Contact Pantopus support" in these sentences goes (a mailto:); null when they don't say it. */
    support_url?: string | null;
  } | null;
  eventType: PublicEventType | null;
  page:
    | (PublicPageView & { cancellation_policy: CancellationPolicyValue | null })
    | null;
}

export interface PublicWaitlistInput {
  /** The public business terms shown before the customer asked for an opening. */
  terms_revision?: string;
  /** The service the customer saw when giving consent. Slugs can change. */
  expected_event_type_id?: string;
  /** Reuse for the same customer's unchanged waitlist request only. */
  client_request_id?: string;
  name?: string | null;
  email: string;
  /** Refuse a guest fallback if this request began in the customer's account. */
  account_only?: boolean;
  desired_from?: string | null;
  desired_to?: string | null;
}

// ─── Workflows & templates ──────────────────────────────────

export type WorkflowTrigger =
  | "booking_created"
  | "cancelled"
  | "rescheduled"
  | "before_start"
  | "after_end";

export type MessageChannel = "email" | "push" | "in_app" | "sms";
/** Workflow action shares the channel enum. */
export type WorkflowAction = MessageChannel;

export interface Workflow {
  id: string;
  owner_type: SchedulingOwnerType;
  owner_id: string;
  event_type_id: string | null;
  name: string;
  trigger: WorkflowTrigger;
  offset_minutes: number;
  action: WorkflowAction;
  message_template: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkflowInput {
  event_type_id?: string | null;
  name: string;
  trigger: WorkflowTrigger;
  offset_minutes?: number;
  action: WorkflowAction;
  message_template?: string;
  is_active?: boolean;
}

export interface MessageTemplate {
  id: string;
  owner_type: SchedulingOwnerType;
  owner_id: string;
  name: string;
  channel: MessageChannel;
  subject: string | null;
  body: string;
  is_active: boolean;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface MessageTemplateInput {
  name: string;
  channel?: MessageChannel;
  subject?: string;
  body: string;
  is_active?: boolean;
}

/** POST /message-templates/preview response. */
export interface MessageTemplatePreview {
  subject: string;
  body: string;
}

// ─── Payments, packages, invoices ───────────────────────────

export interface PaymentsStatus {
  applicable: boolean;
  connected: boolean;
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
}

export interface Package {
  id: string;
  owner_type: SchedulingOwnerType;
  owner_id: string;
  name: string;
  sessions_count: number;
  price_cents: number;
  currency: string;
  event_type_id: string | null;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
  /**
   * Purchased-credit tally (the "· N sold" badge). Only present on
   * GET /packages (list) — POST/PUT return the bare row without it.
   */
  sold_count?: number;
}

export interface PackageInput {
  name: string;
  sessions_count: number;
  price_cents?: number;
  currency?: string;
  event_type_id?: string | null;
  is_active?: boolean;
}

/** GET /my-packages credit row (nested package metadata under BookingPackage). */
export interface MyPackageCredit {
  id: string;
  buyer_user_id: string;
  package_id: string;
  /** Sessions left, as the server sends it (`remaining_sessions` was never sent). */
  remaining?: number;
  remaining_sessions?: number;
  purchased_at: string;
  expires_at?: string | null;
  /** The business's name, and its booking page while it is open (null otherwise). Absent from older servers. */
  owner_name?: string | null;
  page_slug?: string | null;
  /** The one service it is for; null when it is good for any of theirs. */
  event_type_slug?: string | null;
  /** Booking with it would be accepted now: sessions left, paid for, not expired. */
  usable?: boolean;
  BookingPackage?: {
    name: string;
    sessions_count: number;
    owner_type: SchedulingOwnerType;
    owner_id: string;
    event_type_id: string | null;
  };
}

/** POST /packages/:id/buy response. */
export interface BuyPackageResult {
  credit: {
    id: string;
    package_id: string;
    buyer_user_id: string;
    remaining?: number;
    remaining_sessions?: number;
    purchased_at: string;
  };
  clientSecret: string | null;
}

export interface InvoiceLineItem {
  description: string;
  amount_cents: number;
  quantity?: number;
}

export interface Invoice {
  id: string;
  business_user_id: string;
  recipient_user_id: string;
  total_cents: number;
  currency: string;
  line_items?: InvoiceLineItem[];
  created_at: string;
  [key: string]: unknown;
}

// ─── Connected calendars ────────────────────────────────────

export interface ConnectedCalendar {
  id: string;
  provider: string;
  external_account: string | null;
  check_conflicts: boolean;
  write_target: boolean;
  status: string;
  last_synced_at: string | null;
}

// ─── Home resources & visits ────────────────────────────────

export type ResourceType = "room" | "vehicle" | "tool" | "charger" | "other";
export type WhoCanBook = "members" | "specific" | "guests";

export interface Resource {
  id: string;
  home_id: string;
  name: string;
  resource_type: ResourceType;
  photo_url: string | null;
  who_can_book: WhoCanBook;
  max_duration_min: number | null;
  buffer_min: number;
  requires_approval: boolean;
  available_hours: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
  created_by?: string | null;
}

export interface ResourceInput {
  name: string;
  resource_type?: ResourceType;
  photo_url?: string;
  who_can_book?: WhoCanBook;
  max_duration_min?: number;
  buffer_min?: number;
  requires_approval?: boolean;
  available_hours?: Record<string, unknown>;
}

// NOTE: POST /resources/:rid/book returns a FULL Booking row (select('*') on
// the Booking table, status 'pending' when the resource requires approval),
// so there is no separate ResourceBooking type — the api layer types it as
// `Booking & { resource_id: string | null }`.

export interface ResourceBookingInput {
  start_at: string;
  duration_min?: number;
  name?: string;
}

export type VisitType = "vendor" | "guest";

export interface Visit {
  id: string;
  home_id: string;
  event_type: VisitType;
  title: string;
  description: string | null;
  start_at: string;
  end_at: string;
  assigned_to: string[] | null;
  location_notes: string | null;
  created_by: string;
  created_at: string;
}

export interface VisitInput {
  visit_type?: VisitType;
  title: string;
  description?: string;
  start_at: string;
  end_at: string;
  who_is_home?: string[];
  location_notes?: string;
}

// ─── Find-a-time, who's-free, team availability ─────────────

export type FindATimeMode = "collective" | "round_robin";

export interface FindATimeQuery {
  member_ids: string[];
  mode?: FindATimeMode;
  duration_min?: number;
  from: string;
  to: string;
  slot_interval_min?: number;
  timezone?: string;
}

/** GET /find-a-time response. */
export interface FindATime {
  slots: BookingSlot[];
}

/** GET /whos-free and GET /team-availability response (same shape). */
export interface WhosFree {
  members: string[];
  freeByMember: Record<string, BookingSlot[]>;
}

/** Alias for the business team-availability surface (W13/W17). */
export type TeamAvailability = WhosFree;

// ─── Polls ──────────────────────────────────────────────────

export type PollStatus = "open" | "closed";
export type PollVoteValue = "yes" | "maybe" | "no";

export interface PollOption {
  id: string;
  poll_id?: string;
  start_at: string;
  end_at: string;
}

export interface PollVote {
  option_id: string;
  voter_name?: string | null;
  value: PollVoteValue;
}

export interface Poll {
  id: string;
  owner_type?: SchedulingOwnerType;
  owner_id?: string;
  title: string;
  description: string | null;
  duration_min: number;
  status: PollStatus;
  finalized_start_at?: string | null;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
}

/** GET /polls/:id and GET /public/poll/:id response. */
export interface PollDetail {
  poll: Poll;
  options: PollOption[];
  votes: PollVote[];
}

export interface PollInput {
  title: string;
  description?: string;
  duration_min?: number;
  options: Array<{ start: string; end: string }>;
}

export interface PollVoteInput {
  name?: string | null;
  email?: string | null;
  votes: Array<{ option_id: string; value?: PollVoteValue }>;
}

// ─── Waitlist ───────────────────────────────────────────────

/** Matches SchedulingWaitlist_status_chk (migration 165). */
export type WaitlistStatus = "waiting" | "promoted" | "cancelled";

export interface WaitlistEntry {
  id: string;
  event_type_id: string;
  invitee_name: string | null;
  invitee_email: string | null;
  invitee_user_id: string | null;
  status: WaitlistStatus;
  created_at: string;
}

// ─── Insights ───────────────────────────────────────────────

/**
 * GET /insights/no-shows — exact payload of
 * bookingMetricsService.getNoShowReport: settled-outcome tallies over the
 * window plus the most recent no-show rows. Per-event-type / per-host
 * breakdowns are NOT returned; compute them client-side from GET /bookings.
 */
export interface NoShowInsights {
  window_days: number;
  completed: number;
  no_show: number;
  cancelled: number;
  /** Integer percent 0–100: no-shows ÷ (completed + no-shows). */
  no_show_rate: number;
  /** Up to 20 most recent no-show bookings, newest first. */
  recent_no_shows: Array<
    Pick<
      Booking,
      "id" | "start_at" | "status" | "invitee_name" | "event_type_id"
    >
  >;
}

/**
 * GET /insights/team — exact payload of
 * bookingMetricsService.getTeamPerformance: per-host status tallies for a
 * business pool, sorted by total descending. No names, revenue or durations —
 * resolve host display names elsewhere (e.g. the business members endpoint).
 */
export interface TeamInsights {
  window_days: number;
  hosts: Array<{
    host_user_id: string;
    total: number;
    confirmed: number;
    completed: number;
    no_show: number;
    cancelled: number;
  }>;
}

// ─── Home calendar union ────────────────────────────────────
// GET /api/homes/:id/events returns HomeCalendarEvent rows UNION live
// confirmed/pending Booking rows (source:'booking'). NEVER create event
// rows for bookings — the union is computed at query time.

export type HomeCalendarUnionSource = "event" | "booking";

export interface HomeCalendarUnionEvent {
  id: string;
  home_id: string;
  event_type: string;
  title: string;
  description: string | null;
  start_at: string;
  end_at: string | null;
  location_notes: string | null;
  recurrence_rule: string | null;
  assigned_to: string[] | null;
  alerts_enabled: boolean;
  request_rsvp?: boolean;
  reminders?: unknown[];
  created_by: string;
  created_at: string;
  updated_at: string;
  visibility: "private" | "members" | "public_preview";
  /** Union marker — 'booking' rows are READ-ONLY and deep-link to the booking detail. */
  source: HomeCalendarUnionSource;
  /** Only present when source==='booking'. */
  booking_id?: string;
  booking_status?: "pending" | "confirmed";
}

// ─── Typed error envelope ───────────────────────────────────
// { error, message } | 400 { error:'Validation failed', details } | 409 SlotConflict.

export interface ValidationDetail {
  field: string;
  message: string;
  code?: string;
}

export type DecodedSchedulingError =
  | { kind: "conflict"; message: string; conflict: SlotConflict }
  | { kind: "validation"; details: ValidationDetail[]; message: string }
  | { kind: "paused"; message: string }
  | { kind: "expired"; message: string }
  | { kind: "unavailable"; message: string }
  | { kind: "not_implemented"; message: string }
  | { kind: "not_found"; message: string }
  | { kind: "error"; code: string | null; message: string };
