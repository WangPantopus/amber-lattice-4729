'use strict';

/**
 * Packages on a day that is on sale (docs/product/crew-day/README.md, D05, D26, D34). The questions, the bounds and what fits a home are ./scopes.js;
 * here they become a crew's prices, a home's price, and what a finished visit has to show.
 *
 *  - A day has either packages or the crew's own options, never both. They stand in `price_options`, which offers and saved forms carry too: `standard` and
 *    `extended` with `work_minutes`, and `other`, always there, for the private price. `other` also holds what belongs to all: the minutes to the
 *    next stop (`between`), what the crew can do (`can`) and that its insurance covers this work (`covered`).
 *  - The server fills in label, `takes` and `minutes` (the work and the way). No price, no minutes and no tax come from Pantopus.
 *  - A home's answers and the package they led to stand with its price, in the first line of `line_items` (`scope`). They go nowhere else: no invoice and
 *    no email names them.
 *  - Answers alone choose the package. An app that sends an option without them gets the private price, never a guess.
 *  - A price that was agreed never moves by itself. What the crew finds at the door only becomes a proposal the home decides on.
 */

const { createHash } = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const scopes = require('./scopes');
const store = require('./store');

const { CrewDayError } = rules;
const invalid = (message, field, more = {}) => new CrewDayError(422, 'VALIDATION', message, { field, ...more });
const OTHER = 'other';
const SURE = 'Check that your insurance covers this work, and confirm it here.';
const WORK_MINUTES = { min: 10, max: 600 };
const BETWEEN = { min: 0, max: 120 };

// `part`: the switch that opens this kind of work. `isNew`: its tax has to be looked up (./workTax.js). `covered`: the crew says that its insurance covers it.
const BEFORE_AFTER = (what) => [{ key: 'before', label: `${what} before` }, { key: 'after', label: `${what} after` }];
const KINDS = {
  gutter_cleaning: {
    part: 'packages', labels: { standard: 'One story, up to 2,000 sq ft', extended: 'Up to two stories, up to 2,800 sq ft' },
    outside: 'Gutter guards, three stories, a larger home, or a ladder can\'t get all the way around.', can: {}, proof: [{ key: 'after', label: 'The clean gutters' }],
  },
  pressure_washing: {
    part: 'package_driveways', isNew: true, covered: 'Our insurance covers pressure washing.', labels: { standard: 'Concrete driveway, up to 600 sq ft', extended: 'Concrete driveway, up to 1,200 sq ft' },
    outside: 'Another surface, a larger driveway, no place for a van next to it, or cracks.', can: { brings_water: 'We bring our own water' }, proof: BEFORE_AFTER('The driveway'),
  },
  window_washing: {
    part: 'package_windows', isNew: true, covered: 'Our insurance covers window washing.', labels: { standard: 'Up to 15 panes, one or two stories', extended: 'Up to 30 panes, one or two stories' },
    outside: 'More panes, three stories, a side that is hard to reach, or cracked glass.', can: { takes_screens: 'We take outside screens off' }, proof: BEFORE_AFTER('The windows'),
  },
  leaf_cleanup: {
    part: 'package_yards', isNew: true, covered: 'Our insurance covers yard cleanup.', labels: { standard: 'Up to 5 bags of leaves', extended: 'Up to 12 bags of leaves' },
    outside: 'More bags, a tight way in, or more than leaves.', can: { hauls_away: 'We take the bags away' }, proof: [...BEFORE_AFTER('The yard'), { key: 'haul', label: 'The bags, loaded to go', only: (answers) => answers.haul === true }],
  },
};
const kindOf = (service) => (Object.hasOwn(KINDS, service) ? KINDS[service] : null);
const on = (service) => Boolean(kindOf(service)) && require('./switches').on(kindOf(service).part);
const refusedOff = () => new CrewDayError(409, 'PACKAGES_OFF', 'Packages aren\'t open for this kind of work yet. Name your own prices instead.');

// ── What the crew sets up ──────────────────────────────────────

