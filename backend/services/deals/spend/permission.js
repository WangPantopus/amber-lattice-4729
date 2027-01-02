'use strict';

/**
 * The two yeses of a buyer (docs/product/deal-agent/13-spending-rules.md, sections 2 to 5): "Reserve one match for me", and, apart from it, "Allow one automatic
 * hold" on one card. For one search, once. Asking before each step is what a sheet opens with, every time. The words they saw are kept as they were, with a
 * number for each version; the database writes the permission (allow_item_hold) and asks it again before every use.
 */

const { createHash } = require('crypto');
const Joi = require('joi');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const { KINDS } = require('../../../config/itemFacts');
const facts = require('../items/facts');
const { clip } = require('../../ai/assistantKit');
const dealStore = require('../store');
const words = require('../words');
const hoursOf = require('./hours');
const { HOUR, BRANDS, lengthOf, cardName, cardsOf, hasCard } = require('./cards');
const { DealError, DEAL_AUTO_HOLD, DEAL_AUTO_HIRE, autoHoldOn, OFF } = require('../switches');
const { hadSince } = require('../../featureFlagService');

const MOST = { purchase: 25000, month: 50000 };
const TEXT_VERSION = 4;
// The words around the amounts and the hours, for apps that draw a thing's page and a task's with the same screen.
const LABELS = Object.freeze({ per_purchase: 'Per purchase', month: 'Monthly cap', hours: 'When I may buy', change: 'Change search', too_little: 'The month can’t be less than one purchase.', proof: 'Allow one automatic hold',
  allowed: 'Allowed, once. I tell you as soon as something is held.', taken_back: 'Taken back. I ask you before I agree to anything.', confirm: 'Allow one hold',
  changed: 'Your search has changed. Look at it again first.', page: 'Card hold permission', words: 'What you allow' });
// Never changed once somebody may have read it: another text is another number, and what somebody read is kept with their permission. (Nobody but us has read 1 to 3.) A line break is a new paragraph.
const ENDS = 'Pausing, changing or stopping the search ends it too. An offer that Pantopus sent for me is taken back then. If the seller has said yes already and no card is held yet, taking this back or stopping the search cancels that. After a pause or a change I decide about it myself.';
const TEXTS = {
  4: ({ card, thing, until, purchase, month, hours }) => [
    `Pantopus may agree on one ${thing} in my name by itself, and hold my ${card} for it once, without me being there. This ends on ${until}.`,
    `It costs ${purchase} at most: the price and the delivery that were agreed with the seller, and nothing is added to it.`,
    `${hours} I can change this: on the page of this search, or by taking this back and allowing it again.`,
    `It never holds the card when I would pass ${month} in one month with what else I pay by card in Pantopus. Stamps, appeal packets and memberships don’t count there.`,
    'A hold is not a charge. I am charged only when I confirm that I have it: by tapping that, or by giving the seller my code. I can cancel for free until the handover: for 30 minutes without a reason, after that with one.',
    `Until the card is held I can take this back at any time, on the page of this search. ${ENDS}`,
  ].join('\n\n'),
};
const RESERVE_TEXT = ({ thing, until, purchase }) => [
  `Pantopus may agree on one ${thing} in my name by itself, for ${purchase} at most. This ends on ${until}. It asks me before anything is held on a card.`,
  'I can take this back at any time, on the page of this search. Pausing, changing or stopping the search ends it too. An offer that Pantopus sent for me is taken back then. Once a seller has said yes, I decide about it myself.',
].join('\n\n');

// How the phone knew them; `biometric`: by one of the first two, and the phone doesn't say which. A passcode, or not saying, isn't enough: then they sign in again.
const verifiedBy = Joi.string().valid('face', 'fingerprint', 'biometric', 'passcode').allow(null).default(null);
const giveSchema = Joi.object({
  revision: Joi.number().integer().min(1).required(), text_key: Joi.string().max(80).allow(null).default(null), reserve: Joi.boolean().valid(true).required(),
  // Null: "Ask me before any hold".
  hold: Joi.object({ card_id: Joi.string().uuid().required(), per_purchase_cents: Joi.number().integer().min(100).max(MOST.purchase).required(), month_cents: Joi.number().integer().min(100).max(MOST.month).required(), hours: hoursOf.schema.required(), text_version: Joi.number().integer().required() }).allow(null).required(),
  verified_by: verifiedBy,
});
/** Other hours for a permission that stands. */
const hoursSchema = Joi.object({ revision: Joi.number().integer().min(1).required(), text_version: Joi.number().integer().required(), hours: hoursOf.schema.required(), text_key: Joi.string().max(80).allow(null).default(null), verified_by: verifiedBy });

// ─── The card ──────────────────────────────────────────────────────────────

