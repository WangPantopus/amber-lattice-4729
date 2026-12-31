'use strict';

/**
 * An offer on an item with everything it depends on (docs/product/deal-agent/07-items-contract.md, section 5): the item's price, the delivery's,
 * how and when it changes hands, and who loads. `amount` on the offer is always the whole price, so that what two people compare is
 * what the checkout charges. Both sides read the same terms; what one of them is left with, and why an offer is good, only that one reads.
 */

const Joi = require('joi');
const stripeService = require('../../../stripe/stripeService');
const words = require('../words');
const facts = require('./facts');
const handoff = require('./handoff');
const { DealError } = require('../switches');

const MINUTE = 60 * 1000;
const OPEN_MS = 48 * 60 * MINUTE;
const SHORTEST_MS = 10 * MINUTE;
const LONGEST_SLOT_MS = 12 * 60 * MINUTE;
const AHEAD_MS = 21 * 24 * 60 * MINUTE;
const MOST_CENTS = 9999900;
// An instant says its own offset: "10:00" alone is another hour for each reader.
const instant = Joi.string().max(40).pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/).allow(null);
const schema = Joi.object({
  facts_version: Joi.number().strict().integer().min(1).required(),
  item_cents: Joi.number().strict().integer().min(0).max(MOST_CENTS).required(),
  handoff: Joi.string().valid('pickup', 'delivery').required(),
  starts_at: instant, ends_at: instant,
  loading: Joi.string().valid(...handoff.LOADS).allow(null).default(null),
  expires_at: instant,
});

/** A sender's fields, or the refusal an app shows. Unknown fields are refused, never dropped. */
function read(given) {
  const { value, error } = schema.validate(given, { abortEarly: true, allowUnknown: false, convert: false });
  if (!error) return value;
  const { type, path } = error.details[0];
  if (type === 'object.unknown') throw new DealError(400, 'TERMS_UNKNOWN', 'This offer has something in it that can’t be sent. Update Pantopus and try again.', { field: String(path[path.length - 1]) });
  if (path[0] === 'item_cents') throw new DealError(400, 'MONEY_INVALID', 'Use dollars and cents, like $40.50.', { field: 'item_cents' });
  if (['starts_at', 'ends_at', 'expires_at'].includes(path[0])) throw new DealError(400, 'TIME_INVALID', 'Choose when it starts and when it ends.', { field: path[0] });
  throw new DealError(400, 'TERMS_INVALID', 'Something in this offer isn’t right. Check it again.', { field: path[0] ?? null });
}

const isFree = (listing) => Boolean(listing.is_free) || listing.listing_type === 'free_item';

/** The item changed since it was read: what about it, so that both can be shown. */
function changedSince(listing, version) {
  return new DealError(409, 'LISTING_CHANGED', 'The listing changed. Look at it before you go on.', { facts_version: listing.facts_version, changes: facts.changesSince(listing, version).map(({ key, line }) => ({ key, line })) });
}

/**
 * The way this item can change hands for this person, or the refusal. `home`: the buyer's, or null. `reader`: a seller who suggests delivery is
 * never told whether it reaches the buyer: by moving the distance they could find their home. That is asked when the buyer says yes.
 */
function wayFor(listing, way, home, reader = 'buyer') {
  const said = listing.handoff;
  if (way === 'pickup') {
    if (said && !said.pickup) throw new DealError(409, 'NO_PICKUP', 'This one is delivery only.');
    return said?.pickup || null;
  }
  if (!said?.delivery) throw new DealError(409, 'NO_DELIVERY', 'This one is pickup only.');
  if (reader === 'seller') return said.delivery;
  const reach = handoff.reaches(listing, home);
  if (reach === null) throw new DealError(422, 'HOME_NEEDED', 'Add your home, so I can check that they deliver to you.');
  if (!reach) throw new DealError(409, 'OUT_OF_REACH', 'Your home is farther than they deliver.');
  return said.delivery;
}

/** The hours of an offer, checked: { start, end, zone }, or null when it names none. */
function windowOf(listing, given, now) {
  const { starts_at: from = null, ends_at: to = null } = given;
  if (!from && !to) return null;
  const [start, end] = [Date.parse(from), Date.parse(to)];
  if (!(end > start) || end - start > LONGEST_SLOT_MS) throw new DealError(400, 'TIME_INVALID', 'Choose when it starts and when it ends.', { field: 'ends_at' });
  if (start <= now) throw new DealError(400, 'TIME_INVALID', 'That time has passed. Choose another one.', { field: 'starts_at' });
  if (start > now + AHEAD_MS) throw new DealError(400, 'TIME_INVALID', 'Choose a day in the next three weeks.', { field: 'starts_at' });
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), zone: handoff.zoneOf(listing) };
}

