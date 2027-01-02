// ============================================================
// "WHAT DO YOU NEED?" (Track A, Real-World Dispatch Stage 2): one ask, sent privately to the right people.
// backend/routes/dispatch.js, under /api/dispatch. Spec §5 (the frozen wire contract) plus the Wave 2 contract
// addendum (ta-core A–O).
//
//  - Off unless the server has it on for the caller (users.onProfileDispatch): every route then answers 404 and no
//    key of it appears anywhere. Nothing of it is drawn.
//  - Every field below is read as optional: production and the store apps run older servers than this client, and a
//    later server may send a state, a route or a key this client doesn't know. What is absent is not drawn.
//  - Every amount, state and sentence is the server's; clients never add amounts up, work a state out or compute a
//    terms digest (they send back the one they were shown).
//  - Before a business quotes it sees the area, an approximate distance, the facts the server allows and photos
//    without their location; never a name, a street or a home. A requester never learns who declined.
// ============================================================

import { get, post, put, uploadFile } from '../client';
import type { BusinessQuoteCard, BusinessQuotePreview } from './businessQuotes';
import type { LineItem } from './businessMoney';

const base = '/api/dispatch';
const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
const asBusiness = (businessId?: string | null) => (businessId ? { business_id: businessId } : {});

/** Spec §3 `Dispatch.status`; a later server may send one this client doesn't know. */
export type DispatchStatus =
  | 'drafting' | 'routing' | 'offers_ready' | 'scheduled' | 'changed' | 'in_motion' | 'reported_done'
  | 'confirmed' | 'recorded' | 'needs_attention' | 'unfilled' | 'cancelled' | 'refunded'
  | (string & {});

/** What "What do you need?" thinks fits (spec §5.1 `suggested_route`). */
export type DispatchSuggestedRoute =
  | 'business_quote' | 'direct_rebook' | 'wave_d_storefront' | 'favor' | 'individual_paid' | 'item_sale'
  | (string & {});

export type DispatchAccessKind = 'exterior_only' | 'porch_pickup' | 'gate_code' | 'smart_lock_token' | 'person_present' | (string & {});

/** A wanted time, or one a business proposes (`WindowDTO`). */
export interface DispatchWindow {
  start_at?: string | null;
  end_at?: string | null;
  /** "This week", "Sat Dec 26, 9 to 11 AM": the server's words. */
  label?: string | null;
}

export interface DispatchPhoto {
  id?: string;
  /** Location data already stripped at upload. */
  url: string;
}

/** The job as a business reads it before it quotes (`ScopePacket`, whitelisted keys only). */
export interface ScopePacket {
  schema_version?: number;
  category?: string | null;
  category_label?: string | null;
  /** What invited businesses read; the requester may edit it before sending. */
  summary?: string | null;
  urgency?: 'emergency' | 'soon' | 'flexible' | (string & {}) | null;
  /** The requester's own view: `year_built`, `sqft`. A business's view is banded: `built_decade` ("1970s"), `sqft_about`. */
  home_facts?: {
    home_type?: string | null; year_built?: number | null; stories?: number | null; sqft?: number | null;
    built_decade?: string | null; sqft_about?: number | null;
  } | null;
  photos?: DispatchPhoto[];
  preferred_window?: DispatchWindow | null;
  /** Requester only: the words they typed. */
  prompt?: string | null;
}

export interface BusinessRef {
  id: string;
  name: string;
  username?: string | null;
  avatar_url?: string | null;
}

/** A business the person could ask (spec §5.1 `candidates_preview`, Pool C). */
export interface BusinessCandidate {
  kind: 'business';
  business: BusinessRef;
  rating?: number | null;
  review_count?: number | null;
  license_verified?: boolean;
  distance_miles?: number | null;
  /** "about 2.5 mi" */
  distance_text?: string | null;
  /** Filled only for a business this person paid before: the 1-tap rebook. */
  paid_before?: { last_paid_cents?: number; last_paid_text?: string | null; last_paid_at?: string | null; job_title?: string | null } | null;
  reason?: 'paid_before' | 'licensed' | 'nearby' | (string & {});
  /** One of the server's suggested 2 or 3. */
  preselected?: boolean;
}

/** People who could help (Pools A/B, 2B): a count only, never anyone's name or profile (D2-INV-3). */
export interface PeopleCount {
  kind: 'people';
  eligible_count: number;
}

