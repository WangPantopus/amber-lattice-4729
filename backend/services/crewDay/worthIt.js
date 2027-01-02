'use strict';

/**
 * Is the discount worth it (docs/product/crew-day/README.md): for whoever sees money at the crew, what an hour of its work leaves
 * by itself and on this trip, before and after the discount.
 *
 *  - The sums are the ones that exist: what a crew keeps of a price (./money.js and Stripe's own way to price a sale), what its own
 *    finished days took, failed and gave back (./grow.js), and what it said they cost (./results.js). Nothing Pantopus reckons for itself.
 *  - What nobody said or measured is named in `missing`, never counted as zero in silence. No number is a must.
 *  - Homes nobody could work at, money given back and days that rain ended belong to the work: they count the same both ways. The time
 *    they cost doesn't: a home nobody could work at costs a single visit the whole drive, a trip only the way to the next one.
 *  - It changes nothing. When a trip pays less than single visits since the crew confirmed its price, the crew is asked to look again,
 *    and homes read no saving from the next of the fixed times on (./publicly.js): a saving that vanished at once would tell that a home left.
 *  - `trip`, what the crew says of driving and set-up, is read by nobody else.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const grow = require('./grow');
const publicly = require('./publicly');

const { CrewDayError } = rules;
const MOST_TRIP_MINUTES = 240;
const LEAST_DAYS = 3;
const m = rules.formatReceipt;
const signed = (cents) => (cents < 0 ? `-${m(-cents)}` : m(cents));
const homesText = (n) => `${n} ${n === 1 ? 'home' : 'homes'}`;
const minutesText = (n) => `${Math.round(n)} ${Math.round(n) === 1 ? 'minute' : 'minutes'}`;
const percent = (part) => `${Math.max(1, Math.round(part * 100))}%`;

// ── What the crew may say ──────────────────────────────────────

/** From the form: driving there and back, and set-up, for one visit by itself. Left out, it stays; null takes it back. A zero that was typed is a zero. */
function tripOf(raw, before, field) {
  if (raw?.trip === undefined) return before?.trip ? { trip: before.trip } : {};
  if (raw.trip === null) return {};
  const minutes = (key) => {
    const value = raw.trip[key];
    if (value === undefined || value === null) return null;
    if (!Number.isInteger(value) || value < 0 || value > MOST_TRIP_MINUTES) throw new CrewDayError(422, 'VALIDATION', `Enter whole minutes, from 0 to ${MOST_TRIP_MINUTES}, or leave it empty.`, { field: `${field}.${key}` });
    return value;
  };
  const trip = { drive_minutes: minutes('drive_minutes'), setup_minutes: minutes('setup_minutes') };
  return trip.drive_minutes === null && trip.setup_minutes === null ? {} : { trip };
}

// ── What its own days show ─────────────────────────────────────

/** Days of this work that rain ended, over the same time as the finished ones: moved for rain, and nobody was worked for or is still to be. */
async function rainedOut(businessId, service, since) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('id, moved:CrewDayEvent!inner(id), visits:CrewDayBooking(status, done_at)').eq('moved.kind', 'day_moved').eq('kind', 'offer').eq('business_user_id', businessId).eq('service', service).gte('service_date', since).limit(100);
  if (error) throw store.unavailable('worth_rain', error);
  return (data || []).filter((day) => day.visits.length && !day.visits.some((b) => b.done_at || rules.LIVE.includes(b.status))).length;
}

/** From three finished days of this work on: ./grow.js's word, and what they cost and rain ended. Null before. */
async function historyOf(businessId, service) {
  const knows = await grow.learned(businessId, service);
  if (!knows) return null;
  const [costs, rained] = await Promise.all([require('./results').costsOf(knows.day_ids), rainedOut(businessId, service, knows.since)]);
  // An average only of three days or more that say it, as with everything here.
  const mean = (key, of) => { const some = knows.day_ids.filter((id) => costs.get(String(id))?.[key] != null); return some.length < LEAST_DAYS ? null : some.reduce((sum, id) => sum + costs.get(String(id))[key], 0) / some.reduce((sum, id) => sum + of(id), 0); };
  return { ...knows, rain: rained / (knows.days + rained), rained, work_cents: mean('work_cents', (id) => knows.homes_of[id]), trip_cents: mean('trip_cents', () => 1) };
}

// ── The sums ───────────────────────────────────────────────────

