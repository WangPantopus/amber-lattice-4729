// ============================================================
// Cards for other days than Christmas (December 22, 2026): the website's own words for each, by the server's `kind`.
// What the server says of one (its pictures, its days, what its cards print) comes with the list of cards
// (lib/publicShare `occasions`); a kind with no words here has no page.
// ============================================================

import { longDay } from './cardArt';

/** What changes once the day has come and nothing is left to wait for. */
type DayWords = {
  /** The page's title in a search result and in a shared link, and what follows it there. */
  pageTitle: string;
  shareTitle: string;
  description: string;
  /** The top of the page. */
  heading: string;
  lead: string;
  /** The answer to "When does it open?". */
  opens: string;
};

export type OccasionWords = {
  /** While its day hasn't come; none on a card for any day, whose words are `after`. */
  before?: DayWords;
  after: DayWords;
  /** Its name under its stamp on /cards, from a server that doesn't send one (lib/publicShare sheetOf). */
  label: string;
  /** The link's picture, 1200 × 630. */
  picture: { url: string; alt: string };
  /** Beginnings for the note, not whole notes: what follows can only come from the person writing. */
  openers: string[];
  /** An example of who it's to, in place of "Mom". */
  toWhom?: string;
  /** The sample "See how it opens" shows, and who it's from. */
  sample: { note: string; from: string; address?: string };
  /** The day on the postmark of a card nobody has sent yet; none: today. */
  postmark?: string;
  /** Its envelope's stamp and postmark, in /holiday-cards/table (the usual postmark says Christmas). `snow`: it falls
   *  past the window. */
  art: { stamp: string; postmark: string; snow?: boolean };
  /**
   * Sealed until its day, or until the day its sender chooses: what the switch says, on and off, what the envelope is
   * stamped, and when it opens, mid-sentence. `day` is that day ("2027-02-14"). `pick`: what the day they choose is called.
   */
  seal?: { label: string; line: string; off: string; stamp: (day: string) => string; opens: (day: string) => string; pick?: string };
  /** What a card's link is shared with, in place of "I made you a {name}:"; `address`: the new address is on it. */
  share?: (address: boolean) => string;
  /** What its reader does to open it: on the button, and in a hint over it. */
  open: { button: string; hint?: string };
  /** The page's own first words, in place of "A {name} for Mom". */
  title?: (to: string | null) => string;
  /** The page once it's opened: "Happy birthday, Mom!". */
  cheer?: (to: string | null) => string;
  /** What its reader is offered to send back, where the server names a page for it. */
  back?: (first: string) => string;
  /** What people ask, answered on the page and told to search engines; null where the answer is the day's `opens`. */
  questions: { q: string; a: string | null }[];
};

/** The colour at the edges of each kind's own page, which the browser's bars take: a street at night, a dark room, a porch at dusk, the table. */
const PAGE_COLORS: Record<string, string> = { new_year: '#0b1030', birthday: '#241019', moved: '#3a444a', valentines: '#2e161a', thanks: '#281b10', any_occasion: '#1b2233', sympathy: '#1c2229', lunar_new_year: '#2a1413' };
export const dayColor = (kind: string): string => PAGE_COLORS[kind] ?? '#171e2d';
/** The hour a sealed one opens: midnight for New Year, 7 a.m. for any other (the server's cardOccasions `sealed_hour`). */
export const cardOpensHour = (kind: string): number => (kind === 'new_year' ? 0 : 7);

/** "January 16", from a calendar day. */
export const monthDay = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

const SEND = 'Pick a picture, write up to 300 letters on the back, sign it and seal it. You get a link to send by text, email or any chat. We don’t contact anyone.';
const NEEDS = { q: 'What do they need to open it?', a: 'Only the link. It opens in any browser, on a phone or a computer.' };
const WHO = { q: 'Who can read it?', a: 'Anyone who has the link, so send it only to the person it’s for. You can take the card back on the phone or computer you made it on.' };
const OWN_PICTURE = { q: 'Can I put my own picture on it?', a: 'Yes. Choose the first picture, “Yours”, and place your photo in a frame. Only people with the link can see it, and it’s removed after the card’s 90 days, or as soon as you take the card back.' };
const PRINT = { q: 'Can I print it?', a: 'Yes. Once it’s sealed, choose “Save or print”. It’s one sheet of ordinary paper, printed on one side, that folds twice into a card for an A2 envelope. Whoever you send it to can print it too.' };
const LASTS = { q: 'How long does it last?', a: 'The link works for 90 days from the day the card can be opened. To keep the card, save it as a picture or print it.' };
const FREE = 'Is it free?';
const free = (what: string) => ({ q: FREE, a: `Yes. Making ${what}, sending it and opening it are free, with no account and no app for either of you.` });
const ANY_POSTMARK = 'postmark-any.webp';