export type CandidatePreview = BusinessCandidate | PeopleCount | { kind?: string };

export const isBusinessCandidate = (c: CandidatePreview | null | undefined): c is BusinessCandidate =>
  !!c && c.kind === 'business' && !!(c as BusinessCandidate).business?.id && !!(c as BusinessCandidate).business?.name;
export const isPeopleCount = (c: CandidatePreview | null | undefined): c is PeopleCount =>
  !!c && c.kind === 'people' && typeof (c as PeopleCount).eligible_count === 'number';

/** One quote that arrived, for the side-by-side comparison (`DispatchQuoteDTO`). Declines never appear (D2-INV-3). */
export interface DispatchQuote {
  invite_id: string;
  business?: BusinessRef | null;
  rating?: number | null;
  review_count?: number | null;
  license_verified?: boolean;
  quote_id?: string | null;
  /** Wave C's own quote card for the customer (as GET /api/quotes/:id answers `card`). */
  quote_card?: BusinessQuoteCard | null;
  total_cents?: number | null;
  total_text?: string | null;
  deposit_cents?: number | null;
  deposit_text?: string | null;
  scope_notes?: string | null;
  proposed_window?: DispatchWindow | null;
  /** Sent back on approve exactly as received. */
  terms_digest?: string | null;
  room_id?: string | null;
  state?: 'quoted' | 'accepted' | (string & {});
}

export interface DispatchAccess {
  kind?: DispatchAccessKind | null;
  has_instructions?: boolean;
  /** Plain text: the requester always (until wiped), the accepted business only inside its window. */
  instructions?: string | null;
  valid_from?: string | null;
  expires_at?: string | null;
}

export interface DispatchAddress {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
}

/** What this viewer may do now; draw buttons from these, never from the status. */
export interface DispatchActions {
  route?: boolean;
  approve?: boolean;
  cancel?: boolean;
  confirm?: boolean;
  review_home_save?: boolean;
  attention?: boolean;
  mark_in_motion?: boolean;
  report_done?: boolean;
  quote?: boolean;
  decline?: boolean;
  /** 2B: a person asked for a favor or paid help may take it. */
  accept?: boolean;
  /** 2B: a hold of the caller's wants its card (also when one lapsed on booked work): POST /:id/pay. */
  pay?: boolean;
  /** 2B: the one who was paid may give it all back while it isn't paid out. */
  refund?: boolean;
}

/** What a business reads about its own invite (`InviteDTO`). */
export interface DispatchInvite {
  id: string;
  dispatch_id: string;
  business_id?: string | null;
  status: 'sent' | 'quoted' | 'accepted' | 'released' | 'expired' | (string & {});
  /** "Waiting for your quote", "Quote sent", "This request was filled. Thanks for looking at it." */
  status_text?: string | null;
  sent_at?: string | null;
  expires_at?: string | null;
  responded_at?: string | null;
  quote_id?: string | null;
  quote_cents?: number | null;
  quote_text?: string | null;
  deposit_cents?: number | null;
  proposed_window?: DispatchWindow | null;
  /** 2B, a person's invite: the pool, and for paid help the amount offered and what they get after the fee ("You get $38.25"). */
  pool?: 'favor' | 'paid' | (string & {});
  offer_cents?: number | null;
  offer_text?: string | null;
  what_you_get_text?: string | null;
}

/** One dispatch, serialized for the caller's role (spec §5.1 GET /:id, D2-INV-2). */
export interface DispatchDTO {
  id: string;
  viewer_role?: 'requester' | 'invited' | 'fulfiller' | 'released' | (string & {});
  dispatch_kind?: 'service' | 'item' | (string & {});
  route_mode?: string | null;
  license_required?: boolean;
  /** "Camas, WA": all an invited business ever sees of where. */
  area_label?: string | null;
  scope?: ScopePacket | null;
  created_at?: string;
  updated_at?: string;

