// ============================================================
// PLACE — address-led home intelligence (the "Place" / ProfileDashboard)
//
// Thin wrappers over the PlaceIntelligence section-envelope contract
// (@pantopus/types · placeIntelligence.ts), served by:
//   GET /api/homes/:id/intelligence — the living dashboard for a saved
//                                     / claimed / verified place (T1–T4)
//   GET /api/public/place           — the anonymous T0 one-shot preview
//
// Reuses the shared axios client. The richer AI surfaces
// (ai.getPlaceBrief / getNeighborhoodPulse) stay where the dashboard
// wants narrative copy; these wrappers carry the structured contract.
// ============================================================

import { get, post, put, RECORD_VOCABULARY } from '../client';
import type {
  BallotTeaser,
  PlaceIntelligence,
  PlaceDensityBucket,
  PlaceGroup,
  PlaceBand,
  PlaceSection,
  PlaceSectionId,
} from '@pantopus/types';

// ─── Public preview (T0) — the anonymous one-shot demonstration ───
// NOTE: the preview returns the sanitized `free` mini-shape (flood,
// density bucket, area teaser — what native clients decode) PLUS, since
// Wedge v2 (D1), the full free Band-A snapshot as `sections` (the same
// PlaceSection envelopes the dashboard renders) and one `aha` card —
// the most non-obvious fact for this spot. Only Band B (ATTOM, paid)
// remains a *locked descriptor*. Mirrors backend/routes/public.js.

/**
 * `could_not_place` and `unsupported_region` are DIFFERENT answers, and
 * a client that renders them alike tells a US resident during a geocoder
 * outage that the product is not for them. Only `unsupported_region`
 * means the address resolved outside US coverage.
 */
export type PlacePreviewStatus = 'ready' | 'partial' | 'could_not_place' | 'unsupported_region';

export interface PlacePreviewFlood {
  status: 'ready' | 'unavailable';
  zone?: string;
  description?: string | null;
  source: string;
}

export interface PlacePreviewDensity {
  status: 'ready';
  /** k-anon bucket only — never a count (§4.1). */
  bucket: PlaceDensityBucket;
  label: string;
  source: string;
}

export interface PlacePreviewArea {
  status: 'ready' | 'unavailable';
  median_year_built?: number | null;
  median_home_value?: number | null;
  note: string;
  source: string;
}

export type PlacePreviewAhaTone = 'alert' | 'watch' | 'info' | 'calm';

/**
 * The aha card — one headline the visitor did not know about their own
 * address, ranked by surprise server-side (placePreviewService.pickAha).
 * `section_id` is null for the "quiet on every layer" card.
 */
export interface PlacePreviewAha {
  section_id: PlaceSectionId | null;
  tone: PlacePreviewAhaTone;
  /** Short badge, e.g. "High", "AQI 31", "Zone X", "Quiet". */
  grade: string | null;
  headline: string;
  detail: string;
  /** The question the claim answers, e.g. "Claim it to get smoke-day alerts every morning." */
  follow_up: string;
}

/**
 * The preview's headline dollar figure (Wave 4). A real, free, public
 * benchmark for the AREA — an NFIP tract premium band or a HUD county
 * fair market rent — never a quote, never "your home".
 *
 * `money_lead: null` means no figure was genuinely available. The tiles
 * then carry the page exactly as they did before: NEVER synthesize a
 * number client-side, and never leave a placeholder where one would be.
 */
export interface PlacePreviewMoneyLead {
  /** `home_value` since LOOKUPORDER (the area's typical home value); a client draws an unknown kind as a dollar figure. */
  kind: 'flood_premium' | 'rent_band' | 'home_value' | (string & {});
  /** Server-composed sentence with the figure already in it. */
  headline: string;
  /** What the figure is drawn from, and what it is not. */
  detail: string;
  low: number;
  high: number;
  /** The geography the figure describes, e.g. "census tract", "county". */
  scope: string;
  source: string;
}

/** A tone for a glance row: the stand-out card's four. */
export type PlacePreviewTone = 'alert' | 'watch' | 'calm' | 'info';

/** One line of the "At a glance" card: one check, worst first (LOOKUPORDER). */
export interface PlacePreviewGlanceRow {
  id: string;
  label: string;
  /** At most 28 characters, written by the server. */
  value: string;
  tone: PlacePreviewTone;
  /** The section card a tap on the row scrolls to. */
  section_id: string;
}

/** The order a client draws the lookup in (LOOKUPORDER). Unknown blocks are skipped. */
export interface PlacePreviewLayout {
  version: string;
  /** 'aha' | 'ballot' | 'glance' | 'money' | 'record' | 'ask' | 'group:<id>' | 'section:<id>' | 'locked' | 'not_checked' | 'privacy' */
  order: string[];
  /** The side-by-side test: while on, the web draws the old order for part of its visitors. */
  split?: { on: boolean; share: number; until: string | null };
}

/** The money card: area figures, never this home's (LOOKUPORDER, founder 2026-11-24). Every part is optional. */
export interface PlacePreviewMoney {
  value?: { amount: number; label: string; scope: string; source: string };
  tax?: { amount: number; label: string; scope: string; source: string };
  trend?: {
    /** What `last_change_pct` is about: the ZIP's own last year, or the county's. */
    scope: 'zip' | 'county';
    area_name: string;
    county_name: string | null;
    /** The county's own last yearly change: the curve's label. */
    county_last_change_pct?: number | null;
    year: number;
    last_change_pct: number;
    since_year: number;
    since_change_pct: number;
    years: number[];
    /** The county's price level each year as percent change since the first year (a price index, never dollars). */
    change_since_first_pct: number[];
    source: string;
  };
  record_line?: string;
}