const has = (options) => (options || []).some((option) => option?.package);
/** What a crew said of its packages: { tiers: { standard: minutes }, between, can }, as ./scopes.js takes it. Null on a day with its own options. */
function crewOf(options) {
  const shared = (options || []).find((option) => option.package === OTHER);
  if (!shared) return null;
  return { tiers: Object.fromEntries(options.filter((o) => scopes.TIERS.includes(o.package)).map((o) => [o.package, o.work_minutes])), between: shared.between, can: shared.can || {} };
}
const labelOf = (service, name) => (name === OTHER ? 'Anything else' : kindOf(service)?.labels[name] || null);

/** GET /business/:id/packages/:service: what the form shows. { on: false } alone where it isn't open. */
async function setup(businessUserId, userId, service) {
  await require('./days').editorOf(businessUserId, userId);
  if (!on(service)) return { on: false };
  const kind = kindOf(service);
  return {
    on: true, packages: scopes.TIERS.map((name) => ({ package: name, label: kind.labels[name] })), other: { label: labelOf(service, OTHER), text: `${kind.outside} You set that price in private.` },
    can: Object.entries(kind.can).map(([key, ask]) => ({ key, ask })), covered_ask: kind.covered || null, proof: kind.proof.map(({ key, label }) => ({ key, label })),
    tax_text: kind.isNew ? 'We confirm the sales tax for this work at each address before a home can reserve.' : null,
  };
}

function whole(value, { min, max }, field, message) {
  if (!Number.isInteger(value) || value < min || value > max) throw invalid(message, field);
  return value;
}

/**
 * The packages in a form, as they are kept, or null: then these are the crew's own options. `existing`: as they stood. An app that doesn't know packages sends
 * them back by id: it may change their prices, and nothing else is lost.
 */
function parse(list, existing, service, { priceOf, newId, kept }) {
  const stood = (existing || []).filter((option) => option.package);
  const rows = list.map((raw) => { const before = stood.find((o) => (raw?.package ? o.package === raw.package : o.id === raw?.id)); return { raw, before, name: raw?.package || before?.package || null }; });
  if (!rows.some((row) => row.name)) return null;
  const kind = kindOf(service);
  if (!kind || (!stood.length && !on(service))) throw refusedOff();
  if (rows.some((row) => !row.name)) throw invalid('A day has either packages or your own prices, not both.', 'price_options');
  const names = rows.map((row) => row.name);
  if (names.some((name) => ![...scopes.TIERS, OTHER].includes(name)) || new Set(names).size < names.length) throw invalid('Each package can be in the list once.', 'price_options');
  if (!names.some((name) => name !== OTHER)) throw invalid('Offer at least one of the two packages.', 'price_options');
  const last = rows.findIndex((row) => row.name === OTHER);
  if (last < 0) throw invalid('Keep "Anything else" in the list: homes outside your packages ask for a private price.', 'price_options');
  const said = (row, key) => (row.raw?.[key] !== undefined ? row.raw[key] : row.before?.[key]);
  const at = (i, key) => `price_options.${i}.${key}`;
  const between = whole(said(rows[last], 'between'), BETWEEN, at(last, 'between'), `Say how many minutes it takes to the next stop, from ${BETWEEN.min} to ${BETWEEN.max}.`);
  const sent = said(rows[last], 'can') || {};
  const can = Object.fromEntries(Object.keys(kind.can).map((key) => [key, sent[key] === true]));
  if (kind.covered && said(rows[last], 'covered') !== true) throw invalid(SURE, at(last, 'covered'));
  const idOf = (row) => row.before?.id || newId();
  const offered = rows.flatMap((row, i) => (row.name === OTHER ? [] : [{
    id: idOf(row), label: labelOf(service, row.name), price_cents: priceOf(said(row, 'price_cents'), at(i, 'price_cents'), labelOf(service, row.name)), needs_look: false, package: row.name,
    work_minutes: whole(said(row, 'work_minutes'), WORK_MINUTES, at(i, 'work_minutes'), `Say how many minutes the work takes, from ${WORK_MINUTES.min} to ${WORK_MINUTES.max}.`),
    takes: scopes.takesFor(service, row.name, { can }), ...(row.raw?.usual_item_id ? { usual_item_id: String(row.raw.usual_item_id) } : {}), ...kept(row.raw, row.before, at(i, 'same_work')),
  }])).map((option) => ({ ...option, minutes: option.work_minutes + between })).sort((a, b) => scopes.TIERS.indexOf(a.package) - scopes.TIERS.indexOf(b.package));
  // Until the crew says what a home outside both takes, it counts as the longest.
  return [...offered, { id: idOf(rows[last]), label: labelOf(service, OTHER), price_cents: null, needs_look: true, package: OTHER, between, can, ...(kind.covered ? { covered: true } : {}), minutes: Math.max(...offered.map((option) => option.minutes)) }];
}
/** What ./days.js goes by for the minutes of each kind of home: with packages they are worked out already. */
const rawMinutes = (options, raw) => (has(options) ? options : raw);