function cardView(card, { config, now }) {
  const usable = card.card_funding === 'credit' && Boolean(card.stripe_payment_method_id);
  const long = lengthOf(card.card_brand);
  const by = config.by ? words.at(config.by, config.zone) : null;
  const from = by && by.minus({ milliseconds: long - 24 * HOUR });
  const line = `The bank keeps a hold on this card for ${long > 5 * 24 * HOUR ? 'about a week' : 'under five days'}. I can reserve something at most ${long > 5 * 24 * HOUR ? '6 days' : '3 days and 18 hours'} before you get it.`;
  return {
    id: card.id, label: words.capital(cardName(card)), can: usable,
    why: usable ? null : 'Automatic purchases need a credit card for now. A hold on a debit card locks money in your account. You can still pay with this one yourself.',
    line: !usable ? null : from && from > now ? `You need it ${words.near(by, now)}. With this card I can reserve from ${words.near(from, now)}. Until then I look and negotiate, and nothing is kept for you.` : line,
  };
}

// ─── The search it is for ──────────────────────────────────────────────────

const thingOf = (config) => (config.kind ? KINDS[config.kind].label.toLowerCase() : 'item');
/** Why this search can't have it, or null. What is missing is named, so that they can say it. */
function whyNot(row) {
  const { config } = row;
  if (dealStore.isOver(row)) return ['SEARCH_OVER', 'This search is over.'];
  if (!row.enabled) return ['SEARCH_PAUSED', 'This search is paused. Start it again first.'];
  if (config.level !== 'negotiate') return ['NOT_NEGOTIATING', 'Let me negotiate for you first. Then I can reserve one, too.'];
  if (!config.kind) return ['KIND_MISSING', 'Say what kind of thing it is first.'];
  if (!config.limit_cents) return ['LIMIT_MISSING', 'Say the most you’d pay first.'];
  // What they allow is for one search that they began themself (learn/repeats.js).
  if (config.repeat_id) return ['REPEATS', 'This search is started by one that repeats. Begin one yourself, and I can reserve one, too.'];
  if (config.agreed) return ['AGREED', 'You agreed on one already.'];
  return null;
}
/** The same with what a seller said yes to a moment ago: the search itself hears of that at its next look. */
async function whyNotNow(row) {
  const problem = whyNot(row);
  if (problem) return problem;
  const find = require('../items/find');
  const [open, hidden] = await Promise.all([find.offersOf(row, row.config), require('../items/private/find').mineOf(row)]);
  return [...open, ...hidden].some((offer) => find.AGREED.includes(offer.status)) ? ['AGREED', 'You agreed on one already.'] : null;
}
async function mine(user, id) {
  if (!(await autoHoldOn(user))) throw OFF.items();
  const row = await dealStore.find(user.id, id);
  if (!row || row.config.role !== 'buyer') throw new DealError(404, 'DEAL_NOT_FOUND', 'This isn’t here any more.');
  return row;
}
/** What they paid or have held by card this month, for a page: one that they opened an hour ago and left isn't shown as spent. (A hold asks Stripe about each, hold.js.) */
async function monthOf(userId, zone) {
  const { data: left, error: leftError } = await supabaseAdmin.from('Payment').select('id').eq('payer_id', userId).or(`payment_status.eq.authorization_failed,and(payment_status.eq.authorize_pending,created_at.lt.${new Date(Date.now() - HOUR).toISOString()})`).order('created_at', { ascending: false }).limit(200);
  if (leftError) throw new Error(`Payments read failed: ${leftError.message}`);
  const { data, error } = await supabaseAdmin.rpc('person_card_month', { p_user_id: userId, p_zone: zone, p_idle: left.map((one) => one.id) });
  if (error) throw new Error(`Month read failed: ${error.message}`);
  return Number(data.all);
}
/** The newest permission of this search, used or not, or null. */
async function latest(row) {
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('id, status, expires_at, permission, created_at, used_for').eq('user_id', row.user_id).eq('permission->>rule_id', row.id).order('created_at', { ascending: false }).limit(1);
  if (error) throw new Error(`Permission read failed: ${error.message}`);
  const [watch = null] = data;
  // Over since the switch went off, also when it is on again and nobody has written that down yet (end_permissions_over).
  return watch?.status === 'active' && !(await hadSince(DEAL_AUTO_HOLD, row.user_id, watch.created_at)) ? { ...watch, status: 'expired' } : watch;
}
const stands = (watch, row) => Boolean(watch) && watch.status === 'active' && Date.parse(watch.expires_at) > Date.now() && row.enabled && watch.permission.rule_revision === row.revision;

/** Said before they allow a hold, when the month has less left than one purchase may cost: then nothing would be held, and they would hear it only after a seller's yes. */
function monthLine({ used, month, purchase, at }) {
  const left = month - used;
  if (left >= purchase) return null;
  const next = at.plus({ months: 1 }).startOf('month').toFormat('LLLL d');
  return left > 0 ? `${words.dollars(left)} of your ${words.dollars(month)} is left this month. I hold nothing by myself that would pass it, before ${next}.` : `Your ${words.dollars(month)} for this month is used up. Before ${next} I hold nothing by myself.`;
}
/** Until when Pantopus doesn't buy by itself for them after two late cancellations, or null. */
async function restsUntil(userId) {
  const { data, error } = await supabaseAdmin.rpc('item_rests_until', { p_user_id: userId, p_side: 'buyer', p_at: new Date().toISOString() });
  if (error) throw new Error(`Rest read failed: ${error.message}`);
  return data;
}
const restLine = (until, zone) => `After two late cancellations in 30 days I hold nothing by myself until ${words.at(until, zone).toFormat('LLLL d')}. You can still let me reserve one, and hold your card yourself.`;