  // The requester and the accepted business:
  status?: DispatchStatus;
  /** One calm line for this viewer ("Waiting for quotes", "Scheduled for Sat Dec 26"). */
  status_text?: string | null;
  scheduled_window?: DispatchWindow | null;
  price_cents?: number | null;
  price_text?: string | null;
  deposit_cents?: number | null;
  deposit_text?: string | null;
  linked_quote_id?: string | null;
  room_id?: string | null;
  completion_proof?: { notes?: string | null; media?: DispatchPhoto[]; reported_at?: string | null } | null;
  attention?: { opened_at?: string | null; support_url?: string | null } | null;
  /** What happens by itself without an answer to finished work, and when; what support decided. Whole sentences for this viewer. */
  confirm_note?: string | null;
  support_note?: string | null;
  /** A paid deposit: how to call the job off, or that it goes back. */
  money_note?: string | null;

  // The requester only:
  home_id?: string | null;
  routing_expires_at?: string | null;
  /** Whom they chose to ask, exactly as sent: static, with no status. */
  invited_businesses?: BusinessRef[];
  /** Only quotes that arrived and still stand. */
  quotes?: DispatchQuote[];
  fulfiller?: BusinessRef | null;
  /** Approved, the deposit still to pay (Wave C's deposit sheet for `pay.invoice_id`). */
  pending_approval?: { invite_id: string; pay?: { invoice_id: string; amount_cents: number; amount_text: string } | PaymentSheet | null } | null;
  home_log_id?: string | null;
  terms_digest?: string | null;

  // An invited or released business only:
  invite?: DispatchInvite | null;
  /** 2B, a person asked to help (invited view): the pool, the amount offered and what they would get after the fee. */
  pool?: 'favor' | 'paid' | (string & {});
  offer_cents?: number | null;
  offer_text?: string | null;
  what_you_get_text?: string | null;

  // 2B. The person who took a person-pool request (first name and last initial), once someone accepted:
  fulfiller_person?: { id: string; name: string; avatar_url?: string | null } | null;
  /** The card holds or charges on the dispatch rail, for payer and payee (as built: an array, one per role). */
  payment?: DispatchPayment[] | DispatchPayment | null;
  /** A Crew Day this home is part of: never anything about the other homes. `approve_by` while a moved day waits. */
  crew_day?: { group_id: string; window?: DispatchWindow | null; text?: string | null; approve_by?: string | null } | null;

  // The requester always; the accepted business only while the job is on, inside its window:
  address?: DispatchAddress | null;
  access?: DispatchAccess | null;
  // The accepted business, from scheduled on:
  customer?: { id: string; name: string; avatar_url?: string | null } | null;
  distance_miles?: number | null;
  distance_text?: string | null;

  actions?: DispatchActions;
}

export interface StorefrontHandoff {
  username: string;
  business?: BusinessRef | null;
  items?: { id: string; name: string; price_cents?: number | null; price_text?: string | null; image_url?: string | null; deep_link?: string | null }[];
  /** "/b/<username>?order=1&source=dispatch": Wave D's own page. */
  deep_link?: string | null;
}

/** POST /draft, and GET /:id for the requester while it is still a draft. */
export interface DispatchDraftAnswer {
  dispatch: DispatchDTO;
  suggested_route?: DispatchSuggestedRoute;
  license_required?: boolean;
  candidates_preview?: CandidatePreview[];
  storefront_handoff?: StorefrontHandoff | null;
  classification?: { category?: string; category_label?: string; dispatch_kind?: string; confidence?: string; source?: string } | null;
  /** Paid help: what people near you ask for this, as a range, only when enough of them said. */
  price_hint?: { low_cents?: number; high_cents?: number; text?: string | null } | null;
  /** A crew already coming near this home (2B Crew Days): join the same day. Never which homes or how many. */
  crew_day?: { group_id: string; business?: BusinessRef | null; window?: DispatchWindow | null; text?: string | null } | null;
  /** Nobody to suggest: a calm, ready-to-post ask for Pulse (D2-INV-4). */
  fallback?: { kind: 'pulse_ask' | (string & {}); text?: string | null } | null;
}

/**
 * One photo for a draft or a job's proof: the existing upload (POST /api/files/upload) as a `dispatch_photo`, stored
 * under a name that says nobody, its location and camera data stripped. Its `file.id` goes in `photo_file_ids` /
 * `media_file_ids` (any other upload is refused: 422 FILE_NOT_USABLE).
 */
export const uploadPhoto = (file: File) =>
  uploadFile<{ file: { id: string; url: string } }>('/api/files/upload', file, { file_type: 'dispatch_photo' });

