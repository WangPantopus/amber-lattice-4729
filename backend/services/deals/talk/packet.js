'use strict';

/**
 * What crosses the line between two people who discuss a task (docs/product/deal-agent/05-negotiation-contract.md, section 3): a total,
 * a time, who does and brings what, and listed extras. Every field is checked against the task and its category's list; anything else is
 * refused. No words, no limit, no address. Whoever sends it, a person or an instruction, it goes through here. Pure.
 */

const { createHash } = require('node:crypto');
const Joi = require('joi');
const scope = require('../scope');
const words = require('../words');
const places = require('../places');
const { DealError } = require('../switches');

const SCHEMA = 1;
const TURNS = 4;
const MOST_CENTS = 99999999;
const OFFERED = ['included', 'excluded', 'poster'];
// An instant says its own offset: "10:00" alone is another hour for each reader.
const instant = Joi.string().max(40).pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/).allow(null);

const termsSchema = Joi.object({
  scope_version: Joi.number().strict().integer().min(1).required(),
  total_cents: Joi.number().strict().integer().min(100).max(MOST_CENTS).required(),
  starts_at: instant, ends_at: instant,
  duration_minutes: Joi.number().strict().integer().min(5).max(1440).allow(null),
  answers: Joi.array().max(6).items(Joi.object({ key: Joi.string().max(40).required(), answer: Joi.string().valid(...OFFERED).required() })).default([]),
  extras: Joi.array().max(4).items(Joi.object({
    key: Joi.string().max(40).required(), quantity: Joi.number().strict().integer().min(1).max(100).default(1), amount_cents: Joi.number().strict().integer().min(1).max(MOST_CENTS).required(),
  })).default([]),
});

/** A sender's fields, or the refusal an app shows. Unknown fields are refused, never dropped. */
function read(schema, given) {
  const { value, error } = schema.validate(given, { abortEarly: true, allowUnknown: false, convert: false });
  if (!error) return value;
  const { type, path } = error.details[0];
  if (type === 'object.unknown') throw new DealError(400, 'TERMS_UNKNOWN', 'This offer has something in it that can’t be sent. Update Pantopus and try again.', { field: String(path[path.length - 1]) });
  if (path[0] === 'total_cents') throw new DealError(400, 'MONEY_INVALID', 'Name a total in whole cents, $1 or more.', { field: 'total_cents' });
  if (['starts_at', 'ends_at'].includes(path[0])) throw new DealError(400, 'TIME_INVALID', 'Choose when it starts and when it ends.', { field: path[0] });
  throw new DealError(400, 'TERMS_INVALID', 'Something in this offer isn’t right. Check it again.', { field: path[0] ?? null });
}

const order = (gig) => scope.asked(gig).map((item) => item.key);

/** Checked and complete: the packet as it is stored. `given` has passed `termsSchema`. */
function build(gig, given) {
  if (given.scope_version !== (gig.scope_version ?? 1)) throw new DealError(409, 'SCOPE_CHANGED', 'The task changed. Check what it includes now.', { scope_version: gig.scope_version ?? 1 });
  const time = scope.cleanTime(gig, given.starts_at, given.ends_at);
  const length = time.starts_at ? Math.round((Date.parse(time.ends_at) - Date.parse(time.starts_at)) / 60000) : given.duration_minutes ?? null;
  if (time.starts_at && given.duration_minutes != null && given.duration_minutes !== length) throw new DealError(422, 'TIME_MISMATCH', 'The start, the end and the length don’t fit together.');
  const asked = new Map(scope.asked(gig).map((item) => [item.key, item]));
  const answers = new Map();
  for (const { key, answer } of given.answers) {
    if (!asked.has(key) || answers.has(key)) throw new DealError(400, 'REQUIREMENT_UNKNOWN', 'The task doesn’t ask for that. Open it again.', { field: key });
    if (answer === 'poster' && asked.get(key).kind !== 'supply') throw new DealError(422, 'NOT_THEIRS_TO_BRING', 'Only something to bring can be the poster’s.', { field: key });
    answers.set(key, answer);
  }
  const unsaid = order(gig).filter((key) => !answers.has(key));
  if (unsaid.length) throw new DealError(422, 'SAY_ALL', 'Say for each thing whether it’s included.', { missing: unsaid });
  // The same checks as a bid's: only listed extras, and less than the total they are part of.
  const { scope: { extras } } = scope.cleanAnswers(gig, { version: gig.scope_version, answers: [], extras: given.extras }, given.total_cents);
  return {
    schema: SCHEMA, currency: 'USD', total_cents: given.total_cents, duration_minutes: length,
    window: time.starts_at ? { start: time.starts_at, end: time.ends_at, zone: places.gigZone(gig) } : null,
    answers: order(gig).map((key) => ({ key, answer: answers.get(key) })),
    extras: extras.map((item) => ({ key: item.key, quantity: item.quantity, payer: 'poster', amount_cents: item.amount_cents })),
    reason_codes: [],
  };
}