/**
 * What else they let Pantopus hold their card for, for the page of another one: each is allowed by itself, and what they share is counted (21-hiring-hold-contract.md, section 4). Null when there is nothing.
 */
async function othersNote(userId, ruleId) {
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('kind, permission, created_at').eq('user_id', userId).in('kind', ['shopping_errand', 'home_service']).eq('status', 'active').gt('expires_at', new Date().toISOString()).not('permission->card', 'is', null).neq('permission->>rule_id', ruleId).order('created_at', { ascending: false }).limit(10);
  if (error) throw new Error(`Permissions read failed: ${error.message}`);
  for (const one of data) {
    if (!(await hadSince(one.kind === 'home_service' ? DEAL_AUTO_HIRE : DEAL_AUTO_HOLD, userId, one.created_at))) continue;
    const what = one.kind === 'home_service' ? `hold your card for a helper for “${clip(one.permission.about, 60)}”` : `hold your card for ${/^[aeiou]/.test(thingOf(one.permission.wants)) ? 'an' : 'a'} ${thingOf(one.permission.wants)}`;
    return { key: 'others', title: 'One at a time', line: `You also let me ${what}. While one is held, I ask you about the other.` };
  }
  return null;
}

/** What this search sent and is still open, and what becomes of it when they end the permission themself, or { line: '', back: '' }. */
async function sentBy(row, permission) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id, listing_id, buyer_id, status, amount, sent_by_rule, rule_told, listing:listing_id(title)').eq('sent_by_rule', row.id).in('status', ['pending', 'countered', 'accepted']).is('ending', null).limit(1);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  const [offer] = data;
  if (!offer) return { line: '', back: '' };
  const [price, title] = [words.dollars(Math.round(Number(offer.amount) * 100)), clip(offer.listing?.title || 'it', 60)];
  if (offer.status === 'accepted') {
    const said = ` The seller has said yes to ${price} for “${title}”`;
    // Taking it back cancels a yes only while Pantopus was to hold the card (take_back_rule_offers): at once, or when the bank has answered. In every other case it stands.
    if ((await require('../../marketplace/listingOfferService').checkoutPayments(offer)).some((one) => !['canceled', 'failed'].includes(one.payment_status))) return { yes: true, line: `${said}, and you’re paying for it yourself.`, back: ` “${title}” stays reserved for you: you’re paying for it yourself.` };
    if (!permission.card) return { yes: true, line: `${said}. Reserve it yourself, or release it.`, back: ` “${title}” stays reserved for you, as its seller has said yes. Reserve it yourself, or release it.` };
    if ((await require('./hold').askedAmong([offer.id])).has(offer.id)) return { yes: true, asked: true, line: `${said}, and I’m asking your bank to hold it on your card.`, back: ` I’m asking your bank right now to hold your card for “${title}”. As soon as it has answered, I let go of that and cancel “${title}”.` };
    const waits = await require('./hold').pageLine(offer);
    return { yes: true, line: `${said}${waits?.waits ? `. ${waits.line} ${waits.also}` : ', and nothing is held on your card yet.'}`, back: ` “${title}” is canceled: its seller has said yes, and nothing is held for it yet.` };
  }
  return { line: ` The ${price} offer I sent for you is taken back then.`, back: ` The ${price} offer I sent for you is taken back.` };
}
/** What the page of the search says of it, or null when there is nothing to say. */
async function forPage(user, row) {
  if (!(await autoHoldOn(user))) return null;
  const watch = await latest(row);
  const live = stands(watch, row);
  // Without its card it is over, and the page doesn't say otherwise.
  if (live && !(await hasCard(watch.permission, user.id))) {
    // Not `cancelled`, which is their own doing: what a seller has said yes to is still theirs to decide. An offer that waits goes with it.
    const { error } = await supabaseAdmin.from('AgentWatch').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('id', watch.id).eq('status', 'active');
    if (error) throw new Error(`Permission not ended: ${error.message}`);
    const { error: backError } = await supabaseAdmin.rpc('take_back_rule_offers', { p_rule_id: row.id });
    if (backError) throw new Error(`Offers not taken back: ${backError.message}`);
    return forPage(user, row);
  }
  if (!live) {
    const why = whyNot(row);
    return why ? null : { state: 'none', title: 'Reserve one match for me', line: 'Off. I ask before I agree to anything.', open: { method: 'GET', path: `/api/ai/deals/${row.id}/hold-permission` }, hours: null, take_back: null };
  }
  const { permission } = watch;
  const sent = await sentBy(row, watch.permission);
  // Before an offer goes out: whoever says yes to it waits for a hold that can't come.
  const month = permission.card && !sent.yes ? monthLine({ used: await monthOf(user.id, permission.zone), month: permission.month_cents, purchase: Math.min(permission.per_purchase_cents, row.config.limit_cents || permission.per_purchase_cents), at: words.at(Date.now(), permission.zone) }) : null;
  const until = words.near(words.at(watch.expires_at, permission.zone), words.at(Date.now(), permission.zone));
  return {
    state: permission.card ? 'hold' : 'reserve', title: permission.card ? 'One automatic hold allowed' : 'I may reserve one', line: permission.card ? `Up to ${words.dollars(permission.per_purchase_cents)} on your ${BRANDS[String(permission.card.brand).toLowerCase()] || 'card'} ending in ${permission.card.last4}, until ${until}. Pausing or changing this search ends it.${sent.line}${month ? ` ${month}` : ''}` : `Until ${until}. I ask before anything is held on your card. Pausing or changing this search ends it.${sent.line}`,
    open: { method: 'GET', path: `/api/ai/deals/${row.id}/hold-permission` }, hours: permission.card ? hoursRow(row, permission, Boolean(sent.asked)) : null,
    take_back: { label: 'Take this back', method: 'DELETE', path: `/api/ai/deals/${row.id}/hold-permission`, confirm: { title: 'Take this back?', body: `I go on looking, and ask you before I agree to anything.${sent.back}`, yes: 'Take it back', no: 'Keep it' } },
  };
}