// Without the pilot's limits (./pilot.js) only these open on the crew's own word, for its tax and for its insurance. Whatever is added to rules.SERVICES later stays closed by itself.
const OWN_WORD = ['gutter_cleaning'];
/** The kinds whose packages ask the crew about its insurance. */
const askedKinds = () => rules.SERVICE_KEYS.filter((service) => !OWN_WORD.includes(service) && kindOf(service)?.covered);
/** Whether the tax of this work has to be looked up. `free`: a day without the pilot's limits. Otherwise a kind that is new, as soon as its switch is on. */
const looksUpTax = (day, free) => require('./taxAdded').has(day.price_options) || (free ? !OWN_WORD.includes(day.service) : Boolean(kindOf(day.service)?.isNew) && on(day.service));
/** The kinds no day without the pilot's limits opens for, with a tax lookup or without: nothing here asks the crew whether its insurance covers them. "Something else" names no work at all. */
const closedKinds = () => rules.SERVICE_KEYS.filter((service) => !OWN_WORD.includes(service) && (service === 'other' || !kindOf(service)?.covered));
/** Why no day of this kind can open now, in words, or null. Only without the pilot's limits. */
function whyClosed(service) {
  if (!require('./pilot').setting.ended() || OWN_WORD.includes(service)) return null;
  const { label } = rules.SERVICES[service];
  if (service === 'other') return 'A Crew Day has to name its kind of work, so this day can\'t open. You can keep it as a draft.';
  if (closedKinds().includes(service)) return `${label} can't open yet: we have no way yet to confirm that your insurance covers it. You can keep this day as a draft.`;
  if (typeof require('./workTax').source.ask !== 'function') return `${label} can't open yet: we can't confirm its sales tax yet. You can keep this day as a draft.`;
  return on(service) ? null : `${label} can't open yet. You can keep this day as a draft.`;
}
/** A kind of work in the crew's form. The label says it too: that is what every app shows. */
function choice(service) {
  const [why, { label }] = [whyClosed(service), rules.SERVICES[service]];
  // `label` is also what homes read of a day, in the form's preview: that it is a draft only is for whoever fills in the form.
  return why ? { label, form_label: `${label} (draft only for now)`, closed_text: why } : { label };
}
/** Whether the crew confirmed that its insurance covers this very work, where that is asked. */
const confirmed = (day) => OWN_WORD.includes(day.service) || Boolean(day.price_options?.some((option) => option.package === OTHER && option.covered === true));

/**
 * Before homes or a street see it. Packages need their switch. Work whose tax isn't the crew's own word needs an answer on it, also with the crew's own options (looksUpTax).
 * Without the pilot's limits, any work but gutter cleaning opens only with the packages: that is where the crew confirms that its insurance covers it.
 */