const NEW_YEAR: OccasionWords = {
  before: {
    pageTitle: 'Free New Year ecard that opens at midnight | Pantopus',
    shareTitle: 'Send a New Year card that opens at midnight',
    description: 'Write a New Year card now and send its link. It stays sealed until midnight on New Year’s Eve, wherever they are. Free, with no account and no app.',
    heading: 'A New Year card that opens at midnight',
    lead: 'Write it now. It stays sealed until midnight on New Year’s Eve, wherever they are.',
    opens: 'At midnight on New Year’s Eve, by the clock where they are. Until then its page shows who it’s from and counts down, and nobody can read it. You can also send one that opens right away.',
  },
  after: {
    pageTitle: 'Free New Year ecard to write and send online | Pantopus',
    shareTitle: 'Send a New Year card',
    description: 'Write a New Year card, sign it and send its link. It opens like a real one, in any browser. Free, with no account and no app.',
    heading: 'A New Year card, written by you',
    lead: 'Pick one, write on the back and seal it. You get a link to text them.',
    opens: 'As soon as they tap the link you send.',
  },
  label: 'New Year',
  picture: { url: '/holiday-cards/share/new-year-link.jpg', alt: 'A sealed envelope stamped “Do not open until midnight”, over a street of lit windows and fireworks' },
  openers: ['This was the year we ', 'Next year I want us to ', 'I’m glad I got to ', 'Thank you for '],
  sample: { note: 'This was the year you taught me to make your soup. Next year, let’s make it together, in the same kitchen.', from: 'Clara' },
  postmark: '2026-12-31',
  art: { stamp: 'stamp-fireworks.webp', postmark: 'postmark-new-year.webp', snow: true },
  seal: {
    label: 'Opens at midnight',
    line: 'It stays sealed until midnight on New Year’s Eve, by the clock where they are.',
    off: 'They can open it as soon as you send it.',
    stamp: () => 'Do not open\nuntil midnight',
    opens: () => 'at midnight on New Year’s Eve',
  },
  open: { button: 'Open your card' },
  back: (first) => `Send ${first} one back`,
  questions: [free('a New Year card'), { q: 'When does it open?', a: null }, { q: 'How do I send it?', a: SEND }, NEEDS, WHO, PRINT, LASTS],
};

const VALENTINES: OccasionWords = {
  before: {
    pageTitle: 'Free Valentine’s Day card that opens that morning | Pantopus',
    shareTitle: 'Send a valentine that opens on the morning',
    description: 'Write a Valentine’s Day card now and send its link. It stays sealed with a kiss until 7 a.m. on February 14, wherever they are. Free, with no account.',
    heading: 'A valentine that opens on the morning',
    lead: 'Write it now. It stays sealed with a kiss until 7 a.m. on February 14, wherever they are.',
    opens: 'At 7 a.m. on Valentine’s Day, by the clock where they are. Until then its page shows who it’s from, and nobody can read it. You can also send one that opens right away.',
  },
  after: {
    pageTitle: 'Free Valentine’s Day card to write and send online | Pantopus',
    shareTitle: 'Send a valentine',
    description: 'Write a Valentine’s Day card, sign it and seal it with a kiss. You get a link to text them, and it opens in any browser. Free, with no account.',
    heading: 'A valentine, written by you',
    lead: 'Pick a front and write on the back. It’s sealed with a kiss.',
    opens: 'As soon as they tap the link you send.',
  },
  label: 'Valentine’s',
  picture: { url: '/holiday-cards/share/valentines-day-link.jpg', alt: 'A pink envelope with a heart stamp, beside a red front door with a heart on it' },
  openers: ['I knew it when ', 'My favorite thing you do is ', 'I’d pick you again because ', 'Remember when we '],
  sample: { note: 'I knew it when you drove back in the rain for my umbrella and wouldn’t say why you were late. Still you.', from: 'Clara' },
  postmark: '2027-02-13',
  art: { stamp: 'stamp-heart.webp', postmark: ANY_POSTMARK },
  seal: {
    label: 'Opens on Valentine’s morning',
    line: 'It stays sealed until 7 a.m. on February 14, by the clock where they are.',
    off: 'They can open it as soon as you send it.',
    stamp: () => 'Do not open until\nValentine’s Day',
    opens: () => 'on Valentine’s morning',
  },
  open: { button: 'Open your valentine', hint: 'Sealed with a kiss. Press and hold it.' },
  back: (first) => `Send ${first} one back`,
  questions: [free('a valentine'), { q: 'When does it open?', a: null }, { q: 'How do I send it?', a: SEND }, NEEDS, WHO, PRINT, LASTS],
};