// ---- The requester ----

/**
 * Turns words (and photos) into a draft the person checks before anything is sent. The same `client_request_id` is
 * the same draft. 403 VERIFIED_HOME_REQUIRED, 409 REQUEST_REUSED, 404 while off.
 */
export const draft = (data: {
  prompt: string;
  dispatch_kind?: 'service' | 'item';
  home_id?: string | null;
  /** files.upload ids (POST /api/files/upload): the caller's own images, ≤ 6. */
  photo_file_ids?: string[];
  rebook_business_id?: string | null;
  client_request_id: string;
}) => post<DispatchDraftAnswer>(`${base}/draft`, data);

/**
 * Sends the draft: to the 1–3 businesses the person approved; or (2B) privately to people who opted in to help
 * (`route_mode`, a `preferred_window` required; paid help first answers `pay`, the card hold to confirm, then the same
 * call again); or as a Crew Day (`crew_day: true` with one business, or `crew_day_group_id` to join one). Nothing is
 * sent before this. 422 CANDIDATE_NOT_ELIGIBLE / NOT_AVAILABLE, 409 PAYMENT_NOT_AUTHORIZED (+`pay`), CREW_DAY_FULL / CLOSED.
 */
export const route = (dispatchId: string, data: {
  selected_business_ids?: string[];
  scope_edits?: { summary?: string; urgency?: string | null; category?: string };
  preferred_window?: DispatchWindow | null;
  route_mode?: 'favor' | 'individual_paid';
  offer_cents?: number;
  crew_day?: boolean;
  crew_day_group_id?: string;
}) => post<{ dispatch: DispatchDTO; pay?: PaymentSheet | null }>(`${one(dispatchId)}/route`, data);

export interface DispatchPage {
  dispatches: DispatchDTO[];
  next_cursor?: string | null;
}

/** Drafts are never listed. */
export const listMine = (params: { status?: 'active' | 'closed'; cursor?: string | null; limit?: number } = {}) =>
  get<DispatchPage>(`${base}/mine`, { ...params, cursor: params.cursor || undefined });

/** The whole draft answer again while it is a draft; `{ dispatch }` after. `businessId` for a team member. */
export const getDispatch = (dispatchId: string, businessId?: string | null) =>
  get<Partial<DispatchDraftAnswer> & { dispatch: DispatchDTO }>(one(dispatchId), asBusiness(businessId));

/**
 * Picks one quote. `pay` set: the quote asks a deposit, paid with Wave C's own deposit sheet for `pay.invoice_id`;
 * the dispatch is scheduled once it lands. Safe to repeat with the same body. 409 TERMS_CHANGED / ALREADY_APPROVED
 * (with the dispatch as it now is), 503 ACCESS_KEY_MISSING (send it without the note).
 */
export const approve = (dispatchId: string, data: {
  /** Left out to re-approve a moved Crew Day (`changed → scheduled`) with its new digest. */
  invite_id?: string;
  terms_digest: string;
  access_kind?: DispatchAccessKind | null;
  access_instructions?: string | null;
  client_request_id: string;
}) => post<{ dispatch: DispatchDTO; pay?: { invoice_id: string; amount_cents: number; amount_text: string } | PaymentSheet | null }>(`${one(dispatchId)}/approve`, data);

/** A Wave C deposit invoice (2A) or a card hold on the dispatch rail (2B Crew Day). */
export const isPaymentSheet = (pay: unknown): pay is PaymentSheet =>
  !!pay && typeof (pay as PaymentSheet).client_secret === 'string' && !!(pay as PaymentSheet).client_secret;

/**
 * Sets or replaces the access note once a quote is approved (503 ACCESS_KEY_MISSING), or `{ revoke: true }`: the note
 * is wiped and the access window ends now, so the address locks for the business too, without cancelling anything.
 */
export const setAccess = (dispatchId: string, data: { access_kind: DispatchAccessKind; access_instructions?: string | null } | { revoke: true }) =>
  post<{ dispatch: DispatchDTO }>(`${one(dispatchId)}/access`, data);

/** Confirming work keeps the receipt private. */
export const confirm = (dispatchId: string) => post<{ dispatch: DispatchDTO }>(`${one(dispatchId)}/confirm`, {});

