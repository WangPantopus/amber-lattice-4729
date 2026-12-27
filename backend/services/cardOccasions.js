/**
 * Cards for other days than Christmas (founder, December 22, 2026; docs/product/new-year-card-2026-12-22 and
 * docs/product/any-day-cards-2026-12-22): one row per occasion, and a new occasion is a new row.
 *
 * An occasion's card is a card made on its own page (/cards/<slug>) and handed on by its link, as any card made without
 * an account is (POST /api/mailbox/cards/guest with `occasion`). Its row says so in `mail_extracted.card.occasion`, which
 * is what tells it apart: its picture can't, since an occasion may lend one of the museum paintings the Christmas cards
 * have, with a line of its own under it (`designs` below). What it is called, the line under its picture and its
 * envelope come from here (holidayCards.kindOf), so every read that names a card names this one right.
 *
 * It opens on the website alone, and can't be saved to a mailbox: the app builds in the stores print "CHRISTMAS" on a
 * card they don't know and say any sealed one opens on Christmas morning. Lifting that needs both apps updated first.
 *
 * When a card opens: as soon as its link is sent, unless its row has a `sealed_day` (New Year's, Valentine's Day), or
 * `pick_days`, how many days ahead its sender may choose one (a birthday). It then opens on that day at `sealed_hour` where
 * its reader is (midnight for New Year, 7 a.m. for any other), so a New Year card sent from New York to Tokyo opens
 * fourteen hours before New York's midnight.
 *
 * `opens_on` and `closes_on`: the days it can be sent, where its sender is; none for a card for any day. `address`: it may
 * carry its sender's new address ("We've moved"), which lives only in the card's private copy, as its note does.
 * `reply`: the kind of card its reader is offered to send back once they've read it. `own_words`: its sender may say what
 * it's for in a few words of their own, at most this many letters ("Good luck, Mina"), written under the picture in place of
 * its line. They live in the card's private copy too, so nothing shows them before it's opened: not its link, its preview or
 * its page. (No more than the line under a sender's own picture holds: holidayCards PHOTO_CARD_CAPTION_LIMIT.) `blessings`: one
 * of these is written at the head of the note, by whose New Year its envelope is for; it's kept as the words are. A design may
 * have a `sealed_day` of its own, and a `name` for a card made with it. `photo: false`: its front can't be the sender's own picture.
 *
 * CARD_OCCASIONS=0 (featureFlags cardOccasionsEnabled) stops new ones and takes the pages away; cards already made keep
 * opening, which is why a read never asks the switch.
 */
const { DateTime } = require('luxon');
const { cardOccasionsEnabled, redEnvelopeEnabled } = require('../utils/featureFlags');

