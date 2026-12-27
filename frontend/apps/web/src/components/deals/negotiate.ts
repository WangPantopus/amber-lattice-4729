// "Negotiate for me" for a poster while it is written: what the sheet holds, and what goes out. What Pantopus may then do is
// always the server's to say (deals.previewForTask, or deals.previewDraft before there is a task).

import type { deals } from '@pantopus/api';
import type { Asked } from './JobIncludes';
import { centsOf, dollarsOf, numberWord } from './parts';

export const QUESTIONS: { value: deals.QuestionKind; label: string; inside: string }[] = [
  { value: 'scope', label: 'What’s included', inside: 'what’s included' }, { value: 'supplies', label: 'Supplies', inside: 'supplies' },
  { value: 'time', label: 'The time', inside: 'the time' }, { value: 'duration', label: 'How long it takes', inside: 'how long it takes' },
];

export interface NegotiateDraft {
  level: deals.Level;
  /** The first offer and the last one, as typed. */
  target: string; last: string;
  /** What some more is worth, by requirement; and what the poster can bring themself. */
  more: Record<string, string>; provide: string[];
  questions: deals.QuestionKind[];
}
export const NO_NEGOTIATING: NegotiateDraft = { level: 'assist', target: '', last: '', more: {}, provide: [], questions: QUESTIONS.map((one) => one.value) };

const amount = (typed: string) => (typed.trim() ? centsOf(typed) : null);
/** What may still be traded: more work for something that isn't a must, and supplies. */
export const tradeable = (asked: Asked[], mustNot: string[]) => ({ more: asked.filter((item) => mustNot.includes(item.key)), provide: asked.filter((item) => item.kind === 'supply') });

export function negotiateTerms(draft: NegotiateDraft, asked: Asked[], mustNot: string[]): Partial<deals.PosterTerms> {
  if (draft.level === 'assist') return { level: 'assist' };
  const can = tradeable(asked, mustNot);
  const provide = can.provide.filter((item) => draft.provide.includes(item.key));
  return {
    // With "Handle everything" it negotiates only from a first offer of their own: a last one alone allows nothing, so it isn't sent.
    level: draft.level, target_cents: amount(draft.target), last_cents: amount(draft.target) || draft.level === 'negotiate' ? amount(draft.last) : null, questions: draft.questions,
    trades: [
      ...can.more.filter((item) => !provide.includes(item)).flatMap((item): deals.Trade[] => { const cents = amount(draft.more[item.key] ?? ''); return cents ? [{ kind: 'include', key: item.key, up_to_cents: cents }] : []; }),
      ...provide.map((item): deals.Trade => ({ kind: 'supply', key: item.key })),
    ],
  };
}
export const negotiateFrom = (terms: Partial<deals.PosterTerms>): NegotiateDraft => ({
  level: (terms as { auto?: unknown }).auto ? 'handle' : terms.level ?? 'assist', target: terms.target_cents ? String(terms.target_cents / 100) : '', last: terms.last_cents ? String(terms.last_cents / 100) : '',
  more: Object.fromEntries((terms.trades ?? []).flatMap((trade) => (trade.kind === 'include' ? [[trade.key, String(trade.up_to_cents / 100)]] : []))),
  provide: (terms.trades ?? []).filter((trade) => trade.kind === 'supply').map((trade) => trade.key), questions: terms.questions ?? NO_NEGOTIATING.questions,
});

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const listed = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] ?? '');
const shortOf = (item: Asked) => item.short ?? item.label;
export const provideText = (draft: NegotiateDraft, asked: Asked[]) => { const mine = asked.filter((item) => draft.provide.includes(item.key)); return mine.length ? capital(listed(mine.map((item, i) => (i ? shortOf(item).toLowerCase() : shortOf(item))))) : 'Nothing'; };
export const askText = (draft: NegotiateDraft) => (draft.questions.length ? `${numberWord(draft.questions.length)} ${draft.questions.length === 1 ? 'thing' : 'things'}` : 'Nothing');
export const moreText = (draft: NegotiateDraft, items: Asked[]) => { const said = items.filter((item) => amount(draft.more[item.key] ?? '')); return said.length ? said.map((item) => `${shortOf(item)}: up to ${dollarsOf(amount(draft.more[item.key]) as number)}`).join(' · ') : 'None'; };