/** A bid that was sent by hand, as the first offer. What it never said is "unsure". */
function fromBid(gig, bid) {
  const time = bid.starts_at ? { start: new Date(bid.starts_at).toISOString(), end: new Date(bid.ends_at).toISOString(), zone: places.gigZone(gig) } : null;
  return {
    schema: SCHEMA, currency: 'USD', total_cents: Math.round(Number(bid.bid_amount) * 100),
    duration_minutes: time ? Math.round((Date.parse(time.end) - Date.parse(time.start)) / 60000) : null, window: time,
    answers: order(gig).map((key) => ({ key, answer: scope.answerOf(bid, key) })),
    extras: (bid.scope?.extras || []).map((item) => ({ key: item.key, quantity: item.quantity, payer: 'poster', amount_cents: item.amount_cents })),
    reason_codes: [],
  };
}

/** The terms as a bid holds them, for the helper's own tap and for the words that describe a bid. */
function asBid(terms) {
  return {
    bid_amount: terms.total_cents / 100, starts_at: terms.window?.start || null, ends_at: terms.window?.end || null,
    scope: {
      answers: terms.answers.map(({ key, answer }) => (answer === 'poster' ? { key, answer: 'excluded', by: 'poster' } : { key, answer })),
      extras: terms.extras.map(({ key, quantity, amount_cents: cents }) => ({ key, quantity, amount_cents: cents })),
    },
  };
}

const ms = (value) => (value ? Date.parse(value) : null);
const sameTime = (a, b) => ms(a.window?.start) === ms(b.window?.start) && ms(a.window?.end) === ms(b.window?.end);
const answerIn = (terms, key) => terms.answers.find((item) => item.key === key)?.answer || 'unsure';
const extrasKey = (terms) => JSON.stringify(terms.extras.map((item) => [item.key, item.quantity, item.amount_cents]).sort());

/** The same terms for the same version of the task have the same digest, whoever sent them and why. */
function digest(terms, factsVersion) {
  return createHash('sha256').update(JSON.stringify([SCHEMA, factsVersion, terms.total_cents, ms(terms.window?.start), ms(terms.window?.end), terms.duration_minutes,
    terms.answers.map((item) => [item.key, item.answer]).sort(), terms.extras.map((item) => [item.key, item.quantity, item.amount_cents]).sort()])).digest('hex');
}

/** What is different, as codes. Worked out here from the two offers, so a reason is always true and never says more. */
function reasonsBetween(before, after) {
  if (!before) return [];
  const moved = (from, to) => after.answers.some(({ key, answer }) => from.includes(answerIn(before, key)) && to.includes(answer));
  return [
    after.total_cents < before.total_cents && 'PRICE_LOWER', after.total_cents > before.total_cents && 'PRICE_HIGHER',
    moved(['excluded', 'unsure'], ['included']) && 'WORK_ADDED', moved(['included', 'unsure'], ['excluded']) && 'WORK_LEFT_OUT',
    moved(['included', 'excluded', 'unsure'], ['poster']) && 'POSTER_BRINGS',
    !sameTime(before, after) && 'TIME_CHANGED', sameTime(before, after) && before.duration_minutes !== after.duration_minutes && 'LENGTH_CHANGED',
    extrasKey(before) !== extrasKey(after) && 'EXTRAS_CHANGED',
  ].filter(Boolean);
}

