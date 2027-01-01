// A helper's bid while it is written: what it holds, how it is filled in from an earlier one, and what goes out.

import type { deals } from '@pantopus/api';
import { centsOf } from './parts';
import { endOf, fromField, timeField, toField, whenText } from './times';

/** What the bid form needs of a task. */
export interface BidGig {
  id: string; title: string; status: string; category: string | null; price: number;
  /** "set_price", "quotes" or "open_bids". */
  style: string;
  requirements: deals.RequirementRow[];
  scopeVersion: number;
  opens: string | null; closes: string | null;
  hours: number | null;
  /** The clock at the task ("America/Los_Angeles"): every time in a bid is meant there. */
  zone: string | null;
  /** Which version of the task the page shows. It goes back unchanged with what they answer. */
  readKey?: string;
}
export const bidGigOf = (gig: Record<string, unknown>): BidGig => ({
  id: String(gig.id), title: String(gig.title ?? ''), status: String(gig.status ?? ''), category: (gig.category as string) ?? null, price: Number(gig.price) || 0, style: String(gig.price_style ?? 'open_bids'),
  requirements: (Array.isArray(gig.requirements) ? gig.requirements : []) as deals.RequirementRow[], scopeVersion: Number(gig.scope_version) || 1,
  opens: (gig.time_window_start ?? gig.scheduled_start ?? null) as string | null, closes: (gig.time_window_end ?? null) as string | null, hours: Number(gig.estimated_duration) || null, zone: (gig.time_zone as string) || null, readKey: (gig.read_key as string) || undefined,
});

export interface BidDraft {
  amount: string;
  /** "2027-01-09", "10:00", "11:00", on the clock at the task. */
  day: string; from: string; to: string;
  answers: Record<string, deals.ScopeAnswer>;
  extras: Record<string, { quantity: string; amount: string }>;
  note: string;
  /** The person's own numbers for this bid. null: the server starts from their search, or from the straight line. */
  trip: deals.Trip | null;
  /** They chose the end themselves: it no longer moves with the start. */
  ownEnd?: boolean;
}
const DAY_MS = 24 * 60 * 60 * 1000;
const dateOf = (at: string | Date, zone: string | null) => toField(at, zone).slice(0, 10);
/** The task is one stretch of at most a day, also past midnight: only the hours are asked. */
export const oneDay = (gig: BidGig): boolean => !!gig.opens && (!gig.closes || Date.parse(gig.closes) - Date.parse(gig.opens) <= DAY_MS);
/** It goes on past midnight, so "1 AM" is the next morning. */
const pastMidnight = (gig: BidGig): boolean => oneDay(gig) && !!gig.opens && !!gig.closes && dateOf(gig.opens, gig.zone) !== dateOf(new Date(Date.parse(gig.closes) - 1), gig.zone);
export const emptyBid = (gig: BidGig): BidDraft => ({
  amount: gig.style === 'set_price' ? String(gig.price) : '', day: gig.opens ? dateOf(gig.opens, gig.zone) : '', from: '', to: '', answers: {}, extras: {}, note: '', trip: null,
});
/** An earlier bid, to change: what the task still asks for keeps its answer. */
export function draftOf(gig: BidGig, bid: deals.ScopedBid): BidDraft {
  const base = emptyBid(gig);
  const asked = new Set(gig.requirements.filter((row) => row.by !== 'poster').map((row) => row.key));
  return {
    ...base, amount: String(Number(bid.bid_amount)), note: bid.message ?? '',
    ...(bid.starts_at ? { day: oneDay(gig) && gig.opens ? dateOf(gig.opens, gig.zone) : dateOf(bid.starts_at, gig.zone), from: timeField(bid.starts_at, gig.zone), to: timeField(bid.ends_at, gig.zone), ownEnd: true } : {}),
    answers: Object.fromEntries((bid.scope?.answers ?? []).filter((item) => asked.has(item.key)).map((item) => [item.key, item.answer])),
    extras: Object.fromEntries((bid.scope?.extras ?? []).map((item) => [item.key, { quantity: String(item.quantity), amount: String(item.amount_cents / 100) }])),
  };
}