/** Checked against the item as it is now: { terms, amount, facts_version, expires_at }, as an offer stores them. */
function build(listing, given, { home = null, reader = 'buyer', now = Date.now() } = {}) {
  if (given.facts_version !== listing.facts_version) throw changedSince(listing, given.facts_version);
  const way = wayFor(listing, given.handoff, home, reader);
  if (!Number.isInteger(given.item_cents)) throw new DealError(400, 'MONEY_INVALID', 'Use dollars and cents, like $40.50.', { field: 'item_cents' });
  if (isFree(listing) ? given.item_cents !== 0 : given.item_cents < 100) throw new DealError(400, isFree(listing) ? 'LISTING_FREE' : 'MONEY_INVALID', isFree(listing) ? 'This one is free. Say you’re interested, without a price.' : 'Name a price of $1 or more.', { field: 'item_cents' });
  const window = windowOf(listing, given, now);
  if (given.handoff === 'delivery' && !window) throw new DealError(400, 'TIME_INVALID', 'Choose when they should bring it.', { field: 'starts_at' });
  // What delivery costs is the seller's to say: an offer changes the price of the item.
  const delivery = given.handoff === 'delivery' && !isFree(listing) ? way.price_cents : 0;
  const total = given.item_cents + delivery;
  const latest = Math.min(now + OPEN_MS, window ? Date.parse(window.start) : Infinity);
  const expires = given.expires_at ? Date.parse(given.expires_at) : latest;
  if (given.expires_at && !(expires >= now + SHORTEST_MS)) throw new DealError(400, 'TIME_INVALID', 'Give them a little longer to answer.', { field: 'expires_at' });
  return {
    terms: { total_cents: total, item_cents: given.item_cents, delivery_cents: delivery, handoff: given.handoff, window, loading: given.handoff === 'pickup' ? given.loading : null },
    amount: total / 100, facts_version: listing.facts_version, expires_at: new Date(Math.min(expires, latest)).toISOString(),
  };
}

/** What an offer says, also one that only has a price. */
function termsOf(offer) {
  if (offer.terms) return offer.terms;
  const total = Math.round(Number(offer.amount || 0) * 100);
  return { total_cents: total, item_cents: total, delivery_cents: 0, handoff: null, window: null, loading: null };
}

// ─── In words ──────────────────────────────────────────────────────────────

const localWindow = (terms) => terms.window && [words.at(terms.window.start, terms.window.zone), words.at(terms.window.end, terms.window.zone)];
/** "today", "Saturday": inside a sentence, by the clock where the item is. */
const dayIn = (at, now) => { const near = words.nearDay(at, now); return ['Today', 'Tomorrow'].includes(near) ? near.toLowerCase() : words.longDay(at, now); };

/** "$365 with pickup today", "$230 delivered Saturday", "$365" */
function buyerTitle(terms, now) {
  const at = localWindow(terms)?.[0];
  const price = terms.total_cents ? words.dollars(terms.total_cents) : 'Free';
  if (terms.handoff === 'delivery') return `${price} delivered${at ? ` ${dayIn(at, now.setZone(terms.window.zone))}` : ''}`;
  return terms.handoff === 'pickup' ? `${price} with pickup${at ? ` ${dayIn(at, now.setZone(terms.window.zone))}` : ''}` : price;
}
/** "$365 · Collected today", "$230 · Delivered Saturday" */
function sellerTitle(terms, now) {
  const at = localWindow(terms)?.[0];
  const price = terms.total_cents ? words.dollars(terms.total_cents) : 'Free';
  if (!terms.handoff) return price;
  // Without a time nothing has been picked up yet.
  if (!at) return `${price} · ${WAY[terms.handoff]}, any time`;
  return `${price} · ${terms.handoff === 'delivery' ? 'Delivered' : 'Collected'} ${dayIn(at, now.setZone(terms.window.zone))}`;
}
/** "Today · 4–5 PM", "Any time" */
const whenText = (terms, now) => { const at = localWindow(terms); return at ? words.nearHours(at[0], at[1], now.setZone(terms.window.zone)) : 'Any time'; };
const WAY = { pickup: 'Pickup', delivery: 'Delivery' };
const big = (listing) => Boolean(facts.KINDS[facts.kindOf(listing)]?.big);

