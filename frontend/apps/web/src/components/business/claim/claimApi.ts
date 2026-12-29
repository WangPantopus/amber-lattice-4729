import * as api from '@pantopus/api';

// The claim, business file and trust routes (fast business onboarding contract §5). Shapes are the contract's; a
// field the server leaves out stays undefined. Every route answers 404 while its switch is off for the person.

export type ProofKind = 'registry_phone' | 'catalog_phone' | 'domain_email' | 'dns_txt' | 'mail_code' | 'document';

export interface FindResult {
  candidate_id: string;
  source: 'public_record' | 'catalog' | 'map_place';
  source_label: string;
  kind: string;
  name: string;
  category: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  distance_m: number | null;
  licence: string | null;
  status: string | null;
  since: number | null;
  phone_display: string | null;
  phone_masked: boolean;
  website_domain: string | null;
  checked_on: string | null;
  already_claimed: boolean;
  claimed_by_this_business: boolean;
  also?: { candidate_id: string; source_label: string }[];
  maybe_also?: { candidate_id: string; name: string; source_label: string; reason: string }[];
  available_proofs: ProofKind[];
}

export interface FindAnswer {
  results: FindResult[];
  sources?: { records?: 'ok' | 'unavailable'; catalog?: 'ok' | 'unavailable'; map?: 'ok' | 'unavailable' };
}

export interface PrefillField {
  key: string;
  value: unknown;
  source: string;
  source_label: string;
  checked_on?: string | null;
  official?: boolean;
}

/** The business's own answer to an official line (plan rule 3: owners can respond to bad news). */
export interface OwnerResponse {
  text: string;
  at: string | null;
}

export interface TrustLine {
  kind: string;
  text: string;
  state: 'good' | 'warn' | 'bad';
  source_label: string;
  checked_on: string | null;
  response?: OwnerResponse | null;
}

export interface SuggestedHour {
  day_of_week: number;
  open_time: string | null;
  close_time: string | null;
  is_closed: boolean;
  source: string;
  source_label: string;
}

export interface SuggestedItem {
  name: string;
  kind: string;
  price_cents: number | null;
  description: string | null;
  source: string;
  source_label: string;
}

export interface EnrichPreview {
  candidate_id: string;
  fields: PrefillField[];
  official: TrustLine[];
  suggested_hours: SuggestedHour[];
  suggested_catalog_items: SuggestedItem[];
  suggested_categories: string[];
  suggested_entity_type: string | null;
  location: {
    street: string | null;
    city: string | null;
    state: string | null;
    zipcode: string | null;
    lat: number | null;
    lng: number | null;
    home_like: boolean;
    service_area_suggested: boolean;
  } | null;
  website: { url: string | null; fetched: boolean; reason: string | null } | null;
}

export interface CodeSent {
  evidence_id: string;
  method: ProofKind;
  channel?: 'sms' | 'call';
  target_hint?: string;
  expires_at?: string;
  resend_after_s?: number;
  sends_left_today?: number;
}

export interface DnsStarted {
  evidence_id: string;
  method: 'dns_txt';
  domain: string;
  txt_record: string;
  meta_tag: string;
  expires_at?: string;
}

export interface MailStarted {
  evidence_id: string;
  method: 'mail_code';
  address_hint: string;
  expected_by: string | null;
  resend_after_s?: number;
}

export interface ClaimResult {
  verified: boolean;
  verification_status: 'government_verified' | 'document_verified';
  identity_verification_tier: string;
  linked: { record_id: string | null; catalog_id: string | null };
  filled: string[];
  business: { id: string; username: string; name: string; is_published: boolean };
  /** A 501(c)(3) approved by its EIN on the IRS list at the same time. */
  nonprofit_verified?: boolean;
}

export interface ClaimStatus {
  verification_status: string | null;
  identity_verification_tier: string | null;
  linked_records: unknown[];
  catalog_ids: Record<string, string | null> | null;
  pending: { evidence_id: string; method: ProofKind; target_hint: string | null; expires_at: string | null }[];
}

/**
 * The ids a proof is sent with. A result can fold a public record and its business listing into one (`also`); the
 * phone proofs name the one whose phone they call (the record's for registry_phone, the listing's for catalog_phone),
 * and the email, website and postcard proofs send both, so the server checks the record's and the listing's website
 * and street together, as /find did when it offered them.
 */
