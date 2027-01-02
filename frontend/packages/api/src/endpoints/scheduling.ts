// ============================================================
// CALENDARLY SCHEDULING ENDPOINTS (host / authed)
// Mounted at /api/scheduling (personal & business) and
// /api/homes/:homeId/scheduling (home alias).
//
// Every function accepts an optional `owner?: SchedulingOwnerRef` and
// routes per the GLOBAL WIRING CONTRACT:
//   personal → /api/scheduling, no owner fields
//   business → /api/scheduling + owner_type:'business' + owner_id
//              (query on GET, body on writes)
//   home     → /api/homes/:homeId/scheduling alias (+ owner_type:'home'
//              + owner_id mirrored, which the backend resolves/strips)
//
// See reference/calendarly-backend-api.md for exact request/response shapes.
// ============================================================

import { get, post, put, del } from "../client";
import type {
  SchedulingOwnerRef,
  QuoteVisitCancelIntent,
  BookingPage,
  BookingPageInput,
  SlugCheckResult,
  OneOffLink,
  OneOffLinkInput,
  EventType,
  EventTypeDetail,
  BusinessResourceInput,
  BusinessResourceList,
  WalkInLine,
  ServiceNeeds,
  EventTypeInput,
  EventTypeAssignee,
  IntakeQuestion,
  AvailabilityBundle,
  AvailabilitySchedule,
  AvailabilityRule,
  AvailabilityOverride,
  AvailabilityBlock,
  NotificationPreferences,
  AskedNewTime,
  Booking,
  BookingDetail,
  BookingManageView,
  BookingMoney,
  BookingsSummary,
  BookingCreateInput,
  BookingSlot,
  BookingStatus,
  RsvpStatus,
  Workflow,
  WorkflowInput,
  MessageTemplate,
  MessageTemplateInput,
  MessageTemplatePreview,
  PaymentsStatus,
  ConnectedCalendar,
  Package,
  PackageInput,
  MyPackageCredit,
  BuyPackageResult,
  Invoice,
  Resource,
  ResourceInput,
  ResourceBookingInput,
  Visit,
  VisitInput,
  FindATime,
  FindATimeQuery,
  WhosFree,
  TeamAvailability,
  Poll,
  PollDetail,
  PollInput,
  WaitlistEntry,
  NoShowInsights,
  TeamInsights,
} from "@pantopus/types";

const BASE = "/api/scheduling";

/** Base path for the owner (home routes to the /api/homes/:homeId/scheduling alias). */
function ownerBase(owner?: SchedulingOwnerRef): string {
  if (owner?.ownerType === "home" && owner.homeId) {
    return `/api/homes/${encodeURIComponent(owner.homeId)}/scheduling`;
  }
  return BASE;
}

/**
 * Owner identity params shared by query (GET) and body (writes).
 * Personal → none; business → owner_type/owner_id; home → mirrored (backend
 * resolves the real owner from :homeId and strips these where unused).
 */
function ownerParams(owner?: SchedulingOwnerRef): Record<string, string> {
  if (owner?.ownerType === "business" && owner.ownerId) {
    return { owner_type: "business", owner_id: owner.ownerId };
  }
  if (owner?.ownerType === "home" && owner.homeId) {
    return { owner_type: "home", owner_id: owner.homeId };
  }
  return {};
}

/** This device's time zone: where a person's first schedule and booking page start when the server doesn't know theirs. */
function deviceZone(): Record<string, string> {
  try { return { tz: Intl.DateTimeFormat().resolvedOptions().timeZone }; } catch { return {}; }
}

// ─── Booking page ───────────────────────────────────────────

export function getBookingPage(owner?: SchedulingOwnerRef) {
  return get<{ page: BookingPage }>(
    `${ownerBase(owner)}/booking-page`,
    { ...ownerParams(owner), ...deviceZone() },
  );
}

export function updateBookingPage(
  data: BookingPageInput,
  owner?: SchedulingOwnerRef,
) {
  return put<{ page: BookingPage }>(`${ownerBase(owner)}/booking-page`, {
    ...ownerParams(owner),
    ...data,
  });
}

export function updateBookingPageSlug(
  slug: string,
  owner?: SchedulingOwnerRef,
) {
  return put<{ page: BookingPage }>(`${ownerBase(owner)}/booking-page/slug`, {
    ...ownerParams(owner),
    slug,
  });
}

export function checkSlug(slug: string, owner?: SchedulingOwnerRef) {
  return get<SlugCheckResult>(`${ownerBase(owner)}/booking-page/check-slug`, {
    ...ownerParams(owner),
    slug,
  });
}

export function resetSlug(owner?: SchedulingOwnerRef) {
  return post<{ page: BookingPage }>(
    `${ownerBase(owner)}/booking-page/reset-slug`,
    {
      ...ownerParams(owner),
    },
  );
}