/** The offer with the open points filled in. An answer may only fill what was asked and was still open. */
function answered(gig, offer, asked, given) {
  const keys = new Set(asked.filter((item) => item.key).map((item) => item.key));
  const kinds = new Set(asked.map((item) => item.kind));
  const said = new Map();
  for (const { key, answer } of given.answers || []) {
    if (!keys.has(key) || said.has(key)) throw new DealError(400, 'NOT_ASKED', 'That wasn’t asked. Answer what was, or send a new offer later.', { field: key });
    said.set(key, answer);
  }
  if (keys.size !== said.size) throw new DealError(422, 'SAY_ALL', 'Answer each one. You can say you’re unsure.', { missing: [...keys].filter((key) => !said.has(key)) });
  const time = given.starts_at || given.ends_at ? scope.cleanTime(gig, given.starts_at, given.ends_at) : null;
  if (time && !kinds.has('time')) throw new DealError(400, 'NOT_ASKED', 'That wasn’t asked. Answer what was, or send a new offer later.', { field: 'starts_at' });
  if (given.duration_minutes != null && !kinds.has('duration') && !kinds.has('time')) throw new DealError(400, 'NOT_ASKED', 'That wasn’t asked. Answer what was, or send a new offer later.', { field: 'duration_minutes' });
  const window = time ? { start: time.starts_at, end: time.ends_at, zone: places.gigZone(gig) } : offer.window;
  return {
    ...offer, window, duration_minutes: window ? Math.round((Date.parse(window.end) - Date.parse(window.start)) / 60000) : given.duration_minutes ?? offer.duration_minutes,
    answers: order(gig).map((key) => ({ key, answer: said.get(key) || answerIn(offer, key) })), reason_codes: [],
  };
}
const answerSchema = Joi.object({
  answers: Joi.array().max(6).items(Joi.object({ key: Joi.string().max(40).required(), answer: Joi.string().valid(...OFFERED, 'unsure').required() })).default([]),
  starts_at: instant, ends_at: instant, duration_minutes: Joi.number().strict().integer().min(5).max(1440).allow(null),
});

/** What an offer leaves open: [{ kind: 'scope' | 'supplies', key }, { kind: 'time' }, { kind: 'duration' }]. Only these can be asked. */
function openPoints(gig, offer) {
  const rows = new Map(scope.asked(gig).map((item) => [item.key, item]));
  return [
    ...order(gig).filter((key) => answerIn(offer, key) === 'unsure').map((key) => ({ kind: rows.get(key).kind === 'supply' ? 'supplies' : 'scope', key })),
    ...(offer.window ? [] : [{ kind: 'time' }]),
    ...(offer.window || offer.duration_minutes ? [] : [{ kind: 'duration' }]),
  ];
}

/**
 * Whether a sender's later offer is worth a turn: a better price for the other person than the sender's own last one, or something the
 * other person can use that it didn't have: more work, less to bring, another time or fewer extras. Another time or other extras at a worse price is a
 * step back, not a concession (design, page 31).
 */
function isBetterFor(recipient, before, after) {
  if (recipient === 'poster' ? after.total_cents < before.total_cents : after.total_cents > before.total_cents) return true;
  const gave = after.answers.some(({ key, answer }) => {
    const was = answerIn(before, key);
    return recipient === 'poster' ? answer === 'included' && was !== 'included' : was === 'included' && answer !== 'included';
  });
  return gave || (after.total_cents === before.total_cents && (!sameTime(before, after) || extrasKey(before) !== extrasKey(after)));
}

// ─── In words ──────────────────────────────────────────────────────────────

/**
 * The difference between two offers in plain words, for one reader: ["$10 more", "Adds haul-away and disposal"].
 * `reader`: 'poster' or 'helper'. `poster`: the poster's first name, for the helper.
 */