const BIRTHDAY: OccasionWords = {
  after: {
    pageTitle: 'Free birthday card to write and send online | Pantopus',
    shareTitle: 'Send a birthday card they open with a candle',
    description: 'Write a birthday card with your own photo or a picture of ours. They blow out a candle to open it, or you print it at home. Free, with no account.',
    heading: 'A birthday card, written by you',
    lead: 'Pick a front and write on the back. They blow out a candle to open it.',
    opens: 'As soon as they tap the link you send, or at 7 a.m. on their birthday where they are, if you choose the day. Until then its page shows who it’s from, and nobody can read it.',
  },
  label: 'Birthday',
  picture: { url: '/holiday-cards/share/birthday-link.jpg', alt: 'An envelope with a birthday cake stamp, beside a blue front door with balloons on it' },
  openers: ['I still laugh about ', 'You taught me ', 'Last year you ', 'This year I hope you '],
  sample: { note: 'I still laugh about the year the cake slid off the plate and you served it anyway. Same again on Saturday?', from: 'Clara' },
  art: { stamp: 'stamp-cake.webp', postmark: ANY_POSTMARK },
  seal: {
    label: 'Keep it shut until their birthday',
    line: 'It opens at 7 a.m. that morning, by the clock where they are.',
    off: 'They can open it as soon as you send it.',
    stamp: (day) => `Do not open\nuntil ${monthDay(day)}`,
    opens: (day) => `on ${longDay(day)}`,
    pick: 'Their birthday',
  },
  open: { button: 'Blow out the candle', hint: 'Make a wish.' },
  cheer: (to) => (to ? `Happy birthday, ${to}!` : 'Happy birthday!'),
  back: (first) => `Thank ${first}`,
  questions: [free('a birthday card'), { q: 'When does it open?', a: null }, { q: 'How do I send it?', a: SEND }, NEEDS, WHO, PRINT, LASTS],
};

const THANKS: OccasionWords = {
  after: {
    pageTitle: 'Free thank-you card to write and send online | Pantopus',
    shareTitle: 'Send a thank-you card',
    description: 'Write a thank-you card with your own photo or a picture of ours. Send its link, or print it at home. Free, with no account and no app.',
    heading: 'A thank-you card, in your own words',
    lead: 'Say what it was for. It opens with one tap.',
    opens: 'As soon as they tap the link you send. Thanks shouldn’t wait.',
  },
  label: 'Thank you',
  picture: { url: '/holiday-cards/share/thank-you-link.jpg', alt: 'An envelope with a jam jar stamp, beside a red front door with a jar of jam on the step' },
  openers: ['Thank you for ', 'It meant a lot that ', 'Every time I use it, ', 'I noticed when you '],
  sample: { note: 'Thank you for driving me to every appointment and never once looking at the clock. I noticed.', from: 'Clara' },
  art: { stamp: 'stamp-jam.webp', postmark: ANY_POSTMARK },
  open: { button: 'Open your card' },
  questions: [
    free('a thank-you card'),
    { q: 'What should I write?', a: 'What it was for, and what you did with it or how it felt. One true sentence is enough. If you’re stuck, start with “It meant a lot that…”.' },
    { q: 'How do I send it?', a: SEND }, NEEDS, WHO, PRINT, LASTS,
  ],
};