export function disableBookingPage(owner?: SchedulingOwnerRef) {
  return post<{ page: BookingPage }>(
    `${ownerBase(owner)}/booking-page/disable`,
    {
      ...ownerParams(owner),
    },
  );
}

export function createOneOffLink(
  data: OneOffLinkInput,
  owner?: SchedulingOwnerRef,
) {
  return post<OneOffLink>(`${ownerBase(owner)}/booking-page/one-off-links`, {
    ...ownerParams(owner),
    ...data,
  });
}

// ─── Event types ────────────────────────────────────────────

export function listEventTypes(owner?: SchedulingOwnerRef) {
  return get<{ eventTypes: EventType[] }>(
    `${ownerBase(owner)}/event-types`,
    ownerParams(owner),
  );
}

export function createEventType(
  data: EventTypeInput,
  owner?: SchedulingOwnerRef,
) {
  return post<{ eventType: EventType }>(`${ownerBase(owner)}/event-types`, {
    ...ownerParams(owner),
    ...data,
  });
}

export function getEventType(id: string, owner?: SchedulingOwnerRef) {
  return get<EventTypeDetail>(
    `${ownerBase(owner)}/event-types/${encodeURIComponent(id)}`,
    ownerParams(owner),
  );
}

export function updateEventType(
  id: string,
  data: Partial<EventTypeInput>,
  owner?: SchedulingOwnerRef,
) {
  return put<{ eventType: EventType }>(
    `${ownerBase(owner)}/event-types/${encodeURIComponent(id)}`,
    {
      ...ownerParams(owner),
      ...data,
    },
  );
}

export function deleteEventType(id: string, owner?: SchedulingOwnerRef) {
  return del<{ ok: true }>(
    `${ownerBase(owner)}/event-types/${encodeURIComponent(id)}`,
    {
      ...ownerParams(owner),
    },
  );
}

/** Replaces the entire assignee set (DELETE then INSERT). */
export function updateAssignees(
  id: string,
  assignees: EventTypeAssignee[],
  owner?: SchedulingOwnerRef,
) {
  return put<{ assignees: EventTypeAssignee[] }>(
    `${ownerBase(owner)}/event-types/${encodeURIComponent(id)}/assignees`,
    { ...ownerParams(owner), assignees },
  );
}

// ─── A business's rooms, chairs and equipment ───────────────
// Its team reads them; whoever edits its services changes them. A 409 names the visits in the way (`visits`).

export function listBusinessResources(owner: SchedulingOwnerRef) {
  return get<BusinessResourceList>(`${ownerBase(owner)}/business-resources`, ownerParams(owner));
}

/** Adds one, or changes `id`; a field left out keeps its value. Answers the whole list. */
export function saveBusinessResource(id: string | null, data: BusinessResourceInput, owner: SchedulingOwnerRef) {
  const body = { ...ownerParams(owner), ...data };
  return id
    ? put<BusinessResourceList & { id: string }>(`${ownerBase(owner)}/business-resources/${encodeURIComponent(id)}`, body)
    : post<BusinessResourceList & { id: string }>(`${ownerBase(owner)}/business-resources`, body);
}

export function removeBusinessResource(id: string, owner: SchedulingOwnerRef) {
  return del<BusinessResourceList>(`${ownerBase(owner)}/business-resources/${encodeURIComponent(id)}`, ownerParams(owner));
}

/** What a service needs, all of it; an empty list, nothing. */
export function setServiceNeeds(eventTypeId: string, needs: ServiceNeeds["needs"], owner: SchedulingOwnerRef) {
  return put<{ needs: ServiceNeeds }>(`${ownerBase(owner)}/event-types/${encodeURIComponent(eventTypeId)}/needs`, { needs });
}

// ─── The walk-in line of a shop ─────────────────────────────
// For whoever manages its bookings. Every change answers the whole line. 404 LINE_OFF: this server has none.

export function getWalkInLine(owner: SchedulingOwnerRef, locationId?: string) {
  return get<WalkInLine>(`${ownerBase(owner)}/walk-in-line`, { ...ownerParams(owner), ...(locationId ? { location_id: locationId } : {}) });
}

export function addToWalkInLine(data: { name: string; event_type_id: string; location_id?: string }, owner: SchedulingOwnerRef) {
  return post<WalkInLine>(`${ownerBase(owner)}/walk-in-line`, { ...ownerParams(owner), ...data });
}

/** Books them from the next full minute, with whoever is free. */
export function callFromWalkInLine(id: string, owner: SchedulingOwnerRef) {
  return post<WalkInLine>(`${ownerBase(owner)}/walk-in-line/${encodeURIComponent(id)}/call`, ownerParams(owner));
}

export function skipInWalkInLine(id: string, seen: string, owner: SchedulingOwnerRef) {
  return post<WalkInLine>(`${ownerBase(owner)}/walk-in-line/${encodeURIComponent(id)}/skip`, { ...ownerParams(owner), seen });
}