export interface DispatchHomePreview {
  saved: false;
  home_id: string;
  review: string;
  service: string;
  confirmed_at: string;
  other_readers: number;
}

export const previewHomeSave = (dispatchId: string) =>
  get<DispatchHomePreview | { saved: true }>(`${one(dispatchId)}/home-save`);

export const saveToHome = (dispatchId: string, review: string) =>
  post<{ saved: true }>(`${one(dispatchId)}/home-save`, { save: true, review });

/** "Something's wrong", one tap: the team is told and what can be held is held; `attention.support_url` takes the words. */
export const attention = (dispatchId: string, businessId?: string | null) =>
  post<{ dispatch: DispatchDTO }>(`${one(dispatchId)}/attention`, asBusiness(businessId));

/** Why somebody called off their own request, if they said: only they read it again, in `status_text`. */
export type DispatchCancelReason = 'changed_plans' | 'found_someone_else' | 'too_expensive' | 'other';

/** 409 DEPOSIT_PAID (with `room_id`): the business refunds a paid deposit; message it, or use attention. */
export const cancel = (dispatchId: string, businessId?: string | null, reason?: DispatchCancelReason | null) =>
  post<{ dispatch: DispatchDTO }>(`${one(dispatchId)}/cancel`, { ...asBusiness(businessId), ...(reason ? { reason } : {}) });

// ---- 2B: the dispatch payment rail (sold_type 'dispatch') ----

/** What the existing Stripe payment sheet needs for a hold. */
export interface PaymentSheet {
  payment_id: string;
  client_secret: string;
  payment_intent_id?: string;
  amount_cents: number;
  amount_text?: string | null;
  customer_id?: string | null;
  ephemeral_key?: string | null;
  publishable_key?: string | null;
}

/** The dispatch's price hold (as built `payment` is an array; older answers sent one object). */
export const pricePayment = (payment: DispatchDTO['payment']): DispatchPayment | null =>
  (Array.isArray(payment) ? payment.find((p) => !p?.role || p.role === 'price') ?? payment[0] ?? null : payment ?? null);

export interface DispatchPayment {
  role?: 'price' | 'rent_fee' | 'deposit' | (string & {});
  state?: 'none' | 'pending' | 'authorized' | 'capture_pending' | 'captured' | 'released' | 'refunded_part' | 'refunded' | 'frozen' | 'disputed' | (string & {});
  amount_cents?: number;
  amount_text?: string | null;
  captured_cents?: number;
  refunded_cents?: number;
  /** What became of a refund that this person's bank sent back; shown under the amount. */
  refund_note?: string | null;
  hold_expires_at?: string | null;
  payout_after?: string | null;
  fee_cents?: number;
  payee_gets_cents?: number;
  payee_gets_text?: string | null;
  paid_out?: boolean;
}

/** The hold this dispatch waits on from the caller (`pay: null` when nothing is owed). */
export const pay = (dispatchId: string) => post<{ dispatch: DispatchDTO; pay: PaymentSheet | null }>(`${one(dispatchId)}/pay`, {});
/** The helper (or a crew with `finance.manage`) gives the whole payment back while it isn't paid out: `refunded`. */
export const refund = (dispatchId: string, businessId?: string | null) =>
  post<{ dispatch: DispatchDTO }>(`${one(dispatchId)}/refund`, asBusiness(businessId));

/** Asks Stripe now (for a late webhook) and moves the dispatch on once the hold is authorized. */
export const payConfirm = (dispatchId: string) => post<{ dispatch: DispatchDTO }>(`${one(dispatchId)}/pay/confirm`, {});

// ---- 2B: "Ways I Can Help" (private: nobody but the person reads it) ----

export interface HelperSection {
  enabled?: boolean;
  categories?: string[];
  radius_miles?: number;
  monthly_cap?: number;
  month_count?: number;
  cap_reached?: boolean;
}

export interface HelperPreferences {
  paused?: boolean;
  can_help?: boolean;
  needs?: ('verified_home' | 'adult' | (string & {}))[];
  favors?: HelperSection;
  /** Exactly `{ available: false }` while paid help is off for this person: draw no paid section. */
  paid?: HelperSection & {
    available?: boolean;
    rate_guidance?: Record<string, { kind: 'hourly' | 'flat'; cents: number; text?: string | null }>;
    can_enable?: boolean;
    needs?: ('phone' | 'payouts' | (string & {}))[];
  };
  quiet_hours?: { start_local: string; end_local: string } | null;
  /** 0 = Sunday; empty = any time. */
  availability_windows?: { days: number[]; start_local: string; end_local: string }[];
  category_options?: { favors?: { key: string; label: string }[]; paid?: { key: string; label: string }[] };
  updated_at?: string | null;
}

