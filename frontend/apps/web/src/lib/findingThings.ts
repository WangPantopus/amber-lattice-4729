// Finding things (docs/product/autopilot-v2/11-finding-things-contract.md): what the screens share. Nothing here keeps
// a place: where the person is lives in the memory of the screen that asked, for that one answer.

import type { IdeaAnswer, IdeaWant } from '@pantopus/types';

/** The words the web holds itself (contract, sections 4.4, 8 and 9). Every other word is the server's. */
export const WORDS = {
  looking: 'Looking nearby…',
  another: 'Another idea',
  elsewhere: 'Use another place',
  where: { title: 'Where are you?', line: 'So we can find something close.', note: 'Used for this answer, then forgotten.' },
  field: 'Town or ZIP code',
  denied: 'We can’t see where you are. Type a town or ZIP code instead.',
  deniedFriends: 'We can’t see where you are, so we can’t look for plans near you. You can allow it in your browser’s settings, or start a plan yourself.',
  startPlan: 'Start a plan',
  unavailable: { title: 'We couldn’t look just now', line: 'It may be your connection, or it may be us.' },
  limited: 'That’s a lot of ideas for now. Try again in a little while.',
  offline: { title: 'You’re offline', line: 'We can’t look for something nearby right now.' },
  over: { title: 'This idea has passed', line: 'It may have closed or started by now.' },
  tryAgain: 'Try again',
  // One order to look at (docs/product/autopilot-v2/14-ordering-contract.md, section 13).
  anotherOrder: 'Show me something else',
  offlineOrder: 'You’re offline, so you can’t order right now.',
  orderOver: { title: 'The price and times may have changed', line: 'We can look again.' },
  lookAgain: 'Look again',
} as const;

/** "Lunch nearby", by the hour here (section 6). */
export function eatLabel(now: Date): string {
  const at = now.getHours() * 60 + now.getMinutes();
  if (at >= 5 * 60 && at < 10 * 60 + 30) return 'Breakfast nearby';
  if (at >= 10 * 60 + 30 && at < 15 * 60) return 'Lunch nearby';
  if (at >= 17 * 60 && at < 21 * 60 + 30) return 'Dinner nearby';
  return 'Something to eat nearby';
}

const WANTS: readonly string[] = ['eat', 'do', 'done', 'friends'];

/** Which of the four choices an address has open (`?find=eat`). Never where. */
export function choiceIn(search: string): IdeaWant | null {
  const want = new URLSearchParams(search).get('find');
  return want && WANTS.includes(want) ? (want as IdeaWant) : null;
}

export const choiceInAddress = (): IdeaWant | null => choiceIn(window.location.search);

/** Whether what an answer says has stopped being true. */
export const ideaIsOver = (answer: IdeaAnswer, now = Date.now()): boolean =>
  [answer.idea, answer.nearest].some((idea) => !!idea?.hide_after && Date.parse(idea.hide_after) <= now);

// ── "Not today" ──
// Ideas on Today stay away until midnight, for this account on this device. Only the day is kept.

const notTodayKey = (account: string) => `pantopus.ideasNotToday:${account}`;
const dayIn = (zone: string | undefined): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat('en-CA').format(new Date());
  }
};

export function saidNotToday(account: string | null, zone?: string): boolean {
  if (!account) return false;
  try {
    return localStorage.getItem(notTodayKey(account)) === dayIn(zone);
  } catch {
    return false;
  }
}

export function sayNotToday(account: string | null, zone?: string): void {
  if (!account) return;
  try {
    localStorage.setItem(notTodayKey(account), dayIn(zone));
  } catch {
    // Storage refused: it stays away until the page is opened again.
  }
}

// ── Words for Ask Pantopus ──
// Put in its box, not sent. Handed over in memory: never in an address.

let words: string | null = null;
export const handToAsk = (text: string | null | undefined): void => { words = text?.trim() || null; };
export const takeForAsk = (): string | null => { const given = words; words = null; return given; };

/** What stands above its empty box, when a choice opened it at once ("What needs doing?"). */
type AskLead = { title: string; line: string | null };
let lead: AskLead | null = null;
export const leadAskWith = (given: AskLead | null): void => { lead = given; };
export const takeAskLead = (): AskLead | null => { const given = lead; lead = null; return given; };