export function removeFromWalkInLine(id: string, owner: SchedulingOwnerRef) {
  return post<WalkInLine>(`${ownerBase(owner)}/walk-in-line/${encodeURIComponent(id)}/remove`, ownerParams(owner));
}

/** Today's settings of one place; `wait_min` null: worked out again. */
export function setWalkInLine(data: { location_id?: string; open?: boolean; wait_min?: number | null }, owner: SchedulingOwnerRef) {
  return put<WalkInLine>(`${ownerBase(owner)}/walk-in-line/settings`, { ...ownerParams(owner), ...data });
}

/** Replaces the entire question set. */
export function updateQuestions(
  id: string,
  questions: IntakeQuestion[],
  owner?: SchedulingOwnerRef,
) {
  return put<{ questions: IntakeQuestion[] }>(
    `${ownerBase(owner)}/event-types/${encodeURIComponent(id)}/questions`,
    { ...ownerParams(owner), questions },
  );
}

// ─── Availability ───────────────────────────────────────────
// Availability is ALWAYS personal (req.user); owner only selects the
// route base so the home alias (F8) works. No owner params are sent.

export function getAvailability(owner?: SchedulingOwnerRef) {
  return get<AvailabilityBundle>(`${ownerBase(owner)}/availability`, deviceZone());
}

/** They have read that their hours moved to their home's time zone. */
export function markScheduleZoneSeen(scheduleId: string, owner?: SchedulingOwnerRef) {
  return post<{ ok: boolean }>(`${ownerBase(owner)}/availability/${scheduleId}/zone-seen`, {});
}

export function createSchedule(
  data: { name?: string; timezone: string; is_default?: boolean },
  owner?: SchedulingOwnerRef,
) {
  return post<{ schedule: AvailabilitySchedule }>(
    `${ownerBase(owner)}/availability`,
    data,
  );
}

export function updateSchedule(
  id: string,
  data: { name?: string; timezone?: string; is_default?: boolean },
  owner?: SchedulingOwnerRef,
) {
  return put<{ schedule: AvailabilitySchedule }>(
    `${ownerBase(owner)}/availability/${encodeURIComponent(id)}`,
    data,
  );
}

export function deleteSchedule(id: string, owner?: SchedulingOwnerRef) {
  return del<{ ok: true }>(
    `${ownerBase(owner)}/availability/${encodeURIComponent(id)}`,
  );
}

/** Replaces the entire weekly-rule set for a schedule. */
export function updateRules(
  id: string,
  rules: AvailabilityRule[],
  owner?: SchedulingOwnerRef,
) {
  return put<{ rules: AvailabilityRule[] }>(
    `${ownerBase(owner)}/availability/${encodeURIComponent(id)}/rules`,
    { rules },
  );
}

/** Replaces the entire date-override set for a schedule. */
export function updateOverrides(
  id: string,
  overrides: AvailabilityOverride[],
  owner?: SchedulingOwnerRef,
) {
  return put<{ overrides: AvailabilityOverride[] }>(
    `${ownerBase(owner)}/availability/${encodeURIComponent(id)}/overrides`,
    { overrides },
  );
}

/** The person's own blocked time that hasn't ended, or that repeats. */
export function listBlocks(owner?: SchedulingOwnerRef) {
  return get<{ blocks: AvailabilityBlock[] }>(`${ownerBase(owner)}/availability/blocks`);
}

export function createBlock(
  data: {
    title?: string;
    start_at: string;
    end_at: string;
    recurrence_rule?: string;
    timezone?: string;
  },
  owner?: SchedulingOwnerRef,
) {
  return post<{ block: AvailabilityBlock }>(
    `${ownerBase(owner)}/availability/blocks`,
    data,
  );
}

export function deleteBlock(blockId: string, owner?: SchedulingOwnerRef) {
  return del<{ ok: true }>(
    `${ownerBase(owner)}/availability/blocks/${encodeURIComponent(blockId)}`,
  );
}

// ─── Notification preferences ───────────────────────────────

export function getNotificationPreferences(owner?: SchedulingOwnerRef) {
  return get<{ prefs: NotificationPreferences }>(
    `${ownerBase(owner)}/notification-preferences`,
  );
}

export function updateNotificationPreferences(
  prefs: NotificationPreferences,
  owner?: SchedulingOwnerRef,
) {
  return put<{ prefs: NotificationPreferences }>(
    `${ownerBase(owner)}/notification-preferences`,
    { prefs },
  );
}

// ─── Workflows ──────────────────────────────────────────────

export function listWorkflows(owner?: SchedulingOwnerRef) {
  return get<{ workflows: Workflow[] }>(
    `${ownerBase(owner)}/workflows`,
    ownerParams(owner),
  );
}

export function createWorkflow(
  data: WorkflowInput,
  owner?: SchedulingOwnerRef,
) {
  return post<{ workflow: Workflow }>(`${ownerBase(owner)}/workflows`, {
    ...ownerParams(owner),
    ...data,
  });
}

