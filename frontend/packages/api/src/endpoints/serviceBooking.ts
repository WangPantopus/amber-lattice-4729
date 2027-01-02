// ============================================================
// "BOOK ONLINE" ON A SERVICE (Wave C): a business's catalog item, booked by customers themselves. The service stays the
// one place to edit; this only switches booking on and says what is paid to book, how long it takes and who does it.
// backend/routes/businesses.js (catalog/items/:itemId/booking). Every amount and reason is the server's, in words.
// ============================================================

import { get, post } from '../client';
import type { ServiceAddOn, ServiceNeeds, ServiceWay } from '@pantopus/types';

const path = (businessId: string, itemId: string, what: 'booking' | 'add-ons' | 'ways' = 'booking') =>
  `/api/businesses/${encodeURIComponent(businessId)}/catalog/items/${encodeURIComponent(itemId)}/${what}`;

/** One of a few ways to do it, drawn as it comes; an unavailable one says why. */
export interface ServiceChoice {
  key: string;
  label: string;
  detail: string;
  available: boolean;
  why_not: string | null;
}

/** "full" | "deposit" | "visit". */
export interface ServicePayChoice extends ServiceChoice {
  min_cents?: number;
  max_cents?: number;
  /** Something is paid to book, so "If they cancel" is asked too. */
  asks_cancel?: boolean;
}

/** One of the business's add-ons; a paused one isn't offered. */
export interface SheetAddOn extends ServiceAddOn {
  paused: boolean;
}

/** A way beside booking that the business can choose. `shown`: chosen, and there is what it needs. */
export interface ServiceWayChoice {
  key: string;
  label: string;
  detail: string;
  on: boolean;
  shown: boolean;
  why_not: string | null;
  fix: 'hours' | 'location' | 'phone' | 'website' | null;
}

export interface ServiceWays {
  /** Null without the right to change them, as are the choices. */
  chosen: string[] | null;
  choices: ServiceWayChoice[] | null;
  /** As the business's page shows them now. */
  preview: { signed_out: ServiceWay[]; signed_in: ServiceWay[] };
}

export interface ServiceBooking {
  on: boolean;
  can_change: boolean;
  /**
   * Why customers can't book it. With PAGE_PAUSED and PAGE_OFF it is on and the switch still works; any other code means
   * it can't be switched on yet. `fix` is the screen that mends it.
   */
  blocked: { code: string; text: string; fix: 'hours' | 'location' | 'payouts' | 'service' | 'booking_page' | null } | null;
  pay: string;
  pay_choices: ServicePayChoice[];
  /** Preview only. The public booking page checks the selected time and checkout again. */
  fixed_price_text?: string | null;
  guest_payments_available?: boolean;
  deposit_cents?: number | null;
  deposit_text?: string | null;
  pay_text: string | null;
  /** What a customer who cancels gets back. Absent from older servers. */
  cancel?: string | null;
  cancel_choices?: ServiceChoice[];
  duration_min: number;
  requires_approval: boolean;
  /** Empty: whoever runs it. */
  staff_user_ids: string[];
  /** Nobody originally selected can still take bookings. Pick a replacement before saving. */
  staff_required?: boolean;
  hours_text: string | null;
  /** At the business or at the customer's; null: by phone or video. Absent from older servers. */
  where?: string | null;
  where_choices?: ServiceChoice[];
  location_id: string | null;
  book_url: string | null;
  page_slug?: string | null;
  event_type_slug?: string | null;
  /** What else customers can do with it. Null for a product or when it couldn't be read; absent from older servers. */
  ways?: ServiceWays | null;
  /** What it needs of the business's rooms and equipment. Absent from older servers. */
  needs?: ServiceNeeds;
  /** What customers can add to it when they book. Null or absent while this isn't available. */
  add_ons?: { can_change: boolean; why_not: string | null; most: number; most_minutes: number; list: SheetAddOn[] } | null;
  /** Several people share one start, each with a seat of their own. Absent from older servers. */
  is_class?: boolean;
  /** A sentence to show once, after a change. */
  note?: string | null;
}

export const getServiceBooking = (businessId: string, itemId: string) =>
  get<{ booking: ServiceBooking }>(path(businessId, itemId));

/** Only `on` is required; a field left out keeps its value. */
export const setServiceBooking = (businessId: string, itemId: string, data: {
  on: boolean;
  pay?: string;
  deposit_cents?: number | null;
  cancel?: string;
  duration_min?: number;
  requires_approval?: boolean;
  staff_user_ids?: string[];
  where?: string;
  needs?: ServiceNeeds['needs'];
}) => post<{ booking: ServiceBooking; note?: string | null }>(path(businessId, itemId), data);

/** An add-on as it is saved; a new one has no id yet. */
export interface AddOnDraft {
  id: string | null;
  name: string;
  minutes: number;
  price_cents: number;
  paused: boolean;
}

/** Saves the whole list. `seen`: the one this sheet opened with. 409 ADD_ONS_CHANGED when somebody else saved another meanwhile. */
export const setServiceAddOns = (businessId: string, itemId: string, add_ons: AddOnDraft[], seen: AddOnDraft[]) =>
  post<{ booking: ServiceBooking }>(path(businessId, itemId, 'add-ons'), { add_ons, seen });

/** What else customers can do with the service: `ways` are all that are wanted, `seen` those it was opened with. Booking stays as it is. */
export const setServiceWays = (businessId: string, itemId: string, data: { ways: string[]; seen: string[] }) =>
  post<{ booking: ServiceBooking }>(path(businessId, itemId, 'ways'), data);