async function mayBeSeen(day) {
  if (has(day.price_options) && !on(day.service)) throw refusedOff();
  const free = require('./pilot').setting.ended();
  const { label } = rules.SERVICES[day.service];
  if (free && closedKinds().includes(day.service)) {
    throw new CrewDayError(409, 'KIND_CLOSED', whyClosed(day.service));
  }
  if (looksUpTax(day, free)) await require('./workTax').mustKnowDay(day);
  if (free && !confirmed(day)) {
    // Packages from before the question: it is asked where it stands in the form.
    if (has(day.price_options)) throw invalid(SURE, `price_options.${day.price_options.findIndex((option) => option.package === OTHER)}.covered`);
    throw new CrewDayError(409, 'PACKAGES_NEEDED', `${label} opens only with the two packages for now. There you confirm that your insurance covers it. You can keep this day as a draft.`);
  }
}

// ── What a home answers ────────────────────────────────────────

/** The questions that matter with this crew: one that brings water asks nobody for a tap. Whether bags have to go is always asked: it is part of the work. */
const asked = (service, crew) => scopes.questions(service).filter(({ key }) => !scopes.settledBy(service, key, crew));

/** The answers that were sent, over those from before. Only questions this crew asks. */
function answersFrom(service, crew, sent, before = {}) {
  if (sent !== undefined && (sent === null || typeof sent !== 'object' || Array.isArray(sent))) throw invalid('Answer the questions about your home.', 'answers');
  const out = {};
  for (const { key, ask } of asked(service, crew)) {
    const value = sent?.[key] !== undefined ? sent[key] : before[key];
    if (value === undefined) continue;
    if (!scopes.isAnswer(service, key, value)) throw invalid(`Answer "${ask}", or say that you're not sure.`, `answers.${key}`);
    out[key] = value;
  }
  return out;
}

/** What these answers come to on this day: ./scopes.js, with the option to charge by. */
function fitOf(day, answers) {
  const crew = crewOf(day.price_options);
  const settled = Object.fromEntries(scopes.questions(day.service).filter(({ key }) => scopes.settledBy(day.service, key, crew)).map(({ key }) => [key, scopes.settledBy(day.service, key, crew)[0]]));
  const { outcome, missing, reasons } = scopes.assess(day.service, { ...answers, ...settled }, crew);
  const name = scopes.TIERS.includes(outcome) ? outcome : outcome === 'estimate' ? OTHER : null;
  const option = name && day.price_options.find((one) => one.package === name);
  const text = { ask: null, no: `This crew can't do it at your home. ${reasons.join(' ')}`, estimate: `The crew sets this price itself, within ${day.reply_hours} hours. No card needed to ask.` };
  return { outcome, package: name, option_id: option?.id || null, missing, reasons, text: outcome in text ? text[outcome] : option.label };
}

/**
 * What a home chose, with the option its answers lead to: the body as ./bookings.js reads it, and `scope` to keep with the price. A day with the crew's own
 * options, or a question alone, stays as it was sent. `before`: what was answered already for this very home (saidFor). `half`: a price is only looked at, so
 * open questions are no fault.
 */
function chosen(day, body, { before = null, half = false } = {}) {
  const { scope: _never, ...sent } = body;
  if (!crewOf(day.price_options) || (sent.answers === undefined && !sent.option_id)) return sent;
  if (sent.answers === undefined) {
    // An app from before packages changes the note, say, and names the option it reads: what its home answered still holds.
    const same = before && before.option_id === sent.option_id && Object.keys(before.answers).length;
    if (same && fitOf(day, answersFrom(day.service, crewOf(day.price_options), undefined, before.answers)).outcome !== 'ask') return chosen(day, { ...sent, answers: {} }, { before });
    const other = day.price_options.find((one) => one.package === OTHER);
    return { ...sent, option_id: other.id, scope: { package: OTHER, answers: {}, reasons: ['The questions about the home weren\'t answered.'] } };
  }
  const answers = answersFrom(day.service, crewOf(day.price_options), sent.answers, before?.answers);
  const fit = fitOf(day, answers);
  if (half) return { ...sent, option_id: fit.option_id, fit };
  if (fit.outcome === 'ask') throw new CrewDayError(422, 'ANSWERS_MISSING', 'Answer the questions about your home. "Not sure" is fine.', { field: `answers.${fit.missing[0]}`, missing: fit.missing });
  if (fit.outcome === 'no') throw new CrewDayError(409, 'CANT_DO', fit.text, { reasons: fit.reasons });
  return { ...sent, option_id: fit.option_id, scope: { package: fit.package, answers, reasons: fit.reasons } };
}

