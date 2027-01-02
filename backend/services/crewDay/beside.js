'use strict';

/**
 * A street's running offers side by side, as one home reads them (docs/product/crew-day/README.md): what differs, in plain words, and
 * what is the same, once.
 *
 *  - It only puts the offers' own terms beside each other, in the order ./offers.js gives them. No best one, no difference in dollars,
 *    nothing to bargain with, and nobody's choice or recommendation.
 *  - The price is the listed one for a home with this home's answers (./fits.js). Where none is, it says so and guesses none.
 *  - Where every home says for itself which days work, its price is the one its own yes or that offer names, an offer whose day is open
 *    stands elsewhere, and the first line speaks of that yes.
 *  - What a crew includes stands in its own words. Only the very same words are called the same; others may still mean the same work.
 *  - Pure: it works on the offers as ./offers.js shows them to this home, and on what the crews sent.
 */

const rules = require('./rules');
const fits = require('./fits');
const scopes = require('./scopes');

const m = rules.formatReceipt;
const LIVE = ['pending', 'chosen'];
const NOT_SAID = 'Not said';
const plain = (words) => String(words || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Before prices before tax: an estimate for the street, and each home's own total comes once its crew's day is open (./taxAdded.js). */
const about = (offer, text) => (require('./taxAdded').has(offer.price_options) ? text.replace('$', 'about $').replace(/^a/, 'A') : text);
const taxText = (offer) => (offer.tax_included ? ' with tax' : offer.not_taxed ? ', not taxed' : ', tax not said');

/** Whether each home says for itself what works, instead of one asking a crew to confirm. */
const eachForItself = (offer) => 'price_for_me' in offer;
/** What such an offer costs this home, as the offer below says it: the price of its own yes first. */
function ownPrice(offer) {
  const cents = offer.works ? offer.works.price_cents : offer.price_for_me?.cents;
  return cents ? about(offer, `${m(cents)}${taxText(offer)}`) : 'Private quote';
}
/** Whether a listed price can still be this home's: something it goes by isn't said yet, and nothing the home did say speaks against it. */
function stillOpen(option, fit, service) {
  const said = fit || {};
  // "Not sure" of anything goes to a private price (./fits.js), so no listed one is ahead of that home.
  if (option.needs_look || !option.price_cents || scopes.questions(service).some(({ key }) => said[key] === null)) return false;
  const takes = Object.entries(fits.takesOf(option, service) || {});
  return takes.some(([key]) => said[key] === undefined) && takes.every(([key, values]) => said[key] === undefined || values.includes(said[key]));
}
/** The listed price for this home, in words. `raw`: the offer as the crew sent it, with the homes each price is for. */
function priceText(offer, raw, fit, service) {
  if (eachForItself(offer)) return ownPrice(offer);
  const mine = raw.price_options.filter((option) => fits.priced(fit, [option], service)).map((option) => option.price_cents);
  if (!mine.length) {
    // A home that didn't say all the price goes by reads where the prices begin that can still be its own; one no listed price is for gets its own.
    const open = raw.price_options.filter((option) => stillOpen(option, fit, service));
    return open.length ? about(offer, `From ${m(Math.min(...open.map((option) => option.price_cents)))}${taxText(offer)}, by kind of home`) : 'Private quote';
  }
  return about(offer, `${new Set(mine).size > 1 ? 'From ' : ''}${m(Math.min(...mine))}${taxText(offer)}`);
}
function crewText({ crew }) {
  const reviews = crew?.rating ? `${crew.rating.average.toFixed(1)} from ${crew.rating.count} ${crew.rating.count === 1 ? 'review' : 'reviews'}.` : 'No reviews yet.';
  return `${crew?.verified ? 'Documents checked. ' : ''}${reviews}`;
}
const extrasText = (offer) => offer.add_ons.map((one) => `${one.label}, ${one.price_cents === null ? 'private quote' : m(one.price_cents)}`).join('. ') || null;

/** Lists in the crews' own words: { same, values }. The same words in every offer stand in `same`. */
function lists(offers, key) {
  const said = offers.map((offer) => (offer[key] || []).filter(Boolean));
  const everywhere = said[0].filter((one) => said.every((list) => list.some((other) => plain(other) === plain(one))));
  const shared = new Set(everywhere.map(plain));
  return { same: everywhere.join('. ') || null, values: said.map((list) => list.filter((one) => !shared.has(plain(one))).join('. ') || (list.length ? 'Nothing more' : null)) };
}

/** Each offer with its price for this home in words, `price_text`: the very same as in the comparison below, for the offer's own card. */
function withPrices(request, shown, offers, fit) {
  const rawOf = new Map(offers.map((offer) => [String(offer.id), offer]));
  return shown.map((offer) => ({ ...offer, price_text: priceText(offer, rawOf.get(String(offer.id)), fit, request.service) }));
}
/** `shown`: ./offers.js forHomes's answer, in its order. `offers`: the rows behind it. `fit`: what this home said of itself, or null. */
function of(request, shown, offers, fit) {
  const running = shown.filter((offer) => LIVE.includes(offer.status) && !offer.open_day);
  if (running.length < 2) return null;
  const rawOf = new Map(offers.map((offer) => [String(offer.id), offer]));
  const each = (read) => running.map(read);
  const [included, excluded] = [lists(running, 'included'), lists(running, 'excluded')];
  const rows = [
    ['price', 'For your home', each((o) => o.price_text ?? priceText(o, rawOf.get(String(o.id)), fit, request.service))],
    ['day', 'Day', each((o) => o.date_text)], ['hours', 'Hours', each((o) => o.window_text)], ['goes', 'Trip', each((o) => o.needs_text)],
    ['included', 'Included', included.values, included.same], ['excluded', 'Not included', excluded.values, excluded.same],
    ['extras', 'Extras', each(extrasText), null, 'None listed'],
    ['rain', 'Rain date', each((o) => (o.rain_date ? `${o.rain_date.date_text}, ${o.rain_date.window_text}` : null)), null, 'No date named'],
    ['at_home', 'At home', running.every((o) => o.outside_only) ? each(() => null) : each((o) => (o.outside_only ? 'You don\'t need to be there' : 'Not all of the work is outside'))],
    ['crew', 'Crew', each(crewText)], ['insurance', 'Insurance', each((o) => o.insurance_text ?? null)], ['ends', 'Until', each((o) => o.expires_text)],
  ];
  const differs = [];
  const same = [];
  for (const [key, label, values, shared = null, otherwise = NOT_SAID] of rows) {
    if (shared) same.push({ key, label, text: shared });
    if (values.every((text) => text === null) || (shared && values.every((text) => text === null || text === 'Nothing more'))) continue; // eslint-disable-line no-continue
    if (!shared && values.every((text) => text !== null && plain(text) === plain(values[0]))) same.push({ key, label, text: values[0] });
    else differs.push({ key, label: shared ? `Also ${label.toLowerCase()}` : label, values: running.map((offer, i) => ({ offer_id: offer.id, text: values[i] ?? otherwise })) });
  }
  return {
    text: `${{ 2: 'Both', 3: 'All three' }[running.length] || 'These'} offers are for this street.${running.some(eachForItself) ? ' Saying that one works for you books nothing.' : ''}`,
    offers: running.map((offer) => ({ id: offer.id, name: offer.crew?.name || 'This crew' })), differs, same,
    words_text: [...differs, ...same].some((row) => ['included', 'excluded'].includes(row.key)) ? 'Included and not included are each crew\'s own words. Ask the crew if something isn\'t clear.' : null,
  };
}

module.exports = { of, withPrices, stillOpen };
