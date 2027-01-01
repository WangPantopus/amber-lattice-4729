// ============================================================
// FASTER HOME VERIFICATION (FASTVERIFY)
// ============================================================
// The verify sheet's choices and the fast checks. Everything here is behind
// database flags: while `home_fast_verify` is off the server answers 404
// FAST_CHECK_OFF, and the apps keep today's verify sheet and pages.

import { get, post } from '../client';

/** How far the person's verification at this Home goes. */
export type VerifyLevel = 'none' | 'added' | 'fast' | 'proven';
/** A fast check's kind, as the server names it. */
export type FastCheckKind = 'phone' | 'id' | 'location' | 'document';
export type VerifyOptionId = 'phone' | 'id' | 'location' | 'document' | 'mail' | 'landlord';
export type VerifyOptionReason = 'OFF' | 'NEEDS_CLAIM' | 'ONE_HOME' | 'LIMIT' | 'APP_ONLY' | 'IN_REVIEW' | 'UNAVAILABLE';

export interface VerifyOption {
  id: VerifyOptionId;
  available: boolean;
  reason: VerifyOptionReason | null;
  /** Document only: true when the photo is read at once (the Bill check); false for today's reviewed upload. */
  fast?: boolean;
}

export interface FastCheckStanding {
  kind: FastCheckKind;
  at: string;
  expires_at: string;
  recheck_due_at: string | null;
}

// ── Confirm a home without documents (VERIFY2, `home_verify_v2`) ─────────────
// The server adds these only when the app asked for `v=2` and the switch is on for the person. `version === 2` is
// the apps' only test for the new screens; with any other answer they show today's.

/** Where an owner's ID and title check stands. */
export type OwnerCheckState = 'can_start' | 'id_needed' | 'id_processing' | 'checking_title' | 'waiting' | 'person_review' | 'confirmed';
export interface OwnerCheck {
  claim_id: string | null;
  state: OwnerCheckState;
  id_check_available: boolean;
  /** `waiting` only: when the owner's tools open. */
  opens_at: string | null;
  title: 'matched' | 'no_match' | 'unavailable' | null;
  /** `person_review`: a person can't decide without a deed or bill, and none is in yet. */
  needs_document: boolean;
}
/** The county recorded a sale after the person was verified: do they still live here? */
export interface SaleQuestion {
  /** YYYY-MM-DD */
  sale_date: string;
  answer_by: string | null;
  /** They said yes, and a check still has to pass. The question goes away once one does. */
  answer: 'still_here' | null;
}
export interface VerifyEvidence { kind: FastCheckKind; at: string }
export interface NightCheck { due_at: string; from_hour: number; to_hour: number; time_zone: string }

export interface VerifyOptions {
  /** 2 when the new screens are on for this person; absent otherwise. */
  version?: 2;
  /** The main button's check: the first one available. */
  primary?: 'phone' | 'id' | 'location' | 'document' | null;
  /** Checks that passed and still stand. */
  evidence?: VerifyEvidence[];
  night_check?: NightCheck | null;
  sale_question?: SaleQuestion | null;
  /** Null unless the person says they own the home. */
  owner?: OwnerCheck | null;
  home_id: string;
  level: VerifyLevel;
  fast: FastCheckStanding | null;
  options: VerifyOption[];
  /** Add Home in two steps (`home_short_add`). */
  short_add_home: boolean;
  /** The card's QR picture and "This wasn't me" (`home_postcard_scan`). */
  postcard_scan: boolean;
  /** How and when the person was verified here, for "by {kind} · {date}" (null below `fast`). */
  verified_by?: 'mail' | 'document' | 'landlord' | 'phone' | 'id' | 'location' | 'bill' | null;
  verified_at?: string | null;
  /** True at level `fast`: residency letters and home Mail need a mailed code. */
  needs_mail?: boolean;
}