const scopeOf = (booking) => (booking.line_items || []).find((item) => item.scope)?.scope || null;
/** What a home on this day answered already, for `chosen`, or null. `place`: the home that is named now, where one is: answers never go along to another one. */
function saidFor(booking, place = null) {
  const same = !place || locationRevision(place) === locationRevision(booking);
  return same && scopeOf(booking) ? { ...scopeOf(booking), option_id: booking.option_id } : null;
}
/** The lines of a price with what the home answered kept beside the first. */
const withScope = (items, scope) => (scope && items?.length ? items.map((item, i) => (i ? item : { ...item, scope })) : items);
const keep = (booking, items) => withScope(items, scopeOf(booking));

/** GET /public/:code: the questions, and what this person answered before for a home of theirs. Null with the crew's own options. */
async function forInvitation(day, userId) {
  const crew = crewOf(day.price_options);
  if (!crew) return null;
  // Only a help: without it the questions start empty, and the invitation still opens.
  const said = userId ? await saidBefore(day.service, crew, userId).catch((err) => { logger.warn('crewDay.packages_said_unread', { crewDayId: day.id, error: err.message }); return []; }) : [];
  return { questions: asked(day.service, crew), said, text: 'A few questions about your home, and you see your price. "Not sure" is always fine.' };
}
async function saidBefore(service, crew, userId) {
  const [joined, own] = await Promise.all([
    supabaseAdmin.from('CrewDayInterest').select('home_id, fit, created_at, request:request_id!inner(service)').eq('user_id', userId).eq('request.service', service).order('created_at', { ascending: false }).limit(20),
    supabaseAdmin.from('CrewDay').select('request_home_id, pilot, created_at').eq('kind', 'request').eq('created_by', userId).eq('service', service).order('created_at', { ascending: false }).limit(20)]);
  if (joined.error || own.error) throw store.unavailable('packages_said', joined.error || own.error);
  const rows = [...joined.data.map((row) => ({ home_id: row.home_id, fit: row.fit, at: row.created_at })), ...own.data.map((row) => ({ home_id: row.request_home_id, fit: row.pilot?.fit, at: row.created_at }))]
    .filter((row) => row.home_id && row.fit).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const homes = new Map();
  for (const row of rows) {
    // "Not sure" from there may only mean that an older app never asked: it is asked again here.
    const answers = Object.fromEntries(asked(service, crew).filter(({ key }) => row.fit[key] !== undefined && row.fit[key] !== scopes.UNSURE && scopes.isAnswer(service, key, row.fit[key])).map(({ key }) => [key, row.fit[key]]));
    if (!homes.has(String(row.home_id)) && Object.keys(answers).length) homes.set(String(row.home_id), answers);
  }
  return [...homes].map(([homeId, answers]) => ({ home_id: homeId, answers }));
}

// These digests identify a price, never authorize a caller. Household access is checked first.
// Include the unit and point even when the saved home or normalized street key did not change.
const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const locationRevision = b => digest([b.home_id, b.address_key, b.address_line, b.address_city, b.address_state, b.address_zip, b.latitude, b.longitude]);
const applies = (booking, day) => Boolean(scopeOf(booking) || has(day.price_options) || booking.line_items?.[0]?.tax_basis || require('./taxAdded').itemOf(booking));
const changed = () => new CrewDayError(409, 'QUOTE_CHANGED', 'This price or visit changed. Check your address and price, then agree again.');

// What of the crew's list a home's agreement goes by. A price that was given stands by itself: of the list only the home's own option counts then, and not what it costs others now.
function listFor(b, day) {
  // One that ran out is refused as that (./bookings.js, reserve).
  if (b.status !== 'price_offered' && !rules.priceStands(b)) return [day.tax_rate_bp, day.price_options];
  const { price_cents: _price, pretax_cents: _pretax, ...own } = day.price_options?.find(o => o.id === b.option_id) || {};
  // The day's rate beside prices before tax is an estimate. This home's own stands in its terms.
  return [require('./taxAdded').itemOf(b) ? null : day.tax_rate_bp, own];
}

