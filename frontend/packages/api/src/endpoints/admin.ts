// ============================================================
// ADMIN ENDPOINTS — Platform admin operations
// ============================================================

import apiClient, { del, get, post, put } from '../client';
import type { ClaimReviewApproval } from './homeOwnership';

export interface AdminClaim {
  id: string;
  home_id: string;
  claimant_user_id: string;
  claim_type: string;
  state: string;
  method: string;
  risk_score: number;
  created_at: string;
  updated_at: string;
  home: {
    id: string;
    address: string;
    city: string;
    state: string;
    zipcode: string;
    name: string;
  } | null;
  claimant: {
    id: string;
    username: string;
    name: string;
    email: string;
    created_at: string;
    profile_picture_url: string | null;
  } | null;
  evidence_count: number;
  /** When the last review action (approve, reject, flag, Request info) happened. */
  reviewed_at?: string | null;
  /** On a claim waiting on the claimant (Request info): documents they sent after the request. */
  documents_since_request?: number;
  /**
   * Who an open claim waits on: the claimant until a document is in (and after Request info until they answer),
   * a reviewer otherwise. Null once decided.
   */
  waiting_on?: 'claimant' | 'reviewer' | null;
}

export interface ClaimEvidence {
  available?: boolean;
  eligible_for_review?: boolean;
  availability_code?: string;
  id: string;
  evidence_type: string;
  provider: string;
  status: string;
  storage_ref: string | null;
  file_url: string | null;
  file_name: string | null;
  file_size: number | null;
  mime_type: string | null;
  created_at: string;
}

export interface ClaimDetail {
  evidence_archived?: boolean;
  claim: any;
  home: any;
  claimant: any;
  evidence: ClaimEvidence[];
  /** Null when it couldn't be read; approval itself still decides. */
  approval?: ClaimReviewApproval | null;
  /** Who approving would affect; null when it couldn't be read. */
  household?: { current_owners: { id: string; name: string | null }[]; other_members: number } | null;
  claim_session: { actor_id: string; session_scope: string; home_id: string; claim_id: string };
}

export async function getPendingClaims(): Promise<{ claims: AdminClaim[]; total: number; review_session: { actor_id: string; session_scope: string } }> {
  return get('/api/admin/pending-claims');
}

export async function getClaimDetail(claimId: string, sessionScope?: string): Promise<ClaimDetail> {
  return get(`/api/admin/claims/${claimId}`, undefined, { headers: sessionScope ? { 'x-pantopus-session-scope': sessionScope } : undefined });
}

/** Household roles a platform admin may approve a claim as (`approve_as`); omit it to grant what the claim type gives. */
export type ClaimApprovalRole = 'owner' | 'admin' | 'manager' | 'member' | 'lease_resident' | 'restricted_member' | 'guest';

export async function reviewClaim(
  claimId: string,
  data: {
    action: 'approve' | 'reject' | 'request_more_info';
    review_token: string;
    note?: string;
    approve_as?: ClaimApprovalRole;
    identity_confirmed?: boolean;
    /** The home was sold: approving also ends the current owners' ownership and membership. Off unless chosen. */
    home_sold?: boolean;
  },
  sessionScope?: string,
): Promise<{ message: string }> {
  return post(`/api/admin/claims/${claimId}/review`, data, { headers: sessionScope ? { 'x-pantopus-session-scope': sessionScope } : undefined });
}

// ── Report review queue ─────────────────────────────────────

export type ReportKind = 'user' | 'post' | 'reply' | 'gig' | 'listing' | 'train' | 'message';
export type ReportStatus = 'pending' | 'reviewed' | 'resolved' | 'dismissed';

export interface ReportPerson {
  id: string;
  username: string | null;
  name: string | null;
}

export interface AdminReport {
  kind: ReportKind;
  id: string;
  reason: string;
  details: string | null;
  status: ReportStatus;
  created_at: string;
  resolved_at: string | null;
  /** null: an item for sale that its seller deleted since; `target` says what the report kept of it. */
  target_id: string | null;
  /**
   * The reported person, or a post or neighbor message ({ title, excerpt, author }), a reply ({ excerpt, author,
   * moderation_state, post }), task ({ title, status, poster }) item for sale ({ title, excerpt, status, seller }) or Support Train ({ title, excerpt, status, gifts, author }). A post or reply under a made-up name has
   * `made_up_name` and no author. `deleted`: it was deleted since, and this is what the report kept of it.
   */
  target: (ReportPerson & Record<string, unknown>) | {
    id: string;
    title?: string | null;
    excerpt?: string;
    post_type?: string | null;
    archived?: boolean;
    status?: string | null;
    author?: ReportPerson | null;
    poster?: ReportPerson | null;
    seller?: ReportPerson | null;
    made_up_name?: string;
    moderation_state?: 'live' | 'held' | 'removed';
    deleted?: boolean;
    post?: { id: string; title: string | null; excerpt: string; archived: boolean; missing?: boolean };
  } | null;
  /** A post, reply or item that was changed since: its title and the first 500 characters of its words when it was reported. */
  when_reported?: { title: string | null; words: string };
  reporter: ReportPerson | null;
  /** False for neighbor-message reports, which have no review status yet. */
  closable: boolean;
  /** "Report this card" (launch key holiday_card_memories): the report shares that one card, opened with getReportedCard. */
  shared_card?: { kind: 'card' | 'reply' } | null;
  /** The report is about a review this person wrote (Wave C). */
  review?: { id: string; rating: number; comment: string | null; of: ReportPerson | null } | null;
}

export async function getReports(status: ReportStatus = 'pending'): Promise<{
  status: ReportStatus;
  reports: AdminReport[];
  counts: Record<ReportKind, number>;
  total: number;
}> {
  return get('/api/admin/reports', { status });
}

export async function resolveReport(
  kind: ReportKind,
  reportId: string,
  outcome: 'resolved' | 'dismissed',
): Promise<{ report: AdminReport }> {
  return post(`/api/admin/reports/${kind}/${reportId}/resolve`, { outcome });
}

/** The one card a "Report this card" shares, as the admins see it: never covered, both names, its dates. */
export interface ReportedCard {
  id: string;
  kind: 'card' | 'reply' | null;
  from_name: string | null;
  to_name: string | null;
  sent_on: string | null;
  delivered_on: string | null;
  card: {
    design: string;
    number: number | null;
    caption: string | null;
    paper: string | null;
    year: number | null;
    verse?: string | null;
    signature?: { w: number; h: number; strokes: number[][] } | null;
    photo?: { file_id: string; width: number | null; height: number | null; alt: string | null } | null;
    voice?: { file_id: string; duration_ms: number | null } | null;
  } | null;
  note: string;
}

/**
 * GET /api/admin/reports/user/:reportId/card: that card and nothing else. Every opening is logged on the server
 * (admin_opened_reported_card); 404 REPORT_CARD_NOT_FOUND when the report shares none.
 */
export async function getReportedCard(reportId: string): Promise<{
  report: { id: string; reason: string; details: string | null; status: ReportStatus; created_at: string };
  card: ReportedCard;
}> {
  return get(`/api/admin/reports/user/${encodeURIComponent(reportId)}/card`);
}

/** The shared card's own photo or voice greeting, as a Blob (private, no-store), through the report's route only. */
export async function getReportedCardMediaBlob(reportId: string, fileId: string, signal?: AbortSignal): Promise<Blob> {
  const response = await apiClient.get<Blob>(
    `/api/admin/reports/user/${encodeURIComponent(reportId)}/card/media/${encodeURIComponent(fileId)}`,
    { responseType: 'blob', signal },
  );
  return response.data;
}