export interface HelperPreferencesPatch {
  paused?: boolean;
  favors?: { enabled?: boolean; categories?: string[]; radius_miles?: number; monthly_cap?: number };
  paid?: { enabled?: boolean; categories?: string[]; radius_miles?: number; monthly_cap?: number; rate_guidance?: Record<string, { kind: 'hourly' | 'flat'; cents: number }> };
  quiet_hours?: { start_local: string; end_local: string } | null;
  availability_windows?: { days: number[]; start_local: string; end_local: string }[];
}

export const getHelperPreferences = () => get<{ preferences: HelperPreferences }>(`${base}/helper-preferences`);
/** 403 VERIFIED_HOME_REQUIRED / ADULTS_ONLY, 409 PHONE_VERIFICATION_REQUIRED / PAYOUTS_NOT_READY, 422 CATEGORY_NOT_ALLOWED / NOT_AVAILABLE. */
export const putHelperPreferences = (data: HelperPreferencesPatch) => put<{ preferences: HelperPreferences }>(`${base}/helper-preferences`, data);
/** "I'm 18 or older", once (the confirmation Pulse and Moments already use). 403 AGE_NOT_ELIGIBLE. */
export const confirmAdult = () => post<{ attested_at: string }>('/api/pulse/adult-attestation', {});

/**
 * A short time a helper chose to be asked about tasks needed right away, apart from every other choice (T06). Details
 * are there only while it is active. `eligibility_unknown`: it is on, and the server couldn't check whether it still holds.
 */
export interface UrgentWindow {
  revision: number;
  /** "Ways I Can Help" was saved once: without it nothing can be turned on. */
  configured: boolean;
  paused: boolean;
  enabled: boolean;
  active: boolean;
  eligibility_unknown?: boolean;
  home_id?: string;
  until?: string;
  radius_miles?: number;
  categories?: string[];
  channels?: ('in_app' | 'push')[];
}
export const getUrgentWindow = () => get<UrgentWindow>(`${base}/urgent-window`);
/** Start or stop it at the revision that was read. 409 URGENT_WINDOW_CHANGED, 403 URGENT_NOT_ELIGIBLE, 503 when it can't be confirmed. */
export const putUrgentWindow = (data: { expected_account_id: string; expected_revision: number } & (
  | { enabled: false }
  | { enabled: true; home_id: string; until: string; radius_miles: number; categories: string[]; channels: ('in_app' | 'push')[] }
)) => put<{ revision: number }>(`${base}/urgent-window`, data);

/** First accept wins (a person's free favor or paid help). 409 INVITE_CLOSED ("Someone else already took this one."), MONTHLY_CAP_REACHED. */
export const acceptInvite = (inviteId: string) =>
  post<{ dispatch: DispatchDTO; invite: DispatchInvite }>(`${base}/invites/${encodeURIComponent(inviteId)}/respond`, { action: 'accept' });

// ---- 2B: Crew Days (the crew's side) ----

export interface CrewDay {
  group_id: string;
  window?: DispatchWindow | null;
  category_label?: string | null;
  homes?: { dispatch_id: string; area_label?: string | null; status?: DispatchStatus; price_text?: string | null; distance_text?: string | null }[];
}
export const getCrewDay = (groupId: string, businessId: string) =>
  get<{ crew_day: CrewDay }>(`${base}/crew-days/${encodeURIComponent(groupId)}`, { business_id: businessId });
/** Weather: every scheduled home's dispatch becomes `changed` with the new window, for each home to re-approve. */
export const rescheduleCrewDay = (groupId: string, data: { business_id: string; window: DispatchWindow; reason?: string | null }) =>
  post<{ crew_day: CrewDay }>(`${base}/crew-days/${encodeURIComponent(groupId)}/reschedule`, data);

// ---- A business: its private invites and its jobs ----

