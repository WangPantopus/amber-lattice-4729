// An answer that a page was opened from ("Check out", a plan), until Back brings the person to it again. In memory only,
// the place included: a reload, another account, a new question or half an hour, and it is gone.

import type { IdeaAnswer, IdeaPlace, IdeaWant, OrderAsk } from '@pantopus/types';
import { TAKEN_CARE_OF_KEPT } from '@/lib/takenCareOf';

/** `order`: what an order was asked for with ("soup", "no shellfish"); every request after it says so again. */
export interface Ask { want: IdeaWant; shown: string[]; order?: OrderAsk | null }
export interface KeptAnswer { answer: IdeaAnswer; readAt: number; asked: Ask | null; place: IdeaPlace | undefined }

const KEEP_MS = 30 * 60_000;
const kept = new Map<string, KeptAnswer & { until: number; account: string | null }>();
const accountNow = (): string | null => {
  try { return localStorage.getItem(TAKEN_CARE_OF_KEPT); } catch { return null; }
};

export const keepAnswer = (name: string, value: KeptAnswer): void => { kept.set(name, { ...value, until: Date.now() + KEEP_MS, account: accountNow() }); };
export const forgetAnswer = (name: string): void => { kept.delete(name); };
export function keptAnswer(name: string): KeptAnswer | null {
  const found = kept.get(name);
  if (!found) return null;
  if (found.until > Date.now() && found.account === accountNow()) return found;
  kept.delete(name);
  return null;
}
