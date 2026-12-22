// ============================================================
// Cards for other days than Christmas (December 22, 2026): the website's own words for each, by the server's `kind`.
// What the server says of one (its pictures, its days, what its cards print) comes with the list of cards
// (lib/publicShare `occasions`); a kind with no words here has no page. New Year is the first.
// ============================================================

/** What changes once the day has begun and nothing is left to wait for. */
type DayWords = {
  /** The page's title in a search result and in a shared link, and what follows it there. */
  pageTitle: string;
  shareTitle: string;
  description: string;
  /** The top of the page. */
  heading: string;
  lead: string;
  /** The line that leads here, at the top of /cards and on the Mail screen. */
  band: { title: string; line: string };
  /** The answer to "When does it open?". */
  opens: string;
};

export type OccasionWords = {
  before: DayWords;
  after: DayWords;
  /** The link's picture, 1200 × 630, and the card beside the line that leads here. */
  picture: { url: string; alt: string };
  bandPicture: string;
  /** Beginnings for the note, not whole notes: what follows can only come from the person writing. */
  openers: string[];
  /** The sample "See how it opens" shows, and who it's from. */
  sample: { note: string; from: string };
  /** The day on the postmark of a card nobody has sent yet. */
  postmark: string;
  /** Its envelope's stamp and postmark, in /holiday-cards/table (the usual postmark says Christmas). */
  art: { stamp: string; postmark: string };
  /** Sealed until its day begins: what the switch says, what the envelope is stamped, and when it opens, mid-sentence. */
  seal: { label: string; stamp: string; opens: string; line: string; off: string };
  /** What people ask, answered on the page and told to search engines; null where the answer is the day's `opens`. */
  questions: { q: string; a: string | null }[];
};

const NEW_YEAR: OccasionWords = {
  before: {
    pageTitle: 'Free New Year ecard that opens at midnight | Pantopus',
    shareTitle: 'Send a New Year card that opens at midnight',
    description: 'Write a New Year card now and send its link. It stays sealed until midnight on New Year’s Eve, wherever they are. Free, with no account and no app.',
    heading: 'A New Year card that opens at midnight',
    lead: 'Write it now. It stays sealed until midnight on New Year’s Eve, wherever they are.',
    band: { title: 'New Year’s is next', line: 'Write a card that opens at midnight' },
    opens: 'At midnight on New Year’s Eve, by the clock where they are. Until then its page shows who it’s from and counts down, and nobody can read it. You can also send one that opens right away.',
  },
  after: {
    pageTitle: 'Free New Year ecard to write and send online | Pantopus',
    shareTitle: 'Send a New Year card',
    description: 'Write a New Year card, sign it and send its link. It opens like a real one, in any browser. Free, with no account and no app.',
    heading: 'A New Year card, written by you',
    lead: 'Pick one, write on the back and seal it. You get a link to text them.',
    band: { title: 'Happy New Year', line: 'Write someone a New Year card' },
    opens: 'As soon as they tap the link you send.',
  },
  picture: { url: '/holiday-cards/share/new-year-link.jpg', alt: 'A sealed envelope stamped “Do not open until midnight”, over a street of lit windows and fireworks' },
  bandPicture: 'new-year-01',
  openers: ['This was the year we ', 'Next year I want us to ', 'I’m glad I got to ', 'Thank you for '],
  sample: { note: 'This was the year you taught me to make your soup. Next year, let’s make it together, in the same kitchen.', from: 'Clara' },
  postmark: '2026-12-31',
  art: { stamp: 'stamp-fireworks.webp', postmark: 'postmark-new-year.webp' },
  seal: {
    label: 'Opens at midnight',
    stamp: 'Do not open until midnight',
    opens: 'at midnight on New Year’s Eve',
    line: 'It stays sealed until midnight on New Year’s Eve, by the clock where they are.',
    off: 'They can open it as soon as you send it.',
  },
  questions: [
    { q: 'Is it free?', a: 'Yes. Making a New Year card, sending it and opening it are free, with no account and no app for either of you.' },
    { q: 'When does it open?', a: null },
    { q: 'How do I send it?', a: 'Pick a picture, write up to 300 letters on the back, sign it and seal it. You get a link to send by text, email or any chat. We don’t contact anyone.' },
    { q: 'What do they need to open it?', a: 'Only the link. It opens in any browser, on a phone or a computer.' },
    { q: 'Who can read it?', a: 'Anyone who has the link, so send it only to the person it’s for. You can take the card back from the browser you made it in.' },
    { q: 'How long does it last?', a: 'The link works for 90 days from the day you make the card.' },
  ],
};

const WORDS: Record<string, OccasionWords> = { new_year: NEW_YEAR };

/** This build's words for a kind of card, or null when it has none. */
export const occasionWords = (kind: string | null | undefined): OccasionWords | null => (kind && WORDS[kind]) || null;

/** The words a card's link is shared with: "A New Year card for Mom", "I made you a New Year card. It opens at midnight…". */
export function occasionShareWords(name: string, to: string, opens: string | null): { title: string; text: string } {
  return { title: `A ${name}${to ? ` for ${to}` : ''}`, text: `I made you a ${name}${opens ? `. It opens ${opens}` : ''}:` };
}

/** The questions with their answers, before the day or after it. */
export const occasionAnswers = (words: OccasionWords, before: boolean): { q: string; a: string }[] =>
  words.questions.map(({ q, a }) => ({ q, a: a ?? (before ? words.before : words.after).opens }));

/** Midnight at the start of this day ("2027-01-01") by this browser's clock, in ms. */
export const dayBeginsHere = (day: string): number => new Date(`${day}T00:00:00`).getTime();

/** Whether this day hasn't begun yet by Pacific time, for what the server draws; the browser goes by its own clock. */
export function beforeDayPacific(day: string | null): boolean {
  if (!day) return false;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) < day;
}