const MOVED: OccasionWords = {
  after: {
    pageTitle: 'Free “We’ve moved” card with your new address | Pantopus',
    shareTitle: 'Tell people you’ve moved',
    description: 'Write one card with your new address, and your own photo if you like. Send its link, or print it at home. Free, with no account and no app.',
    heading: 'We’ve moved',
    lead: 'Write one card, add your new address and send it to the people who should have it.',
    opens: 'As soon as they tap the link you send.',
  },
  label: 'We’ve moved',
  picture: { url: '/holiday-cards/share/weve-moved-link.jpg', alt: 'An envelope with a house stamp, beside a green front door with a key in it and moving boxes on the step' },
  openers: ['Come see the ', 'The best thing about the new place is ', 'What I’ll miss about the old place is ', 'We finally have '],
  sample: { note: 'We finally have a kitchen you can turn around in. Come and see it before we unpack.', from: 'Clara', address: '214 Marigold Way\nTampa, FL 33600' },
  art: { stamp: 'stamp-house.webp', postmark: ANY_POSTMARK },
  share: (address) => (address ? 'We’ve moved. Here’s a card with the new address:' : 'We’ve moved. Here’s a card:'),
  open: { button: 'Turn the key' },
  questions: [
    free('a “We’ve moved” card'),
    { q: 'Who sees my new address?', a: 'Anyone who opens the card. It isn’t in the message preview, or on the page before the card is opened. Leave it off if you’d rather people ask you for it.' },
    { q: 'Can I send one card to everyone?', a: 'Yes. One link works for as many people as you like, in a group chat or one at a time. Send it only to people you’d give your address to.' },
    { q: 'How do I send it?', a: SEND }, NEEDS, PRINT, LASTS,
  ],
};

/** Whatever has no card of its own, named by its sender (December 23, 2026). It opens plainly, since it may be for a hard day. */
const ANY_OCCASION: OccasionWords = {
  after: {
    pageTitle: 'Make your own card online for any occasion, free | Pantopus',
    shareTitle: 'A card for any occasion, in your own words',
    description: 'Good luck, a new job, a quinceañera: say what it’s for, write on the back and send its link, or print it at home. Free, with no account.',
    heading: 'A card for any occasion',
    lead: 'Say what it’s for, and your words go under the picture.',
    opens: 'As soon as they tap the link you send, or at 7 a.m. on a day you choose, where they are. Until then its page shows who it’s from, and nobody can read it.',
  },
  label: 'Something else',
  picture: { url: '/holiday-cards/share/any-occasion-link.jpg', alt: 'An envelope with a pencil stamp, beside a blue front door with a note taped to it' },
  openers: ['I heard about ', 'I’ve been thinking about ', 'I wanted you to know ', 'I’m so glad you '],
  sample: { note: 'I heard you got the keys to the shop. I’ll be first in line on Saturday, with flowers and an empty stomach.', from: 'Clara' },
  art: { stamp: 'stamp-pencil.webp', postmark: ANY_POSTMARK },
  seal: {
    label: 'Keep it shut until a day you choose',
    line: 'It opens at 7 a.m. that morning, by the clock where they are.',
    off: 'They can open it as soon as you send it.',
    stamp: (day) => `Do not open\nuntil ${monthDay(day)}`,
    opens: (day) => `on ${longDay(day)}`,
    pick: 'The day it opens',
  },
  open: { button: 'Open your card' },
  back: (first) => `Write back to ${first}`,
  questions: [
    free('a card'),
    { q: 'What can I write it for?', a: 'Anything with no card of its own here: good luck, a new job, a quinceañera, an adoption day. Your words, up to 40 letters, go under the picture in handwriting. They see them once they open it.' },
    { q: 'When does it open?', a: null }, { q: 'How do I send it?', a: SEND }, NEEDS, WHO, PRINT, LASTS,
  ],
};

/**
 * A red envelope for Lunar New Year (December 23, 2026; docs/product/red-envelope-2026-12-23). Its blessings, and the rules of the
 * custom every word here keeps, are in redEnvelopes.ts.
 */