/** Both sheets, 07A and 07B, as the app draws them. */
async function sheet(user, id, { now = Date.now() } = {}) {
  const row = await mine(user, id);
  const { config } = row;
  const at = words.at(now, config.zone);
  const problem = await whyNotNow(row);
  const until = words.at(row.ends_at, config.zone);
  const thing = thingOf(config);
  const [cards, used, given, rests, others] = await Promise.all([cardsOf(user.id), monthOf(user.id, config.zone), forPage(user, row), restsUntil(user.id), othersNote(user.id, row.id)]);
  const most = mostOf(config);
  const must = config.must.map((one) => facts.mustText(config.kind, one));
  return {
    deal_id: row.id, revision: row.revision, for: 'item', labels: LABELS, blocked: problem ? { code: problem[0], line: problem[1] } : null, given: given?.take_back ? { ...given, text: (await latest(row)).permission.text } : null,
    // How it opens, each time: nothing is chosen for them.
    chosen: 'ask',
    reserve: {
      title: `Reserve one ${thing}`, rows: [{ label: 'Maximum total', value: words.dollars(most) }, { label: 'Must have', value: must.length ? words.capital(must.map((text, i) => (i ? words.lower(text) : text)).join(' · ')) : 'Nothing in particular' },
        { label: { delivery: 'Delivery', pickup: 'Pickup', either: 'Pickup or delivery' }[config.handoff], value: config.by ? `By ${words.near(words.at(config.by, config.zone), at)}` : 'Any day' }, { label: 'Stop looking', value: words.near(until, at) }],
      option: { title: 'Reserve one match for me', line: `I offer for one in your name once a seller agrees to terms that fit everything here, or asks no more than your first offer. I stop the other offers I sent for this when it’s reserved. Offers you made yourself stay. No substitutions.` }, note: { title: 'Payment is separate', line: 'Choose on the next screen whether to approve the card hold yourself.' },
      footer: 'I’ll ask if a required detail is missing or the total changes.', next: 'Review payment choice', ask: 'Ask before reserving',
    },
    hold: {
      title: 'Allow a hold automatically?', cards: cards.map((card) => cardView(card, { config, now: at })), 
      // `blocked`: no hold can be allowed now, and reserving one can. `no_card` says the same for an app that only knows that one.
      blocked: rests ? { code: 'RESTING', line: restLine(rests, config.zone) } : null, no_card: rests ? restLine(rests, config.zone) : cards.some((card) => card.card_funding === 'credit') ? null : 'Add a credit card first.',
      per_purchase: { cents: most, most_cents: most, text: words.dollars(most) }, month: { cents: MOST.month, most_cents: MOST.month, text: words.dollars(MOST.month) }, used: { cents: used, text: words.dollars(used), line: monthLine({ used, month: MOST.month, purchase: most, at }) }, hours: hoursOf.view({ week: hoursOf.DEFAULT, weekend: hoursOf.DEFAULT }, at, { sheet: true }),
      option: { title: 'Allow one automatic hold', line: `Applies only to this ${thing} search. Ends ${words.near(until, at)}.` },
      notes: [{ title: 'Immediate hold · 30 min to cancel', line: 'A hold can reduce available funds. The clock runs even if an alert never arrives.' }, { key: 'hours', title: 'Your hours', line: `I reserve only from ${hoursOf.rangeText(hoursOf.DEFAULT, at)}, unless you change that.` }, { title: null, line: 'You’re charged only when you confirm that you have it.' }, ...(others ? [others] : [])],
      text_version: TEXT_VERSION, allow: 'Verify and allow one hold', ask: 'Ask me before any hold',
    },
    send: { method: 'POST', path: `/api/ai/deals/${row.id}/hold-permission`, proof: 'allow_item_hold' },
  };
}

