/**
 * Cards for other days than Christmas (founder, December 22, 2026; docs/product/new-year-card-2026-12-22): one row per
 * occasion, and a new occasion is a new row. New Year is the first.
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
 * `sealed_day`: the day its cards may stay sealed until. It begins at midnight where the reader is, so a card sent from
 * New York to Tokyo opens fourteen hours before New York's midnight.
 *
 * CARD_OCCASIONS=0 (featureFlags cardOccasionsEnabled) stops new ones and takes the pages away; cards already made keep
 * opening, which is why a read never asks the switch.
 */
const { DateTime } = require('luxon');
const { cardOccasionsEnabled } = require('../utils/featureFlags');

const OCCASIONS = [
  {
    kind: 'new_year', slug: 'new-year', name: 'New Year card', plural: 'New Year cards', envelope: 'cream',
    entry: 'Send a New Year card', subject: 'A New Year card', replySubject: 'A reply to a New Year card',
    // The line under its picture, before the year; the year is the one it brings in, whenever it was sent.
    strip: 'HAPPY NEW YEAR', year: 2027, tag: 'new_year_2027',
    // The days it can be sent, where its sender is.
    opens_on: '2026-12-22', closes_on: '2027-01-10', sealed_day: '2027-01-01',
    // Its own pictures say everything about themselves; a painting the Christmas cards have too gives only its new line.
    designs: [
      { id: 'new-year-01', caption: 'Here’s to the next one.', paper: '#f7f0e2', height: 1024, table: '#2c4071', mood: 'nostalgia' },
      { id: 'christmas-2026-127', caption: 'The last light of the year.' },
      { id: 'new-year-02', caption: 'Come on in, 2027.', paper: '#f7f0e2', height: 1024, table: '#704b51', mood: 'nostalgia' },
      { id: 'christmas-2026-118', caption: 'Everyone’s out on the ice.' },
      { id: 'christmas-2026-121', caption: 'Quiet, before midnight.' },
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
  if (here < DateTime.fromISO(occasion.opens_on, { zone: timeZone }).startOf('day')) return 'before';
  return here >= DateTime.fromISO(occasion.closes_on, { zone: timeZone }).plus({ days: 1 }).startOf('day') ? 'after' : 'open';
}

/** The moment this day (YYYY-MM-DD) begins in this time zone, as an ISO string; null when either isn't one. */
function dayBegins(day, timeZone) {
  const at = DateTime.fromISO(String(day || ''), { zone: timeZone }).startOf('day');
  return at.isValid ? at.toJSDate().toISOString() : null;
}

/** The occasions there are now: none while the switch is off. */
const occasions = () => (cardOccasionsEnabled() ? OCCASIONS : []);

module.exports = { OCCASIONS, occasions, occasionOf, ownDesign, sendingWindow, dayBegins };