const LUNAR_NEW_YEAR: OccasionWords = {
  before: {
    pageTitle: 'Free red envelope to send online, Lunar New Year 2027 | Pantopus',
    shareTitle: 'A red envelope, with your words inside',
    description: 'A red envelope for Chinese New Year, Tết or Seollal: a blessing in gold and your own words. They take it with both hands and open it on New Year’s morning. Free, with no account.',
    heading: 'A red envelope',
    lead: 'They take it with both hands. It waits under their pillow until New Year’s morning.',
    opens: 'On New Year’s morning, at 7 a.m. where they are: February 6, or February 7 for Seollal. Until then it lies under their pillow, and nobody can read it. You can also send one that opens right away.',
  },
  after: {
    pageTitle: 'Free red envelope to send online, Lunar New Year 2027 | Pantopus',
    shareTitle: 'A red envelope, with your words inside',
    description: 'A red envelope for Chinese New Year, Tết or Seollal: a blessing in gold and your own words. They take it with both hands to open it. Free, with no account.',
    heading: 'A red envelope',
    lead: 'A blessing in gold, and your own words under it. They take it with both hands.',
    opens: 'As soon as they take it.',
  },
  label: 'Lunar New Year',
  picture: { url: '/holiday-cards/share/lunar-new-year-link.jpg', alt: 'A tall red envelope with the character fu in gold, and three mandarins beside it' },
  openers: ['This year I promise you ', 'I’m proud of how you ', 'When I was your age, ', 'I hope this year '],
  toWhom: 'Mei',
  sample: { note: 'One whole day with no dishes. You pick the day, and I’ll wash. I saw how you looked after your brother this year.', from: 'Aunt Lin' },
  art: { stamp: 'stamp-goat.webp', postmark: ANY_POSTMARK },
  seal: {
    label: 'Opens on New Year’s morning',
    line: 'It waits under their pillow until 7 a.m. that day, by the clock where they are.',
    off: 'They can open it as soon as they take it.',
    stamp: () => 'New Year’s\nmorning',
    opens: () => 'on New Year’s morning',
  },
  share: () => 'I have a red envelope for you:',
  open: { button: 'Open it' },
  back: (first) => `Thank ${first}`,
  questions: [
    free('a red envelope'),
    { q: 'What goes inside?', a: 'A blessing, written in gold, and up to 300 letters from you. A promise goes well in one: a day with no dishes, or a trip to the zoo.' },
    { q: 'When does it open?', a: null },
    { q: 'Which new year is it for?', a: 'Chinese New Year and Tết are on February 6, 2027, and Seollal is on February 7. Each has its own envelope and its own blessings. Chinese ones come in traditional or simplified characters.' },
    { q: 'Can I print a real one?', a: 'Yes. Once it’s closed, choose “Save or print”. One sheet of paper makes a red envelope to cut out and glue, with their name on it and your slip to put inside.' },
    { q: 'Can I send money with it?', a: 'Not from here: we don’t hold or send money. What you put in a printed one is between you and them.' },
    { q: 'Will I know when it’s opened?', a: 'No. It’s polite to open one in private, so we don’t say.' },
    { q: 'How do I send it?', a: 'Pick an envelope and a blessing, write inside and close it. You get a link to send by text, email or any chat. We don’t contact anyone.' },
    NEEDS, WHO, LASTS,
  ],
};

/**
 * For someone who has lost a person (December 23, 2026). What grief groups and studies say hurts is kept out of every word here:
 * no comfort explained, no advice, nobody hurried, and nothing asks for an answer. What helps is in the question on what to write.
 */
const SYMPATHY: OccasionWords = {
  after: {
    pageTitle: 'Free sympathy card to write and send online | Pantopus',
    shareTitle: 'A sympathy card, in your own words',
    description: 'A quiet card for someone who has lost a person, with help on what to write. Send its link, or print it at home. Free, with no account.',
    heading: 'A sympathy card, in your own words',
    lead: 'Take your time. It opens with one tap, and nothing on it asks them to answer.',
    opens: 'As soon as they tap the link you send.',
  },
  label: 'Sympathy',
  picture: { url: '/holiday-cards/share/sympathy-link.jpg', alt: 'A pale envelope with a candle stamp, beside a blue front door at dusk with supper left on the step' },
  openers: ['I remember when ', 'I’m so sorry about ', 'I don’t have the right words, but ', 'I’ll come by on '],
  toWhom: 'Jo and family',
  sample: { note: 'Your dad fixed my bike every summer and never let me pay him. I think about that a lot. I’m bringing supper on Thursday. No need to answer.', from: 'Clara' },
  art: { stamp: 'stamp-candle.webp', postmark: ANY_POSTMARK },
  share: () => 'I’m thinking of you. I wrote you a card:',
  open: { button: 'Open the card' },
  title: (to) => `For ${to || 'you'}`,
  questions: [
    { q: 'What should I write?', a: 'Name the person who died, and tell one thing you remember about them. If you have no words, say so. Offer something you can really do, with a day: “I’ll bring supper on Thursday.”' },
    { q: 'Is it too late to send one?', a: 'No. There’s no deadline. A card that comes months later, when others have stopped asking, can mean the most.' },
    { q: 'Do they have to answer?', a: 'No. The card doesn’t ask for a reply, and we don’t remind anyone.' },
    { q: 'How do I send it?', a: SEND }, NEEDS, free('a sympathy card'), WHO, PRINT, LASTS,
  ],
};