const mostOf = (config) => Math.min(config.limit_cents || MOST.purchase, MOST.purchase);
/** Says which words were shown: sent back with their yes, so that what is kept is what they read. */
const keyOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 32);
/** The very words for what they chose, to be read before they prove who they are. The same ones are kept. */
function textFor(row, hold, card, now) {
  const at = words.at(now, row.config.zone);
  // The whole date: it is read again weeks later.
  const end = words.at(row.ends_at, row.config.zone);
  const until = `${end.toFormat('cccc, LLLL d, yyyy')} at ${words.hour(end)}`;
  const thing = thingOf(row.config);
  if (!hold) return RESERVE_TEXT({ thing, until, purchase: words.dollars(mostOf(row.config)) });
  return TEXTS[TEXT_VERSION]({ card: cardName(card), thing, until, purchase: words.dollars(hold.per_purchase_cents), month: words.dollars(hold.month_cents), hours: hoursOf.sentences(hold.hours, at) });
}
/** The words are the newest ones, and the hours can be. */
function checkHours({ text_version: version, hours }) {
  if (version !== TEXT_VERSION) throw new DealError(409, 'TEXT_CHANGED', 'The words have changed. Read them again first.');
  const wrong = hoursOf.problem(hours);
  if (wrong) throw new DealError(400, 'HOURS_INVALID', wrong.line, { field: 'hours', day: wrong.day });
}
/** Checks what they chose. Throws in words; answers the row, the card and the text. */
async function chosen(user, id, body, now) {
  const row = await mine(user, id);
  const problem = await whyNotNow(row);
  if (problem) throw new DealError(409, problem[0], problem[1]);
  if (row.revision !== body.revision) throw new DealError(409, 'SEARCH_CHANGED', 'Your search has changed. Read it again first.');
  const { hold } = body;
  if (!hold) return { row, card: null, text: textFor(row, null, null, now) };
  checkHours(hold);
  if (hold.per_purchase_cents > row.config.limit_cents) throw new DealError(400, 'OVER_SEARCH', `Your search ends at ${words.dollars(row.config.limit_cents)}.`, { field: 'per_purchase_cents' });
  if (hold.month_cents < hold.per_purchase_cents) throw new DealError(400, 'MONTH_INVALID', LABELS.too_little, { field: 'month_cents' });
  const card = (await cardsOf(user.id)).find((one) => one.id === hold.card_id);
  if (!card) throw new DealError(404, 'CARD_NOT_FOUND', 'This card isn’t there any more. Choose another one.');
  const seen = cardView(card, { config: row.config, now: words.at(now, row.config.zone) });
  if (!seen.can) throw new DealError(409, 'CARD_NOT_CREDIT', seen.why);
  const rests = await restsUntil(user.id);
  if (rests) throw new DealError(409, 'RESTING', restLine(rests, row.config.zone));
  return { row, card, text: textFor(row, hold, card, now) };
}
async function preview(user, id, body) {
  const { text, row } = await chosen(user, id, body, Date.now());
  // For what they chose, which can be less than the sheet opened with.
  const line = body.hold ? monthLine({ used: await monthOf(user.id, row.config.zone), month: body.hold.month_cents, purchase: body.hold.per_purchase_cents, at: words.at(Date.now(), row.config.zone) }) : null;
  return { text, line, hours_line: body.hold ? hoursOf.warning(body.hold.hours) : null, text_key: keyOf(text), text_version: TEXT_VERSION, button: body.hold ? 'Verify and allow one hold' : 'Verify and allow one reservation' };
}