/** Take a reported review down: the rating follows at once, its writer is told, and every open report on it is closed. */
export async function removeReportedReview(reportId: string): Promise<{ removed: boolean; review_id?: string; reports_closed?: number }> {
  return post(`/api/admin/reports/user/${reportId}/remove-review`, {});
}

/** Take a reported reply down (moderation) and close every open report on it; its writer is told. */
export async function removeReportedReply(reportId: string): Promise<{
  removed: boolean;
  comment_id: string;
  post_id: string;
  reports_closed: number;
}> {
  return post(`/api/admin/reports/reply/${reportId}/remove`, {});
}

/** Take a reported item off sale for good and close every open report on it; its seller is told. 409 while its buyer's card is being charged. */
export async function removeReportedListing(reportId: string): Promise<{ removed: boolean; listing_id: string; reports_closed: number }> {
  return post(`/api/admin/reports/listing/${reportId}/remove`, {});
}

/** Take a reported Support Train down for good: whoever signed up is told they aren't needed, its organizer that it was taken down. Every open report on it closes. */
export async function removeReportedTrain(reportId: string): Promise<{ removed: boolean; support_train_id: string; reports_closed: number }> {
  return post(`/api/admin/reports/train/${reportId}/remove`, {});
}

/** Take a reported post down (moderation) and close every open report on it. */
export async function removeReportedPost(reportId: string): Promise<{
  removed: boolean;
  post_id: string;
  reports_closed: number;
}> {
  return post(`/api/admin/reports/post/${reportId}/remove`, {});
}

// ── Business verification documents (platform admins) ───────

/** Stripe's verified legal name where it differs from the business's legal name on Pantopus. Read-only. */
export interface StripeNameNote {
  stripe_legal_name: string;
  legal_name: string | null;
  at: string | null;
}

