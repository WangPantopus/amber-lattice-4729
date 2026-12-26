// "Repeat this" while it is written (contract 10, section 8): the clock and the caps of something that starts again by itself.
// What isn't touched goes back as the server had it, with its own first day: only then do its counts go on.

import type { dealLearning } from '@pantopus/api';
import { centsOf } from '../parts';
import { fromField, toField } from '../times';

export type RepeatRole = 'buyer' | 'helper' | 'poster';
export interface RepeatDraft {
  on: boolean;
  every: 'week' | 'two_weeks' | 'month';
  /** Days, "2027-01-02". Empty: today, and twelve weeks on. */
  starts: string; until: string;
  mostEach: string; most: string; cap: string;
  quiet: boolean; from: string; to: string;
}
export const EVERY = [{ value: 'week', label: 'Every week' }, { value: 'two_weeks', label: 'Every two weeks' }, { value: 'month', label: 'Every month' }] as const;
export const NO_REPEAT: RepeatDraft = { on: false, every: 'week', starts: '', until: '', mostEach: '1', most: '', cap: '', quiet: true, from: '21:00', to: '08:00' };
const dayOf = (at: string | null | undefined, zone: string | null) => toField(at, zone).slice(0, 10);

export function repeatDraft(terms: Partial<dealLearning.RepeatTerms> | null | undefined, zone: string | null): RepeatDraft {
  if (!terms) return NO_REPEAT;
  return {
    on: true, every: terms.every ?? 'week', starts: dayOf(terms.starts, zone), until: dayOf(terms.until, zone), mostEach: String(terms.most_each ?? 1), most: terms.most ? String(terms.most) : '',
    cap: terms.cap_cents ? String(terms.cap_cents / 100) : '', quiet: terms.quiet !== null, from: terms.quiet?.from ?? '21:00', to: terms.quiet?.to ?? '08:00',
  };
}
/** `was`: as the page gave it. A day that wasn't changed goes back to the second, and so do its counts. */
export function repeatTerms(draft: RepeatDraft, zone: string | null, was: Partial<dealLearning.RepeatTerms> | null | undefined, more: Partial<dealLearning.RepeatTerms> = {}): dealLearning.RepeatTerms {
  const day = (typed: string, saved: string | null | undefined) => (saved && dayOf(saved, zone) === typed ? saved : typed ? fromField(`${typed}T12:00`, zone)?.toISOString() ?? null : null);
  return {
    ...(was ?? {}), ...more, every: draft.every, starts: day(draft.starts, was?.starts), until: day(draft.until, was?.until), most_each: Number(draft.mostEach) || 1, most: draft.most.trim() ? Number(draft.most) : null,
    cap_cents: draft.cap.trim() ? centsOf(draft.cap) : null, quiet: draft.quiet ? { from: draft.from, to: draft.to } : null,
  };
}
export function repeatWrong(draft: RepeatDraft): Partial<Record<'mostEach' | 'most' | 'cap' | 'quiet', string>> {
  if (!draft.on) return {};
  const count = (typed: string, most: number) => /^\d+$/.test(typed) && Number(typed) >= 1 && Number(typed) <= most;
  return {
    ...(count(draft.mostEach, 10) ? {} : { mostEach: 'From 1 to 10.' }), ...(!draft.most.trim() || count(draft.most, 260) ? {} : { most: 'Check this number.' }),
    ...(!draft.cap.trim() || (centsOf(draft.cap) ?? 0) >= 100 ? {} : { cap: 'Check this amount.' }), ...(draft.quiet && draft.from === draft.to ? { quiet: 'Quiet hours need a beginning and an end.' } : {}),
  };
}