/** The same card, for someone who came for a hard day that has no card of its own yet (CardSheet): a quiet picture, and nothing cheerful around it. */
export const QUIET_CARD = {
  design: 'thank-you-23',
  heading: 'A card in your own words',
  lead: 'Take your time. The line under the picture can be yours, or stay as it is.',
  field: 'Under the picture, if you like',
  placeholder: 'Thinking of you today.',
  openers: ['I’ve been thinking about ', 'I’ll always remember ', 'I wanted you to know ', 'You don’t have to '],
};

const WORDS: Record<string, OccasionWords> = { new_year: NEW_YEAR, valentines: VALENTINES, birthday: BIRTHDAY, thanks: THANKS, moved: MOVED, lunar_new_year: LUNAR_NEW_YEAR, sympathy: SYMPATHY, any_occasion: ANY_OCCASION };

/** This build's words for a kind of card, or null when it has none. */
export const occasionWords = (kind: string | null | undefined): OccasionWords | null => (kind && WORDS[kind]) || null;
/** What its page says now: the words from before its day, or the ones that follow it. */
export const dayWords = (words: OccasionWords, before: boolean): DayWords => (before && words.before) || words.after;

/** The words a card's link is shared with: "A New Year card for Mom", "I made you a New Year card. It opens at midnight…". */
export function occasionShareWords(name: string, to: string, opens: string | null, said: string | null = null): { title: string; text: string } {
  return { title: `A ${name}${to ? ` for ${to}` : ''}`, text: said ?? `I made you a ${name}${opens ? `. It opens ${opens}` : ''}:` };
}

/** The questions with their answers, before the day or after it. */
export const occasionAnswers = (words: OccasionWords, before: boolean, ownPicture = false): { q: string; a: string }[] => {
  const all = words.questions.map(({ q, a }) => ({ q, a: a ?? dayWords(words, before).opens }));
  // Right after "Is it free?", where its front can be the sender's own picture.
  const at = all.findIndex(({ q }) => q === FREE) + 1;
  return ownPicture ? [...all.slice(0, at), OWN_PICTURE, ...all.slice(at)] : all;
};

/** This hour of this day ("2027-02-14", 7) by this browser's clock, in ms. */
export const dayOpensHere = (day: string, hour = 0): number => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`).getTime();

const calendarDay = (at: Date, timeZone?: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
/** Today for what the server draws (Pacific): "2027-01-16". */
export const todayPacific = (): string => calendarDay(new Date(), 'America/Los_Angeles');
/** The day this many days from today, by this browser's clock. */
export function dayFromHere(days: number): string {
  const at = new Date();
  at.setDate(at.getDate() + days);
  return calendarDay(at);
}

/** When a birthday ("2027-01-16", any year) comes round after the one that is about now: at least half a year from today. */
export function nextBirthday(day: string): string {
  const [, month, born] = day.split('-').map(Number);
  // February 29 is kept on the 28th: a calendar repeats the 29th only every fourth year.
  const date = month === 2 ? Math.min(born, 28) : born;
  let year = new Date().getFullYear();
  while (new Date(year, month - 1, date).getTime() < Date.now() + 183 * 86_400_000) year += 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
}

/** Whether this day hasn't come yet by Pacific time, for what the server draws; the browser goes by its own clock. */
export function beforeDayPacific(day: string | null, hour = 0): boolean {
  if (!day) return false;
  const today = todayPacific();
  if (today !== day) return today < day;
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(new Date())) < hour;
}