export function updateWorkflow(
  id: string,
  data: Partial<WorkflowInput>,
  owner?: SchedulingOwnerRef,
) {
  return put<{ workflow: Workflow }>(
    `${ownerBase(owner)}/workflows/${encodeURIComponent(id)}`,
    {
      ...ownerParams(owner),
      ...data,
    },
  );
}

export function deleteWorkflow(id: string, owner?: SchedulingOwnerRef) {
  return del<{ ok: true }>(
    `${ownerBase(owner)}/workflows/${encodeURIComponent(id)}`,
    {
      ...ownerParams(owner),
    },
  );
}

// ─── Message templates ──────────────────────────────────────

export function listMessageTemplates(owner?: SchedulingOwnerRef) {
  return get<{ templates: MessageTemplate[] }>(
    `${ownerBase(owner)}/message-templates`,
    ownerParams(owner),
  );
}

export function createMessageTemplate(
  data: MessageTemplateInput,
  owner?: SchedulingOwnerRef,
) {
  return post<{ template: MessageTemplate }>(
    `${ownerBase(owner)}/message-templates`,
    {
      ...ownerParams(owner),
      ...data,
    },
  );
}

export function previewMessageTemplate(data: {
  subject?: string;
  body: string;
  variables?: Record<string, unknown>;
}) {
  return post<MessageTemplatePreview>(
    `${BASE}/message-templates/preview`,
    data,
  );
}

export function updateMessageTemplate(
  id: string,
  data: Partial<MessageTemplateInput>,
  owner?: SchedulingOwnerRef,
) {
  return put<{ template: MessageTemplate }>(
    `${ownerBase(owner)}/message-templates/${encodeURIComponent(id)}`,
    { ...ownerParams(owner), ...data },
  );
}

export function deleteMessageTemplate(id: string, owner?: SchedulingOwnerRef) {
  return del<{ ok: true }>(
    `${ownerBase(owner)}/message-templates/${encodeURIComponent(id)}`,
    { ...ownerParams(owner) },
  );
}

// ─── Payments & connected calendars ─────────────────────────

export function getPaymentsStatus(owner?: SchedulingOwnerRef) {
  return get<PaymentsStatus>(
    `${ownerBase(owner)}/payments/status`,
    ownerParams(owner),
  );
}

export function getConnectedCalendars(owner?: SchedulingOwnerRef) {
  return get<{ calendars: ConnectedCalendar[] }>(
    `${ownerBase(owner)}/connected-calendars`,
  );
}

/** Returns 501 NOT_AVAILABLE (OAuth sync deferred) → surface "coming soon". */
export function connectCalendar(owner?: SchedulingOwnerRef) {
  return post<{ error: string; message: string }>(
    `${ownerBase(owner)}/connected-calendars/connect`,
    {},
  );
}

// ─── Bookings ───────────────────────────────────────────────

export interface BookingListParams {
  status?: "upcoming" | "pending" | "past" | "cancelled";
  event_type_id?: string;
  from?: string;
  to?: string;
  q?: string;
  /** For a report: every booking of the window (never the newest 200), with only when, what and how it ended. */
  report?: "1";
}

export function listBookings(
  params?: BookingListParams,
  owner?: SchedulingOwnerRef,
) {
  return get<{ bookings: Booking[] }>(`${ownerBase(owner)}/bookings`, {
    ...ownerParams(owner),
    ...(params || {}),
  });
}

export function getBookingsSummary(owner?: SchedulingOwnerRef) {
  return get<BookingsSummary>(
    `${ownerBase(owner)}/bookings/summary`,
    ownerParams(owner),
  );
}

export function getBooking(id: string, owner?: SchedulingOwnerRef) {
  return get<BookingDetail>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}`,
    ownerParams(owner),
  );
}

/**
 * hours_missing: no day has a time because nothing says when this business's booking could be: add its opening hours, the
 * place they count at, or the working hours of whoever does it ('staff'). Absent from older servers.
 */
export function getBookingAvailableSlots(
  id: string,
  params: { from: string; to: string; tz?: string },
  owner?: SchedulingOwnerRef,
) {
  return get<{ slots: BookingSlot[]; hours_missing?: "hours" | "location" | "staff" }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/available-slots`,
    { ...ownerParams(owner), ...params },
  );
}

/**
 * Booking someone again by hand: the account the booking would keep as the form stands now, for "Linked to Priya's
 * Pantopus account · Unlink". Both null: it would keep none.
 */
export function rebookAccount(
  data: { from_booking_id: string; invitee_name?: string; invitee_email?: string; invitee_phone?: string },
  owner?: SchedulingOwnerRef,
) {
  return post<{ account: { name: string } | null; text: string | null }>(
    `${ownerBase(owner)}/bookings/rebook-account`,
    { ...ownerParams(owner), ...data },
  );
}