// The agreement survives our own writes (tax decision, claim and consent). The revision
// on the private screen also covers both row versions at the time the price was read.
function agreement(b, day) {
  return digest([day.id, day.business_user_id, day.service, day.timezone, ...listFor(b, day),
    b.id, b.crew_day_id, b.household_user_id, b.contact_email, b.link_version, locationRevision(b),
    b.service_date, b.window_start, b.window_end, b.option_id, b.add_on_ids, b.quote_no, b.quote_scope, b.quote_expires_at,
    b.price_cents, b.tax_cents, b.line_items?.map(({ tax_basis: _tax, again: _again, taken_off: _off, ...item }) => item)]);
}
const revision = (b, day) => digest([agreement(b, day), b.updated_at, day.updated_at]);
const quoteFields = (b, day) => (applies(b, day) ? { package_revision: revision(b, day) } : {});

function checkRevision(b, day, body) {
  if (!applies(b, day)) {
    if (body.package_revision != null) throw changed();
    return;
  }
  const accepted = b.status === 'booked' ? b.line_items?.[0]?.tax_basis : null;
  if (b.status === 'booked' && accepted?.agreement !== agreement(b, day)) throw changed();
  if (body.package_revision !== (accepted?.package_revision || revision(b, day)) ||
      Number(body.quote_no) !== b.quote_no || Number(body.total_cents) !== b.price_cents) throw changed();
}

function checkOption(b, day) {
  const line = b.line_items?.[0];
  const option = day.price_options?.find(o => o.id === b.option_id);
  if (!line?.scope || !option || option.package !== line.scope.package || !crewOf(day.price_options)) throw changed();
  if (line.kind === 'quote') return; // The shared lookup refuses private prices.
  const fit = fitOf(day, line.scope.answers);
  if (fit.package !== option.package || fit.option_id !== option.id || line.id !== option.id || (!b.add_on_ids?.length && b.price_cents !== line.price_cents) ||
      (!rules.priceStands(b) && line.price_cents !== option.price_cents)) throw changed();
}

/** What a home says yes to has to be on its crew's list still, as what it was (./days.js, usedIn): asked before its card, and again once its claim stands. */
function mustBeListed(b, day) {
  const option = day.price_options?.find(o => o.id === b.option_id);
  const line = b.line_items?.find(item => item.kind === 'option');
  if (option && !(option.needs_look && line) && (!line?.scope || line.scope.package === option.package) && (b.add_on_ids || []).every(id => day.add_ons?.some(one => one.id === id))) return;
  throw new CrewDayError(409, 'QUOTE_CHANGED', 'The crew just changed this on its list. Nothing was charged. Pick something else, or write to the crew.');
}

// A claim changes updated_at. Check the actual terms and the recorded decision again
// after it, then condition the final write on the version we just read.
async function current(b, day, { claimed = false } = {}) {
  const [now, today] = await Promise.all([require('./bookings').loadBooking(b.id), store.getDay(day.id)]);
  if (!now || !today || today.updated_at !== day.updated_at || now.status !== b.status ||
      (!claimed && now.updated_at !== b.updated_at) || agreement(now, today) !== agreement(b, day) ||
      digest(now.line_items?.[0]?.tax_basis || null) !== digest(b.line_items?.[0]?.tax_basis || null)) throw changed();
  return now;
}