/** What the crew keeps of one home's total before its own costs: less tax, Pantopus's fee and the card's. By itself it is a booking paid through Pantopus. */
async function keptOf(day, total, tax, byItself) {
  if (!byItself) return (await require('./money').shareOf(day, total, tax, 'pantopus')).net_cents - tax;
  const priced = await require('../../stripe/stripeService').priceSale({ businessUserId: day.business_user_id, soldType: 'booking', amountCents: total - tax, taxCents: tax, basis: 'pantopus' });
  return priced.amountToPayeeCents - tax;
}

/** Pure: { cents, minutes, hour } for one home of `homes` on a trip, or by itself. `minutes` null when it can't be known. */
function forOne({ kept, homes, byItself, known }) {
  const { failed, back, rain, at, between, trip, work_cents: work, trip_cents: road } = known;
  const on = byItself ? 1 : homes;
  const cents = kept * (1 - failed) * (1 - back) * (1 - rain) - (work || 0) * (1 - failed) - (road || 0) / on;
  // Who drove there in vain spent the way and no work.
  const once = trip === null ? null : trip / on;
  const minutes = at === null || once === null ? null : at * (1 - failed) + once + (byItself || on < 2 ? 0 : (between * (on - 1)) / on);
  return { cents: Math.round(cents), minutes, hour: minutes ? (cents * 60) / minutes : null };
}

/** What is known for one price of a day, and how it reads. */
function knownFor(day, option, history) {
  const measured = history && history.minutes_at !== null && history.minutes_between !== null;
  const said = option.trip || {};
  const whole = said.drive_minutes != null && said.setup_minutes != null;
  const saidMinutes = option.minutes || day.minutes_per_home || null;
  const at = measured ? history.minutes_at : saidMinutes;
  const share = history || { failed: 0, back: 0, rain: 0 };
  return {
    failed: share.failed || 0, back: share.back || 0, rain: share.rain || 0, at, between: measured ? history.minutes_between : 0, trip: whole ? said.drive_minutes + said.setup_minutes : null,
    work_cents: history?.work_cents ?? null, trip_cents: history?.trip_cents ?? null,
    counted: [
      history ? `From your last ${history.days} finished Crew Days of this work.` : null,
      measured ? `${minutesText(history.minutes_at)} at a home, ${Math.round(history.minutes_between)} to the next.` : null,
      share.failed ? `Nobody could work at ${percent(share.failed)} of homes.` : null, share.back ? `${percent(share.back)} was taken off or went back.` : null,
      history?.rained ? `Rain ended ${history.rained} of ${history.days + history.rained} days.` : null,
      share.failed || share.back || share.rain ? 'We assume that single visits go the same way: we only see your Crew Days.' : null,
      whole ? `${minutesText(said.drive_minutes)} of driving and ${said.setup_minutes} of set-up for one trip, as you said.` : null,
      history?.work_cents != null || history?.trip_cents != null ? 'Your own costs, as you said them for finished days.' : null,
      'Both ways for a customer new to you, and the visit by itself as booked and paid through Pantopus.',
    ].filter(Boolean),
    missing: [
      at === null ? 'How long a home takes. You can set it for this day.' : measured ? null : `The way between homes. We take it as part of the ${saidMinutes} minutes you set for ${option.minutes ? 'such a home' : 'a home'}.`,
      whole ? null : 'How long you drive and set up for one trip.',
      history ? null : `How often a home can't be worked at, money goes back or rain ends a day. We know that after ${LEAST_DAYS} finished Crew Days of this work.`,
      history && history.failed === null ? 'How often a home can\'t be worked at.' : null,
      history && history.back === null ? 'Money you give back: none of those days is paid yet.' : null,
      history?.work_cents == null ? 'What the work costs you.' : null, history?.trip_cents == null ? 'What a trip costs you.' : null,
    ].filter(Boolean),
  };
}

const VERDICTS = {
  better: ['Pays you more for an hour', 'With the discount, an hour on this trip leaves you at least what single visits do.'],
  worse: ['Pays you less for an hour', 'With the discount, an hour on this trip leaves you less than single visits do.'],
  loss: ['Doesn\'t cover your costs', 'With the discount, this trip leaves you nothing after what it costs you.'],
  unknown: ['We can\'t tell yet', 'What we don\'t know stands below. You can still offer this price.'],
};