/** The rows both sides read: the same terms, each with its own "you". */
function rowsOf(listing, terms, { reader, now, expiresAt = null }) {
  const zone = handoff.zoneOf(listing);
  const until = expiresAt && words.at(expiresAt, zone);
  return [
    ...(terms.delivery_cents ? [{ label: words.capital(facts.nounOf(listing)), value: words.dollars(terms.item_cents) }, { label: 'Delivery', value: words.dollars(terms.delivery_cents) }, { label: 'Other charges', value: '$0' }] : []),
    terms.total_cents ? { label: terms.delivery_cents ? 'Total' : 'Payment total', value: words.dollars(terms.total_cents), strong: true } : { label: 'Price', value: 'Free', strong: true },
    ...(terms.handoff ? [{ label: terms.handoff === 'delivery' ? 'Delivered' : 'Pickup', value: whenText(terms, now) }] : []),
    ...(terms.handoff === 'pickup' && (terms.loading || big(listing)) ? [{ label: 'Loading', value: handoff.loadingText(terms.loading, reader) }] : []),
    ...(until ? [{ label: 'Offer expires', value: `${words.nearDay(until, now.setZone(zone))} · ${words.hour(until)}` }] : []),
  ];
}

/** An amount as its seller reads it, to stand right under it wherever they read or type one: the only place that says it (17-founder-review.md, 1.5). Null for nothing. */
function sumFor(cents, rate) {
  if (!(cents > 0)) return null;
  const sum = stripeService.itemFee(cents, rate);
  return { amount_cents: cents, ...sum, line: sum.you_receive_cents > 0 ? `You receive ${words.dollars(sum.you_receive_cents)} after the card fee` : 'Too small to be paid by card' };
}
/** "At least $372, so that you receive $350." */
const leastLine = (gross, net) => `At least ${words.dollars(gross)}, so that you receive ${words.dollars(net)}.`;

/** What the seller is left with when the buyer pays by card in Pantopus. In cash nothing comes off. */
async function sellerMoney(sellerId, totalCents) {
  const rate = await stripeService.itemRate(sellerId);
  const { fee_cents: fee, you_receive_cents: net } = stripeService.itemFee(totalCents, rate);
  return { fee_cents: fee, net_cents: net, you_receive_cents: net, rate };
}
/** The least whole-dollar price that leaves the seller this much. `rate`: stripeService.itemRate's answer for them, here and everywhere below. */
function grossFor(netCents, rate) {
  let dollars = Math.max(1, Math.floor((netCents + rate.fixed_cents) / (1 - rate.pct / 100) / 100) - 1);
  while (stripeService.itemFee(dollars * 100, rate).you_receive_cents < netCents) dollars += 1;
  return dollars * 100;
}

/** What an offer leaves the seller for the item itself after its fee, as `grossFor` counts it: what a delivery costs the buyer is for bringing it. */
const netFor = (terms, rate) => stripeService.itemFee(terms.item_cents, rate).you_receive_cents;

/**
 * What can be chosen in an offer: the ways it can change hands with the seller's next hours, and who loads. `home`: the buyer's own, which only
 * they are told about: a seller isn't told whether a delivery would reach them.
 */
function choices(listing, { reader, at = new Date(), home = null }) {
  const zone = handoff.zoneOf(listing);
  const now = words.at(at, zone);
  const said = listing.handoff;
  const hours = (part) => handoff.slots(part, zone, { now: at.getTime(), longest: true }).slice(0, 10).map(({ start, end }) => ({
    starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(), label: words.nearHours(words.at(start, zone), words.at(end, zone), now),
  }));
  const reach = !said?.delivery ? false : reader === 'seller' ? true : handoff.reaches(listing, home);
  const price = said?.delivery && !isFree(listing) ? said.delivery.price_cents : 0;
  return {
    ways: [
      ...(!said || said.pickup ? [{ handoff: 'pickup', label: 'Pickup', price_cents: 0, hours: said ? hours(said.pickup) : [], enabled: true, why: null }] : []),
      ...(said?.delivery ? [{ handoff: 'delivery', label: `Delivery · ${price ? words.dollars(price) : 'Free'}`, price_cents: price, hours: hours(said.delivery), enabled: reach === true, why: reach === true ? null : reach === null ? 'Add your home, so I can check that they deliver to you.' : 'Your home is farther than they deliver.' }] : []),
    ],
    loading: big(listing) || said?.loading ? { choices: reader === 'seller' ? [{ value: 'buyer', label: 'They load it' }, { value: 'seller', label: 'I help load' }, { value: null, label: 'Leave it open' }]
      : [{ value: 'buyer', label: 'I load it' }, { value: 'seller', label: 'They help load' }, { value: null, label: 'Leave it open' }], suggested: said?.loading || null } : null,
    time_zone: zone,
  };
}