/** The order the apps draw the choices in. */
export const VERIFY_OPTION_ORDER: VerifyOptionId[] = ['phone', 'id', 'location', 'document', 'mail', 'landlord'];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** True when the server's answer has the shape the sheet needs; anything else keeps today's sheet. */
export function isVerifyOptions(value: unknown, homeId: string): value is VerifyOptions {
  if (!isObject(value) || typeof value.home_id !== 'string' || value.home_id.toLowerCase() !== homeId.toLowerCase()) return false;
  if (!['none', 'added', 'fast', 'proven'].includes(String(value.level)) || !Array.isArray(value.options)) return false;
  if (value.fast !== null && value.fast !== undefined
    && (!isObject(value.fast) || typeof value.fast.kind !== 'string' || typeof value.fast.at !== 'string')) return false;
  return value.options.every((o) => isObject(o) && typeof o.id === 'string' && typeof o.available === 'boolean');
}

const OWNER_STATES: OwnerCheckState[] = ['can_start', 'id_needed', 'id_processing', 'checking_title', 'waiting', 'person_review', 'confirmed'];
const CHECK_KINDS: FastCheckKind[] = ['phone', 'id', 'location', 'document'];
const isDate = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** An owner's check as the server sent it, or null when there is none or this build doesn't know its state. */
export function readOwnerCheck(value: unknown): OwnerCheck | null {
  if (!isObject(value) || !OWNER_STATES.includes(value.state as OwnerCheckState)) return null;
  const title = value.title;
  return {
    claim_id: typeof value.claim_id === 'string' ? value.claim_id : null,
    state: value.state as OwnerCheckState,
    id_check_available: value.id_check_available === true,
    opens_at: isDate(value.opens_at) ? value.opens_at : null,
    title: title === 'matched' || title === 'no_match' || title === 'unavailable' ? title : null,
    needs_document: value.needs_document === true,
  };
}

/** The version 2 fields, each dropped when this build can't read it; none of them without `version: 2`. */
function readVersion2(answer: Record<string, unknown>): Partial<VerifyOptions> {
  if (answer.version !== 2) {
    return { version: undefined, primary: undefined, evidence: undefined, night_check: undefined, sale_question: undefined, owner: undefined };
  }
  const night = answer.night_check;
  const sale = answer.sale_question;
  return {
    version: 2,
    primary: CHECK_KINDS.includes(answer.primary as FastCheckKind) ? answer.primary as FastCheckKind : null,
    evidence: (Array.isArray(answer.evidence) ? answer.evidence : [])
      .filter((e): e is VerifyEvidence => isObject(e) && CHECK_KINDS.includes(e.kind as FastCheckKind) && isDate(e.at)),
    night_check: isObject(night) && isDate(night.due_at) ? night as unknown as NightCheck : null,
    sale_question: isObject(sale) && typeof sale.sale_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(sale.sale_date)
      ? { sale_date: sale.sale_date, answer_by: isDate(sale.answer_by) ? sale.answer_by : null, answer: sale.answer === 'still_here' ? 'still_here' : null }
      : null,
    owner: readOwnerCheck(answer.owner),
  };
}

/**
 * GET /api/homes/:id/verify-options?v=2. Null while the server has the faster
 * verification off (404 FAST_CHECK_OFF), or when it is older than this
 * build: the caller keeps today's screens.
 */
export async function getVerifyOptions(homeId: string): Promise<VerifyOptions | null> {
  try {
    const answer = await get<unknown>(`/api/homes/${encodeURIComponent(homeId)}/verify-options`, { v: 2 });
    if (!isVerifyOptions(answer, homeId)) return null;
    return { ...answer, fast: answer.fast ?? null, short_add_home: answer.short_add_home === true, postcard_scan: answer.postcard_scan === true,
      ...readVersion2(answer as unknown as Record<string, unknown>) };
  } catch (error) {
    const status = (error as { statusCode?: number } | null)?.statusCode;
    if (status === 404) return null;
    throw error;
  }
}

/** The available choices, in the order the apps draw them. */
export function availableVerifyOptions(options: VerifyOptions | null | undefined): VerifyOptionId[] {
  if (!options) return [];
  return VERIFY_OPTION_ORDER.filter((id) => options.options.some((o) => o.id === id && o.available));
}