/** An invite in the business's list (`DispatchInviteCard`): the area and the allowed facts only. */
export interface DispatchInviteCard extends DispatchInvite {
  category?: string | null;
  category_label?: string | null;
  summary?: string | null;
  area_label?: string | null;
  distance_text?: string | null;
  urgency?: ScopePacket['urgency'];
  preferred_window?: DispatchWindow | null;
  photo_count?: number | null;
  license_required?: boolean;
  /** "/app/dispatch/<dispatch_id>?business_id=<business_id>" */
  deep_link?: string | null;
  /** 2B: a person's invite (no business): which pool, the amount offered and what they would get after the fee. */
  pool?: 'favor' | 'paid' | (string & {});
  offer_cents?: number | null;
  offer_text?: string | null;
  what_you_get_text?: string | null;
  /** 2B: a Crew Day invite to a crew (a count of the invites it holds itself). */
  crew_day?: { group_id: string; home_count?: number; window?: DispatchWindow | null } | null;
}

/** `sent` and `quoted` only, newest first. */
export const listMyInvites = (params: { business_id?: string | null; cursor?: string | null; limit?: number } = {}) =>
  get<{ invites: DispatchInviteCard[]; next_cursor?: string | null }>(`${base}/invites/mine`, {
    ...asBusiness(params.business_id),
    ...(params.cursor ? { cursor: params.cursor } : {}),
    ...(params.limit ? { limit: params.limit } : {}),
  });

/** The jobs this business was chosen for (the `fulfiller` role): where On my way and Done live. */
export const listMyJobs = (params: { business_id?: string | null; status?: 'active' | 'closed'; cursor?: string | null; limit?: number } = {}) =>
  get<DispatchPage>(`${base}/jobs/mine`, {
    ...asBusiness(params.business_id),
    ...(params.status ? { status: params.status } : {}),
    ...(params.cursor ? { cursor: params.cursor } : {}),
    ...(params.limit ? { limit: params.limit } : {}),
  });

/** A quote for an invite: spec §5.2's keys, and the Wave C quote form's own beside them. */
export interface InviteQuote {
  action: 'quote';
  /** The whole price; with `line_items`, their sum plus `tax_cents`. */
  quote_cents: number;
  deposit_cents?: number;
  quote_scope_notes?: string | null;
  proposed_window?: { start_at: string; end_at: string } | null;
  title?: string;
  line_items?: LineItem[];
  tax_cents?: number;
  expires_at?: string | null;
  client_request_id?: string;
  quote_id?: string;
}

/** Decline is one tap and asks nothing; nothing the requester can read changes. 409 INVITE_CLOSED. */
export const declineInvite = (inviteId: string, businessId?: string | null) =>
  post<{ ok: true }>(`${base}/invites/${encodeURIComponent(inviteId)}/respond`, { action: 'decline', ...asBusiness(businessId) });

/**
 * What a quote for this invite would cost the requester and pay the business (addendum 2A.Q): Wave C's preview answer,
 * priced on the server for the real requester (who is never named). Nothing is written; 409 INVITE_CLOSED once closed.
 */
export const previewInvite = (inviteId: string, data: {
  quote_cents: number;
  deposit_cents?: number;
  tax_cents?: number;
  line_items?: LineItem[];
}, businessId?: string | null) =>
  post<BusinessQuotePreview>(`${base}/invites/${encodeURIComponent(inviteId)}/preview`, { ...data, ...asBusiness(businessId) });

/** Sends a real Wave C quote to the requester (sent again on a quoted invite, it replaces it). */
export const quoteInvite = (inviteId: string, data: Omit<InviteQuote, 'action'>, businessId?: string | null) =>
  post<{ dispatch: DispatchDTO; invite: DispatchInvite; quote_card?: BusinessQuoteCard | null }>(
    `${base}/invites/${encodeURIComponent(inviteId)}/respond`, { action: 'quote', ...data, ...asBusiness(businessId) });

/** The business doing the job: on its way, then done with proof (`media_file_ids` from POST /api/files/upload). */
export const setStatus = (dispatchId: string, data: {
  status: 'in_motion' | 'reported_done';
  completion_proof?: { media_file_ids?: string[]; notes?: string | null };
}, businessId?: string | null) =>
  post<{ dispatch: DispatchDTO }>(`${one(dispatchId)}/status`, { ...data, ...asBusiness(businessId) });