/** The hours, as typed. */
export type TypedTime = Pick<BidDraft, 'day' | 'from' | 'to' | 'ownEnd'>;
export function timesOf(gig: BidGig, draft: TypedTime): { from: Date; to: Date } | null {
  let from = draft.day && draft.from ? fromField(`${draft.day}T${draft.from}`, gig.zone) : null;
  if (from && gig.opens && pastMidnight(gig) && from < new Date(gig.opens)) from = fromField(`${dateOf(new Date(from.getTime() + DAY_MS), gig.zone)}T${draft.from}`, gig.zone);
  const to = endOf(from, draft.to, gig.zone);
  return from && to ? { from, to } : null;
}
/** On a task of one day an end before the start isn't the next morning. */
export const endsFirst = (gig: BidGig, draft: TypedTime): boolean => oneDay(gig) && !pastMidnight(gig) && !!draft.from && !!draft.to && draft.to <= draft.from;
export const ENDS_FIRST = 'The end has to come after the start.';
/** The hours as moments, and what is wrong with them. `chosen`: the time the poster chose, in words. */
export function timeState(gig: BidGig, draft: TypedTime): { times: { from: Date; to: Date } | null; backwards: boolean; outside: boolean; chosen: string | null } {
  const times = timesOf(gig, draft);
  const backwards = endsFirst(gig, draft);
  const outside = !!times && !backwards && ((!!gig.opens && times.from < new Date(gig.opens)) || (!!gig.closes && times.to > new Date(gig.closes)));
  return { times, backwards, outside, chosen: whenText(gig.opens ? new Date(gig.opens) : null, gig.closes ? new Date(gig.closes) : null, gig.zone) };
}
export const extrasOf = (draft: Pick<BidDraft, 'extras'>): deals.BidExtra[] => Object.entries(draft.extras).flatMap(([key, item]) => {
  const cents = centsOf(item.amount);
  const quantity = Number(item.quantity || '1');
  return cents && Number.isInteger(quantity) && quantity > 0 ? [{ key, quantity, amount_cents: cents }] : [];
});

/** What goes to the server: the full total, extras included, and an answer for each thing asked (none counts as unsure). */
export function outgoing(gig: BidGig, draft: BidDraft): deals.BidTerms {
  const times = timesOf(gig, draft);
  return {
    bid_amount: (centsOf(draft.amount) ?? 0) / 100, ...(times ? { starts_at: times.from.toISOString(), ends_at: times.to.toISOString() } : {}),
    scope: { version: gig.scopeVersion, answers: gig.requirements.filter((row) => row.by !== 'poster').map((row) => ({ key: row.key, answer: draft.answers[row.key] ?? 'unsure' })), extras: extrasOf(draft) },
  };
}

/** What has to be right before it can be reviewed, or null. */
export function bidProblem(gig: BidGig, draft: BidDraft, suggesting: boolean): string | null {
  const cents = centsOf(draft.amount);
  if (!cents) return 'Name your total first.';
  if (suggesting && cents <= Math.round(gig.price * 100)) return `Enter more than $${gig.price}.`;
  if (suggesting && draft.note.trim().length < 5) return 'Say why, in a few words.';
  if ((draft.from || draft.to) && !timesOf(gig, draft)) return 'Choose when you start and when you finish.';
  if (!gig.opens && draft.day && !timesOf(gig, draft)) return 'Say from when until when on that day, too.';
  if (endsFirst(gig, draft)) return ENDS_FIRST;
  if (extrasOf(draft).reduce((sum, item) => sum + item.amount_cents, 0) >= cents && extrasOf(draft).length) return 'The extras are part of your total, so they have to be less than it.';
  return null;
}