/** Both ways of one price: { known, single, trip(kept, homes?, known?), kept: { before, after }, pays }. `pays`: with how many homes the trip pays at least what single visits do, or null when that can't be known. */
async function bothWays(day, option, total, history) {
  const known = knownFor(day, option, history);
  const taxOf = (cents, has = true) => (has ? rules.taxInside(cents, day.tax_rate_bp) : 0);
  const onTrip = (price) => keptOf(day, price, taxOf(price), false);
  const [alone, before, after] = await Promise.all([keptOf(day, total.cents, taxOf(total.cents, total.with_tax), true), onTrip(total.cents), onTrip(option.price_cents)]);
  const singly = (other = known) => forOne({ kept: alone, byItself: true, known: other });
  const trip = (kept, homes, other = known) => forOne({ kept, homes, byItself: false, known: other });
  // What leaves nothing never pays, however little the other way leaves.
  const good = (one, than) => one.cents > 0 && one.hour >= than.hour;
  const tells = trip(after, 1).hour !== null && singly().hour !== null;
  const pays = tells ? Array.from({ length: day.capacity || 1 }, (_, n) => n + 1).filter((n) => good(trip(after, n), singly())) : null;
  return { known, singly, trip, good, onTrip, before, after, pays };
}

/** One price of a day against its catalog price: { ways, verdict, least_homes, change, … }. `total`: what a home pays by itself, { cents, with_tax }. */
async function forPrice(day, option, total, history, homes) {
  const { known, singly, trip, good, onTrip, before, after, pays } = await bothWays(day, option, total, history);
  const now = trip(after, homes);
  const single = singly();
  const key = pays ? (good(now, single) ? 'better' : 'worse') : 'unknown';
  const words = VERDICTS[key === 'worse' && now.cents <= 0 ? 'loss' : key];
  const change = [];
  if (key === 'worse') {
    const more = pays.find((n) => n > homes);
    if (more) change.push(`${homesText(more)} instead of ${homes}`);
    // Never fewer minutes than its own finished days show.
    if (history?.least_minutes_at != null) {
      for (let at = Math.round(known.at) - 1; at >= Math.ceil(history.least_minutes_at); at -= 1) {
        const quicker = { ...known, at };
        if (good(trip(after, homes, quicker), singly(quicker))) { change.push(`${at} minutes at a home instead of ${Math.round(known.at)}`); break; }
      }
    }
    // The lowest whole dollar that does, below the catalog price.
    let [low, high] = [Math.floor(option.price_cents / 100) + 1, Math.ceil(total.cents / 100) - 1];
    const does = async (dollars) => good(trip(await onTrip(dollars * 100), homes), single);
    if (low <= high && await does(high)) {
      while (low < high) { const middle = Math.floor((low + high) / 2); if (await does(middle)) high = middle; else low = middle + 1; } // eslint-disable-line no-await-in-loop -- a handful of halves
      change.push(`A price of ${m(high * 100)}${day.tax_rate_bp > 0 ? ' with tax' : ''}`);
    }
  }
  const way = (name, one, text) => ({ key: name, home_cents: one.cents, minutes: one.minutes === null ? null : Math.round(one.minutes), hour_cents: one.hour === null ? null : Math.round(one.hour), text: `${text}: ${signed(one.cents)} for a home${one.hour === null ? '' : `, ${signed(Math.round(one.hour))} for an hour`}` });
  return { option_id: option.id || null, label: option.label, ways: [way('by_itself', single, 'By itself'), way('route_before', trip(before, homes), 'On this trip at your catalog price'), way('route_after', now, 'On this trip at your Crew Day price')],
    verdict: { key, title: words[0], text: words[1] }, least_homes: pays?.[0] ?? null, change, counted: known.counted, missing: known.missing };
}

/** How many homes a day is worked out for: who reserved, and while it isn't sure yet never fewer than it needs to go. */
const homesFor = (day, reserved = 0) => Math.max(reserved, day.commitment === 'conditional' && !day.confirmed_at ? day.min_homes || 2 : 1);

/** Every price of a day or a form that has a catalog price: { prices, homes, homes_text, counted, missing, text }. `totals`: option → { cents, with_tax } or null. `canEdit`: whether the reader may edit the days; without it, nothing rests on how the visits went (grow.withoutVisits). */
async function of(day, totalOf, reserved = 0, canEdit = false) {
  const options = (day.price_options || []).map((option) => ({ option, total: totalOf(option) })).filter((one) => one.total);
  const homes = homesFor(day, reserved);
  const all = options.length ? await historyOf(day.business_user_id, day.service) : null;
  const history = canEdit ? all : grow.withoutVisits(all);
  const prices = await Promise.all(options.map(({ option, total }) => forPrice(day, option, total, history, homes)));
  const both = (key) => [...new Set(prices.flatMap((one) => one[key]))];
  // Who may not edit the day can't say it there either.
  const said = (lines) => (canEdit ? lines : lines.map((line) => line.replace(/ You (can set it for this day|say it further down)\.$/, '')));
  return { prices: prices.map(({ counted: _c, missing: _m, ...one }) => one), homes, homes_text: `Worked out for ${homesText(homes)}.`, counted: both('counted'), missing: said([...(day.tax_unsaid ? ['How much sales tax is in your prices. You say it further down.'] : []), ...(options.some((one) => one.total.unsaid) ? ['Whether sales tax is in your catalog price. We take it as in it.'] : []),
      // Only here, for the crew alone: homes read no comparison before the tax is looked up for them.
      ...(options.some((one) => one.total.assumed) ? ['The exact sales tax of a visit by itself. We take this day\'s rate, and homes can\'t compare yet.'] : []), ...both('missing')]),
    text: prices.length ? 'Only people who see money here can read this. Estimates after tax and fees.' : 'Pick a catalog price for the same work to compare it.' };
}