// The hour every card that waits for a day opens, but New Year's.
const MORNING = 7;
const OCCASIONS = [
  {
    kind: 'new_year', slug: 'new-year', name: 'New Year card', plural: 'New Year cards', envelope: 'cream',
    entry: 'Send a New Year card', subject: 'A New Year card', replySubject: 'A reply to a New Year card',
    // The line under its picture; with a `year`, that year after it: the one it brings in, whenever it was sent.
    strip: 'HAPPY NEW YEAR', year: 2027, tag: 'new_year_2027',
    opens_on: '2026-12-22', closes_on: '2027-01-10', sealed_day: '2027-01-01', sealed_hour: 0, reply: 'new_year',
    // Its own pictures say everything about themselves; a painting other cards have too gives only its new line.
    designs: [
      { id: 'new-year-01', caption: 'Here’s to the next one.', paper: '#f7f0e2', height: 1024, table: '#2c4071', mood: 'nostalgia' },
      { id: 'christmas-2026-127', caption: 'The last light of the year.' },
      { id: 'new-year-02', caption: 'Come on in, 2027.', paper: '#f7f0e2', height: 1024, table: '#704b51', mood: 'nostalgia' },
      { id: 'christmas-2026-118', caption: 'Everyone’s out on the ice.' },
      { id: 'christmas-2026-121', caption: 'Quiet, before midnight.' },
    ],
  },
  {
    kind: 'valentines', slug: 'valentines-day', name: 'valentine', plural: 'valentines', envelope: 'blush',
    entry: 'Send a valentine', subject: 'A valentine', replySubject: 'A reply to a valentine',
    strip: 'WITH LOVE', year: 2027, tag: 'valentines_2027',
    opens_on: '2026-12-22', closes_on: '2027-02-14', sealed_day: '2027-02-14', sealed_hour: MORNING, reply: 'valentines',
    designs: [
      { id: 'valentines-01', caption: 'Still you.', paper: '#f7f0e2', height: 1024, table: '#704b51', mood: 'nostalgia' },
      { id: 'valentines-02', caption: 'My favorite door.', paper: '#f7f0e2', height: 1024, table: '#704b51', mood: 'nostalgia' },
      { id: 'thank-you-21', caption: 'These won’t last. We will.' },
      { id: 'christmas-2026-117', caption: 'I still look for you.' },
      { id: 'thank-you-22', caption: 'All of these, for you.' },
      { id: 'thank-you-26', caption: 'With all my love.' },
    ],
  },
  {
    kind: 'birthday', slug: 'birthday', name: 'birthday card', plural: 'birthday cards', envelope: 'cream',
    entry: 'Send a birthday card', subject: 'A birthday card', replySubject: 'A reply to a birthday card',
    strip: 'HAPPY BIRTHDAY', year: null, tag: 'birthday',
    opens_on: null, closes_on: null, sealed_day: null, sealed_hour: MORNING, pick_days: 60, reply: 'thanks',
    designs: [
      { id: 'birthday-01', caption: 'Make it a good one.', paper: '#f7f0e2', height: 1024, table: '#704b51', mood: 'nostalgia' },
      { id: 'birthday-02', caption: 'Open up. It’s your birthday.', paper: '#f7f0e2', height: 1024, table: '#2c4071', mood: 'nostalgia' },
      { id: 'thank-you-25', caption: 'Something yellow for you.' },
      { id: 'thank-you-27', caption: 'Everyone’s at the table.' },
      { id: 'thank-you-13', caption: 'Sit down. I brought cake.' },
      { id: 'thank-you-20', caption: 'Roses, because it’s today.' },
    ],
  },
  {
    // Not THANK_YOU (holidayCards), whose cards the phone apps know and a mailbox keeps: this one is made on its own page.
    kind: 'thanks', slug: 'thank-you', name: 'thank-you card', plural: 'thank-you cards', envelope: 'cream',
    entry: 'Send a thank-you card', subject: 'A thank-you card', replySubject: 'A reply to a thank-you card',
    strip: 'THANK YOU', year: null, tag: 'thanks',
    opens_on: null, closes_on: null, sealed_day: null, sealed_hour: MORNING, reply: null,
    designs: [
      { id: 'thanks-01', caption: 'You shouldn’t have.', paper: '#f7f0e2', height: 1024, table: '#6e4b30', mood: 'nostalgia' },
      { id: 'thanks-02', caption: 'Left this on your step.', paper: '#f7f0e2', height: 1024, table: '#704b51', mood: 'nostalgia' },
      { id: 'thank-you-20', caption: 'Thank you, with all my heart.' },
      { id: 'thank-you-13', caption: 'Thank you for the tea, and the talk.' },
      { id: 'thank-you-16', caption: 'Thank you for thinking of me.' },
      { id: 'thank-you-14', caption: 'Thank you. We ate every bit.' },
    ],
  },
  {
    kind: 'moved', slug: 'weve-moved', name: 'new address card', plural: 'new address cards', envelope: 'cream',
    entry: 'Tell people you’ve moved', subject: 'A new address card', replySubject: 'A reply to a new address card',
    strip: 'WE’VE MOVED', year: null, tag: 'moved',
    opens_on: null, closes_on: null, sealed_day: null, sealed_hour: MORNING, address: true, reply: null,
    designs: [
      { id: 'moved-01', caption: 'New door, same us.', paper: '#f7f0e2', height: 1024, table: '#3b4c6e', mood: 'nostalgia' },
      { id: 'moved-02', caption: 'The key works.', paper: '#f7f0e2', height: 1024, table: '#3b4c6e', mood: 'nostalgia' },
      { id: 'christmas-2026-131', caption: 'The first quiet evening here.' },
      { id: 'thank-you-24', caption: 'Come and see the garden.' },
      { id: 'christmas-2026-132', caption: 'There’s a chair here for you.' },
      { id: 'thank-you-19', caption: 'We found the kitchen.' },
    ],
  },
  {
    // A red envelope for Lunar New Year (founder, December 23, 2026; docs/product/red-envelope-2026-12-23). It never holds money:
    // a blessing, and its sender's own words. Given from the old to the young, so what its reader is offered is a thank-you, never
    // an envelope to send back. Korean families keep the day after (the new moon comes past midnight there), and give in white.
    kind: 'lunar_new_year', slug: 'lunar-new-year', name: 'red envelope', plural: 'red envelopes', envelope: null,
    entry: 'Send a red envelope', subject: 'A red envelope', replySubject: 'A reply to a red envelope',
    strip: 'LUNAR NEW YEAR', year: 2027, tag: 'lunar_new_year_2027',
    // Until the Lantern Festival, the last day they are given.
    opens_on: '2026-12-23', closes_on: '2027-02-20', sealed_day: '2027-02-06', sealed_hour: MORNING, reply: 'thanks', photo: false,
    blessings: {
      chinese: ['year', 'fortune', 'health', 'peace', 'school', 'wishes'].flatMap((one) => [`hant-${one}`, `hans-${one}`]),
      tet: ['vi-year', 'vi-prosper', 'vi-health', 'vi-wishes', 'vi-grow'],
      seollal: ['ko-year', 'ko-health', 'ko-good'],
      lunar: ['en-year', 'en-health', 'en-home'],
    },
    designs: [
      { id: 'lunar-fu', caption: 'Chinese New Year', new_year: 'chinese', paper: '#fbf4e4', height: 1024, table: '#5e3330', mood: 'nostalgia' },
      { id: 'lunar-fish', caption: 'Chinese New Year', new_year: 'chinese', paper: '#fbf4e4', height: 1024, table: '#5e3330', mood: 'nostalgia' },
      { id: 'lunar-mai', caption: 'Tết', new_year: 'tet', paper: '#fbf4e4', height: 1024, table: '#5e3330', mood: 'nostalgia' },
      { id: 'lunar-seollal', caption: 'Seollal', new_year: 'seollal', sealed_day: '2027-02-07', name: 'Seollal envelope', paper: '#fbf4e4', height: 1024, table: '#5e3330', mood: 'nostalgia' },
      { id: 'lunar-goat', caption: 'Lunar New Year', new_year: 'lunar', paper: '#fbf4e4', height: 1024, table: '#5e3330', mood: 'nostalgia' },
    ],
  },
  {
    // For someone who has lost a person (founder, December 23, 2026). Quiet from end to end: paintings before drawings, no day to
    // wait for, and nothing that asks its reader to answer.
    kind: 'sympathy', slug: 'sympathy', name: 'sympathy card', plural: 'sympathy cards', envelope: 'mist',
    entry: 'Send a sympathy card', subject: 'A sympathy card', replySubject: 'A reply to a sympathy card',
    strip: 'WITH SYMPATHY', year: null, tag: 'sympathy',
    opens_on: null, closes_on: null, sealed_day: null, sealed_hour: MORNING, reply: null,
    designs: [
      { id: 'thank-you-23', caption: 'Thinking of you.' },
      { id: 'christmas-2026-123', caption: 'I’m so sorry.' },
      { id: 'thank-you-20', caption: 'With you, now and after.' },
      { id: 'thank-you-15', caption: 'No need to answer.' },
      { id: 'sympathy-02', caption: 'Supper’s on the step.', paper: '#f7f0e2', height: 1024, table: '#3b4c6e', mood: 'nostalgia' },
      { id: 'sympathy-01', caption: 'A light for you tonight.', paper: '#f7f0e2', height: 1024, table: '#3b4c6e', mood: 'nostalgia' },
    ],
  },
  {
    // Whatever has no card of its own, in its sender's words (founder, December 23, 2026). Its lines suit a hard day too.
    kind: 'any_occasion', slug: 'any-occasion', name: 'card', plural: 'cards for any occasion', envelope: 'cream',
    entry: 'Write a card for anything', subject: 'A card', replySubject: 'A reply to a card',
    strip: 'FOR YOU', own_words: 40, year: null, tag: 'any_occasion',
    opens_on: null, closes_on: null, sealed_day: null, sealed_hour: MORNING, pick_days: 60, reply: 'any_occasion',
    designs: [
      { id: 'any-occasion-01', caption: 'In my own words.', paper: '#f7f0e2', height: 1024, table: '#3b4c6e', mood: 'nostalgia' },
      { id: 'any-occasion-02', caption: 'Left you a note.', paper: '#f7f0e2', height: 1024, table: '#3b4c6e', mood: 'nostalgia' },
      { id: 'thank-you-23', caption: 'Thinking of you today.' },
      { id: 'thank-you-21', caption: 'These are for you.' },
      { id: 'thank-you-18', caption: 'Worth celebrating.' },
      { id: 'thank-you-15', caption: 'A quiet hello.' },
    ],
  },
].map((occasion) => Object.freeze(occasion));

