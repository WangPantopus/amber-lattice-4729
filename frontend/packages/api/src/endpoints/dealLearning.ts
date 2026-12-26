// ============================================================
// LEARNING AND REPEATING: what Pantopus may learn from, "Would you choose this again?", a suggestion, and one remembered
// preference (docs/product/deal-agent/10-learning-contract.md). Every answer is the person's own, and nothing of it belongs in
// analytics, a log or an address. A preference breaks a tie or fills in a form; it never allows anything.
// ============================================================

import { apiRequest, get, post, put } from '../client';

/** These pages show their own errors. */
const QUIET = { suppressDevErrorOverlay: true };
const zone = () => { try { return { device_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }; } catch { return undefined; } };
const at = '/api/ai/learning';

export interface LearningSource { id: string; title: string; line: string; range: string; on: boolean; since_line: string | null }
/** `seen` goes back as it came. */
export interface Suggestion {
  id: string; title: string; preference: string; does: string; source_line: string;
  sources: { source: string; type: string; date: string }[]; note: string;
  actions: { answer: 'remember' | 'once' | 'no'; label: string }[]; seen: string;
}
/** `state`: "in_use", or "held" while what it came from is turned off. */
export interface RememberedPreference { memory_id: string; id: string; title: string; state: string; state_line: string; link: string }
/** What was put aside or forgotten changed: "Goes on without it.", "Paused. Review it to start again.". */
export interface Touched { deal_id: string; title: string; state: string; line: string; link: string }
export interface LearningPage {
  title: string; promise: string; never: string; sources: LearningSource[]; suggestion: Suggestion | null; preferences: RememberedPreference[];
  declined: { id: string; title: string; label: string }[];
  /** After one was turned off. */
  held?: { id: string; title: string }[]; touched?: Touched[];
}
export async function getLearning(): Promise<LearningPage> { return get<LearningPage>(at, zone(), QUIET); }
export async function setSource(id: string, on: boolean): Promise<LearningPage> { return put<LearningPage>(`${at}/sources/${encodeURIComponent(id)}`, { on }, QUIET); }
export async function askAgainAbout(id: string): Promise<LearningPage> { return post<LearningPage>(`${at}/ask-again`, { id }, QUIET); }

/** One finished thing, asked about once. No answer means nothing. */
export interface Again {
  type: string; id: string; role: string; title: string; about: string; line: string;
  answers: { answer: 'yes' | 'no'; label: string }[]; reasons_title: { yes: string; no: string }; reasons: { yes: { id: string; label: string }[]; no: { id: string; label: string }[] };
  problem: { label: string; link: string } | null; answer: { answer: 'yes' | 'no'; reasons: string[] } | null;
  /** After a yes: opens the sheet with these terms, and starts nothing. */
  repeat: { label: string; role: string; terms: Record<string, unknown>; repeat: Record<string, unknown>; link: string } | null;
}
export async function answerAgain(body: { type: string; id: string; answer: 'yes' | 'no'; reasons: string[] }): Promise<Again> { return post<Again>(`${at}/again`, body, QUIET); }
export async function takeBackAgain(type: string, id: string): Promise<void> { await apiRequest('DELETE', `${at}/again?${new URLSearchParams({ type, id })}`, undefined, QUIET); }

export async function answerSuggestion(body: { id: string; seen: string; answer: 'remember' | 'once' | 'no' }): Promise<{ memory_id?: string }> { return post<{ memory_id?: string }>(`${at}/suggestion`, body, QUIET); }

/** One remembered preference (08B). */
export interface Preference {
  id: string; title: string; fact: string; state: string; why: { title: string; line: string }; remembered_line: string;
  used_in: { title: string; rows: { deal_id: string; title: string; line: string | null; state: string; after: string; link: string }[] };
  forget: { title: string; line: string; note: string }; edit: { title: string; choices: { value: string; label: string; chosen: boolean }[] } | null;
  actions: { kind: string; label: string }[]; touched?: Touched[];
}
const one = (memoryId: string) => `${at}/preferences/${encodeURIComponent(memoryId)}`;
export async function getPreference(memoryId: string): Promise<Preference> { return get<Preference>(one(memoryId), zone(), QUIET); }
export async function editPreference(memoryId: string, value: string): Promise<Preference> { return apiRequest<Preference>('PATCH', one(memoryId), { value }, QUIET); }
export async function keepPreference(memoryId: string): Promise<Preference> { return post<Preference>(`${one(memoryId)}/keep`, {}, QUIET); }
/** Forgets anything that is remembered, and says what it touched. */
export async function forgetWithTouched(memoryId: string): Promise<{ touched: Touched[] }> { return apiRequest<{ touched: Touched[] }>('DELETE', `/api/ai/memory/${encodeURIComponent(memoryId)}?touched=true`, undefined, QUIET); }

/** Something that started from what repeats, on Taken care of: the week behind it. */
export interface WeekBehind { title: string; range: string; rows: { deal_id: string; title: string; line: string; missed: { title: string; line: string }[]; link: string }[]; decide: { title: string; line: string; link: string }[] }
/** Three things Taken care of may add, each of them or null. */
export interface LearningBlock { again: Again | null; suggestion: Suggestion | null; week: WeekBehind | null }
/** What a sheet says beside a field that came from a preference. */
export interface Used { memory_id: string; field: string; title: string; line: string; link: string }

/** "Repeat this": the clock and the caps. */
export interface RepeatTerms {
  every: 'week' | 'two_weeks' | 'month'; starts: string | null; until: string | null; most_each: number; most: number | null; cap_cents: number | null; quiet: { from: string; to: string } | null;
  /** A poster's: which of their new tasks. */
  categories?: string[] | null; windows?: { days: number[]; from: string; to: string }[] | null;
  counted_from?: string | null; zone?: string;
}