/** A choice's reason, when the server lists it but it can't be used now. */
export function verifyOptionReason(options: VerifyOptions | null | undefined, id: VerifyOptionId): VerifyOptionReason | null {
  return options?.options.find((o) => o.id === id)?.reason ?? null;
}

// ── The card's QR picture: "This wasn't me" (home_postcard_scan) ──────────────

/**
 * POST /api/public/postcard-report, with nobody signed in. The server answers
 * `{ recorded: true }` whatever the input, so the answer says nothing about the home.
 */
export async function reportPostcard(homeId: string, code: string): Promise<{ recorded: boolean }> {
  return post<{ recorded: boolean }>('/api/public/postcard-report', { home_id: homeId, code });
}

// ── Phone number (home_fast_verify_phone) ────────────────────────────────────

export interface PhoneCheckStart { sent: boolean; resend_after_s: number }
export interface PhoneCheckResult { result: 'verified' | 'no_match' | 'wrong_code'; level: VerifyLevel; tries_left?: number }

/** POST /api/homes/:id/fast-check/phone/start: texts a code. Name fields only when the account is in someone else's name. */
export async function startPhoneCheck(homeId: string, body: { phone: string; account_first_name?: string; account_last_name?: string }): Promise<PhoneCheckStart> {
  return post<PhoneCheckStart>(`/api/homes/${encodeURIComponent(homeId)}/fast-check/phone/start`, body);
}

/** POST /api/homes/:id/fast-check/phone/verify: the code, then the records question. */
export async function verifyPhoneCheck(homeId: string, body: { phone: string; code: string; account_first_name?: string; account_last_name?: string }): Promise<PhoneCheckResult> {
  return post<PhoneCheckResult>(`/api/homes/${encodeURIComponent(homeId)}/fast-check/phone/verify`, body);
}

// ── ID with a selfie, for residents (VERIFY2) ────────────────────────────────

export type IdCheckState = 'none' | 'started' | 'processing' | 'try_again' | 'verified' | 'no_match';

/** POST /api/homes/:id/fast-check/id/start: Stripe's page for the ID and selfie; it returns to /app/homes?id_check=<homeId>. */
export async function startIdCheck(homeId: string): Promise<{ verification_url: string | null }> {
  return post<{ verification_url: string | null }>(`/api/homes/${encodeURIComponent(homeId)}/fast-check/id/start`, { platform: 'web' });
}

/** GET /api/homes/:id/fast-check/id: where the check stands, after the server read Stripe again. */
export async function getIdCheck(homeId: string): Promise<{ state: IdCheckState; level: VerifyLevel }> {
  return get<{ state: IdCheckState; level: VerifyLevel }>(`/api/homes/${encodeURIComponent(homeId)}/fast-check/id`);
}

// ── The people at the home, when an owner's wait starts (VERIFY2) ────────────

export type OwnerNoticeState = 'waiting' | 'objected' | 'closed';
export type OwnerObjectionReason = 'not_the_owner' | 'dont_know' | 'other';

/** GET …/owner-notice: 404 for anyone without current access, and for the claimant. */
export async function getOwnerNotice(homeId: string, claimId: string): Promise<{ state: OwnerNoticeState; opens_at: string | null }> {
  return get(`/api/homes/${encodeURIComponent(homeId)}/ownership-claims/${encodeURIComponent(claimId)}/owner-notice`);
}

/** POST …/objection: the wait stops and a person at Pantopus decides. Repeating it answers the same. */
export async function objectToOwner(homeId: string, claimId: string, body: { reason: OwnerObjectionReason; note?: string }): Promise<{ received: boolean }> {
  return post(`/api/homes/${encodeURIComponent(homeId)}/ownership-claims/${encodeURIComponent(claimId)}/objection`, body);
}

// ── After a recorded sale (VERIFY2) ──────────────────────────────────────────

/** POST /api/homes/:id/sale-answer. `leave`: open the leave-this-home step; nothing was removed. */
export async function answerSaleQuestion(homeId: string, answer: 'still_here' | 'moved_out'): Promise<{ level?: VerifyLevel; needs_check?: boolean; leave?: boolean }> {
  return post(`/api/homes/${encodeURIComponent(homeId)}/sale-answer`, { answer });
}