export function createBooking(
  data: BookingCreateInput,
  owner?: SchedulingOwnerRef,
) {
  return post<{ booking: Booking; attendees: unknown[] }>(
    `${ownerBase(owner)}/bookings`,
    {
      ...ownerParams(owner),
      ...data,
    },
  );
}

export function approveBooking(id: string, owner?: SchedulingOwnerRef, reviewed?: ReviewedBooking) {
  return post<{ booking: Booking }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/approve`,
    {
      ...ownerParams(owner),
      ...(reviewed ? { reviewed } : {}),
    },
  );
}

export function declineBooking(
  id: string,
  reason?: string,
  owner?: SchedulingOwnerRef,
  reviewed?: ReviewedBooking,
) {
  return post<{ booking: Booking }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/decline`,
    {
      ...ownerParams(owner),
      reason,
      ...(reviewed ? { reviewed } : {}),
    },
  );
}

export function cancelBooking(
  id: string,
  reason?: string,
  owner?: SchedulingOwnerRef,
  /** A quote's visit: unschedule it (the job stays on) or cancel the job. Ignored on any other booking. */
  intent?: QuoteVisitCancelIntent,
  reviewed?: ReviewedBooking,
) {
  // cancellation_payment: where what was paid to book it is now (sent back, still being sent, or in need of a look).
  return post<{ booking: Booking & { cancellation_payment?: BookingManageView["cancellation_payment"] }; quote_card?: unknown }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/cancel`,
    {
      ...ownerParams(owner),
      reason,
      ...(intent ? { intent } : {}),
      ...(reviewed ? { reviewed } : {}),
    },
  );
}

/** The time and the person the booking showed when its change was decided: another one by now answers 409 BOOKING_CHANGED. */
export type ReviewedBooking = { start_at: string; host_user_id?: string | null };

/** One visit of a day, for whoever runs the business's bookings. `can_ask`: its customer can be asked about another time. */
export interface DayVisit {
  id: string;
  /** When it is, or was, that day. */
  day_start_at: string;
  name: string | null;
  phone: string | null;
  service_name: string | null;
  price_text: string | null;
  status: Booking["status"];
  start_at: string;
  end_at: string;
  host_user_id: string | null;
  asked: AskedNewTime | null;
  can_ask: boolean;
}
/** That day's visits, and those whose customers were asked to leave it. */
export function getBookingDay(businessId: string, date: string, tz: string) {
  const owner: SchedulingOwnerRef = { ownerType: "business", ownerId: businessId };
  return get<{ visits: DayVisit[] }>(`${ownerBase(owner)}/bookings/day`, { ...ownerParams(owner), date, tz });
}

/** A new time for one of several visits, or why it has none. `can_ask`: another one can still be picked for it. */
export interface SuggestedTime {
  id: string;
  start_at: string;
  new_start_at: string | null;
  new_end_at: string | null;
  reason: string | null;
  can_ask: boolean;
}
/** The nearest free times after that day. Nothing moves and nobody is asked: that is proposeReschedule, one visit at a time. */
export function suggestNewTimes(
  businessId: string,
  data: { date: string; tz: string; visits: { id: string; start_at: string; host_user_id: string | null }[] },
) {
  const owner: SchedulingOwnerRef = { ownerType: "business", ownerId: businessId };
  return post<{ visits: SuggestedTime[] }>(`${ownerBase(owner)}/bookings/new-times`, { ...data, ...ownerParams(owner) });
}

export function rescheduleBooking(
  id: string,
  data: { start_at: string; host_user_id?: string; reason?: string; reviewed?: ReviewedBooking },
  owner?: SchedulingOwnerRef,
) {
  return post<{ booking: Booking }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/reschedule`,
    { ...ownerParams(owner), ...data },
  );
}

export function noShowBooking(id: string, owner?: SchedulingOwnerRef) {
  return post<{ booking: Booking }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/no-show`,
    {
      ...ownerParams(owner),
    },
  );
}

/** The visit is done (it happens by itself after the end time). */
export function completeBooking(id: string, owner?: SchedulingOwnerRef) {
  return post<{ booking: Booking }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/complete`,
    { ...ownerParams(owner) },
  );
}

/**
 * Bills the customer for what is left, as an ordinary invoice. Reuse the id for a retry. `expectedCents` is the sum the
 * sender was shown: another one by now answers 409 BALANCE_CHANGED with the new `money`, and nothing is sent.
 */
export function collectBookingBalance(
  id: string,
  clientRequestId: string,
  owner?: SchedulingOwnerRef,
  expectedCents?: number,
) {
  return post<{ invoice_id: string; money: BookingMoney | null }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/collect-balance`,
    { ...ownerParams(owner), client_request_id: clientRequestId, expected_balance_cents: expectedCents },
  );
}

export function reassignBooking(
  id: string,
  data: { host_user_id: string; reason?: string; reviewed?: ReviewedBooking },
  owner?: SchedulingOwnerRef,
) {
  return post<{ booking: Booking }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/reassign`,
    { ...ownerParams(owner), ...data },
  );
}