function differences(gig, before, after, { reader, poster = 'The poster', now }) {
  if (!before) return [];
  const rows = scope.asked(gig);
  const changed = (test) => rows.filter((item) => test(answerIn(before, item.key), answerIn(after, item.key), item));
  const nouns = (items) => words.listed(items.map((item) => (item.kind === 'supply' ? item.bring : item.noun)));
  const more = after.total_cents - before.total_cents;
  const adds = changed((was, is, item) => was !== 'included' && is === 'included' && item.kind !== 'supply');
  const brings = changed((was, is, item) => was !== 'included' && is === 'included' && item.kind === 'supply');
  const leaves = changed((was, is) => was !== 'excluded' && is === 'excluded');
  const yours = changed((was, is) => was !== 'poster' && is === 'poster');
  const out = [];
  if (more) out.push(`${words.dollars(Math.abs(more))} ${more > 0 ? 'more' : 'less'}`);
  if (adds.length) out.push(`Adds ${nouns(adds)}`);
  if (brings.length) out.push(`${reader === 'helper' ? 'You bring' : 'The helper brings'} ${nouns(brings)}`);
  if (yours.length) out.push(`${reader === 'poster' ? 'You have' : `${poster} has`} ${nouns(yours)}`);
  if (leaves.length) out.push(`Leaves out ${words.listed(scope.withoutImplied(leaves).map((item) => (item.kind === 'supply' ? scope.bare(item.bring) : item.noun)))}`);
  if (!sameTime(before, after)) {
    // On the same day only the hours moved, and the day stands with the offer.
    const hours = ({ window }) => words.range(words.at(window.start, window.zone), words.at(window.end, window.zone));
    const sameDay = after.window && before.window && words.at(after.window.start, after.window.zone).hasSame(words.at(before.window.start, after.window.zone), 'day');
    const said = (terms) => (sameDay ? hours(terms) : timeWords(terms, now));
    out.push(after.window ? (before.window ? `${said(after)} instead of ${said(before)}` : said(after)) : 'No set time');
  } else if (before.duration_minutes !== after.duration_minutes && after.duration_minutes) out.push(words.capital(words.minutesText(after.duration_minutes)));
  if (extrasKey(before) !== extrasKey(after)) {
    const listed = extraRows(gig, after);
    out.push(listed.length ? `Extras: ${words.listed(listed.map((item) => `${words.lower(item.label)} for ${item.value}`))}` : 'No extras');
  }
  return out;
}

const timeWords = ({ window }, now) => {
  const [from, to] = [words.at(window.start, window.zone), words.at(window.end, window.zone)];
  return `${words.shortDay(from, now.setZone(window.zone))} · ${words.range(from, to)}`;
};

function extraRows(gig, terms) {
  const known = new Map(scope.extrasFor(gig.category).map((item) => [item.key, item]));
  return terms.extras.filter((item) => known.has(item.key)).map((item) => ({
    label: `${known.get(item.key).label}${item.quantity > 1 ? ` × ${item.quantity}` : ''}`, value: words.dollars(item.amount_cents),
  }));
}

/** "Does this include haul-away and disposal? When could you start?", asked of the helper; or of the poster, when an offer has no time. */
function questionLine(gig, ask, offer) {
  const rows = new Map(scope.asked(gig).map((item) => [item.key, item]));
  const said = (kind) => ask.filter((item) => item.kind === kind && rows.has(item.key)).map((item) => rows.get(item.key));
  const [work, supplies] = [said('scope'), said('supplies')];
  return [
    work.length ? `Does ${words.dollars(offer.total_cents)} include ${words.listed(work.map((item) => item.noun))}?` : null,
    supplies.length ? `Can you bring ${words.listed(supplies.map((item) => item.bring))}?` : null,
    ask.some((item) => item.kind === 'time') ? 'What time would it be?' : ask.some((item) => item.kind === 'duration') ? 'How long would it take?' : null,
  ].filter(Boolean).join(' ');
}

module.exports = {
  TURNS, termsSchema, answerSchema, read, build, fromBid, asBid, digest, reasonsBetween, answered, openPoints, isBetterFor, differences, timeWords, extraRows, questionLine, answerIn, sameTime,
};