// ── When the crew has to look again ────────────────────────────

/**
 * What stands with a confirmation, `same`: `worth.pays` as in `bothWays`, renewed at every edit; `homes` and `knew`, how many homes it
 * was confirmed for and what the crew read then. Who confirmed a price that pays less knew it, and isn't asked again for that.
 * Null when it couldn't be read: then nothing that stands is touched.
 */
async function standingOf(day, option, total, history) {
  try {
    return { pays: (await bothWays(day, option, total, await history())).pays };
  } catch (err) {
    logger.warn('crewDay.worth_unread', { businessUserId: day.business_user_id, error: err.message });
    return null;
  }
}
const verdictAt = (worth, homes) => (!worth?.pays ? 'unknown' : worth.pays.includes(homes) ? 'better' : 'worse');
/** The history of this work, read once however many prices ask. */
function historyOnce(day) {
  let read = null;
  return () => { read = read || historyOf(day.business_user_id, day.service); return read; };
}

const isoBefore = (iso, at) => Boolean(iso) && Date.parse(iso) <= at;
/** Whether homes left since the crew confirmed, and with the ones that stay the trip doesn't pay. A trip that isn't sure yet doesn't go with fewer. `at`: ms. */
function tooFew(day, same, rows, at) {
  if (!day.confirmed_at || same.knew === 'worse' || !same.worth?.pays) return false;
  const left = rows.some((b) => b.status === 'cancelled' && !rules.doneFree(b) && (b.quote_accepted_at || b.consent_at) && b.cancelled_at && Date.parse(b.cancelled_at) > Date.parse(same.at) && isoBefore(b.cancelled_at, at));
  return left && verdictAt(same.worth, Math.max(1, publicly.reservedAt(rows, at, day))) === 'worse';
}
/** The crew is asked at once. */
const looks = (day, same, rows, now = Date.now()) => Boolean(same.look_from) || tooFew(day, same, rows, now);
/** Homes read no saving from the next fixed time on, and none again before one of them. */
function paused(day, same, rows, now = Date.now()) {
  const at = publicly.lastTime(day.timezone, now);
  return Boolean(same.back_from && !isoBefore(same.back_from, at)) || isoBefore(same.look_from, at) || tooFew(day, same, rows, at);
}
/** `same` after an edit: with the new numbers, and asked again when the crew's own minutes, places or prices turned it round for the homes it was confirmed for. Homes that come and go are `tooFew`'s. */
function afterEdit(day, same, worth, rows, now) {
  if (!worth) return same;
  const { look_from: asked, ...rest } = same;
  const turned = same.knew !== 'worse' && verdictAt(worth, Math.min(same.homes || 1, day.capacity || 1)) === 'worse';
  if (turned) return { ...same, worth, look_from: asked || now };
  return { ...rest, worth, ...(asked && paused(day, same, rows) ? { back_from: now } : {}) };
}
/** Whether it may be promoted outside: for the homes everybody knows it needs, never for how many joined, which would show in it. */
const promoted = (day, same) => verdictAt(same.worth, day.commitment === 'conditional' && day.confirmed_by !== 'crew' ? day.min_homes || 2 : 1) === 'better';

// ── The page ───────────────────────────────────────────────────