export function proofTarget(
  candidate: Pick<FindResult, 'candidate_id' | 'source' | 'also'>,
  method: ProofKind,
): { record_id?: string; catalog_id?: string } {
  const ids = [candidate.candidate_id, ...(candidate.also || []).map((a) => a.candidate_id)];
  const record = ids.find((id) => id.startsWith('rec:'));
  const listing = ids.find((id) => id.startsWith('cat:') || id.startsWith('osm:'));
  if (method === 'registry_phone') return record ? { record_id: record } : { catalog_id: candidate.candidate_id };
  if (method === 'catalog_phone') return listing ? { catalog_id: listing } : { record_id: candidate.candidate_id };
  return { ...(record ? { record_id: record } : {}), ...(listing ? { catalog_id: listing } : {}) };
}

export const findBusinesses = (params: {
  q: string;
  lat?: number;
  lng?: number;
  state?: string;
  city?: string;
  business_id?: string;
}, signal?: AbortSignal) => api.get<FindAnswer>('/api/businesses/find', params, { signal });

/** One candidate by its id (the business map's "Claim it", `cat:<pantopus_id>`): Find's own answer holding exactly it, or none. */
export const findCandidate = (candidate: string, signal?: AbortSignal) =>
  api.get<FindAnswer>('/api/businesses/find', { candidate }, { signal });

/**
 * A business that is on no list, from its own website: what is listed with that website first, the website's own result
 * last (`web:<address>`). A site that can't be read is refused with a sentence to show.
 */
export const fromWebsite = (url: string, signal?: AbortSignal) =>
  api.post<FindAnswer>('/api/businesses/from-website', { url }, { signal });

/** Made from the website its owner pasted, not found on a list. */
export const isFromWebsite = (candidate: Pick<FindResult, 'candidate_id'>) => candidate.candidate_id.startsWith('web:');