/** Recheck the exact private offer and destination before the card is used. */
async function mustStillStand(b, day, body) {
  const free = day.pilot?.no_limits === true;
  // What keeps such a day from opening keeps its homes from paying too.
  if (free && (closedKinds().includes(day.service) || !confirmed(day))) throw new CrewDayError(409, 'PAID_ROUTES_PAUSED', require('./pilot').NOT_THIS_CREW);
  mustBeListed(b, day);
  if (!applies(b, day) && !looksUpTax(day, free)) return b;
  checkRevision(b, day, body);
  if (scopeOf(b) || has(day.price_options)) checkOption(b, day);
  const priced = require('./taxAdded').itemOf(b) ? await require('./taxAdded').mustStillBe(day, b) : await require('./workTax').mustKnowHome(day, b);
  await current(b, day);
  const taxBasis = { ...require('./workTax').basisOf(priced), agreement: agreement(b, day) };
  // That its total had changed is over with this yes.
  const lineItems = b.line_items.map(({ again: _again, ...item }, i) => (i ? item : { ...item, tax_basis: taxBasis }));
  const written = await require('./bookings').transition(b, ['price_offered'], { line_items: lineItems },
    q => q.eq('quote_no', b.quote_no).eq('updated_at', b.updated_at)).catch(err => {
    if (err.code === 'CHANGED') throw changed();
    throw err;
  });
  return current(written, day);
}

// ── What both sides read ───────────────────────────────────────

/** The package of a visit and what its home answered. Null where there is none. */
function view(booking, day) {
  const scope = scopeOf(booking);
  if (!scope) return null;
  const answers = scopes.questions(day.service).filter(({ key }) => scope.answers[key] !== undefined)
    .map(({ key, ask, options }) => ({ key, ask, value: scope.answers[key], label: scope.answers[key] === scopes.UNSURE ? 'Not sure' : options.find((one) => one.value === scope.answers[key])?.label || null }));
  return { package: scope.package, label: labelOf(day.service, scope.package), answers, reasons: scope.reasons || [] };
}

/** The same for whoever works there, with `questions`: what they can answer anew at the door (found, below). Empty once that is over. */
function forCrew(booking, day) {
  const its = view(booking, day);
  const crew = crewOf(day.price_options);
  return its && { ...its, questions: crew && rules.ON_ROUTE.includes(booking.status) ? asked(day.service, crew) : [] };
}

/** POST /homes/:id/scope { answers }: what the crew finds at the door, set against what was agreed. Writes nothing. */
async function found(bookingId, userId, body = {}) {
  const { booking, day } = await require('./bookings').crewBooking(bookingId, userId);
  const scope = scopeOf(booking);
  if (!scope || !crewOf(day.price_options)) throw new CrewDayError(409, 'NO_PACKAGE', 'This visit has no package. Propose extra work instead.');
  if (!rules.ON_ROUTE.includes(booking.status)) throw new CrewDayError(409, 'NOT_ON_ROUTE', 'This can be checked until the home\'s work is reported done.');
  const seesMoney = (await require('./days').crewAccess(day.business_user_id, userId, 'profile.edit')).hasAccess;
  const answers = answersFrom(day.service, crewOf(day.price_options), body.answers, scope.answers);
  const fit = fitOf(day, answers);
  const [option, agreed] = [day.price_options.find((one) => one.id === fit.option_id), booking.line_items.find((item) => item.scope)];
  const said = { outcome: fit.outcome, package: fit.package, label: labelOf(day.service, fit.package), same: fit.package === scope.package, more_cents: null, more_minutes: null, missing: fit.missing, reasons: fit.reasons };
  if (fit.outcome === 'ask') return { ...said, text: 'Answer every question first.' };
  if (fit.outcome === 'no') return { ...said, text: 'This work can\'t be done here as it is. Stop, and say why.' };
  if (agreed.kind === 'quote') return { ...said, text: 'You set this price yourself. If there is more to do than it says, propose extra work.' };
  if (said.same) return { ...said, text: 'It is the package that was agreed. Nothing changes.' };
  if (fit.package === OTHER) return { ...said, text: 'No package covers this. Propose extra work with your own price for what is more. The home decides.' };
  const more = option.price_cents - agreed.price_cents;
  const minutes = option.minutes - (day.price_options.find((one) => one.id === booking.option_id)?.minutes || option.minutes);
  if (more <= 0) return { ...said, text: 'It is the smaller package. The agreed price stays as it is. To charge less, write to Pantopus support once the work is reported.' };
  return { ...said, more_cents: seesMoney ? more : null, more_minutes: Math.max(0, minutes),
    text: seesMoney ? `It is the larger package, ${rules.formatReceipt(more)} more. Propose that as extra work before you do more than was agreed. The home decides.` : 'It is the larger package. Ask someone who sets prices to propose it before you do more than was agreed.' };
}