/** "You'll need help loading" and the like, before a buyer sends. */
function warningsFor(listing, terms) {
  const out = [];
  const two = facts.valueOf(listing, 'two_people');
  if (terms.handoff === 'pickup' && terms.loading === 'buyer' && (two === 'yes' || (two == null && big(listing)))) out.push({ kind: 'loading', title: 'You’ll need help loading.', line: 'Only send this if you can bring someone with you.' });
  // A way they don't offer any more has no hours to compare with.
  if (terms.window && listing.handoff?.[terms.handoff] && !handoff.inWindows(listing.handoff[terms.handoff], handoff.zoneOf(listing), terms.window)) {
    out.push({ kind: 'hours', title: 'That’s outside the times they gave.', line: `Theirs: ${handoff.windowsText(listing.handoff[terms.handoff])}. You can still ask.` });
  }
  return out;
}

/** Before it is sent (05A). Nothing is stored and nobody is told. */
function review(listing, built, { at = new Date() } = {}) {
  const now = words.at(at, handoff.zoneOf(listing));
  const { terms } = built;
  const price = words.dollars(terms.total_cents);
  return {
    title: buyerTitle(terms, now), total_cents: terms.total_cents, rows: rowsOf(listing, terms, { reader: 'buyer', now, expiresAt: built.expires_at }), warnings: warningsFor(listing, terms),
    note: `If accepted, you agree to ${terms.handoff === 'delivery' ? 'be there' : 'pick up'} as shown. ${terms.total_cents ? 'Payment is a separate step.' : 'There’s nothing to pay.'}`, button: terms.total_cents ? `Send ${price} offer` : 'Say you’re interested', expires_at: built.expires_at,
  };
}

const OPEN = ['pending', 'countered'];
const isOnSale = (listing) => !listing.status || listing.status === 'active';
/** What a finished sale came to for its seller: with a card what Pantopus took, without one all of it. Null while it isn't finished. */
function soldMoney(offer, price) {
  if (offer.status !== 'completed' || !offer.payment_evidence) return null;
  const total = Math.round(Number(offer.amount) * 100);
  const byCard = offer.payment_evidence === 'confirmed' && offer.final_fee_cents != null;
  const net = byCard ? total - offer.final_fee_cents : total;
  return { rows: [{ label: 'Buyer paid', value: price }, byCard ? { label: 'Pantopus fee', value: words.dollars(offer.final_fee_cents) } : { label: 'Pantopus fee', value: 'None, it wasn’t paid by card' }, { label: byCard ? 'You receive' : 'You received', value: words.dollars(net), strong: true }], net_cents: net };
}

/**
 * One offer as one of its two people reads it. `money`: the seller's own sums; `why`: why their strategy likes it. Neither reaches the buyer.
 * `payment`: for the seller of an accepted one, where the buyer's payment stands. `keptFor`: the first name of who has it in an agreed trade, for the seller alone.
 */