/** "joesbakery.com", "https://joes.shop/menu": something to open, not a name. */
export const looksLikeWebsite = (text: string) => /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}([/?#]\S*)?$/i.test(text.trim());

export const enrichPreview = (body: { candidate_id: string; source: FindResult['source']; website_url?: string }) =>
  api.post<EnrichPreview>('/api/businesses/enrich-preview', body);

const claimPath = (businessId: string, rest: string) => `/api/businesses/${businessId}/claim/${rest}`;

export const startPhoneCode = (businessId: string, body: { record_id?: string; catalog_id?: string; channel: 'sms' | 'call' }) =>
  api.post<CodeSent>(claimPath(businessId, 'phone/start'), body);
export const confirmPhoneCode = (businessId: string, body: { evidence_id: string; code: string }) =>
  api.post<ClaimResult>(claimPath(businessId, 'phone/confirm'), body);

export const startDomainCode = (businessId: string, body: { email: string; record_id?: string; catalog_id?: string }) =>
  api.post<CodeSent>(claimPath(businessId, 'domain/start'), body);
export const confirmDomainCode = (businessId: string, body: { evidence_id: string; code: string }) =>
  api.post<ClaimResult>(claimPath(businessId, 'domain/confirm'), body);

export const startDns = (businessId: string, body: { record_id?: string; catalog_id?: string; domain?: string }) =>
  api.post<DnsStarted>(claimPath(businessId, 'dns/start'), body);
export const confirmDns = (businessId: string, body: { evidence_id: string }) =>
  api.post<ClaimResult>(claimPath(businessId, 'dns/confirm'), body);

export const startMailCode = (businessId: string, body: { record_id?: string; catalog_id?: string; location_id?: string }) =>
  api.post<MailStarted>(claimPath(businessId, 'mail/start'), body);
export const confirmMailCode = (businessId: string, body: { evidence_id: string; code: string }) =>
  api.post<ClaimResult>(claimPath(businessId, 'mail/confirm'), body);

export const getClaimStatus = (businessId: string) => api.get<ClaimStatus>(claimPath(businessId, 'status'));

/** A refusal's code, its sentence, and the extra fields some carry (tries_left, retry_after_s, support_url, checked). */
export function refusalOf(error: unknown): {
  code: string | null;
  status: number | null;
  message: string;
  data: Record<string, unknown>;
} {
  const e = error as { code?: unknown; statusCode?: unknown; message?: unknown; data?: unknown } | null;
  const data = (e && typeof e.data === 'object' && e.data) ? e.data as Record<string, unknown> : {};
  return {
    code: typeof data.code === 'string' ? data.code : typeof e?.code === 'string' ? e.code : null,
    status: typeof e?.statusCode === 'number' ? e.statusCode : null,
    message: typeof data.error === 'string' ? data.error : typeof e?.message === 'string' ? e.message : 'Something went wrong. Please try again.',
    data,
  };
}

/** "2026-12-02" → "Dec 2, 2026"; today → "today, Dec 2". */
export function checkedOnText(date: string | null | undefined, today = new Date()): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  const when = new Date(y, m - 1, d);
  const sameDay = when.getFullYear() === today.getFullYear() && when.getMonth() === today.getMonth() && when.getDate() === today.getDate();
  const short = when.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return sameDay ? `today, ${short}` : when.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ─── The business file (F1, `business_file`) ────────────────────────────────────

export type FileLineStatus = 'confirmed' | 'found' | 'fixed' | 'missing' | 'hidden';

export interface FileLine {
  key: string;
  label: string;
  value: string | null;
  source: string | null;
  source_label: string | null;
  checked_on: string | null;
  status: FileLineStatus;
  official: boolean;
  can_fix: boolean;
  can_hide: boolean;
  source_value: string | null;
  owner_value: string | null;
  at: string | null;
  /** Official lines: good, ends within 30 days, or bad (from the linked record itself). */
  state?: 'good' | 'warn' | 'bad';
  /** Official lines: the owner may answer them, shown under the line on the public page. */
  can_respond?: boolean;
  response?: OwnerResponse | null;
}

export interface BusinessFile {
  lines: FileLine[];
  records: unknown[];
  updated_at: string | null;
}

export const getBusinessFile = (businessId: string) => api.get<BusinessFile>(`/api/businesses/${businessId}/file`);
export type FileAction = 'confirm' | 'fix' | 'hide' | 'unhide' | 'respond' | 'unrespond';

export const changeBusinessFile = (businessId: string, body: { key: string; action: FileAction; value?: string }) =>
  api.apiRequest<BusinessFile>('PATCH', `/api/businesses/${businessId}/file`, body);

/** One line the business's own website says differently from its page. Hours come as the rows the hours save takes. */
export interface WebsiteChange {
  key: string;
  label: string;
  now: string | null;
  found: string;
  value?: string;
  location_id?: string;
  hours?: { day_of_week: number; is_closed: boolean; open_time?: string; close_time?: string }[];
}

export interface WebsiteCheck {
  website: string;
  read: boolean;
  read_at: string | null;
  message: string | null;
  changes: WebsiteChange[];
}

/** Reads the business's website once; nothing is saved until the owner takes a line. */
export const checkBusinessWebsite = (businessId: string) =>
  api.apiRequest<WebsiteCheck>('POST', `/api/businesses/${businessId}/file/website-check`, {});

/** Saves a line as the website has it: hours to the location, the rest as the owner's own answer. */
export async function takeFromWebsite(businessId: string, { key, value, location_id: locationId, hours }: WebsiteChange) {
  if (locationId && hours) await api.businesses.setLocationHours(businessId, locationId, { hours });
  else await changeBusinessFile(businessId, { key, action: 'fix', value });
}

/** "The business says, Dec 2: …": the date of an answer, short. */
export function responseDate(at: string | null | undefined): string | null {
  if (!at) return null;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// Words that say what kind of company it is, not which one ("Citywide Custom Gutter LLC" is "Citywide Custom Gutter").
const NAME_NOISE = new Set(['llc', 'inc', 'co', 'corp', 'corporation', 'company', 'ltd', 'the', 'and', 'of', 'pllc', 'pc', 'lp', 'llp', 'dba']);

function nameWords(name: string): string[] {
  return name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w && !NAME_NOISE.has(w));
}

/**
 * Does a record's or listing's name read as the business's own? Same words in any case and punctuation, one name
 * inside the other, or most words shared. Only a hint for asking first (a licence's legal name often differs from the
 * trade name); the proof is what counts.
 */
export function namesReadAlike(a: string, b: string): boolean {
  const wa = nameWords(a);
  const wb = nameWords(b);
  if (!wa.length || !wb.length) return true;
  const ja = wa.join('');
  const jb = wb.join('');
  if (ja === jb || ja.includes(jb) || jb.includes(ja)) return true;
  const sb = new Set(wb);
  const shared = Array.from(new Set(wa)).filter((w) => sb.has(w)).length;
  return shared / Math.min(new Set(wa).size, sb.size) >= 0.6;
}