// ── What a finished visit has to show ──────────────────────────

const proofNeeded = (booking, day) => (scopeOf(booking) && kindOf(day.service)?.proof || []).filter((one) => !one.only || one.only(scopeOf(booking).answers)).map(({ key, label }) => ({ key, label }));

/**
 * Which photo shows what, from the crew's report: { proof, proof_rest, proof_note } to keep with it, or nothing on another day. `paths`: the photos of the report,
 * `proof_rest` those that show none of it. Where one thing has to be shown, a report that doesn't say so shows it with every photo: apps from before packages send none.
 * One that is missing needs a word on why, which the home reads: a photo from before the work can't be taken afterwards.
 */
function proofFrom(booking, day, body, paths) {
  const needed = proofNeeded(booking, day);
  if (!needed.length) return {};
  if (body.proof === undefined && needed.length === 1 && paths.length) return { proof: { [needed[0].key]: paths } };
  const used = new Set();
  const proof = Object.fromEntries(needed.map(({ key }) => {
    const own = (Array.isArray(body.proof?.[key]) ? [...new Set(body.proof[key].map(String))] : []).filter((path) => paths.includes(path) && !used.has(path));
    own.forEach((path) => used.add(path));
    return [key, own];
  }));
  const missing = needed.filter(({ key }) => !proof[key].length);
  const note = missing.length ? String(rules.withoutContact(String(body.proof_note || '').trim()) || '').slice(0, 300) : '';
  if (missing.length && !note) {
    throw new CrewDayError(422, 'PROOF_MISSING', `A photo is missing: ${missing.map((one) => one.label.charAt(0).toLowerCase() + one.label.slice(1)).join(', ')}. Add it, or say why there is none. If this app can't do that, report the work on pantopus.com.`, { field: 'proof', missing: missing.map((one) => one.key) });
  }
  const rest = paths.filter((path) => !used.has(path));
  return { proof, ...(rest.length ? { proof_rest: rest } : {}), ...(note ? { proof_note: note } : {}) };
}
/**
 * { proof, proof_note } for a page. `events`: the visit's. `signed`: the links to the photos of the report. One may have been taken out since: the photo
 * that came in its place shows the same, and what no photo shows any more isn't named.
 */
function proofView(booking, day, events, signed) {
  const said = events.filter((e) => e.kind === 'work_reported' && e.data?.proof).pop()?.data;
  if (!said) return { proof: [], proof_note: null };
  const [needed, of, now] = [proofNeeded(booking, day), (key) => said.proof[key] || [], booking.photo_paths || []];
  const first = new Set([...Object.values(said.proof).flat(), ...(said.proof_rest || [])]);
  const later = now.filter((path) => !first.has(path));
  const lost = needed.filter(({ key }) => of(key).some((path) => !now.includes(path)));
  const shows = ({ key }) => [...of(key).filter((path) => now.includes(path)), ...(lost.length === 1 && lost[0].key === key ? later : [])];
  return { proof: needed.map((one) => ({ ...one, paths: shows(one) })).filter((one) => one.paths.length || !of(one.key).length)
    .map(({ paths, ...one }) => ({ ...one, photos: signed.filter((photo) => paths.includes(photo.path)) })), proof_note: said.proof_note || null };
}

module.exports = { KINDS, closedKinds, askedKinds, choice, on, has, crewOf, labelOf, setup, parse, rawMinutes, mayBeSeen, fitOf, chosen, scopeOf, saidFor, withScope, keep, forInvitation, applies, agreement, revision, quoteFields, checkRevision, mustBeListed, current, mustStillStand, view, forCrew, found, proofNeeded, proofFrom, proofView };
