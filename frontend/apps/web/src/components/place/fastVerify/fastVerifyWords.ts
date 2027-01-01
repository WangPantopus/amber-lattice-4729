// FASTVERIFY words (SPEC section 6), kept in one place so every web screen says the same thing.

import type { FastCheckKind, VerifyOptions } from '@pantopus/api';

/** "phone", "location", "ID", "bill" (a fast check's `document`) or "mail", for "by {kind} · {date}". */
export function fastKindWord(kind: FastCheckKind | string): string {
  if (kind === 'document') return 'bill';
  if (kind === 'id') return 'ID';
  return kind;
}

/** The "by {kind} · {date}" line from the server's answer: its `verified_by` word, else the fast check's kind. */
export function verifiedByFromOptions(options: VerifyOptions | null | undefined): string | null {
  if (!options) return null;
  if (options.verified_by) {
    const day = verifiedDay(options.verified_at ?? options.fast?.at);
    const by = options.verified_by === 'id' ? 'ID' : options.verified_by;
    return day ? `by ${by} · ${day}` : `by ${by}`;
  }
  return options.fast ? verifiedByLine(options.fast.kind, options.fast.at) : null;
}

/** "November 17", with the year when it isn't this year. */
export function verifiedDay(at: string | null | undefined): string | null {
  if (!at) return null;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** "by phone · November 17". */
export function verifiedByLine(kind: FastCheckKind | string, at: string | null | undefined): string {
  const day = verifiedDay(at);
  return day ? `by ${fastKindWord(kind)} · ${day}` : `by ${fastKindWord(kind)}`;
}

/** B3's line under "You're verified". */
export function verifiedSentence(kind: FastCheckKind | string, address: string): { before: string; address: string } {
  if (kind === 'location') return { before: 'Your phone was at ', address };
  if (kind === 'document') return { before: 'Your bill matches ', address };
  if (kind === 'id') return { before: 'Your ID shows ', address };
  return { before: 'Your phone number matches ', address };
}

export const FAST_VERIFY_WORDS = {
  sheetTitle: 'Verify you live here',
  sheetBody: 'It takes under a minute. Then you can message homes near you, and your home gets the Verified mark.',
  fastest: 'Fastest',
  orByMail: 'Or by mail',
  notNow: 'Not now',
  toolsEitherWay: 'Your home tools work either way.',
  homeAdded: 'Home added',
  verifiedChip: 'Verified resident',
  messageHomes: 'Message homes near you',
  needsMailLine: 'Residency letters and home Mail need a mailed code.',
  mailMeACode: 'Mail me a code',
} as const;

/** The sheet's rows (the landlord row keeps today's words). */
export const FAST_VERIFY_ROWS = {
  phone: { label: 'Use my phone number', sub: 'We text a code, then match the number to this address.' },
  document: { label: 'Take a photo of a bill', sub: 'A utility bill or lease with your name and this address.' },
  mail: { label: 'Mail me a code', sub: 'A postcard to this home. It arrives in about a week.' },
  landlord: { label: 'Confirm with your landlord', sub: 'Your landlord confirms that you live here.' },
} as const;

// ── Confirm a home without documents (VERIFY2 SPEC-2 section 4) ──────────────
// Shown only when verify-options answers `version === 2`.

export const CONFIRM_WORDS = {
  sheetTitle: 'Confirm you live here',
  sheetBody: 'It takes about a minute. We check your name and this address against records, only when you ask.',
  // While a bill or lease is the only way: a person reads it, so no minute and no records.
  sheetBodyByAPerson: 'A bill or lease works. It needs your name and this address, and a person at Pantopus reviews it.',
  main: 'Confirm I live here',
  otherWays: 'Other ways to confirm',
  noMatchTitle: "We couldn't confirm this automatically",
  noMatchBody: "That's common after a move, on a family phone plan, or when your ID shows an older address. Nothing changed. Pick another way.",
  onceMore: 'Confirm once more to keep your Verified mark.',
} as const;

export const CONFIRM_ROWS = {
  phone: { label: 'Use my phone', sub: 'We text a code, then check that your name, number and address belong together.' },
  id: { label: 'Use my ID', sub: 'A photo of your ID and a selfie. Your ID needs to show this address.' },
  document: { label: 'Use a bill or lease', sub: 'It needs your name and this address.' },
  landlord: FAST_VERIFY_ROWS.landlord,
  mail: FAST_VERIFY_ROWS.mail,
} as const;

export const ID_WORDS = {
  title: 'Confirm with your ID',
  body: 'Stripe takes a photo of your ID and a selfie to check they match. We compare the name and address on it with your account and this home.',
  kept: 'We keep yes or no and the date, never your ID or its number.',
  button: 'Continue to Stripe',
  waiting: 'Checking your ID. This usually takes under a minute.',
  tryAgain: "Stripe couldn't read that. Try again in good light.",
} as const;

export const OWNER_WORDS = {
  idLabel: 'Confirm with your ID',
  idSub: "No deed needed. We compare the name on your ID with the county's owner of record.",
  uploadLabel: 'Upload a deed or tax bill',
  uploadSub: 'A person at Pantopus reviews it.',
  consent: "Stripe checks your ID. We send only this address to a property-records service and compare the owner's name ourselves. We keep yes or no, never the name.",
  waitingTitle: "You're confirmed as the owner of record",
  waitingRest: "We tell anyone on Pantopus at this home. If nobody objects, there's nothing else to do.",
  idDone: 'ID confirmed',
  titleDone: 'Name matches the county record',
  noMatch: "We couldn't match your name to the county record. That's common with a trust, a company or a recent sale. Add a deed, closing statement or tax bill and a person will review it.",
  addDocument: 'Add a document',
  withPerson: "A person at Pantopus is looking at this. We'll tell you when it's done.",
} as const;

export const NOTICE_WORDS = {
  title: 'Someone confirmed they own your home',
  fine: "That's fine",
  notRight: "This isn't right",
  reasons: [
    { id: 'not_the_owner', label: "They don't own this home" },
    { id: 'dont_know', label: "I don't know anything about this" },
    { id: 'other', label: 'Something else' },
  ],
  after: 'Thank you. We stopped it, and a person at Pantopus will look.',
  // Opened again, by anyone at the home: it never says that someone objected.
  withPerson: 'A person at Pantopus is looking at this.',
} as const;

export const PRIVATE_ADDRESS_WORDS = {
  link: 'I need to keep my address private',
  title: 'Keeping your address private',
  add: 'Add a lease or bill',
} as const;

/** The home's own line with its unit: "11 Test Lane Unit 4". */
export function homeLine(home: { address?: string | null; address2?: string | null } | null | undefined): string | null {
  return [home?.address, home?.address2].map((part) => part?.trim()).filter(Boolean).join(' ') || null;
}

/** "December 1" for a plain date (YYYY-MM-DD), which `new Date` would read as the evening before here. */
export function plainDay(date: string): string {
  const [year, month, day] = date.slice(0, 10).split('-').map(Number);
  return verifiedDay(new Date(year, month - 1, day, 12).toISOString()) ?? date;
}
