// An answer that a page was opened from ("Check out", a plan), until Back brings the person to it again. In memory only,
// the place included: a reload, another account, a new question or half an hour, and it is gone.

import type { IdeaAnswer, IdeaPlace, IdeaWant, OrderAsk } from '@pantopus/types';

/** `order`: what an order was asked for with ("soup", "no shellfish"); every request after it says so again. */
export interface Ask { want: IdeaWant; shown: string[]; order?: OrderAsk | null }
export interface KeptAnswer { answer: IdeaAnswer; readAt: number; asked: Ask | null; place: IdeaPlace | undefined }

const KEEP_MS = 30 * 60_000;
const kept = new Map<string, KeptAnswer & { until: number }>();
/** Whose answers these are: another number for everyone who signs in. */
let signIn = 0;
export const signInNow = (): number => signIn;

/** `asWho`: the sign-in the screen was opened in. One that closes because somebody else signed in keeps nothing. */
export const keepAnswer = (name: string, value: KeptAnswer, asWho: number): void => { if (asWho === signIn) kept.set(name, { ...value, until: Date.now() + KEEP_MS }); };
/** Somebody else is signed in now, or nobody. */
export const forgetAnswers = (): void => { signIn += 1; kept.clear(); };
export const forgetAnswer = (name: string): void => { kept.delete(name); };
export function keptAnswer(name: string): KeptAnswer | null {
  const found = kept.get(name);
  if (!found) return null;
  if (found.until > Date.now()) return found;
  kept.delete(name);
  return null;
}