const BODY = ['face', 'fingerprint'];
const NOT_GIVEN = {
  SWITCH_OFF: () => OFF.items(), PAUSED: () => new DealError(409, 'PAUSED', 'Everything is paused. Start it again first.'),
  SEARCH_CHANGED: () => new DealError(409, 'SEARCH_CHANGED', 'Your search has changed. Read it again first.'), MANDATE_OFF: ({ most }) => new DealError(409, 'MANDATE_OFF', most ? `You allow Pantopus ${words.dollars(most)} at most for shopping.` : 'You turned shopping off for Pantopus. Turn it on again first.'),
  REPEATS: () => new DealError(409, 'REPEATS', 'This search is started by one that repeats. Begin one yourself, and I can reserve one, too.'),
  RESTING: ({ until, zone }) => new DealError(409, 'RESTING', restLine(until, zone)),
  BUSY: () => new DealError(409, 'HOLD_OPEN', 'Something is held for this search already.'),
};
/** What is kept of how they proved that it is them (`proof`: the step-up of this request). Throws when that isn't enough. */
async function provedBy(user, body, proof, now) {
  // A phone's own check counts only with a face or a finger; it says which it was. Everything else is signing in again.
  if (proof.method !== 'password' && !BODY.includes(body.verified_by) && !(proof.method === 'device_key' && body.verified_by === 'biometric')) {
    // Somebody who signs in with Apple or Google has no password to say: then it takes a phone that knows them.
    const has = (await require('../../authDeviceService').availableStepUpMethods({ userId: user.id, sessionRow: null, purpose: 'allow_item_hold' })).includes('password');
    throw new DealError(403, 'STEP_UP_REQUIRED', has ? 'Sign in again to allow this.' : 'This takes a phone that knows you by your face or finger, or a password for your account.', { purpose: 'allow_item_hold', methods: has ? ['password'] : [] });
  }
  return { method: proof.method, by: proof.method === 'password' ? 'password' : body.verified_by, at: new Date(now).toISOString(), device: proof.device || null };
}
/** Their yes, once they have proved that it is them. */
async function give(user, id, body, proof) {
  const now = Date.now();
  const proved = await provedBy(user, body, proof, now);
  const { row, card, text } = await chosen(user, id, body, now);
  if (body.text_key !== keyOf(text)) throw new DealError(409, 'TEXT_CHANGED', 'The words have changed. Read them again first.');
  const { hold } = body;
  const { config } = row;
  const permission = {
    text_version: TEXT_VERSION, text, given_at: new Date(now).toISOString(), rule_id: row.id, rule_revision: row.revision, reserve: true, until: new Date(row.ends_at).toISOString(), zone: config.zone,
    wants: { kind: config.kind, must: config.must, condition: config.condition, handoff: config.handoff, by: config.by, limit_cents: config.limit_cents },
    per_purchase_cents: mostOf(config),
    ...(hold ? { per_purchase_cents: hold.per_purchase_cents, month_cents: hold.month_cents, hours: hold.hours, card: { id: card.id, stripe_id: card.stripe_payment_method_id, brand: card.card_brand, last4: card.card_last4, funding: card.card_funding } } : {}),
    proof: proved,
  };
  const { data: done, error } = await supabaseAdmin.rpc('allow_item_hold', { p_user_id: user.id, p_rule_id: row.id, p_rule_revision: row.revision, p_title: `Reserve one ${thingOf(config)}`, p_permission: permission, p_expires_at: permission.until });
  if (error) throw new Error(`Permission not written: ${error.message}`);
  if (!done.ok) throw NOT_GIVEN[done.code]({ ...done, zone: config.zone });
  logger.info('deals.hold_allowed', { ruleId: row.id, card: Boolean(hold) });
  // What was settled before they allowed it is theirs to send now.
  require('./reserve').forGoal(row).catch((err) => logger.warn('deals.reserve_failed', { ruleId: row.id, error: err.message }));
  return { permission: await forPage(user, row) };
}

// ─── Other hours for one that stands ───────────────────────────────────────

const hoursPath = (id) => `/api/ai/deals/${id}/hold-permission/hours`;
/** As the row on the page of the search says it, for a permission with a card: { text, change }. `asked`: the bank is being asked right now, so nothing is changed any more. */
const hoursRow = (row, permission, asked) => ({ text: hoursOf.text(permission.hours, words.at(Date.now(), permission.zone)), change: asked ? null : { label: 'Change hours', method: 'GET', path: hoursPath(row.id) } });
const HOLD_OPEN = ['HOLD_OPEN', 'Something is held for this search already.'];
const HOURS_OVER = 'This permission is over. You can allow a new one.';
const HOURS_REFUSED = {
  ...NOT_GIVEN, BUSY: () => new DealError(409, ...HOLD_OPEN), PERMISSION_OVER: () => new DealError(409, 'PERMISSION_OVER', HOURS_OVER), SAME: () => new DealError(409, 'HOURS_SAME', 'These are your hours already.'),
};
/**
 * The newest permission for a card of this search. `blocked`: why its hours can't be changed any more, [code, line], or null. One that a hold has used up is still answered: somebody whose yes got no
 * answer has to see whether it counted, also when the card was held seconds later. One that was taken back or ran out isn't, and neither is one that never was.
 */