function view(listing, offer, { reader, at = new Date(), money = null, why = null, payment = null, keptFor = null }) {
  const zone = handoff.zoneOf(listing);
  const now = words.at(at, zone);
  const terms = termsOf(offer);
  const seller = reader === 'seller';
  const open = OPEN.includes(offer.status) && !(Date.parse(offer.expires_at) <= at.getTime());
  // While it is kept for somebody, or off sale, the database takes no yes to an offer. The offer stands, and can be answered again once it is back.
  const onSale = isOnSale(listing);
  const changes = facts.changesSince(listing, offer.facts_version).filter((one) => one.review);
  const outdated = changes.length > 0 && (open || offer.status === 'accepted');
  const until = offer.expires_at && words.at(offer.expires_at, zone);
  const window = localWindow(terms);
  const price = words.dollars(terms.total_cents);
  const free = !terms.total_cents;
  const loading = { buyer: 'Buyer handles all loading', seller: 'You help load' }[terms.loading] || (terms.handoff === 'pickup' && big(listing) ? 'Who loads is left open' : null);
  return {
    title: seller ? sellerTitle(terms, now) : buyerTitle(terms, now), total_cents: terms.total_cents, terms: offer.terms || null, facts_version: offer.facts_version ?? null,
    // Goes back with the yes (`terms_key`), so that it counts for this offer alone.
    terms_key: open ? require('../../marketplace/listingOfferService').termsKey(offer) : null,
    rows: rowsOf(listing, terms, { reader, now, expiresAt: open ? offer.expires_at : null }),
    outdated: outdated ? { line: seller ? 'You corrected something after this offer. They have to look at it first.' : 'The seller corrected something after your offer.', changes: changes.map(({ key, line }) => ({ key, line })), facts_version: listing.facts_version } : null,
    ...(seller ? {
      lead: loading, line: !terms.handoff ? 'Nothing is said about pickup or delivery.' : window ? `${WAY[terms.handoff]} ${dayIn(window[0], now)} ${words.fromTo(window[0], window[1])}.${terms.handoff === 'pickup' ? ' No delivery needed.' : ''}` : `${WAY[terms.handoff]}, no time said.`,
      // Money that went back, or is disputed, is no sum they receive: the payment's own line says how it stands.
      money: !money || free || offer.reversal ? null : (soldMoney(offer, price) || money.net_cents > 0 && { rows: [{ label: 'Buyer offers', value: price }, { label: 'Pantopus fee, if paid by card', value: words.dollars(money.fee_cents) }, { label: 'You receive', value: words.dollars(money.net_cents), strong: true }], fee_cents: money.fee_cents, net_cents: money.net_cents, you_receive_cents: money.net_cents,
        // What the seller suggested instead, by the same sum.
        counter: offer.status === 'countered' ? sumFor(Math.round(Number(offer.counter_amount) * 100), money.rate) : null } || null),
      why, payment, note: open && !onSale ? `${keptFor ? `Kept for ${keptFor}.` : 'It isn’t on sale now.'}${offer.status === 'pending' ? ' You can accept this if it goes back on sale.' : ''}` : open && offer.status === 'pending' ? `${until ? `Decide by ${words.near(until, now)}. ` : ''}${free ? 'It’s held for them once you say yes.' : 'The buyer still needs to arrange payment. Wait for confirmation before handoff.'}` : null,
      controls: open && offer.status === 'pending' ? [...(!onSale ? [] : [{ kind: 'offer_accept', label: free ? 'Give it to them' : `Accept ${price} offer`, style: 'filled', enabled: !outdated, why: outdated ? 'They have to look at what you corrected first.' : null }]), { kind: 'offer_decline', label: 'Pass', style: 'plain', enabled: true, why: null }] : [],
    } : {
      controls: outdated ? [{ kind: 'offer_keep', label: 'Keep my offer', style: 'filled', enabled: true, why: null }, { kind: offer.status === 'accepted' ? 'offer_leave' : 'offer_withdraw', label: 'Withdraw offer', style: 'destructive', enabled: true, why: null }] : [],
    }),
  };
}

// Where a payment stands, for the seller: only what they need before handing something over, by the state the buyer's own page has.
const PAYMENT_WORDS = {
  ready: 'Not paid yet. Don’t set off before this page says Card held.', retry: 'The card didn’t go through. Don’t set off before this page says Card held.', pending: 'Not paid yet. Don’t set off before this page says Card held.', processing: 'Checking payment. Don’t hand it over yet.',
  authorized: 'Not paid yet. Their card is held, and you’re paid when they confirm that they have it. Don’t hand it over until this page says Paid.', paid: 'Paid.', refund_pending: 'The payment is being given back.', partially_refunded: 'Part of the payment was given back.', refunded: 'The payment was given back.', disputed: 'The payment is disputed.',
  unavailable: 'The payment can’t be checked right now. Don’t hand it over yet.', not_payable: 'It’s too small to pay by card. Agree with them on cash or another way.',
};
const paymentView = (summary) => (PAYMENT_WORDS[summary?.state] ? { state: summary.state, confirmed: ['authorized', 'paid'].includes(summary.state), line: PAYMENT_WORDS[summary.state] } : null);

module.exports = { isOnSale, paymentView, schema, read, build, termsOf, isFree, changedSince, review, view, rowsOf, buyerTitle, sellerTitle, whenText, dayIn, localWindow, wayFor, netFor, choices, warningsFor, sellerMoney, sumFor, leastLine, grossFor, big, OPEN, OPEN_MS, MOST_CENTS, instant };