/** Attendee self-service RSVP (not owner-gated). */
export function rsvpBooking(
  id: string,
  status: RsvpStatus,
  owner?: SchedulingOwnerRef,
) {
  return post<{ attendee: { id: string; rsvp_status: RsvpStatus } }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/rsvp`,
    { status },
  );
}

export function createRecurringBookings(
  data: {
    event_type_id: string;
    client_request_id?: string;
    sessions: string[];
    invitee_name?: string;
    invitee_email?: string;
    invitee_timezone?: string;
  },
  owner?: SchedulingOwnerRef,
) {
  return post<{
    recurrenceGroupId: string;
    created: Booking[];
    failed: { start: string; error: string; message: string }[];
  }>(
    `${ownerBase(owner)}/bookings/recurring`,
    {
      ...ownerParams(owner),
      ...data,
    },
  );
}

export function nudgeBooking(
  id: string,
  message?: string,
  owner?: SchedulingOwnerRef,
) {
  return post<{ ok: true }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/nudge`,
    {
      ...ownerParams(owner),
      message,
    },
  );
}

export function proposeReschedule(
  id: string,
  data: { start_at: string; host_user_id?: string; reviewed?: ReviewedBooking },
  owner?: SchedulingOwnerRef,
) {
  return post<{ booking: Booking }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/propose-reschedule`,
    { ...ownerParams(owner), ...data },
  );
}

/** Customer applies a package credit to their own booking (not owner-gated). */
export function applyCredit(
  id: string,
  creditId: string,
  owner?: SchedulingOwnerRef,
) {
  return post<{ ok: true; remaining: number }>(
    `${ownerBase(owner)}/bookings/${encodeURIComponent(id)}/apply-credit`,
    { credit_id: creditId },
  );
}

export function getNoShowInsights(days = 90, owner?: SchedulingOwnerRef) {
  // Backend route is GET /insights/no-shows (no /bookings prefix).
  return get<NoShowInsights>(`${ownerBase(owner)}/insights/no-shows`, {
    ...ownerParams(owner),
    days,
  });
}

export function getTeamInsights(days = 90, owner?: SchedulingOwnerRef) {
  // Backend route is GET /insights/team (no /bookings prefix).
  return get<TeamInsights>(`${ownerBase(owner)}/insights/team`, {
    ...ownerParams(owner),
    days,
  });
}

// ─── Invoices (business-only) ───────────────────────────────

export function listInvoices(owner?: SchedulingOwnerRef) {
  return get<{ invoices: Invoice[] }>(
    `${ownerBase(owner)}/invoices`,
    ownerParams(owner),
  );
}

export function getInvoice(id: string, owner?: SchedulingOwnerRef) {
  return get<{ invoice: Invoice }>(
    `${ownerBase(owner)}/invoices/${encodeURIComponent(id)}`,
    ownerParams(owner),
  );
}

export function sendInvoice(id: string, owner?: SchedulingOwnerRef, clientRequestId?: string) {
  return post<{ ok: true }>(
    `${ownerBase(owner)}/invoices/${encodeURIComponent(id)}/send`,
    {
      ...ownerParams(owner),
      ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
    },
  );
}

// ─── Packages ───────────────────────────────────────────────

export function listPackages(owner?: SchedulingOwnerRef) {
  return get<{ packages: Package[] }>(
    `${ownerBase(owner)}/packages`,
    ownerParams(owner),
  );
}

/** `clientRequestId`: one id per intended package, reused on a retry, so a lost reply can't create it twice. */
export function createPackage(data: PackageInput, owner?: SchedulingOwnerRef, clientRequestId?: string) {
  return post<{ package: Package }>(`${ownerBase(owner)}/packages`, {
    ...ownerParams(owner),
    ...data,
    ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
  });
}

export function updatePackage(
  id: string,
  data: Partial<PackageInput>,
  owner?: SchedulingOwnerRef,
) {
  return put<{ package: Package }>(
    `${ownerBase(owner)}/packages/${encodeURIComponent(id)}`,
    {
      ...ownerParams(owner),
      ...data,
    },
  );
}

export function deletePackage(id: string, owner?: SchedulingOwnerRef) {
  return del<{ ok: true }>(
    `${ownerBase(owner)}/packages/${encodeURIComponent(id)}`,
    {
      ...ownerParams(owner),
    },
  );
}

/**
 * Customer purchase (not owner-gated). Returns Stripe clientSecret when priced.
 * `clientRequestId`, kept across retries of one purchase, makes a retry answer
 * with the credit the first attempt granted instead of granting another pack.
 */
export function buyPackage(
  id: string,
  owner?: SchedulingOwnerRef,
  clientRequestId?: string,
  /** The price on the screen: another one now answers 409 PRICE_CHANGED and charges nothing. */
  expectedPriceCents?: number,
) {
  return post<BuyPackageResult>(
    `${ownerBase(owner)}/packages/${encodeURIComponent(id)}/buy`,
    {
      ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
      ...(expectedPriceCents == null ? {} : { expected_price_cents: expectedPriceCents }),
    },
  );
}

/** The payment sheet closed: the sessions are theirs once the server sees the payment; 409 PAYMENT_NOT_COMPLETE until then. */
export function confirmPackage(creditId: string, owner?: SchedulingOwnerRef) {
  return post<{ credit: MyPackageCredit; paid: true }>(
    `${ownerBase(owner)}/packages/credits/${encodeURIComponent(creditId)}/confirm`,
  );
}

export function getMyPackages(owner?: SchedulingOwnerRef) {
  return get<{ credits: MyPackageCredit[] }>(`${ownerBase(owner)}/my-packages`);
}

// ─── My bookings (customer) ─────────────────────────────────

/** Takes, or doesn't, the new time that was on the screen. 409 NEW_TIME_CHANGED (it was changed or withdrawn) | TIME_TAKEN. */
export function answerNewTime(id: string, startAt: string, accept: boolean) {
  return post(`${BASE}/my-bookings/${encodeURIComponent(id)}/new-time`, { start_at: startAt, accept });
}

export function getMyBookings(owner?: SchedulingOwnerRef) {
  return get<{ bookings: Booking[] }>(`${ownerBase(owner)}/my-bookings`);
}

/** Only active requests attached to this signed-in customer. No host or guest lookup. */
export interface MyWaitlistEntry {
  /** A hidden name still means the request is for just one provider. */
  provider_request?: { name: string | null; duration_min: number };
  id: string;
  service_name: string | null;
  business_name: string | null;
  desired_from: string | null;
  desired_to: string | null;
  created_at: string;
}

export function getMyWaitlist() {
  return get<{ waitlist: MyWaitlistEntry[] }>(`${BASE}/my-waitlist`);
}

/** An opening link is public. Verify the receipt against the signed-in customer. */
export function checkWaitlistOpening(offer: {
  expected_actor_id: string;
  event_type_id: string;
  requested_host_id: string;
  start_at: string;
  duration_min: number;
  terms_revision: string;
}, action: "read" | "stay") {
  const path = action === "stay" ? "/my-waitlist/opening/stay" : "/my-waitlist/opening";
  return post<{ waiting: boolean; desired_from: string; desired_to: string }>(
    BASE + path, offer, { stayOnUnauthorized: true, suppressDevErrorOverlay: true },
  );
}

export function leaveMyWaitlist(id: string) {
  return post<{ waitlist: { id: string; status: "cancelled" } }>(
    `${BASE}/my-waitlist/${encodeURIComponent(id)}/leave`,
    {},
  );
}

/** The signed-in customer's own booking: its manage page, on any device. Asked when a row is opened, not for a list. */
export function openMyBooking(id: string) {
  return post<{ manageToken: string }>(`${BASE}/my-bookings/${encodeURIComponent(id)}/manage`);
}

/** A private shortcut to a public host choice. No customer or booking ID is needed by the picker. */
export function sameProviderFor(id: string) {
  return get<{ option: {
    booking_id: string;
    updated_at: string;
    page_slug: string;
    event_type_id: string;
    service_slug: string;
    host_id: string;
    host_name: string;
  } | null }>(`${BASE}/my-bookings/${encodeURIComponent(id)}/same-provider`);
}

// ─── Home: find-a-time, who's-free ──────────────────────────

export function getFindATime(
  params: FindATimeQuery,
  owner?: SchedulingOwnerRef,
) {
  // Backend route is POST /find-a-time — validate(findATimeSchema) reads
  // req.body, so params must be sent as the body, not as a query string.
  return post<FindATime>(`${ownerBase(owner)}/find-a-time`, {
    ...ownerParams(owner),
    ...params,
  });
}

export function getWhosFree(
  params: { from: string; to: string; tz?: string },
  owner?: SchedulingOwnerRef,
) {
  return get<WhosFree>(`${ownerBase(owner)}/whos-free`, {
    ...ownerParams(owner),
    ...params,
  });
}

// ─── Home: resources & visits ───────────────────────────────

export function listResources(owner?: SchedulingOwnerRef) {
  return get<{ resources: Resource[] }>(
    `${ownerBase(owner)}/resources`,
    ownerParams(owner),
  );
}

export function createResource(
  data: ResourceInput,
  owner?: SchedulingOwnerRef,
) {
  return post<{ resource: Resource }>(`${ownerBase(owner)}/resources`, {
    ...ownerParams(owner),
    ...data,
  });
}

export function updateResource(
  rid: string,
  data: Partial<ResourceInput>,
  owner?: SchedulingOwnerRef,
) {
  return put<{ resource: Resource }>(
    `${ownerBase(owner)}/resources/${encodeURIComponent(rid)}`,
    {
      ...ownerParams(owner),
      ...data,
    },
  );
}

export function deleteResource(rid: string, owner?: SchedulingOwnerRef) {
  return del<{ ok: true }>(
    `${ownerBase(owner)}/resources/${encodeURIComponent(rid)}`,
    {
      ...ownerParams(owner),
    },
  );
}

export function bookResource(
  rid: string,
  data: ResourceBookingInput,
  owner?: SchedulingOwnerRef,
) {
  // The backend inserts a full Booking row (booker → invitee_*, status
  // 'pending' when the resource requires approval) and returns select('*').
  return post<{ booking: Booking & { resource_id: string | null } }>(
    `${ownerBase(owner)}/resources/${encodeURIComponent(rid)}/book`,
    { ...ownerParams(owner), ...data },
  );
}

export function createVisit(data: VisitInput, owner?: SchedulingOwnerRef) {
  return post<{ visit: Visit }>(`${ownerBase(owner)}/visits`, {
    ...ownerParams(owner),
    ...data,
  });
}

// ─── Waitlist ───────────────────────────────────────────────

export type HostWaitlistEntry = WaitlistEntry & {
  desired_from?: string | null;
  desired_to?: string | null;
};

export function getEventTypeWaitlist(
  eventTypeId: string,
  owner?: SchedulingOwnerRef,
) {
  return get<{ waitlist: HostWaitlistEntry[] }>(
    `${ownerBase(owner)}/event-types/${encodeURIComponent(eventTypeId)}/waitlist`,
    ownerParams(owner),
  );
}

export interface WaitlistOpening {
  event_type_id: string;
  requested_host_id?: string;
  opening_review_id?: string;
  assignment_mode?: EventType["assignment_mode"];
  start_at: string;
  end_at: string;
  price_cents: number;
  currency: string;
  timezone: string;
  service_name: string;
}

export function getWaitlistOpening(
  id: string,
  owner?: SchedulingOwnerRef,
  occurrence?: Pick<WaitlistOpening, "start_at" | "end_at">,
) {
  return get<{ opening: WaitlistOpening; requested_host_name?: string }>(
    `${ownerBase(owner)}/waitlist/${encodeURIComponent(id)}/opening`,
    {
      ...ownerParams(owner),
      ...(occurrence ? { start_at: occurrence.start_at, end_at: occurrence.end_at } : {}),
    },
  );
}

export function promoteWaitlist(
  id: string,
  owner?: SchedulingOwnerRef,
  opening?: WaitlistOpening,
  reviewedHostName?: string,
) {
  return post<{ ok: true }>(
    `${ownerBase(owner)}/waitlist/${encodeURIComponent(id)}/promote`,
    {
      ...ownerParams(owner),
      ...(opening ? { opening } : {}),
      ...(reviewedHostName !== undefined ? { reviewed_host_name: reviewedHostName } : {}),
    },
  );
}

// ─── Polls ──────────────────────────────────────────────────

export function createPoll(data: PollInput, owner?: SchedulingOwnerRef) {
  return post<{ poll: Poll; options: PollDetail["options"] }>(
    `${ownerBase(owner)}/polls`,
    {
      ...ownerParams(owner),
      ...data,
    },
  );
}

export function listPolls(owner?: SchedulingOwnerRef) {
  return get<{ polls: Poll[] }>(
    `${ownerBase(owner)}/polls`,
    ownerParams(owner),
  );
}

export function getPoll(id: string, owner?: SchedulingOwnerRef) {
  return get<PollDetail>(
    `${ownerBase(owner)}/polls/${encodeURIComponent(id)}`,
    ownerParams(owner),
  );
}

export function finalizePoll(
  id: string,
  optionId: string,
  owner?: SchedulingOwnerRef,
) {
  return post<{ poll: Poll; finalized_start_at: string }>(
    `${ownerBase(owner)}/polls/${encodeURIComponent(id)}/finalize`,
    { ...ownerParams(owner), option_id: optionId },
  );
}

// ─── Team availability (business-only) ──────────────────────

export function getTeamAvailability(
  params: { from: string; to: string; tz?: string },
  owner?: SchedulingOwnerRef,
) {
  return get<TeamAvailability>(`${ownerBase(owner)}/team-availability`, {
    ...ownerParams(owner),
    ...params,
  });
}

/** Personal schedule inside one business. The server resolves the signed-in worker. */
export function getMyDay(params: { date: string; tz: string; visit_id?: string }, businessId: string) {
  type Interval = { start_at: string; end_at: string };
  return get<{
    date: string;
    timezone: string;
    brief?: {
      date: string;
      timezone: string;
      confirmed_visits: number;
      next: Interval | null;
      busy: Interval[];
    };
    visits: (Interval & { id: string; service_name: string; where_text?: string })[];
    busy: Interval[];
  }>(`${BASE}/my-day`, { ...params, owner_type: "business", owner_id: businessId });
}