const whole = (value, least, most) => (Number.isInteger(value) && value >= least && value <= most ? value : null);
/** The form as it stands, half filled in or not: what can't be used is left out and named, never refused. */
function draftOf(businessId, body) {
  const minutes = whole(body.minutes_per_home, 10, 600);
  return { business_user_id: businessId, service: rules.SERVICES[body.service] ? body.service : 'other', tax_rate_bp: whole(body.tax_rate_bp, 0, 1500) || 0, tax_unsaid: !whole(body.tax_rate_bp, 1, 1500) && body.not_taxed !== true, minutes_per_home: minutes, capacity: whole(body.capacity, 1, rules.CAPACITY.max) || rules.CAPACITY.max,
    commitment: body.commitment === 'conditional' ? 'conditional' : 'guaranteed', min_homes: whole(body.min_homes, 2, rules.CAPACITY.max),
    price_options: (Array.isArray(body.price_options) ? body.price_options : []).slice(0, 6).map((raw, i) => ({ id: raw?.id ? String(raw.id) : null, label: String(raw?.label || require('./packages').labelOf(body.service, raw?.package) || '').slice(0, 60) || `Price ${i + 1}`, needs_look: Boolean(raw?.needs_look) || raw?.package === 'other', price_cents: whole(raw?.price_cents, 100, 1000000), ...(whole(raw?.minutes, 10, 600) ? { minutes: raw.minutes } : {}),
      usual_item_id: raw?.usual_item_id ? String(raw.usual_item_id) : null, ...(raw?.same_work ? { same_work: { tax: raw.same_work.tax } } : {}), ...(raw?.usual?.tax && raw.same_work === undefined ? { same: { tax: raw.usual.tax } } : {}), ...tripOf(raw, null, `price_options.${i}.trip`) })) };
}
const reservedOn = async (day) => ((await store.bookingsByDay([day.id])).get(String(day.id)) || []).filter((b) => rules.sure(b) && !require('./moved').away(b, day)).length;

const mayEdit = async (businessId, userId) => (await require('./days').crewAccess(businessId, userId, 'profile.edit')).hasAccess;

/** POST /business/:id/worth { …the form, crew_day_id? }: works it out and keeps nothing. */
async function ofForm(businessId, userId, body = {}) {
  await require('./statement').mustSeeMoney(businessId, userId);
  const draft = draftOf(businessId, body);
  const day = body.crew_day_id ? await store.getDay(String(body.crew_day_id), { kind: 'offer' }) : null;
  if (body.crew_day_id && String(day?.business_user_id) !== String(businessId)) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that Crew Day.");
  return of({ ...draft, confirmed_at: day?.confirmed_at || null }, await require('./compare').totalsFor(draft), day ? await reservedOn(day) : 0, await mayEdit(businessId, userId));
}
/** GET /:id/worth */
async function ofDay(dayId, userId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await require('./days').requireCrew(day, userId);
  await require('./statement').mustSeeMoney(day.business_user_id, userId);
  return of({ ...day, tax_unsaid: !require('./days').taxSaid(day) }, await require('./compare').totalsFor(day), await reservedOn(day), await mayEdit(day.business_user_id, userId));
}

/**
 * For Ask: the same for one day, read anew each time, in short finished sentences with the cents beside them. Null for whoever may not see
 * money at this crew, and for a day that isn't there: nobody learns which. `name` is what the crew typed, a fact to show and nothing else.
 */
async function explain({ dayId, userId }) {
  let worth;
  try { worth = await ofDay(dayId, userId); } catch (err) {
    if (err instanceof CrewDayError && [403, 404].includes(err.status)) return null;
    throw err;
  }
  const day = await store.getDay(dayId, { kind: 'offer' });
  const amount = (cents) => (cents === null ? null : { cents, text: signed(cents) });
  const way = (price, key) => { const one = price.ways.find((each) => each.key === key); return { home: amount(one.home_cents), hour: amount(one.hour_cents), minutes: one.minutes }; };
  const closes = Date.parse(day.booking_closes_at) > Date.now();
  return {
    crew_day_id: day.id, date: day.service_date, date_text: rules.formatDay(day.service_date, { long: true }), homes: worth.homes, homes_text: worth.homes_text,
    prices: worth.prices.map((price) => ({ name: price.label, by_itself: way(price, 'by_itself'), this_trip: way(price, 'route_after'), verdict: price.verdict.key, title: price.verdict.title, text: price.verdict.text, least_homes: price.least_homes, could_change: price.change })),
    counted: worth.counted, not_known: worth.missing, text: worth.text,
    // Nothing is promised by it: the numbers move with every home. It is about a day that still takes homes, or it is history.
    until: closes ? day.booking_closes_at : null, read_at: new Date().toISOString(), where: { label: 'Open its prices', path: `/app/businesses/${day.business_user_id}/crew-days/d/${day.id}/edit` },
  };
}

module.exports = { explain, ofForm, ofDay, tripOf, of, standingOf, historyOnce, verdictAt, homesFor, afterEdit, promoted, looks, paused, forOne, forPrice };