const BY_KIND = new Map(OCCASIONS.map((occasion) => [occasion.kind, occasion]));
// Pictures only an occasion has, by id: a card drawn with one is found however it is read.
const OWN_DESIGNS = new Map(OCCASIONS.flatMap((occasion) => occasion.designs.filter((design) => design.paper)
  .map((design) => [design.id, { number: null, collection: null, slug: null, ...design, occasion: occasion.kind }])));

/** The occasion by its kind ("new_year"), or null. */
const occasionOf = (kind) => BY_KIND.get(String(kind || '')) || null;
/** A picture only an occasion has ("new-year-01"), or null. */
const ownDesign = (id) => OWN_DESIGNS.get(String(id || '')) || null;

/** Whether this occasion's cards can be sent from this time zone now: 'open', or 'before' / 'after' its days. */
function sendingWindow(occasion, timeZone, now = new Date()) {
  const here = DateTime.fromJSDate(now, { zone: timeZone });
  if (occasion.opens_on && here < DateTime.fromISO(occasion.opens_on, { zone: timeZone }).startOf('day')) return 'before';
  if (!occasion.closes_on) return 'open';
  return here >= DateTime.fromISO(occasion.closes_on, { zone: timeZone }).plus({ days: 1 }).startOf('day') ? 'after' : 'open';
}