async function newest(user, id) {
  const row = await mine(user, id);
  const watch = await latest(row);
  const used = watch?.status === 'completed';
  if (!watch?.permission.card || (!used && (!stands(watch, row) || !(await hasCard(watch.permission, user.id))))) throw new DealError(404, 'PERMISSION_NOT_FOUND', HOURS_OVER);
  if (!used) return { row, watch, blocked: (await sentBy(row, watch.permission)).asked ? HOLD_OPEN : null };
  const { data, error } = await supabaseAdmin.from('AgentAttempt').select('id').eq('watch_id', watch.id).eq('reservation_state', 'reserved').in('processor_payment_state', ['none', 'pending_verification', 'authorized']).limit(1);
  if (error) throw new Error(`Hold read failed: ${error.message}`);
  return { row, watch, blocked: data.length ? HOLD_OPEN : ['PERMISSION_OVER', HOURS_OVER] };
}
/** Their hours as they are, to be changed. */
async function hoursSheet(user, id) {
  const { row, watch, blocked } = await newest(user, id);
  return {
    deal_id: row.id, revision: row.revision, for: 'item', labels: LABELS, blocked: blocked && { code: blocked[0], line: blocked[1] }, hours: hoursOf.view(watch.permission.hours, words.at(Date.now(), watch.permission.zone)), text_version: TEXT_VERSION, save: 'Read and confirm',
    preview: { method: 'POST', path: `${hoursPath(row.id)}/preview` }, send: { method: 'POST', path: hoursPath(row.id), proof: 'allow_item_hold' },
  };
}
/** The very words with the other hours: everything else as they had allowed it. */
async function newHours(user, id, body) {
  const { row, watch, blocked } = await newest(user, id);
  if (blocked) throw new DealError(409, ...blocked);
  if (row.revision !== body.revision) throw NOT_GIVEN.SEARCH_CHANGED();
  checkHours(body);
  const { permission } = watch;
  if (hoursOf.isSame(permission.hours.week, body.hours.week) && hoursOf.isSame(permission.hours.weekend, body.hours.weekend)) throw HOURS_REFUSED.SAME();
  const { card, per_purchase_cents: purchase, month_cents: month } = permission;
  return { row, watch, text: textFor(row, { hours: body.hours, per_purchase_cents: purchase, month_cents: month }, { card_brand: card.brand, card_last4: card.last4 }, Date.now()) };
}
async function previewHours(user, id, body) {
  const { text } = await newHours(user, id, body);
  return { text, line: hoursOf.warning(body.hours), text_key: keyOf(text), text_version: TEXT_VERSION, button: 'Verify and change hours' };
}
/** A new permission in the place of the old one, in one step in the database (change_item_hold_hours). A yes that waits for the hours is looked at again right away. */
async function changeHours(user, id, body, proof) {
  const proved = await provedBy(user, body, proof, Date.now());
  const { row, watch, text } = await newHours(user, id, body);
  if (body.text_key !== keyOf(text)) throw new DealError(409, 'TEXT_CHANGED', 'The words have changed. Read them again first.');
  const { data: done, error } = await supabaseAdmin.rpc('change_item_hold_hours', { p_user_id: user.id, p_rule_id: row.id, p_rule_revision: row.revision, p_watch_id: watch.id, p_hours: body.hours, p_text: text, p_text_version: TEXT_VERSION, p_proof: proved });
  if (error) throw new Error(`Hours not changed: ${error.message}`);
  if (!done.ok) throw HOURS_REFUSED[done.code]({ ...done, zone: row.config.zone });
  logger.info('deals.hold_hours_changed', { ruleId: row.id });
  require('./hold').afterChange(row.id);
  return { permission: await forPage(user, row) };
}

/** Taken back: at once, also while the card is being asked (settle_item_hold lets that one go). What it sent and nobody holds a card for goes with it, in the same step. */
async function takeBack(user, id) {
  // Also while the switch is off: what they gave is theirs to take back.
  const row = await dealStore.find(user.id, id);
  if (!row || row.config.role !== 'buyer') throw new DealError(404, 'DEAL_NOT_FOUND', 'This isn’t here any more.');
  const { error } = await supabaseAdmin.rpc('end_item_permission', { p_user_id: user.id, p_rule_id: row.id, p_own: true });
  if (error) { logger.warn('deals.permission_not_taken_back', { ruleId: row.id, error: error.message }); throw new DealError(409, 'TRY_AGAIN', 'Nothing was taken back. Try again in a moment.'); }
  require('./hold').tellSellers().catch((err) => logger.warn('deals.sellers_not_told', { error: err.message }));
  return { permission: await forPage(user, row) };
}

// ─── The record of a purchase ──────────────────────────────────────────────