export interface VerificationQueueItem {
  id: string;
  business_user_id: string;
  business: {
    id: string;
    username: string | null;
    name: string | null;
    profile_picture_url: string | null;
    /** The type the business says it is; approving verifies it. */
    business_type?: string | null;
  } | null;
  evidence_type: string;
  file_id: string | null;
  /** A link to the document that works for about ten minutes; null when the file is gone. */
  document_url: string | null;
  document_mime_type: string | null;
  /** The platform fee approving sets for the business (a reduced rate for its type), or null when it sets none. */
  fee_on_approval_pct?: number | null;
  /** Unverified pages with this business's name at one of its addresses; approving settles who keeps the name there. */
  same_name_pages?: { business_user_id: string; name: string; username: string | null }[];
  /** Set when the business's Stripe-verified legal name differs from its own (for the reviewer to look into). */
  kyb_note?: StripeNameNote | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

/** A business whose Stripe-verified legal name differs from its legal name on Pantopus. Nothing to approve. */
export interface StripeNameCheck extends StripeNameNote {
  business_user_id: string;
  business: { id: string; name: string | null; username: string | null } | null;
}

/** Businesses whose Stripe-verified legal name differs from their own, newest first. */
export async function getStripeNameChecks(): Promise<{ items: StripeNameCheck[] }> {
  return get('/api/admin/verification/stripe-name-checks');
}

/** Documents businesses submitted for verification, oldest first. */
export async function getVerificationQueue(): Promise<{ items: VerificationQueueItem[]; total: number }> {
  return get('/api/admin/verification/queue');
}

/** Approve (business becomes document verified) or reject a submitted document. */
export async function reviewVerificationEvidence(
  evidenceId: string,
  decision: 'approve' | 'reject',
  notes?: string,
): Promise<Record<string, unknown>> {
  return post(`/api/admin/verification/${evidenceId}/${decision}`, notes ? { notes } : {});
}

// ── Creator links for Christmas cards (platform admins) ───────

/** A creator's account as the founder sees it on the creators page. */
export interface CreatorAccount {
  id: string;
  username: string | null;
  name: string | null;
  email: string | null;
  /** The creator code this account already has, if any. */
  creator_code: string | null;
}

/** Book sizes (5, 20, 50) to how many. */
export type CreatorBookCounts = Record<string, number>;

/** One creator code and what it brought in. Counts and sums only: nothing about any buyer. */
export interface CreatorSales {
  code: string;
  /** The link to give the creator: the Christmas cards page carrying the code. */
  link: string;
  since: string;
  account: CreatorAccount | null;
  /** People who created an account through this code. */
  joined: number;
  /** Of those, how many bought at least one book that wasn't refunded. */
  buyers: number;
  books: CreatorBookCounts;
  refunded: CreatorBookCounts;
  books_total: number;
  refunded_total: number;
  /** Books not refunded, at list price, in cents. */
  sales_cents: number;
}

export async function getCreatorSales(): Promise<{ creators: CreatorSales[]; books: { credits: number; price_cents: number }[] }> {
  return get('/api/admin/creators');
}

/** Find the account to give a code: an exact email address or username, sent in the body (never in the address). */
export async function findCreatorAccounts(q: string): Promise<{ accounts: CreatorAccount[] }> {
  return post('/api/admin/creators/accounts', { q });
}

/** Give an account its creator code (6–12 letters and digits; kept in capitals). */
export async function giveCreatorCode(userId: string, code: string): Promise<{ account: CreatorAccount; code: string; link: string }> {
  return post('/api/admin/creators', { user_id: userId, code });
}

// ── Households of a Crew Day arranged by hand (platform admins) ──

/** Someone Pantopus brought to the crew. The words are the server's: where their invoice stands and what Pantopus keeps. */
export interface CrewDayHousehold {
  user_id: string;
  name: string | null;
  username: string | null;
  /** Marked here and not paid yet. Someone Pantopus brought another way, or who has paid, stays as they are. */
  can_take_back: boolean;
  text: string;
}

export interface CrewDay {
  crew: { id: string; name: string | null; username: string | null };
  /** What Pantopus keeps of a marked household's first invoice, as the crew's own send form will show it. */
  rate: { fee_pct: number; text: string };
  households: CrewDayHousehold[];
  /** What the crew still needs before a payment link works; null when it can be paid. */
  links_missing: string | null;
  /** Its streets' payment links, newest first. */
  links: CrewDayLink[];
}

/** One link every house on a street can pay, with no account. The words are the server's. */
export interface CrewDayLink {
  id: string;
  url: string;
  what: string;
  price_text: string;
  where: string | null;
  /** Houses can pay it now. */
  open: boolean;
  state_text: string;
  keeps_text: string;
  paid_text: string;
  /** The houses that have paid, in the order they did. */
  paid: { id: string; who: string; on: string | null; text: string }[];
}

export interface NewCrewDayLink {
  what: string;
  price_cents: number;
  /** Sales tax the crew collects on each house. */
  tax_cents: number;
  /** The street and the day, as houses will read them. */
  where: string;
  /** YYYY-MM-DD, or null for no last day. */
  last_day: string | null;
}

/** What came of one line typed: who it matched, and whether they were marked. */
export interface CrewDayMark {
  typed: string;
  outcome: 'marked' | 'already' | 'no_account' | 'several' | 'not_a_person' | 'team' | 'hidden' | 'blocked' | 'paid_before' | 'quoted';
  text: string;
  name: string | null;
}

const crewDayPath = (crew: string) => `/api/admin/crew-days/${encodeURIComponent(crew)}`;

/** A crew by its exact business username, with everyone Pantopus brought it. */
export async function getCrewDay(crew: string): Promise<CrewDay> {
  return get(crewDayPath(crew));
}

/** Marks people (exact email addresses or usernames, sent in the body) as brought by Pantopus to this crew. */
export async function markCrewDayHouseholds(crew: string, people: string[]): Promise<CrewDay & { results: CrewDayMark[] }> {
  return post(`${crewDayPath(crew)}/households`, { people });
}

/** Takes a mark back, until they have paid the crew. */
export async function unmarkCrewDayHousehold(crew: string, userId: string): Promise<CrewDay> {
  return del(`${crewDayPath(crew)}/households/${encodeURIComponent(userId)}`);
}

/** Makes a payment link for the crew's street. A refusal's `field` names what to put right. */
export async function makeCrewDayLink(crew: string, link: NewCrewDayLink): Promise<CrewDay> {
  return post(`${crewDayPath(crew)}/links`, link);
}

/** Stops a link. A payment already started on it can still finish. */
export async function stopCrewDayLink(crew: string, linkId: string): Promise<CrewDay> {
  return del(`${crewDayPath(crew)}/links/${encodeURIComponent(linkId)}`);
}

// ── Funnel summary (platform admins) ───────────────────────────

/** Book sizes (5, 20, 50) to how many; null when the books couldn't be read. */
export type FunnelBookCounts = Record<string, number> | null;

/** Christmas cards for a window or one UTC day. Counts only: nobody is listed. */
export interface FunnelCardCounts {
  /**
   * The steps before a card is sent, by distinct visitor (absent from older servers): looked at a public card page, wrote
   * on a card, laid it on the table, handed its link on.
   */
  looked?: number;
  wrote?: number;
  on_table?: number;
  handed_on?: number;
  /** Cards made without an account, in `cards_sent` too; and cards opened from a link or email without signing in. */
  guest_sent?: number;
  opened?: number;
  reported?: number;
  senders: number;
  cards_sent: number;
  cards_per_sender: number | null;
  by_via: { person: number; email: number; link: number };
  by_stamp: { free: number; paid: number; none: number };
  travels: number;
  taken_back: number;
  /** Link pages read signed out by a browser or an app (a ceiling: the same person can open it again). */
  pages_seen: number;
  /** The web page's own server reads: one per web visit, and one per link preview. Not in pages_seen. */
  page_server_reads: number;
  codes_sent: number;
  claimed: number;
  /** Claims by an account made after the card was sealed. */
  joined: number;
  replies: number;
  /** Cards passed on, one person each. */
  passed_on: number;
  /** People who passed a card on. */
  passers: number;
  /** Joiners who sent a card of their own within 7 days of taking theirs. */
  joiners_who_sent: number;
  books: FunnelBookCounts;
  refunded: FunnelBookCounts;
  sales_cents: number | null;
  /** Joiners who sent their own, per sender. */
  loop: number | null;
}

/** One other day's cards ("New Year cards"), in the window's totals too. */
export interface FunnelCardOccasion extends FunnelCardCounts {
  kind: string;
  name: string;
}

/** Around you for the last 7 or 30 days: distinct people who opened it, opens, and what its posts got. */
export interface FunnelAroundYouCounts {
  people: number;
  opens: number;
  reactions: number;
  replies: number;
  saves: number;
  /** Reposts and reposts with the person's own words. */
  reposts: number;
}

export interface FunnelLadder {
  previews: number; aha_views: number; shares: number; walls: number; registers: number; accounts: number;
  /** The lookup's record taps, Ask opens and visitors who reached its end (LOOKUPORDER); absent from older servers. */
  record_opens?: number; ask_opens?: number; ends_reached?: number;
}

type PulseStep = 'list_opened' | 'started' | 'refused' | 'left' | 'sent';
/** The new Pulse (Pulse step 1), for the window: counts only. */
export interface FunnelPulse {
  events: Record<PulseStep, number>;
  /** Distinct people per step. */
  people: Record<PulseStep, number>;
  opened_by: Record<'swipe' | 'header' | 'remembered', number>;
  /** What a refused post still needed. */
  refused_for: Record<'kind' | 'place' | 'title' | 'words' | 'details' | 'server', number>;
  /** Where one was closed without posting. */
  left_at: Record<'where' | 'what_for' | 'form' | 'studio', number>;
  /** Only what happened. `rate`: posted over begun, 0 to 1. */
  made: { kind: string; platform: string; started: number; sent: number; rate: number | null }[];
}

export interface FunnelSummary {
  days: number;
  since: string;
  rows: number;
  truncated: boolean;
  ladder: FunnelLadder;
  rates: Record<string, number | null>;
  events: Record<string, number>;
  /** The same ladder per `?r=` code the visitor arrived with, most lookups first; `(direct)` is no code. */
  by_route: { route: string; ladder: FunnelLadder; rates: Record<string, number | null> }[];
  /** The same ladder per order the web drew the lookup in (v1, v2), only the layouts seen; absent from older servers. */
  by_layout?: { layout: 'v1' | 'v2'; ladder: FunnelLadder; rates: Record<string, number | null> }[];
  plans: { events: Record<string, number>; rates: Record<string, number | null> };
  activation: { cohort_users: number; activated_users: number; matured_users: number; activated_matured_users: number;
    pending_users: number; matured_rate: number | null; truncated: boolean };
  cards: FunnelCardCounts & { days: (FunnelCardCounts & { day: string })[]; occasions?: FunnelCardOccasion[];
    /** Who came to /cards, who left it without opening a card, and what was looked for there that has no card of its own yet. */
    sheet?: { visitors: number; left: number; wanted: { kind: string; name: string; count: number }[] } };
  /** Null when it couldn't be read; absent from older servers. */
  around_you?: { last_7_days: FunnelAroundYouCounts; last_30_days: FunnelAroundYouCounts } | null;
  /** Absent from older servers. */
  pulse?: FunnelPulse;
}

export async function getFunnelSummary(days = 30): Promise<FunnelSummary> {
  return get(`/api/admin/funnel/summary?days=${encodeURIComponent(String(days))}`);
}

// ── Around you: sources for a new county (platform admins) ─────

/** What the server's own check of one address found (seeder_sources.check_note). */
export interface AroundSourceNote {
  /** proposed: it reads. refused: the site refuses automated readers. no_feed / unreadable: nothing to read. */
  status: 'proposed' | 'refused' | 'no_feed' | 'unreadable' | 'dropped';
  checked_at: string;
  kind: string | null;
  why: string | null;
  home_page: string | null;
  reason: string | null;
  format: string | null;
  feed_title: string | null;
  items: number | null;
  /** Items from the last 7 days (a calendar: events in the next 7 days). */
  recent_7d: number | null;
  /** Items from the last 14 days (Tier B wants 3+). */
  recent_14d?: number | null;
  /** A calendar's events in the next 30 days (Tier B wants 2+). */
  upcoming_30d?: number | null;
  /** Items from the last 2 days: what the content fetcher keeps today (it reads a story for 48 hours). */
  recent_2d?: number | null;
  /** Items naming the city or county (the words are in place_words). */
  names_place: number | null;
  place_words: string | null;
  newest_at: string | null;
  samples: string[];
  subscription: { asked: boolean | null; sign: string } | null;
  tried: string[];
  reviewed_at?: string;
  /** Four tiers: A turned on by rule, B turned on by every check and Claude's screen, C waiting on a person. */
  tier?: 'A' | 'B' | 'C' | 'none';
  gates?: { rule?: string; recent?: boolean; local?: boolean; free?: boolean; screen?: boolean | null };
  /** Why it waits (Tier C) or was noted. */
  tier_reason?: string | null;
  screen?: { local: boolean; content_farm: boolean; wire_or_aggregator: boolean; reason: string } | null;
  /** The health monitor's last read, and why it paused or quarantined the source. */
  health?: {
    checked_at?: string;
    ok?: boolean;
    items?: number | null;
    newest_at?: string | null;
    error?: string | null;
    paused_at?: string | null;
    paused_by?: 'monitor' | null;
    paused_reason?: string | null;
    quarantined_at?: string | null;
    quarantine_reason?: string | null;
  };
}

export interface AroundSource {
  id: string;
  source_id: string;
  source_type: 'rss' | 'ical' | 'civic_plus' | 'legistar' | 'federal_recalls' | 'gdelt';
  url: string | null;
  display_name: string;
  category: string;
  active: boolean;
  /** paused: the health monitor turned it off; quarantined: readers' reports did. Both wait for a person. */
  review_state: 'proposed' | 'approved' | 'rejected' | 'paused' | 'quarantined' | null;
  proposed_by: 'finder' | 'hand' | null;
  access: 'free' | 'subscription' | null;
  keep_hours: number | null;
  /** An Around you topic id when the source is about one thing; null or absent: general news. */
  topic?: string | null;
  note: AroundSourceNote | null;
  /** Turned on by a rule (Tier A or B), not a person. */
  auto_approved?: boolean;
  /** How much of its reporting a Pantopus Brief may carry. */
  rights_tier?: 'civic_full' | 'open_license' | 'commercial_brief' | 'partner_full' | null;
  /** 100 healthy; lower for failed reads in a row and days without a new item. */
  health_score?: number | null;
  consecutive_failures?: number | null;
  last_item_at?: string | null;
  /** Readers' "Not local" / "Low quality" reports since its last review. */
  user_flag_count?: number | null;
}

export interface AroundSourceRun {
  state: 'running' | 'done' | 'failed';
  trigger: 'job' | 'button';
  started_at: string;
  finished_at: string | null;
  error: string | null;
  summary: {
    claude: { outcome: string; candidates?: number; input?: number; output?: number; cache_read?: number; searches?: number; requests?: number } | null;
    /** Claude's screen of the outlets that passed every other check. */
    screen?: { outcome: string; screened?: number; input?: number; output?: number } | null;
    /** Turned on by Tier A or B in this run. */
    approved?: number;
    proposed: number;
    noted: number;
    known: number;
    dropped: { name: string; reason: string }[];
    ms: number;
    /** The Claude step gave no answer, so the feeds job will hand this place to the finder again. */
    retry?: boolean;
  } | null;
}

export interface AroundSourceRegion {
  region: string;
  display_name: string | null;
  state: string | null;
  county_name: string | null;
  provisioned_by: string;
  sources_checked_at: string | null;
  /** Four tiers: which kind of region it is, and its key (county:53011, metro:38900, state:WA). */
  geo_tier?: 'place' | 'county' | 'metro' | 'state' | null;
  geo_key?: string | null;
  run: AroundSourceRun | null;
  sources: AroundSource[];
}

export async function getAroundSources(): Promise<{
  finder_on: boolean;
  /** How many new places the feeds job hands the finder a day. */
  runs_per_day?: number;
  kinds: { id: string; label: string }[];
  regions: AroundSourceRegion[];
}> {
  return get('/api/admin/around-sources');
}

/** Runs the finder for one region in the background. */
export async function findAroundSources(region: string): Promise<{ started: boolean; finder_on: boolean; run: AroundSourceRun | null }> {
  return post(`/api/admin/around-sources/regions/${encodeURIComponent(region)}/find`, {});
}

/** Tests one address and proposes it by hand. */
export async function addAroundSource(region: string, body: { kind: string; name: string; url: string }): Promise<{
  outcome: 'proposed' | 'noted' | 'known' | 'dropped';
  result: { status: string; url: string | null; reason: string | null };
}> {
  return post(`/api/admin/around-sources/regions/${encodeURIComponent(region)}/sources`, body);
}

export async function approveAroundSource(
  id: string,
  body: {
    access: 'free' | 'subscription';
    keep_hours: number | null;
    display_name?: string | null;
    /** What the source is about when it is about one thing (an Around you topic id); null: general news. */
    topic?: string | null;
  },
): Promise<{ source: AroundSource }> {
  return post(`/api/admin/around-sources/sources/${encodeURIComponent(id)}/approve`, body);
}

export async function rejectAroundSource(id: string): Promise<{ source: AroundSource }> {
  return post(`/api/admin/around-sources/sources/${encodeURIComponent(id)}/reject`, {});
}

// ---------- The business map's review queue (/app/admin/listings) ----------

/** One listing as its source has it today, without any correction of ours. */
export interface AdminListing {
  id: string;
  name: string;
  category: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  lat: number | null;
  lng: number | null;
  phone_e164: string | null;
  website: string | null;
  source_label: string | null;
  source_date: string | null;
  open_status: string | null;
  serves_area: boolean;
}

export interface ListingLookupResult extends AdminListing {
  hidden: boolean;
  claimed: boolean;
  corrected: boolean;
}

/** What an admin sends to correct a listing. A field left out keeps the listing's own value. */
export interface ListingCorrection {
  name?: string;
  street?: string;
  city?: string;
  state?: string;
  zipcode?: string;
  /** Left out with an address, the server places it from the address records. */
  lat?: number;
  lng?: number;
  serves_area?: boolean;
  phone_e164?: string;
  website?: string;
  note?: string;
  /** The admin's word that an address our records call a home is a public storefront or office. */
  confirm_storefront?: boolean;
}

export interface ListingOverride {
  pantopus_id: string;
  name: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  lat: number | null;
  lng: number | null;
  serves_area: boolean | null;
  phone_e164: string | null;
  website: string | null;
  source: 'admin' | 'report' | 'website_verified';
  source_report_id: string | null;
  note: string | null;
  updated_at: string | null;
  updated_by: string | null;
  listing?: AdminListing | null;
}

export type ListingReportKind = 'closed' | 'wrong_place' | 'not_a_business' | 'duplicate' | 'remove_my_listing' | 'other';
export type ListingReportStatus = 'open' | 'accepted' | 'rejected';

export interface ListingReport {
  id: string;
  pantopus_id: string;
  /** Null when the account that sent it is gone. */
  reporter_user_id: string | null;
  kind: ListingReportKind;
  note: string | null;
  status: ListingReportStatus;
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  /** On an open report, a correction that waits for a decision. */
  override: ListingOverride | null;
  listing: AdminListing | null;
}

export async function getListingReports(status: ListingReportStatus = 'open'): Promise<{ reports: ListingReport[] }> {
  return get('/api/admin/business-listing-reports', { status });
}

export async function acceptListingReport(id: string, override?: ListingCorrection): Promise<{ report: ListingReport; override?: ListingOverride }> {
  return post(`/api/admin/business-listing-reports/${encodeURIComponent(id)}/accept`, override ? { override } : {});
}

export async function rejectListingReport(id: string): Promise<{ report: ListingReport }> {
  return post(`/api/admin/business-listing-reports/${encodeURIComponent(id)}/reject`, {});
}

/** Undoes an accept or a reject: the report waits again and nothing it did stays live. */
export async function reopenListingReport(id: string): Promise<{ report: ListingReport }> {
  return post(`/api/admin/business-listing-reports/${encodeURIComponent(id)}/reopen`, {});
}

export async function getListingOverrides(): Promise<{ overrides: ListingOverride[] }> {
  return get('/api/admin/business-listing-overrides', { limit: 200 });
}

export async function findListings(params: { q: string; city?: string; state?: string }): Promise<{ listings: ListingLookupResult[] }> {
  return get('/api/admin/business-listing-overrides/lookup', params);
}

export async function saveListingOverride(pantopusId: string, override: ListingCorrection): Promise<{ override: ListingOverride }> {
  return put(`/api/admin/business-listing-overrides/${encodeURIComponent(pantopusId)}`, { override });
}

export async function deleteListingOverride(pantopusId: string): Promise<{ deleted: boolean }> {
  return del(`/api/admin/business-listing-overrides/${encodeURIComponent(pantopusId)}`);
}

export type ListingSubmissionStatus = 'open' | 'approved' | 'rejected' | 'superseded';

export interface ListingSubmission {
  id: string;
  pantopus_id: string;
  name: string;
  category_group: string;
  category: string | null;
  street: string;
  city: string;
  state: string;
  zipcode: string;
  lat: number;
  lng: number;
  phone_e164: string | null;
  website: string | null;
  note: string | null;
  status: ListingSubmissionStatus;
  created_at: string;
  reviewed_at: string | null;
}

export async function getListingSubmissions(status: ListingSubmissionStatus = 'open'): Promise<{ submissions: ListingSubmission[] }> {
  return get('/api/admin/business-listing-submissions', { status, limit: 200 });
}

export async function approveListingSubmission(id: string): Promise<{ submission: ListingSubmission }> {
  return post(`/api/admin/business-listing-submissions/${encodeURIComponent(id)}/approve`, {});
}

export async function rejectListingSubmission(id: string): Promise<{ submission: ListingSubmission }> {
  return post(`/api/admin/business-listing-submissions/${encodeURIComponent(id)}/reject`, {});
}

// ── Address review queue ────────────────────────────────────

/** `people`: a decision changes something for someone. `records`: it only records what the reviewer found. */
/** people and records wait for a decision; blocked are the holds an admin kept with "It looks wrong". */
export type AddressReviewGroup = 'people' | 'records' | 'blocked';
export type AddressReviewOutcome = 'approved' | 'rejected' | 'dismissed';

export interface AddressReviewPerson {
  id: string;
  name: string | null;
  username: string | null;
  email?: string | null;
  created_at?: string | null;
  profile_picture_url?: string | null;
}

export interface AddressReviewCase {
  id: string;
  /** Which kind of case: probation_dispute, moved_out_report, removal_vote and so on; null on older address checks. */
  trigger: string | null;
  verdict_status: string;
  /** What was recorded, by kind: codes, or objects such as the reporter's note and the person's answer. */
  reasons: (string | Record<string, any>)[];
  status: 'open' | 'in_review' | AddressReviewOutcome;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  resolution_note: string | null;
  home: { id: string; name: string | null; address: string; address2: string | null; city: string; state: string; zipcode: string } | null;
  /** The address that was checked, on an address check. */
  address: { line1: string; line2: string | null; city: string; state: string; zip: string } | null;
  /** Who the case is about. */
  person: AddressReviewPerson | null;
  /** Who said that person moved out. Never shown to them or to the household. */
  reporter: AddressReviewPerson | null;
  /** The admin who decided it. */
  resolver: AddressReviewPerson | null;
  /** Decided "It looks wrong", so the hold stays until an admin lifts it. Its status reads in_review. */
  hold_kept: boolean;
  /** A kept hold that was lifted since. */
  hold_lifted: { by: AddressReviewPerson | null; at: string; note: string | null } | null;
}

export interface AddressReviewCaseDetail extends AddressReviewCase {
  /** False when the reviewer is part of the case or of that home: the server refuses their decision. */
  can_decide: boolean;
  membership: {
    role: string | null;
    role_base: string | null;
    is_active: boolean;
    verification_status: string | null;
    verification_source: string | null;
    verified_at: string | null;
    start_at: string | null;
    end_at: string | null;
  } | null;
  household: { id: string; name: string | null; username: string | null; owner: boolean; role: string | null; verified_by: string | null }[] | null;
  /** Address watch about a person only: everyone new to the home is held too, so ending this hold leaves that one. */
  home_held?: boolean;
  /** Address watch and residency disputes: a reported postcard also holds them here, so mail isn't open to them. */
  mail_held?: boolean;
  /** Reported postcards only: when the person last proved this address, if they ever did. */
  proved_at?: string | null;
  /** Residency disputes only. */
  request?: { status: string; claimed_role: string | null; created_at: string } | null;
  household_answer?: { by: AddressReviewPerson | null; at: string | null; note: string | null } | null;
  /** The postcard whose code they entered. Never the code. */
  postcard?: {
    status: string;
    requested_at: string;
    verified_at: string | null;
    reported_at: string | null;
    sent_to: { address?: string | null; address2?: string | null; city?: string | null; state?: string | null; zipcode?: string | null } | null;
    /** The postcard went to the address the home has now. Letting someone in needs it. */
    matches_home: boolean;
  } | null;
}

/** Cases oldest first, with how many each part of the queue has. */
export async function getAddressReviewQueue(params: { group?: AddressReviewGroup; limit?: number; offset?: number } = {}): Promise<{
  cases: AddressReviewCase[];
  total: number;
  counts: Record<AddressReviewGroup, number>;
}> {
  return get('/api/admin/address-review/queue', params);
}

/** One case, open or decided. */
export async function getAddressReviewCase(caseId: string): Promise<{ case: AddressReviewCaseDetail }> {
  return get(`/api/admin/address-review/${encodeURIComponent(caseId)}`);
}

/** Decide a case. `seen` is its updated_at as read: 409 REVIEW_CASE_CHANGED when something was added since. */
export async function resolveAddressReviewCase(
  caseId: string,
  decision: { outcome: AddressReviewOutcome; note?: string; seen: string },
): Promise<{ message: string; outcome: AddressReviewOutcome }> {
  return post(`/api/admin/address-review/${encodeURIComponent(caseId)}/resolve`, decision);
}

/** End a hold that "It looks wrong" kept. `seen` as in resolveAddressReviewCase. */
export async function liftAddressReviewHold(caseId: string, lift: { note?: string; seen: string }): Promise<{ message: string }> {
  return post(`/api/admin/address-review/${encodeURIComponent(caseId)}/lift`, lift);
}

// ─── Refunds the bank sent back (docs/product/autopilot-v2/14-ordering-contract.md, 8.1) ───

/** A refund that a customer's bank returned. No customer is named. */
export interface ReturnedRefundRow {
  id: string;
  /** "Order P-1042". */
  about: string;
  /** At Stripe, and in our own payments: to look up. */
  refund_id: string | null;
  payment_id: string;
  returned_at: string | null;
  cents_text: string;
  /** Cents nobody has repaid or settled yet. */
  owed_cents: number;
  owed_text: string;
  /** Cents repaid at Stripe that aren't confirmed yet. */
  again: number;
  settled: boolean;
  settled_cents: number;
  /** Cents that may have been paid twice. */
  over: number;
  /** Stripe's word for a dispute about the payment. */
  dispute: string | null;
  /** Also beside `settled`: what came back later is owed again. */
  can_settle: boolean;
  repaid: { refund_id: string; status: string; text: string }[];
  log: { did: string; text: string | null; at: string; by: string; note: string | null }[];
}

/** Those still owed first; with `refundId` only that one. */
export async function getReturnedRefunds(refundId?: string | null): Promise<{ refunds: ReturnedRefundRow[] }> {
  return get('/api/admin/payment-ops/returned-refunds', refundId ? { refund: refundId } : undefined);
}

/** "Settled another way", with how and the amount that was on the page (409 OWED_CHANGED when it is another by now), or the undo of all of it. It moves no money. */
export async function settleReturnedRefund(id: string, settled: { settled: true; owed_cents: number; note: string } | { settled: false }): Promise<{ refund: ReturnedRefundRow }> {
  return post(`/api/admin/payment-ops/returned-refunds/${encodeURIComponent(id)}/settled`, settled);
}

/** A paid membership that couldn't be ended at Stripe. It keeps somebody from deleting their account, or may still charge somebody who left it. Never who the member is. */
export interface UnendedMembership {
  id: string;
  /** The Beacon's name. */
  name: string;
  /** False: it is over here, but it may still run at Stripe. */
  paid: boolean;
  price_cents: number | null;
  interval: string | null;
  subscription_id: string;
  /** The creator's account at Stripe, when it is known. */
  account_id: string | null;
  /** The creator's account is closed to us: nothing on it can be ended or paid back through Pantopus. */
  no_access: boolean;
  /** Nobody is deleting an account: they left it earlier, and it may still run at Stripe. */
  stays: boolean;
  over: boolean;
  /** Who leaves has heard. A creator with several hears once, with the last one. */
  told: boolean;
  /** The creator deletes their account, not the member, who gets the days they don't use back. */
  creator: boolean;
  /** It has ended, and this wasn't given back to the member. Only for a creator's. */
  refund_cents: number | null;
}

/** Both ids come from the staff notice: who joins again keeps the membership and has a new subscription, which nobody asked us to end. */
export async function getUnendedMembership(id: string, subscription: string, creator = false): Promise<{ membership: UnendedMembership }> {
  return get(`/api/admin/payment-ops/unended-memberships/${encodeURIComponent(id)}`, { subscription, ...(creator ? { creator: '1' } : {}) });
}

/** Staff say that it is over. 409 STILL_RUNNING while Stripe shows that it runs; 409 NOTE_NEEDED without a `note` when Stripe doesn't let us look. Who leaves hears of it. */
export async function membershipEnded(id: string, subscription: string, note: string, creator = false): Promise<{ membership: UnendedMembership }> {
  return post(`/api/admin/payment-ops/unended-memberships/${encodeURIComponent(id)}/ended`, { subscription, note, creator });
}

/** A paid membership that staff can end by hand (backend/services/endedByHand.js). The member by the name they have on this Beacon, never by their account. */
export interface StaffMembership {
  id: string;
  subscription_id: string;
  customer_id: string | null;
  account_id: string | null;
  /** The Beacon's name. */
  name: string;
  member: string;
  since: string;
  price_cents: number | null;
  interval: string | null;
  /** Paid for now. False: it is over. */
  runs: boolean;
  /** A press stopped half way, and it is over since: one more press finishes it. */
  unfinished: boolean;
  /** Whether Stripe lets us into the creator's account. null: no answer just now. */
  reachable: boolean | null;
  /** Ended by staff. `at_stripe` false: only on Pantopus, so Stripe may still charge. `why`: 'no_access', 'not_there' (on no account of the creator's that we know) or 'no_account'. `finished` false: one more press goes on. `told`: who has heard. `runs` beside it: a late message brought it back here. */
  ended: { at: string; reason: string; at_stripe: boolean; why: string | null; finished: boolean; told: 'both' | 'member' | null } | null;
}

/** By a number of Stripe's: a creator's account (acct_…), a customer (cus_…) or a subscription (sub_…). `more`: too many to show. */
export async function findMemberships(number: string): Promise<{ memberships: StaffMembership[]; more: boolean }> {
  return get('/api/admin/payment-ops/memberships', { number });
}

/** Ends it at Stripe first, then here; no money goes back. 409 OVER when it ended meanwhile, 409 STILL_RUNNING when Stripe refuses, 503: the text says whether it goes on with the next press. */
export async function endMembership(id: string, subscription: string, reason: string): Promise<{ membership: StaffMembership }> {
  return post(`/api/admin/payment-ops/memberships/${encodeURIComponent(id)}/end`, { subscription, reason });
}

/**
 * A payment that a cardholder disputed with their bank, for staff (backend/services/disputeDesk.js). `state`: 'answer' (the bank waits for us),
 * 'late' (its deadline passed), 'sending' (a press whose end isn't known), 'sent' (the bank decides), 'won', 'lost', or 'closed' (the bank only
 * asked, and took nothing). `stop`: why nothing can be sent. `missing`: what we don't have, null when it wasn't read. `owed_cents`: won after
 * it was lost, and a person still has to give this much back to the payee (or, of a mail campaign, to the business). `given_back`: what they
 * got so far, and how. `on_way_cents`: a campaign's refund that Stripe has sent and that hasn't arrived. `stuck`: the amounts on our side don't
 * fit what the bank said. `others`: the other disputes of the same payment.
 */
export interface BankDisputeRow {
  id: string;
  dispute_id: string | null;
  kind: string;
  campaign: boolean;
  inquiry: boolean;
  amount_cents: number | null;
  paid_cents: number | null;
  reason: string | null;
  reason_text: string | null;
  opened_at: string | null;
  deadline: string | null;
  closed_at: string | null;
  owed_cents: number | null;
  on_way_cents: number | null;
  stuck: boolean;
  others: { dispute_id: string; amount_cents: number; state: BankDisputeRow['state']; deadline: string | null }[];
  given_back: { cents: number; how: 'wallet' | 'outside'; reference: string; at: string; by: string | null }[];
  state: 'answer' | 'late' | 'sending' | 'sent' | 'won' | 'lost' | 'closed';
  sent_at: string | null;
  stop: string | null;
  missing: string[] | null;
}
/** Money that somebody at Pantopus put into the payee's wallet since the win: one of these may be what was owed. */
export interface BankDisputeCredit { id: string; cents: number; about: string | null; at: string }
/**
 * What would be sent to the bank, word for word, and its version: the press carries it. `extra`: what people wrote (messages, notes). It is for
 * staff, and only what is in `picked` is in `evidence`.
 */
export interface BankDisputePreview {
  version: string;
  extra: { id: string; about: string; text: string }[];
  picked: string[];
  evidence: {
    product_description?: string;
    service_date?: string;
    customer_name?: string;
    customer_email_address?: string;
    cancellation_policy_disclosure?: string;
    uncategorized_text?: string;
  };
}
/** Open ones first, the nearest deadline first. */
export async function getBankDisputes(): Promise<{ disputes: BankDisputeRow[] }> {
  return get('/api/admin/payment-ops/disputes');
}
export async function getBankDispute(id: string): Promise<{ dispute: BankDisputeRow; preview: BankDisputePreview | null; credits?: BankDisputeCredit[] | null }> {
  return get(`/api/admin/payment-ops/disputes/${encodeURIComponent(id)}`);
}
/** The same with the messages and notes that the admin picked (`extra` ids). */
export async function previewBankDispute(id: string, include: string[]): Promise<{ dispute: BankDisputeRow; preview: BankDisputePreview | null; credits?: BankDisputeCredit[] | null }> {
  return post(`/api/admin/payment-ops/disputes/${encodeURIComponent(id)}/preview`, { include });
}
/** Writes down how a payee got their money back. Moves no money; the same line again counts once. */
export async function giveBackBankDispute(id: string, body: { how: 'wallet' | 'outside'; reference: string; cents?: number; left_cents: number }): Promise<{ already: boolean; left_cents: number }> {
  return post(`/api/admin/payment-ops/disputes/${encodeURIComponent(id)}/given-back`, body);
}
/** Sends the answer that was read to the bank. The same press again sends nothing twice; 409 CHANGED when something is different by now. */
export async function sendBankDispute(id: string, version: string, include: string[]): Promise<{ sent: boolean; already: boolean; dispute: BankDisputeRow }> {
  return post(`/api/admin/payment-ops/disputes/${encodeURIComponent(id)}/send`, { version, include });
}

/** A problem with a Marketplace handover, for the person who looks at it (docs/product/deal-agent/09-commitment-contract.md, 5.2). What the two wrote to each other isn't in it. */
export interface HandoverProblemRow {
  offer_id: string;
  listing_id: string;
  payment_id: string | null;
  title: string;
  /** "held", "charged", "checking", "ended" (the hold is over, and the seller had given it away) or "over". */
  state: string;
  amount_text: string | null;
  buyer: { id: string; name: string | null };
  seller: { id: string; name: string | null };
  said: { by: string; what: string; text: string; has_it: boolean; at: string };
  seller_says_they_have_it_at: string | null;
  agreed_text: string | null;
  hold_ends_at: string | null;
  begin_by: string;
  begun_at: string | null;
  begun_by: string | null;
  overdue: boolean;
  solved_at: string | null;
  solved: string | null;
  /** What can be done now: "begin", "ask", "new_time", "let_go", "give_back" or "settle". Nothing here charges a card. */
  can: string[];
  log: { did: string; text: string; for: string | null; note: string | null; at: string; by: string }[];
  /** "pending": the money isn't back yet; the same step again finishes it. */
  refund?: string;
}
/** Those nobody has begun first; with `offerId` only that one, also when it is settled. */
export async function getHandoverProblems(offerId?: string | null): Promise<{ problems: HandoverProblemRow[] }> {
  return get('/api/admin/payment-ops/item-problems', offerId ? { offer: offerId } : undefined);
}
/** The late fee of a task that somebody canceled for an emergency and asked us to look at (09-commitment-contract.md, 11.2). It is never charged when nobody decides in time. */
export interface TaskFeeRow {
  id: string;
  gig_id: string;
  payment_id: string | null;
  title: string;
  poster: { id: string; name: string | null } | null;
  helper: { id: string; name: string | null } | null;
  canceled_by: { id: string; name: string | null } | null;
  fee_text: string;
  total_text: string;
  /** The private reason, for admins alone. */
  said: string;
  asked_at: string;
  due_at: string;
  /** "open", "deciding" (decided, and the card isn't through yet), "waived" or "charged". */
  state: string;
  can: string[];
  /** In the last 12 months, for the same person. */
  waived_before: { at: string; title: string; by: string }[];
  log: { did: string; text: string; note: string | null; at: string; by: string | null }[];
}
export async function getTaskFees(requestId?: string | null): Promise<{ fees: TaskFeeRow[] }> {
  return get('/api/admin/payment-ops/task-fees', requestId ? { request: requestId } : undefined);
}
/** A task that waits for a decision: the two don't agree on ending it, or its poster reported a problem with finished work. */
export interface TaskEndingRow {
  id: string;
  title: string;
  price_text: string | null;
  held: boolean;
  hold_ends_at: string | null;
  done_at: string | null;
  helper_note: string | null;
  problem_at: string | null;
  /** Nobody has confirmed it, and its hold ends too soon for it to count by itself. */
  last_day?: boolean;
  suggested_by: 'owner' | 'worker' | null;
  /** The last two: of a helper that Pantopus booked by itself, whose poster never opened that, or whose hold ends too soon for silence to count. */
  why: 'declined' | 'no_answer' | 'again' | 'last_day' | 'not_opened' | 'no_time' | null;
  said: string | null;
  poster: { id: string; name: string };
  helper: { id: string; name: string };
}
export async function getTaskEndings(taskId?: string | null): Promise<{ tasks: TaskEndingRow[] }> {
  return get('/api/admin/payment-ops/task-endings', taskId ? { task: taskId } : undefined);
}
/** `note`: the sentence both sides read. `over`: it has ended, or the work was charged and confirmed. */
export async function decideTaskEnding(id: string, what: 'end' | 'confirm' | 'go_on', note: string): Promise<{ id: string; over: boolean }> {
  return post(`/api/admin/payment-ops/task-endings/${encodeURIComponent(id)}`, { what, note });
}
/** A support case for a task (backend/services/gigCases.js), for staff. Closing one moves no money: `money` says where that is decided. */
export interface TaskCaseRow {
  id: string;
  case_no: string;
  gig_id: string;
  title: string;
  leg_text: string | null;
  state: 'open' | 'closed';
  opened_at: string;
  due_at: string | null;
  late: boolean;
  said: string | null;
  photos: string[];
  reporter: TaskCasePerson;
  other: TaskCasePerson;
  money: { text: string; steps: { text: string; label: string | null; href: string | null }[] };
  owner: { id: string; name: string; you: boolean } | null;
  /** `other_words` null: the other side wasn't told of the case. */
  outcome: { what: string; text: string; words: string; other_words: string | null } | null;
  closed_at: string | null;
  closed_by: string | null;
  can: ('take' | 'hand_over' | 'deadline' | 'resolve')[];
  /** `not_yet`: why it can't be closed so right now. */
  outcomes: { key: string; label: string; not_yet: string | null }[];
}
export interface TaskCasePerson { id: string | null; side: 'owner' | 'worker'; name: string; email: string | null }
/** The open ones first, the nearest deadline before the others, then those closed in the last two weeks. `find`: one of them, by its id or its number. */
export async function getTaskCases(find?: string | null): Promise<{ cases: TaskCaseRow[]; staff: { id: string; name: string }[] }> {
  return get('/api/admin/task-cases', find ? { case: find } : undefined);
}
export async function actOnTaskCase(id: string, step: { action: 'take' } | { action: 'hand_over'; to: string } | { action: 'deadline'; due_at: string } | { action: 'resolve'; outcome: string; words: string; other_words?: string }): Promise<{ case: TaskCaseRow }> {
  return post(`/api/admin/task-cases/${encodeURIComponent(id)}`, step);
}
/** A helper that Pantopus booked and nobody had allowed, on work that has begun (docs/product/deal-agent/21-hiring-hold-contract.md, section 11). */
export interface TaskBookingRow { id: string; gig_id: string; title: string; poster: string; helper: string; amount_cents: number; payment_status: string | null; task_status: string | null; hold_ends_at: string | null; /** What wasn't as it was allowed. */ why: string[]; found_at: string }
export async function getTaskBookings(): Promise<{ bookings: TaskBookingRow[] }> {
  return get('/api/admin/payment-ops/task-bookings');
}
/** Looked at, with a sentence for our record. */
export async function lookAtTaskBooking(id: string, note: string): Promise<{ bookings: TaskBookingRow[] }> {
  return post(`/api/admin/payment-ops/task-bookings/${encodeURIComponent(id)}`, { note });
}
/** Money whose owner or outcome nobody knows (backend/services/moneyCases.js). `cleared`: open, and nothing is wrong any more. `still`: resolved, and our records still say the same. */
export interface OpenMoneyRow {
  /** What it is about: 'payment:<id>', 'withdrawal:<id>', 'refund:<id>', 'event:<id>' or 'intent:<Stripe's id>'. */
  subject: string;
  kind: string;
  state: 'open' | 'resolved';
  title: string;
  /** What it means, and what to look at. */
  next: string | null;
  cleared: boolean;
  still: boolean;
  /** What was sold: "An invoice". */
  sold: string | null;
  amount_cents: number | null;
  currency: string;
  since: string | null;
  payer: string | null;
  payee: string | null;
  gig_id: string | null;
  payment_id: string | null;
  intent_id: string | null;
  event: string | null;
  owner: { id: string; name: string; you: boolean } | null;
  log: { did: 'taken' | 'resolved' | 'reopened' | 'closed'; by: string; at: string; note: string | null }[];
  can: ('take' | 'close' | 'resolve' | 'reopen')[];
}
/** A business says that a sale's customer was its own already (backend/services/businessMoney/feeCases.js). Only staff read `evidence`. */
export interface FeeCaseRow {
  /** 'fee:<payment id>' */
  subject: string;
  /** "FC-1F2E-3D4C" */
  number: string;
  /** Which of its questions this is: 1, or 2 after a no. */
  round: number;
  state: 'open' | 'answered';
  payment_id: string;
  sold: string;
  on: string | null;
  business: string | null;
  customer: string | null;
  paid_text: string;
  refunded_text: string | null;
  /** What a yes gives back now, and the fee both ways; or why there is nothing to correct right now. Null once it is answered. */
  stake: { cents: number; text: string | null; why: string | null; paid?: 'payment' | 'wallet'; was?: string; own?: string } | null;
  way_text: string;
  reason: string;
  asked_at: string;
  due_at: string | null;
  due_text: string | null;
  late: boolean;
  before: { reason: string; note: string | null } | null;
  evidence: { key: string; text: string }[];
  owner: { id: string; name: string; you: boolean } | null;
  answer: { yes: boolean; note: string; by: string; at: string; cents_text: string | null } | null;
  can: ('take' | 'decide')[];
}
/** The open ones, the oldest first, then the resolved ones of the last two weeks and those that are still the same for us. `more`: there are more than fit. `fees`: absent from older servers. */
export async function getOpenMoney(subject?: string | null): Promise<{ open: OpenMoneyRow[]; resolved: OpenMoneyRow[]; more: boolean; fees?: FeeCaseRow[] }> {
  return get('/api/admin/payment-ops/open-money', subject ? { subject } : undefined);
}
/** Stripe's own answer about one, asked at this moment. */
export async function askBankAboutMoney(subject: string): Promise<{ text: string; known: boolean; until: string | null; asked_at: string }> {
  return get('/api/admin/payment-ops/open-money/bank', { subject });
}
/** `from`: who had it on the page. `kind`: what was wrong on the page. No money moves. `close`: staff gave it back at Stripe, so our own refund isn't sent any more; Stripe's own list decides. */
export async function actOnOpenMoney(subject: string, step: { action: 'take'; from: string | null } | { action: 'resolve'; note: string; kind: string } | { action: 'close' } | { action: 'reopen' }): Promise<{ item: OpenMoneyRow }> {
  return post('/api/admin/payment-ops/open-money', { subject, ...step });
}
/** A yes corrects the fee, once; a no changes nothing. The business reads `note`. */
export async function actOnFeeCase(subject: string, step: { action: 'take'; from: string | null } | { action: 'decide'; round: number; yes: boolean; note: string }): Promise<{ fee: FeeCaseRow }> {
  return post('/api/admin/payment-ops/open-money', { subject, ...step });
}
/** A request that waits for a decision: one of the two said that something is wrong. `stop`: why nothing can be decided right now. */
export interface RequestProblemRow {
  id: string;
  item: boolean;
  title: string;
  summary: string | null;
  amount_text: string | null;
  money: 'held' | 'charged' | 'checking' | 'disputed' | 'paid_out' | 'none';
  stop: string | null;
  hold_ends_at: string | null;
  since: string;
  done_at: string | null;
  done_note: string | null;
  said: string | null;
  asked_by: { id: string; name: string };
  done_by: { id: string; name: string };
}
export async function getRequestProblems(requestId?: string | null): Promise<{ requests: RequestProblemRow[] }> {
  return get('/api/admin/payment-ops/request-problems', requestId ? { request: requestId } : undefined);
}
/** `note`: the sentence both sides read. */
export async function decideRequestProblem(id: string, what: 'confirm' | 'give_back', note: string): Promise<{ id: string; status: string }> {
  return post(`/api/admin/payment-ops/request-problems/${encodeURIComponent(id)}`, { what, note });
}

export async function decideTaskFee(id: string, what: 'waive' | 'stand', note: string): Promise<{ fee: TaskFeeRow }> {
  return post(`/api/admin/payment-ops/task-fees/${encodeURIComponent(id)}`, { what, note });
}
/** `to_both`: the note goes to the buyer and the seller (only "settle" once the hold has ended). */
export async function lookAtHandoverProblem(offerId: string, step: { what: string; note?: string; to_both?: boolean; starts_at?: string; ends_at?: string; request_id?: string }): Promise<{ problem: HandoverProblemRow }> {
  return post(`/api/admin/payment-ops/item-problems/${encodeURIComponent(offerId)}`, step);
}

/** What we keep of an order's address, without the address (services/businessCommerce/addressRequests.js). */
export interface KeptAddressOrder {
  id: string;
  number: string;
  shop: string;
  placed_at: string;
  status: string;
  /** A parcel, not brought by the shop. */
  sent: boolean;
  kept: boolean;
  removed_at: string | null;
  /** When it goes by itself. Null while something keeps it. */
  goes_at: string | null;
  why_kept: string[];
  /** Other admins who asked to open it in the last day and wait for a second admin's yes. */
  asks: { id: string; who: string; why: string; reference: string; at: string }[];
  /** This admin asked, and nobody has said yes yet. */
  waits: boolean;
  /** For the reason and number it was looked up with. */
  can: { show: boolean; ask: boolean; remove: boolean; keep: boolean; let_go: boolean; let_go_legal: boolean };
}
export interface KeptAddress { recipient: string; street: string; unit?: string; city: string; state: string; zip: string; phone?: string; way_in?: string }
/** Why somebody looks, chosen, with the number of the email or case. Both stay on record. */
export interface AddressRequestAbout { why: 'asked_what_we_keep' | 'asked_to_remove' | 'delivery_dispute' | 'legal'; reference: string }
/** Paid for, and nobody touched it for 90 days: somebody has to bring it or give the money back. */
export interface WaitingAddressOrder { id: string; number: string; shop: string; since: string }
export async function getKeptAddresses(): Promise<{ kept: number; held: number; late: number; long: number; removed: number; notes: number; notes_late: number; can_keep: boolean; waiting_count: number; waiting: WaitingAddressOrder[] }> {
  return get('/api/admin/addresses');
}
export interface SealedKind { kind: string; name: string; key: { name: string; now: 'set' | 'none' | 'not_a_key'; older: 'set' | 'none' | 'not_a_key' }; current: number; older: number; unopened: number; old_key_may_go: boolean }
export async function getAddressKeys(): Promise<{ kinds: SealedKind[] }> {
  return get('/api/admin/addresses/keys');
}
/** By an order's number or an email. Each order found is written down as looked up. */
export async function findKeptAddresses(find: string, about: AddressRequestAbout): Promise<{ orders: KeptAddressOrder[]; notes: number; more: boolean }> {
  return post('/api/admin/addresses/find', { find, ...about });
}
export async function actOnKeptAddress(id: string, action: 'show' | 'ask' | 'allow' | 'remove' | 'keep' | 'let_go' | 'let_go_legal', about: AddressRequestAbout, ask?: string): Promise<{ order: KeptAddressOrder; address?: KeptAddress }> {
  return post(`/api/admin/addresses/${encodeURIComponent(id)}`, { action, ...about, ...(ask ? { ask } : {}) });
}

/** How Pantopus AI does, by product and finished week (backend/services/ai/scorecard.js). `few`: fewer people than may be shown. `unread`: that week couldn't be counted. */
export interface AssistantCounts {
  few?: undefined;
  unread?: undefined;
  /** Null in a total over weeks: different people can't be added up. */
  people: number | null; uses: number; input_tokens: number; output_tokens: number; unpriced_tokens: number; dollars: number;
  proposals: number; approved: number; actions: number; replaced: number; refused: number; unanswered: number; by_itself: number; undone: number;
  failed: number; timed_out: number; unreadable: number; not_done: number;
  model_declined: number; paused: number; limit: number; halted: number; fewer: number; cases: number;
  tokens_per_action: number | null; dollars_per_action: number | null;
}
export type AssistantCell = AssistantCounts | { few: true; unread?: undefined } | { unread: true; few?: undefined };
export interface AssistantScorecard {
  min_distinct_people: number;
  time_zone: string;
  /** The Monday each week begins on, the newest first. Every `weeks` below is in this order. */
  weeks: string[];
  /** `total_of`: how many of the weeks are in the total. A week that isn't shown isn't in it. */
  all: { total: AssistantCell; total_of: number; weeks: AssistantCell[] };
  products: { key: string; label: string; total: AssistantCell; total_of: number; weeks: AssistantCell[] }[];
  prices_from: string;
  not_measured: { what: string; why: string }[];
}
export async function getAssistantScorecard(): Promise<AssistantScorecard> {
  return get('/api/admin/assistant/scorecard');
}
