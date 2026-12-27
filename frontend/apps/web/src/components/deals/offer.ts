// An offer for discussion while it is written: what the sheet starts with, and what goes out. Only the contract's fields.

import type { deals } from '@pantopus/api';
import { ENDS_FIRST, emptyBid, extrasOf, oneDay, timeState, timesOf, type BidDraft, type BidGig, type TypedTime } from './bid';
import { centsOf } from './parts';
import { timeField, toField } from './times';

const HOUR_MS = 60 * 60 * 1000;

export interface OfferDraft extends TypedTime {
  total: string;
  /** Minutes, while there is no time: "60". */
  length: string;
  answers: Record<string, deals.TalkAnswer>;
  extras: BidDraft['extras'];
}

/** The task's own window and clock, as the fields for a time need them. */
export const timesGig = (window: { opens_at: string | null; closes_at: string | null } | null, zone: string, hours: number | null): BidGig => ({
  id: '', title: '', status: 'open', category: null, price: 0, style: 'quotes', requirements: [], scopeVersion: 1, opens: window?.opens_at ?? null, closes: window?.closes_at ?? null, hours, zone,
});
const hoursOf = ({ starts_at: from, ends_at: to, duration_minutes: minutes }: deals.TalkTerms) => (from && to ? (Date.parse(to) - Date.parse(from)) / HOUR_MS : minutes ? minutes / 60 : null);
export const offerGig = (form: deals.TalkForm): BidGig => timesGig(form.window, form.time_zone, hoursOf(form.terms));

export function offerDraft(form: deals.TalkForm): OfferDraft {
  const { terms } = form;
  const gig = offerGig(form);
  const base = emptyBid(gig);
  return {
    total: terms.total_cents ? String(terms.total_cents / 100) : '', length: terms.duration_minutes ? String(terms.duration_minutes) : '',
    day: terms.starts_at && !oneDay(gig) ? toField(terms.starts_at, form.time_zone).slice(0, 10) : base.day, from: timeField(terms.starts_at, form.time_zone), to: timeField(terms.ends_at, form.time_zone), ownEnd: false,
    answers: Object.fromEntries(terms.answers.map((item) => [item.key, item.answer])),
    extras: Object.fromEntries(terms.extras.map((item) => [item.key, { quantity: String(item.quantity), amount: String(item.amount_cents / 100) }])),
  };
}

export function offerTerms(form: deals.TalkForm, draft: OfferDraft): deals.TalkTerms {
  const times = timesOf(offerGig(form), draft);
  return {
    scope_version: form.terms.scope_version, total_cents: centsOf(draft.total), starts_at: times?.from.toISOString() ?? null, ends_at: times?.to.toISOString() ?? null, duration_minutes: times ? null : Number(draft.length) || null,
    answers: form.rows.map((row) => ({ key: row.key, answer: draft.answers[row.key] ?? row.choices[0].answer })), extras: extrasOf(draft),
  };
}

/** What has to be right with a typed time, or null. */
export function timeProblem(gig: BidGig, value: TypedTime): string | null {
  const { times, backwards, outside, chosen } = timeState(gig, value);
  if ((value.from || value.to) && !times) return 'Choose when it starts and when it ends.';
  if (backwards) return ENDS_FIRST;
  if (outside) return `That’s outside the task’s time: ${chosen}.`;
  return times && times.from <= new Date() ? 'That time has passed. Choose another one.' : null;
}

/** A day they chose goes out only with its hours: it is never left out without a word. */
export const dayAlone = (gig: BidGig, value: TypedTime): string | null => (!gig.opens && value.day && !timesOf(gig, value) ? 'Say from when until when on that day, too.' : null);

/** What has to be right before it can be looked at, or null. */
export function offerProblem(form: deals.TalkForm, draft: OfferDraft): string | null {
  const cents = centsOf(draft.total);
  if (!cents || cents < 100) return 'Name a total of $1 or more.';
  const extras = extrasOf(draft);
  if (extras.length && extras.reduce((sum, item) => sum + item.amount_cents, 0) >= cents) return 'The extras are part of the total, so they have to be less than it.';
  return timeProblem(offerGig(form), draft) ?? dayAlone(offerGig(form), draft);
}

/** How long, where there is no time: half an hour to a day's work, and what the task says. */
export function lengthChoices(minutes: string): { value: string; label: string }[] {
  const listed = [30, 60, 90, 120, 180, 240, 300, 360, 480];
  const own = Number(minutes);
  const all = own && !listed.includes(own) ? [...listed, own].sort((a, b) => a - b) : listed;
  return all.map((one) => ({ value: String(one), label: one < 60 ? `${one} minutes` : `${Math.floor(one / 60)} ${one < 120 ? 'hour' : 'hours'}${one % 60 ? ` ${one % 60} min` : ''}` }));
}