const DID = {
  asked: () => 'Asked the bank for the hold', held: ({ cents }) => `The bank held ${words.dollars(cents)}`, letting_go: () => 'It couldn’t stay, so it’s let go', let_go: () => 'The hold was let go', charged: ({ cents }) => `You confirmed, and paid ${words.dollars(cents)}`,
  given_back: ({ cents }) => `${words.dollars(cents)} came back to you`, stopped: () => 'A second check found that you hadn’t allowed this', nothing: ({ why }) => ({ declined: 'Your card was declined', needs_you: 'Your bank wanted you to approve it' }[why] || 'Nothing was held'),
  // Why the seller ended it is said where it was always said. What was private isn't here at all.
  // A private reason, none at all and a block read the same here as everywhere.
  ended: ({ by, why }) => (by === 'seller' && why === 'sold_elsewhere' ? 'The seller marked it as sold' : by === 'seller' && why ? 'The seller canceled' : { buyer: 'You canceled', clock: 'The time ran out' }[by] || 'It was canceled'), reported: () => 'Something was wrong, and a person was asked to look', looked_at: () => 'A person at Pantopus settled it', code_wrong: () => 'A wrong code was typed',
};
const BODY_VERIFIED = { password: 'You signed in again', face: 'By your face', fingerprint: 'By your fingerprint', biometric: 'By your face or fingerprint' };
const monthView = (all, permission) => ({ text: `${words.dollars(all)} of ${words.dollars(permission.month_cents)}`, line: 'This month, with this one' });
/** The way to the receipt, for each of this buyer's offers that a card was held for, or asked for, by itself: Map(offer id → { label, method, path, month }). For the buyer alone. `month` is null when nothing of it is held or was charged. */
async function receiptsFor(userId, offerIds) {
  const ours = new Set(offerIds);
  // All of this person's, and not by the offers' numbers: a few hundred of those are too long for one address.
  const { data: all_, error } = await supabaseAdmin.from('AgentAttempt').select('provider_ref, reservation_state, watch:watch_id(permission)').eq('user_id', userId).eq('provider_kind', 'pantopus_native').eq('spend_category', 'shopping').order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(`Receipts read failed: ${error.message}`);
  const data = all_.filter((one) => ours.has(one.provider_ref));
  if (!data.length) return new Map();
  const all = await monthOf(userId, data[0].watch.permission.zone);
  return new Map(data.map((one) => [one.provider_ref, { label: 'See permission and receipt', method: 'GET', path: `/api/ai/hold-receipts/${one.provider_ref}`, month: one.reservation_state === 'reserved' ? monthView(all, one.watch.permission) : null }]));
}
const HEADINGS = Object.freeze({ price: 'Price and delivery', confirmed: 'What the seller had confirmed', back: 'Back to your search' });
/** "See permission and receipt": what they allowed in the words they saw, what it had to be, and what happened. Only the buyer's own. */
async function receipt(user, offerId) {
  // A task can have more than one attempt on the same bid. Its receipt follows the latest one.
  const { data, error } = await supabaseAdmin.from('AgentAttempt')
    .select('id, user_id, spend_category, provider_ref, payment_id, dispatch_state, occurrence_start_at, occurrence_end_at, terms_snapshot, events, reserved_cents, reservation_state, processor_payment_state, provider_hold_expires_at, watch:watch_id(user_id, permission)')
    .eq('user_id', user.id).eq('provider_kind', 'pantopus_native').eq('provider_ref', offerId)
    .in('spend_category', ['shopping', 'home_service']).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`Receipt read failed: ${error.message}`);
  const missing = () => new DealError(404, 'RECEIPT_NOT_FOUND', 'This isn’t here any more.');
  if (!data?.watch?.permission || data.watch.user_id !== user.id || !data.terms_snapshot) throw missing();
  const { permission } = data.watch;
  if (data.spend_category === 'home_service') {
    const snapshot = data.terms_snapshot;
    if (!snapshot.gig_id || snapshot.bid_id !== data.provider_ref || !snapshot.helper_id || !snapshot.task || !snapshot.offer || !snapshot.card) throw missing();
    return require('./taskBooking').receipt(user, data, permission);
  }
  const { terms, title, must, facts: item, card } = data.terms_snapshot;
  const now = words.at(Date.now(), permission.zone);
  const when = (value) => words.near(words.at(value, permission.zone), now);
  const held = data.events.find((one) => one.did === 'held');
  return {
    offer_id: offerId, for: 'item', headings: HEADINGS, title, price: words.dollars(data.reserved_cents), parts: terms.delivery_cents ? `${words.dollars(terms.item_cents)} + ${words.dollars(terms.delivery_cents)}` : null, free_until: held?.free_until || null, card_until: data.processor_payment_state === 'authorized' ? data.provider_hold_expires_at : null,
    // As on the way to it (receiptsFor): none when nothing of it is held or was charged.
    month: data.reservation_state === 'reserved' ? monthView(await monthOf(user.id, permission.zone), permission) : null,
    allowed: { text: permission.text, text_version: permission.text_version, given: when(permission.given_at), verified: BODY_VERIFIED[permission.proof.by], card: `${BRANDS[String(card.brand).toLowerCase()] || 'Card'} ending in ${card.last4}` },
    why: data.terms_snapshot.why || null,
    confirmed: must.map((one) => ({ key: one.key, label: `As the seller confirmed: ${words.lower(facts.mustText(item.kind, one))}` })),
    // (What the seller was paid is on our record, and theirs.)
    happened: data.events.filter((one) => !['paid_out', 'month'].includes(one.did)).map((one) => ({ at: one.at, when: when(one.at), text: (DID[one.did] || (() => one.did))(one) })),
  };
}

/** "Stop looking", and deleting a search: the permission ends first, as theirs, and whatever it sent goes with it. Answers whether something did: the search itself may still run then. */
async function endFor(row, { nothing = 'Nothing was stopped. Try again in a moment.', own = true } = {}) {
  if (row.config.role !== 'buyer') return false;
  const { data, error } = await supabaseAdmin.rpc('end_item_permission', { p_user_id: row.user_id, p_rule_id: row.id, p_own: own });
  if (error) { logger.warn('deals.permission_not_ended', { ruleId: row.id, error: error.message }); throw new DealError(409, 'TRY_AGAIN', nothing); }
  require('./hold').tellSellers().catch((err) => logger.warn('deals.sellers_not_told', { error: err.message }));
  return data > 0;
}

// What a poster's permission for a task has in the same way (taskPermission.js).
const shared = { BODY_VERIFIED, monthOf, monthLine, monthView, restsUntil, keyOf, provedBy, hoursPath, othersNote };
module.exports = { shared, endFor, receipt, receiptsFor, giveSchema, sheet, preview, give, takeBack, forPage, hoursSchema, hoursSheet, previewHours, changeHours, latest, stands, thingOf, TEXTS, MOST };