/** The moment this day (YYYY-MM-DD) reaches this hour in this time zone, as an ISO string; null when either isn't one. */
function dayOpens(day, timeZone, hour = 0) {
  const at = DateTime.fromISO(String(day || ''), { zone: timeZone }).startOf('day').set({ hour });
  return at.isValid ? at.toJSDate().toISOString() : null;
}

/**
 * The day a card stays sealed until, as its send asks for it: the occasion's own unless `seal` is false, or, where the
 * sender may choose one (`pick_days`), `day`. { day } (null: it opens as soon as its link is sent, as one whose time has
 * already come does), or { refusal: 'CARD_DAY_INVALID' | 'CARD_DAY_TOO_FAR' }. `own`: its design's day, where it has one.
 */
function sealedDay(occasion, { seal, day = null, own = null }, timeZone, now = new Date()) {
  let asked = occasion.sealed_day && seal !== false ? own || occasion.sealed_day : null;
  if (occasion.pick_days && day) {
    const picked = DateTime.fromISO(String(day), { zone: timeZone });
    if (!picked.isValid) return { refusal: 'CARD_DAY_INVALID' };
    const last = DateTime.fromJSDate(now, { zone: timeZone }).startOf('day').plus({ days: occasion.pick_days });
    if (picked.startOf('day') > last) return { refusal: 'CARD_DAY_TOO_FAR' };
    asked = picked.toISODate();
  }
  const at = asked && dayOpens(asked, timeZone, occasion.sealed_hour);
  return { day: at && Date.parse(at) > now.getTime() ? asked : null };
}

// A new address as its sender types it: a few short lines, spaces folded, empty ones dropped.
const ADDRESS_LINES = 5;
const ADDRESS_LINE_LIMIT = 60;
/** { address } (null for none) or { refusal: 'CARD_ADDRESS_TOO_LONG' }. */
function cleanAddress(raw) {
  // eslint-disable-next-line no-control-regex
  const lines = String(raw || '').split(/\r\n?|\n/).map((line) => line.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (lines.length > ADDRESS_LINES || lines.some((line) => [...line].length > ADDRESS_LINE_LIMIT)) return { refusal: 'CARD_ADDRESS_TOO_LONG' };
  return { address: lines.length ? lines.join('\n') : null };
}

/** Its sender's own words for what it's for: { words } (null for none) or { refusal: 'CARD_WORDS_TOO_LONG' }. */
function cleanOwnWords(raw, limit) {
  // eslint-disable-next-line no-control-regex
  const words = String(raw || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...words].length > limit ? { refusal: 'CARD_WORDS_TOO_LONG' } : { words: words || null };
}

/** The occasions there are now: none while the switch is off, and the red envelope only while its own is on. */
const occasions = () => (cardOccasionsEnabled() ? OCCASIONS.filter(({ kind }) => kind !== 'lunar_new_year' || redEnvelopeEnabled()) : []);

module.exports = { OCCASIONS, occasions, occasionOf, ownDesign, sendingWindow, dayOpens, sealedDay, cleanAddress, cleanOwnWords, ADDRESS_LINES, ADDRESS_LINE_LIMIT };