/** A gated section descriptor — drives a LockedCard + the soft wall. */
export interface PlacePreviewLockedSection {
  id: string;
  group: PlaceGroup;
  title: string;
  band: PlaceBand;
  /** The tier that opens it: account = T1, claim = T3. */
  unlock: 'account' | 'claim';
  reason: string;
}

export interface PlacePreview {
  status: PlacePreviewStatus;
  tier: 'preview';
  region: 'US' | null;
  /** Present on `unsupported_region`. */
  message?: string;
  /** Sanitized area-level place identity (no exact coords). */
  place?: {
    address: string | null;
    city: string | null;
    state: string | null;
    zipcode: string | null;
  };
  /**
   * The lead figure, above the tiles. Null (or absent) when nothing
   * real was available — fall back to the tiles, do not invent one.
   */
  money_lead?: PlacePreviewMoneyLead | null;
  /** The free demonstration subset (present on ready/partial). */
  free?: {
    flood: PlacePreviewFlood;
    density: PlacePreviewDensity;
    area: PlacePreviewArea;
  };
  /** The one most surprising fact for this spot (present on ready/partial). */
  aha?: PlacePreviewAha;
  /** Every free Band-A layer as section envelopes, in dashboard order. */
  sections?: PlaceSection[];
  locked?: PlacePreviewLockedSection[];
  disclaimer?: string;
  /**
   * Ballot P0 teaser (docs/ballot-implementation-plan-2026-09-24.md §5.3).
   * Absent while the `ballot_p0` flag is off; null when it timed out.
   */
  ballot_teaser?: BallotTeaser | null;
  /** The order to draw the lookup in (LOOKUPORDER); absent from older servers. */
  layout?: PlacePreviewLayout;
  /** One row per check with an answer, worst first. */
  glance?: PlacePreviewGlanceRow[];
  /** The sections that could not be checked today. */
  not_checked?: { id: string; label: string }[];
  /** The money card; absent when nothing is held. */
  money?: PlacePreviewMoney;
  /** The flood cost band whenever held, whatever `money_lead` is; drawn first in Risk. */
  flood_cost?: PlacePreviewMoneyLead | null;
  /** Sent back with the reading request (SPEC 5.1a): signed by the server for this lookup's place, good for an hour. */
  reading_ticket?: string;
  /** The next date to question the county's value by, where the address's state prints one; absent otherwise. */
  tax_appeal?: { date: string; note: string; source: { name: string; url: string } };
}

/**
 * The living, updating dashboard for a saved place. The viewer's tier
 * (T1–T4) and per-section access / gating are resolved server-side and
 * carried in each section envelope.
 *
 * Pass `sections` to lazy-load a subset (e.g. a detail page refreshing
 * only its own group): the response then carries just those envelopes,
 * in canonical order. Omitted ⇒ the full launch set.
 *
 * Every request carries `ballot=1`: the client's opt-in to the Ballot
 * fields (and the finished-election payload), so a build without Ballot
 * never receives them. Every web caller goes through this function.
 * So does `vocabulary=2`: where a Home's record came from, once it says.
 *
 * GET /api/homes/:id/intelligence?ballot=1&vocabulary=2[&sections=a,b,c]
 */
export async function getPlaceIntelligence(
  homeId: string,
  sections?: PlaceSectionId[],
): Promise<PlaceIntelligence> {
  const params: { ballot: 1; vocabulary: string; sections?: string } = { ballot: 1, ...RECORD_VOCABULARY };
  if (sections && sections.length) params.sections = sections.join(',');
  return get<PlaceIntelligence>(`/api/homes/${homeId}/intelligence`, params);
}

/**
 * The anonymous, address-only preview — no account required. Returns the
 * free Band-A subset live (flood, density bucket, area teaser) with
 * everything recurring or exact as a `locked` descriptor. Non-persistent
 * (no DB writes): close and reopen still hits the wall.
 *
 * GET /api/public/place?address=...
 */
export async function getPublicPlacePreview(address: string): Promise<PlacePreview> {
  return get<PlacePreview>('/api/public/place', { address });
}

/** Pantopus AI's reading of a lookup (LOOKUPORDER SPEC 5): written from the page's public records only. */
export interface PlaceReading {
  /** Two or three sentences: what matters most here. */
  matters: string;
  /** At most three steps, each from the agency behind the fact. */
  steps: { text: string; source: string }[];
  /** What the page can't tell about this home. */
  cannot_tell: string;
  /** Exactly three questions, each with its answer. */
  questions: { q: string; a: string }[];
}

/**
 * The reading for an address this browser looked up in the last ten minutes. Any error (switched off, not looked
 * up, the day's cap, a refused or broken answer) means there is no reading to show: the page hides its Ask row.
 */
export async function getPublicPlaceReading(address: string, ticket?: string | null): Promise<{ reading: PlaceReading }> {
  return post<{ reading: PlaceReading }>('/api/public/place/reading', { address, ...(ticket ? { ticket } : {}) });
}

/**
 * Systems Ledger — "it was replaced". Records what the household knows
 * about a system's install year; provenance ratchets, so a resident's
 * answer is never overwritten by a derived source.
 *
 * PUT /api/homes/:id/systems/:key
 */
export async function putHomeSystem(
  homeId: string,
  systemKey: string,
  installedYear: number,
): Promise<{ ok: boolean }> {
  return put<{ ok: boolean }>(`/api/homes/${homeId}/systems/${systemKey}`, { installed_year: installedYear });
}