/** The rows on "Review task", as the server's summary has them. */
export function negotiateLines(draft: NegotiateDraft, asked: Asked[], mustNot: string[]): { label: string; value: string }[] {
  if (draft.level === 'assist') return [];
  const { more, provide } = tradeable(asked, mustNot);
  const say = (typed: string, none: string) => { const cents = amount(typed); return cents ? dollarsOf(cents) : none; };
  return [
    { label: 'First offer', value: say(draft.target, draft.level === 'handle' ? 'None' : 'Not said') }, { label: 'Last offer', value: amount(draft.target) || draft.level === 'negotiate' ? say(draft.last, 'None') : 'None' },
    ...more.filter((item) => amount(draft.more[item.key] ?? '')).map((item) => ({ label: `More for ${item.noun ?? shortOf(item).toLowerCase()}`, value: `up to ${say(draft.more[item.key], '')}` })),
    ...(provide.some((item) => draft.provide.includes(item.key)) ? [{ label: 'I can provide', value: provideText(draft, provide) }] : []),
    { label: 'I may ask about', value: draft.questions.length ? capital(listed(QUESTIONS.filter((one) => draft.questions.includes(one.value)).map((one) => one.inside))) : 'Nothing' },
  ];
}

/** What has to be right about the numbers, by its field: the server's own checks, before anything is sent. */
export function negotiateProblems(draft: NegotiateDraft, asked: Asked[], mustNot: string[], limit: number | null): deals.DealProblem[] {
  if (draft.level === 'assist') return [];
  const [target, last] = [amount(draft.target), amount(draft.last)];
  const extra = tradeable(asked, mustNot).more.reduce((sum, item) => sum + (amount(draft.more[item.key] ?? '') ?? 0), 0);
  if (!target) return draft.level === 'handle' ? [] : [{ field: 'target_cents', line: 'Say what I’d offer first.' }];
  if (limit && target > limit) return [{ field: 'target_cents', line: `That’s over your ${dollarsOf(limit)} limit.` }];
  if (last && last < target) return [{ field: 'last_cents', line: 'Your last offer can’t be less than your first one.' }];
  if (last && limit && last > limit) return [{ field: 'last_cents', line: `That’s over your ${dollarsOf(limit)} limit.` }];
  if (extra && limit && (last ?? target) + extra > limit) return [{ field: 'trades', line: `With everything extra that could pass your ${dollarsOf(limit)} limit. Lower one of them.` }];
  return [];
}

/** The task in a composer, for reading the terms back before it is posted. */
export const draftSubject = ({ category, requirements, hours, from, to, deadline = null, place }: {
  category: string; requirements: deals.Requirement[] | null | undefined; hours: number | null | undefined; from: Date | null; to: Date | null; deadline?: Date | null; place: { latitude?: number | null; longitude?: number | null } | null;
}): deals.DraftSubject => ({
  category, requirements: requirements ?? null, estimated_duration: hours ?? null, schedule_type: from ? 'scheduled' : 'flexible', scheduled_start: from?.toISOString() ?? null, time_window_start: from?.toISOString() ?? null, time_window_end: to?.toISOString() ?? null,
  deadline: deadline && deadline > new Date() ? deadline.toISOString() : null, engagement_mode: 'quotes', pay_type: 'offers', location: place?.latitude != null && place.longitude != null ? { latitude: Number(place.latitude), longitude: Number(place.longitude) } : null,
});
/** The names on "Review task", and on the sheet until the server's own are read. */
export const POSTER_LEVELS: deals.LevelChoice[] = [
  { id: 'assist', title: 'Assist me', line: 'I compare bids and draft replies.', offered: true, why: null },
  { id: 'negotiate', title: 'Negotiate for me', line: 'I ask and send proposals. You approve the hire.', offered: true, why: null },
  { id: 'handle', title: 'Handle everything', line: 'I reserve one helper within your rules. You pay to book.', offered: true, why: null },
];
export const levelOf = (level: deals.Level | undefined) => POSTER_LEVELS.find((one) => one.id === level) ?? POSTER_LEVELS[0];
