'use strict';

/**
 * Turning a deal on, changing it, stopping it, and its own page (docs/product/deal-agent/02-pilot-contract.md, sections 8 to 10).
 *
 * A preview checks the terms, fills in the defaults and stores what it showed as a card. It gives no permission. Confirming names only the
 * card, so what is saved is exactly what was read; the card is good for half an hour and for one revision. A new deal takes the card's own
 * id, so a tap that is sent twice can't make two.
 */

const crypto = require('crypto');
const Joi = require('joi');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUuid, clip } = require('../ai/assistantKit');
const pauses = require('../ai/pauses');
const { hasPermission } = require('../../utils/businessPermissions');
const { DealError, dealsOn, itemDealsOn, privateOn, autoHireOn, OFF } = require('./switches');
const store = require('./store');
const terms = require('./terms');
const levels = require('./levels');
const words = require('./words');
const places = require('./places');
const compare = require('./compare');
const work = require('./work');
const gigEligibility = require('../gigEligibility');
const scope = require('./scope');
const { canonicalGigCategory } = require('../magicTaskService');
const { DAYPARTS, sizeOf } = require('../../config/dealLearning');
const talks = () => require('./talk/talks');
// Buying and selling items (docs/product/deal-agent/07-items-contract.md): the same preview, confirmation and stop, with terms of their own.
const goals = require('./items/goals');
const board = () => require('./items/board');
// What a person let Pantopus remember (docs/product/deal-agent/10-learning-contract.md): it fills in a form or breaks a tie, and is null without its switch.
const learn = () => ({ use: require('./learn/use'), ...require('./learn') });
const repeats = () => require('./learn/repeats');
// A search shared with the people one lives with (11-household-search-contract.md).
const household = () => require('./household');
// Whether a card in the chat was changed before its yes: only that, for the scorecard.
const cardEdits = require('./cardEdits');
const ITEM_ROLES = ['buyer', 'seller'];
const isItem = (role) => ITEM_ROLES.includes(role);
const SCHEMAS = { poster: terms.posterSchema, helper: terms.helperSchema, buyer: goals.buyerSchema, seller: goals.sellerSchema };
// Fields that only exist with that switch. `undefined` is "not said", which is where a preference may stand in; null is "none".
const LEARNED = Joi.array().max(8).items(Joi.object({ id: Joi.string().max(120).required(), memory_id: Joi.string().uuid().required(), field: Joi.string().max(40).required() }));
const LEARNS = { poster: { prefer_time: Joi.string().valid(...Object.keys(DAYPARTS)).allow(null), learned: LEARNED }, helper: { learned: LEARNED, plan: require('./learn/weekend').schema.allow(null) }, buyer: { prefer: Joi.string().valid('delivery', 'pickup').allow(null), learned: LEARNED }, seller: { learned: LEARNED } };
const schemaFor = (role, live) => (live ? SCHEMAS[role].keys(LEARNS[role]) : SCHEMAS[role]);
/** Whether this person has the switches for this side. */
const roleOn = (user, role) => (isItem(role) ? itemDealsOn(user) : dealsOn(user));
/** The one thing a poster's or a seller's deal is about; a search has none. */
const subjectOf = (config) => config.gig_id || config.listing_id || config.private_id || null;
const typeOf = (config) => (config.gig_id ? 'gig' : config.private_id ? 'private' : 'listing');

const CARD = 'deal_save';
const CARD_MS = 30 * 60 * 1000;
const FIRST_RUN_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RUNS_SHOWN = 5;

const notFound = () => new DealError(404, 'DEAL_NOT_FOUND', 'This isn’t here any more.');
const changed = () => new DealError(409, 'DEAL_CHANGED', 'This changed on another device. Look at it again.');

/** The task a poster's deal is about, only for someone who may manage it. */
async function gigFor(userId, gigId) {
  const gig = await compare.readGig(gigId);
  const allowed = gig.user_id === userId || await hasPermission(gig.user_id, userId, 'gigs.manage').catch(() => false);
  if (!allowed) throw new DealError(404, 'GIG_NOT_FOUND', 'Gig not found');
  return gig;
}

/** What follows "Handle everything" on a page of its own: whether I may also book (21-hiring-hold-contract.md). Null without its switch. */
const thenOf = async (user) => (await autoHireOn(user) ? require('./spend/taskPermission').LEVEL_THEN : null);

/** Terms read again for the person: what the sheet shows, with every default filled in. */
async function understood(user, { role, subject, given, draft = null, raw = null, live = null, row = null, repeating = false }, now) {
  if (isItem(role)) return goals.understood(user, { role, subject, given, raw }, now, { negotiation: await require('./items/talk/talks').talkOn(user), live, row });
  const negotiation = await talks().talkOn(user);
  if (draft) return { ...terms.forPoster(draft, given, now, { negotiation, live, reserving: await require('./autoReserve').on(user), then: repeating ? null : await thenOf(user) }), gig: draft };
  if (role === 'poster') {
    const gig = await gigFor(user.id, subject?.id);
    return { ...terms.forPoster(gig, given, now, { negotiation, live, reserving: await require('./autoReserve').on(user), then: gig.user_id === user.id ? await thenOf(user) : null }), gig };
  }
  const accept = require('./accept');
  const [home, adult, automatic, unpaid] = await Promise.all([places.homeOf(user.id), gigEligibility.adultRefusal(user.id, 'take tasks'), accept.autoOn(user), given.auto ? gigEligibility.payeeRefusal(user.id) : null]);
  const lacking = automatic ? await require('./verified').refusal(user.id, 'helper') : null;
  return { ...terms.forHelper(home, given, now, { adult, negotiation, automatic, unpaid, lacking, live, raw }), home };
}

// The database keeps an object's fields in its own order, so a window is compared by what it says.
const searchKey = (one) => JSON.stringify([[...one.categories].sort(), one.radius_miles, one.windows.map(({ days, from, to }) => `${days.join('')} ${from} ${to}`).sort()]);
const sameSearch = (a, b) => searchKey(a) === searchKey(b);

/** Whether a new one may start: not the same search twice, and at most five. Asked at the preview and again when it is turned on. */
async function roomFor(userId, wanted) {
  const all = (await store.mine(userId)).filter((one) => !store.isOver(one));
  // Something that repeats counts once, whatever it has started.
  const rows = all.filter((one) => !one.config.repeat_id);
  const repeating = (await repeats().mine(userId)).filter((one) => !store.isOver(one)).length;
  // One plan for a weekend: two would each suggest the same hours.
  const planned = wanted.plan && all.find((one) => one.config.plan?.weekend_of === wanted.plan.weekend_of);
  if (planned) throw new DealError(409, 'DEAL_EXISTS', 'You already have a plan for that weekend.', { rule_id: planned.id });
  const same = wanted.role === 'helper' ? !wanted.plan && all.find((one) => one.config.role === 'helper' && !one.config.plan && sameSearch(one.config, wanted))
    : wanted.role === 'buyer' && all.find((one) => one.config.role === 'buyer' && goals.sameGoal(one.config, wanted));
  if (same) throw new DealError(409, 'DEAL_EXISTS', 'You already have this search.', { rule_id: same.config.repeat_id || same.id });
  if (rows.length + repeating >= store.LIMIT) throw new DealError(409, 'DEAL_LIMIT', `Pantopus can handle ${store.LIMIT} at a time. Stop one first.`);
}

/** Two people who manage one business's task: only one instruction speaks for it, or the helper would hear two voices. */
async function oneVoice(userId, wanted) {
  if (wanted.role !== 'poster' || wanted.level !== 'negotiate') return;
  const { data, error } = await supabaseAdmin.from('AgentRule').select('id').eq('kind', store.KIND).eq('enabled', true).eq('config->>gig_id', wanted.gig_id).eq('config->>level', 'negotiate').neq('user_id', userId).gt('ends_at', new Date().toISOString()).limit(1);
  if (error) throw new Error(`Instructions read failed: ${error.message}`);
  if (data?.length) throw new DealError(409, 'DEAL_SPOKEN_FOR', 'Someone else on your team already lets Pantopus negotiate this one.');
}

/** POST /api/ai/deals/preview */
/**
 * A task as the composer has it, before it is posted: enough to say what an instruction would mean, never stored. Its place only picks the
 * clock and the typical price.
 */
function draftGig(user, { title, category, requirements, location, device_zone: deviceZone, ...rest }) {
  const name = canonicalGigCategory(category) || category || null;
  return {
    ...rest, id: null, user_id: user.id, status: 'open', title: clip(title, 80) || 'Your task', category: name, scope_version: 1,
    requirements: name ? scope.cleanRequirements(requirements ?? [], name) : [], engagement_mode: rest.engagement_mode || 'quotes', pay_type: rest.pay_type || 'offers',
    ...(location ? { exact_location: `POINT(${location.longitude} ${location.latitude})` } : {}), draft_zone: deviceZone,
  };
}

/** What can't be said while nobody knows what kind of job it is. Under "Ends …", where every app shows it, and no part of the permission. */
const KIND_NOT_SAID = 'Once I know what kind of job it is, I can also say what to ask helpers for and a typical price.';

/** The same preview for a draft. It never has a card, so it can't be turned on: that takes a task that is there. */
async function previewDraft(user, { subject, terms: raw = {}, device_time_zone: deviceZone = null, live = null, said = [] }, now = new Date()) {
  const { value: given, error } = schemaFor('poster', live).validate(raw || {}, { abortEarly: true, stripUnknown: true });
  if (error) throw new DealError(400, 'TERMS_INVALID', 'Something in these instructions isn’t right. Check them again.', { field: error.details[0]?.path?.[0] ?? null });
  const { type: _type, ...task } = subject;
  const gig = draftGig(user, { ...task, device_zone: deviceZone });
  const read = await understood(user, { role: 'poster', given, draft: gig, raw, live }, now);
  await roomFor(user.id, read.terms);
  // What only a posted task has.
  const { gig_id: _id, scope_version: _version, task_key: _key, ...shown } = read.terms;
  return {
    card_id: null, expires_at: null, rule_id: null, revision: null, draft: true, title: read.title, terms: shown, summary: read.summary, allowed: read.allowed, never: read.never,
    others_see: read.others_see, ends_line: gig.category ? read.ends_line : `${read.ends_line} ${KIND_NOT_SAID}`, problems: read.problems, levels: read.levels, typical: await typicalFor(gig), ...(await beside(user, read, live, now, { said })),
  };
}

/** The seller's sheet beside the form for a listing: what the terms would mean. Posting it, then reading the same terms once more, turns it on. */
async function previewListingDraft(user, { subject, given, raw, live, said = [] }, now) {
  const read = await understood(user, { role: 'seller', subject, given, raw, live }, now);
  await roomFor(user.id, read.terms);
  const { listing_id: _id, item_key: _key, ...shown } = read.terms;
  return {
    card_id: null, expires_at: null, rule_id: null, revision: null, draft: true, title: read.title, terms: shown, summary: read.summary, allowed: read.allowed, never: read.never, others_see: read.others_see, ends_line: read.ends_line, problems: read.problems,
    levels: read.levels, strategies: read.strategies, gross_cents: read.gross_cents, sums: read.sums, automatic: read.automatic, ...(await beside(user, read, live, now, { kind: subject.kind, said })),
  };
}

async function preview(user, { role, subject = null, terms: sent = {}, repeat = null, share_home: shared, said = [], rule_id: ruleId = null, revision = null, device_time_zone: deviceZone = null }, now = new Date()) {
  if (!(await roleOn(user, role))) throw OFF.deals();
  const live = await learn().use.liveFor(user);
  // Something that repeats, and a weekend plan, ask before each one: a permission to agree by itself isn't read there, so the sheet never says it.
  const raw = live && (repeat || sent?.plan) ? { ...sent, auto: null } : sent;
  if (repeat) return previewRepeat(user, { role, raw, repeat, ruleId, revision, live, said }, now);
  if (subject?.type === 'draft') return previewDraft(user, { subject, terms: raw, device_time_zone: deviceZone, live, said }, now);
  const { value: given, error } = schemaFor(role, live).validate(raw || {}, { abortEarly: true, stripUnknown: true });
  if (error) throw new DealError(400, 'TERMS_INVALID', 'Something in these instructions isn’t right. Check them again.', { field: error.details[0]?.path?.[0] ?? null });
  if (subject?.type === 'listing_draft') return previewListingDraft(user, { subject, given, raw, live, said }, now);
  let row = null;
  if (ruleId) {
    row = await store.find(user.id, ruleId);
    if (!row || row.config.role !== role) throw notFound();
    if (revision != null && row.revision !== revision) throw changed();
  } else if (role === 'poster') row = await store.forGig(user.id, subject?.id);
  else if (role === 'seller') row = await (subject?.type === 'private' ? store.forPrivate : store.forListing)(user.id, subject?.id);
  const read = await understood(user, { role, subject: ['poster', 'seller'].includes(role) ? { id: (row && subjectOf(row.config)) || subject?.id, type: row ? typeOf(row.config) : subject?.type } : null, given, raw, live, row }, now);
  if (!row) await roomFor(user.id, read.terms);
  await oneVoice(user.id, read.terms);
  const atHome = role === 'buyer' ? await homeSheet(user, { home: read.home, terms: read.terms, row, shared }) : null;
  // While a booking is allowed, "You pay to book" is only true once these words are saved: that ends what was allowed.
  const ends = role === 'poster' && row?.config.auto && read.never && await autoHireOn(user) ? await require('./spend/taskPermission').standing(row) : null;
  const next = row ? row.revision + 1 : 1;
  const expiresAt = new Date(now.getTime() + CARD_MS).toISOString();
  const from = cardEdits.cardIn(said);
  const cardId = read.problems.length ? null : await storeCard(user.id, {
    title: read.title, expiresAt,
    deal: { ...(from ? { from_card: from } : {}), ...(atHome && (shared !== undefined || atHome.over) ? { share_home: atHome.choice === 'home' } : {}), rule_id: row?.id || null, from_revision: row?.revision || null, revision: next, terms: read.terms, home_id: read.home?.id || null, summary: clip(read.sentence, 200), ends_at: read.ends.toUTC().toISO(), ...(said.length ? { said: said.filter((field) => field in read.terms) } : {}) },
  });
  return {
    card_id: cardId, expires_at: cardId ? expiresAt : null, rule_id: row?.id || null, revision: next, title: read.title,
    terms: read.terms, summary: read.summary, allowed: read.allowed, never: ends ? read.never.map((line) => line.replace('You pay to book', 'Saving this ends the booking you allowed: then you pay to book, until you allow it again')) : read.never, others_see: atHome?.choice === 'home' ? household().othersSee(read.others_see) : read.others_see, ends_line: read.ends_line, problems: read.problems,
    levels: read.levels, ...(atHome ? { household: { choice: atHome.choice, options: atHome.options, existing: atHome.existing } } : {}), ...(read.covers_options ? { covers_options: read.covers_options } : {}), ...(read.gig ? { typical: await typicalFor(read.gig) } : {}),
    ...(read.strategies ? { strategies: read.strategies, gross_cents: read.gross_cents, sums: read.sums } : {}), ...(read.automatic ? { automatic: read.automatic } : {}), ...(await beside(user, read, live, now, { kind: read.listing?.item_facts?.kind, said })),
    // Only for someone with private matches: that this looks there too, and what happens to a heads-up it was given.
    ...(read.private?.line ? { private_line: read.private.line } : {}), ...(read.private?.linked_line ? { linked_line: read.private.linked_line } : {}),
  };
}

/**
 * What a buyer's sheet shows about their home. Unread, a new search has a sheet without it and is theirs alone. Where something was chosen, or may be
 * shared already, the sheet would say what isn't so: then it is read again.
 */
async function homeSheet(user, given) {
  try {
    return await household().forSheet(user, given);
  } catch (err) {
    logger.warn('household.sheet_unread', { userId: user.id, error: err.message });
    if (given.row || given.shared !== undefined) throw new DealError(503, 'HOME_UNREAD', 'Your home couldn’t be checked right now. Please try again.');
    return null;
  }
}

/**
 * What a sheet shows of learning, only with its switch: `uses`, what a remembered preference filled in or decides, and `suggestion`, one that could be
 * remembered for what this sheet asks. Unread, the sheet is as it is without it.
 */
async function beside(user, read, live, now, { kind = null, said = [] } = {}) {
  const learned = await learnedBeside(user, read, live, now, { kind });
  // What fills the short sheet (sheet.js): where a value could come from, never one that was put in for them.
  return { ...learned, ...(await require('./sheet').of(read, { said, uses: learned.uses, userId: user.id })) };
}
async function learnedBeside(user, read, live, now, { kind }) {
  if (!live) return {};
  const { role } = read.terms;
  const wanted = { buyer: (one) => one.key === 'item_way' && read.terms.handoff === 'either' && !read.terms.prefer && one.scope === sizeOf(read.terms.kind), helper: (one) => one.key === 'job_kind' && !read.terms.categories.includes(one.value), poster: (one) => one.key === 'task_time' && !read.terms.prefer_time, seller: (one) => one.key === 'sale_loading' && !('private_id' in read.terms) && !read.terms.loading && sizeOf(kind) === 'large' }[role];
  const uses = learn().use.said(read.terms, live);
  try {
    return { uses, suggestion: await learn().suggestionFor(user, wanted, words.at(now, read.terms.zone), read.terms.zone) };
  } catch (err) {
    logger.warn('learning.suggestion_unread', { userId: user.id, error: err.message });
    return { uses, suggestion: null };
  }
}

/** The terms as they stand in an instruction, read again: nothing is filled in for what isn't said. */
async function readAgain(user, { role, subject, given }, now) {
  const live = await learn().use.liveFor(user);
  const { value, error } = schemaFor(role, live).validate(given, { stripUnknown: true });
  if (error) throw new Error(`Terms of a repeating deal can't be read: ${error.message}`);
  // "Repeating a search gives no authority to commit": a permission to say yes is for one search, given for it.
  return understood(user, { role, subject, given: { ...value, auto: null }, raw: { categories: null, loading: null, ...given }, live }, now);
}

/**
 * The same sheet for something that comes again ("Repeat this", 10-learning-contract.md, section 8): `repeat` is its clock and its caps, `terms` those
 * of each one. A poster's is about tasks that aren't there yet, so it has no subject.
 */
async function previewRepeat(user, { role, raw, repeat, ruleId, revision, live, said = [] }, now) {
  if (!live) throw OFF.learning();
  if (!repeats().ROLES.includes(role) || raw?.plan) throw new DealError(400, 'CANT_REPEAT', 'This can’t be repeated.');
  const [{ value: given, error }, { value: clock, error: clockError }] = [schemaFor(role, live).validate(raw || {}, { stripUnknown: true }), repeats().schema.validate(repeat, { stripUnknown: true })];
  if (error || clockError) throw new DealError(400, 'TERMS_INVALID', 'Something in these instructions isn’t right. Check them again.', { field: (error || clockError).details[0]?.path?.[0] ?? null });
  const row = ruleId ? await repeats().find(user.id, ruleId) : null;
  if (ruleId && (!row || row.config.role !== role)) throw notFound();
  if (row && revision != null && row.revision !== revision) throw changed();
  // A sheet that only picks the words and checks the prices: no task is behind it.
  const draft = role === 'poster' ? draftGig(user, { category: clock.categories[0] || 'Other', requirements: [] }) : null;
  const read = await understood(user, { role, subject: null, given, raw, draft, live, repeating: true }, now);
  const sheet = repeats().sheet(read, clock, now, row);
  if (!row) await repeats().roomFor(user.id, sheet.terms);
  const next = row ? row.revision + 1 : 1;
  const expiresAt = new Date(now.getTime() + CARD_MS).toISOString();
  // It is just theirs; but one that somebody at home shared is said here too.
  const atHome = async () => { const shown = role === 'buyer' && !row ? await homeSheet(user, { home: read.home, terms: read.terms, repeats: true }) : null; return shown ? { household: { choice: shown.choice, options: shown.options, existing: shown.existing } } : {}; };
  const from = cardEdits.cardIn(said);
  const cardId = sheet.problems.length ? null : await storeCard(user.id, {
    title: sheet.title, expiresAt, deal: { repeat: true, ...(from ? { from_card: from } : {}), rule_id: row?.id || null, from_revision: row?.revision || null, revision: next, terms: sheet.terms, summary: clip(sheet.sentence, 200), ends_at: sheet.ends.toUTC().toISO() },
  });
  return {
    card_id: cardId, expires_at: cardId ? expiresAt : null, rule_id: row?.id || null, revision: next, repeats: true, title: sheet.title, terms: sheet.terms, summary: sheet.summary, allowed: sheet.allowed, never: sheet.never, others_see: sheet.others_see, ends_line: sheet.ends_line, problems: sheet.problems,
    levels: read.levels, ...(await atHome()), ...(read.covers_options ? { covers_options: read.covers_options } : {}), ...(await beside(user, read, live, now, { said })),
  };
}

/** Turning that on: as it was read, or not at all. */
/** What the card turned on is over: a button that said "Looking" for it would say something untrue. */
const USED_UP = () => new DealError(410, 'CARD_EXPIRED', 'What you started with this has ended. Set it up once more.');

async function confirmRepeat(user, card, now) {
  const { deal, id: cardId } = card.payload;
  const row = await repeats().find(user.id, card.result?.ref || deal.rule_id || cardId);
  if (row && row.config.card_id === cardId && store.isOver(row)) throw USED_UP();
  if (row && row.config.card_id === cardId) return { status: 200, rule: ruleView(row) };
  if (card.status === 'done') throw deal.rule_id || !row ? changed() : notFound();
  const live = await learn().use.liveFor(user);
  if (!live || !(await roleOn(user, deal.terms.role))) throw OFF.learning();
  if (Date.parse(card.payload.expires_at) <= now.getTime()) throw new DealError(410, 'CARD_EXPIRED', 'These instructions are a while old. Read them once more.');
  if (await pauses.isPaused(user.id)) throw new DealError(409, 'PAUSED_ALL', 'Everything is paused. Resume first, then start this again.');
  if ((deal.terms.learned || []).some((item) => !live.has(item.id))) throw new DealError(409, 'TERMS_CHANGED', 'What I remember changed. Read the instructions once more.');
  if (deal.rule_id && !row) throw notFound();
  if (!row) await repeats().roomFor(user.id, deal.terms);
  const { saved, first } = await repeats().save(user, { card, deal, row, now });
  const settled = await require('./learn/prefs').settle(user.id, saved).catch((err) => { logger.warn('repeats.not_settled', { ruleId: saved.id, error: err.message }); return null; });
  await markUsed(card, saved.id, now);
  void noteYes(user.id, card);
  logger.info('deals.repeating', { ruleId: saved.id, role: saved.config.role, revision: saved.revision });
  return { status: first ? 201 : 200, rule: ruleView(settled || saved) };
}
/** With the card in the chat it came from: whether it was changed first. `card` is as it was read, before markUsed emptied it. */
const noteYes = (userId, card) => cardEdits.noteYes(userId, card, { fields: Object.keys(schemaFor(card.payload.deal.terms.role, true).describe().keys), read: cardOf });
/** The card is used: what was private is kept once, in the deal itself. */
async function markUsed(card, savedId, now) {
  const { error } = await supabaseAdmin.from('AgentStep').update({
    status: 'done', done_at: now.toISOString(), updated_at: now.toISOString(), result: { ref: savedId },
    payload: { id: card.payload.id, card: CARD, title: card.payload.title, expires_at: card.payload.expires_at, deal: { rule_id: savedId, ...(card.payload.deal.repeat ? { repeat: true } : {}) } },
  }).eq('id', card.id);
  if (error) logger.warn('deals.card_mark_failed', { ruleId: savedId, error: error.message });
}
/** The rows of what repeats, as its sheet had them. */
async function said(row) {
  const now = words.at(Date.now(), row.config.repeat.zone);
  const { role } = row.config;
  const one = { ...row.config, until: row.config.repeat.until, by: null };
  const { summary } = role === 'buyer' ? goals.buyerWords(one, now) : role === 'helper' ? terms.helperWords(one, now) : terms.posterWords(draftGig({ id: row.user_id }, { category: row.config.repeat.categories[0], requirements: [] }), one, now);
  return { summary: summary.filter((item) => !['Stop looking', 'Search ends', 'Compare until', 'Must include'].includes(item.label)) };
}

/** The labeled price a poster can aim from, or null: "Typical for about an hour: $40 to $70. Our estimate, for the work alone." */
async function typicalFor(gig) {
  if (!(Number(gig.estimated_duration) > 0)) return null;
  const typical = await compare.typicalPrice(gig);
  return typical && { low_cents: typical.low_cents, high_cents: typical.high_cents, line: typical.line };
}

async function storeCard(userId, { title, expiresAt, deal }) {
  const [id, requestId, at] = [crypto.randomUUID(), crypto.randomUUID(), new Date().toISOString()];
  const { error } = await supabaseAdmin.from('AgentRequest').insert({ id: requestId, user_id: userId, origin: 'chat', kind: 'deal_preview', status: 'done', created_at: at, updated_at: at, closed_at: at });
  if (error) throw new Error(`Preview not stored: ${error.message}`);
  const { error: stepError } = await supabaseAdmin.from('AgentStep').insert({
    request_id: requestId, user_id: userId, seq: 1, type: 'proposal', name: CARD, label: clip(title, 120), status: 'open',
    payload: { id, card: CARD, title: clip(title, 120), expires_at: expiresAt, deal }, idempotency_key: id, expires_at: expiresAt,
  });
  if (stepError) throw new Error(`Preview not stored: ${stepError.message}`);
  return id;
}

/**
 * GET /api/ai/deals/cards/:id: the terms behind a card that wasn't tapped yet, for "Adjust preferences" (19-short-sheet-contract.md, section 3). `said`:
 * which of them a request in words filled in, and the card itself (cardEdits.js). A card that is used, over or somebody else's isn't there.
 */
async function behindCard(user, cardId, now = new Date()) {
  const card = await cardOf(user.id, cardId);
  const deal = card?.status === 'open' && Date.parse(card.payload.expires_at) > now.getTime() ? card.payload.deal : null;
  if (!deal?.terms) throw new DealError(410, 'CARD_EXPIRED', 'This card isn’t current any more. Say what you’re looking for once more.');
  const { role } = deal.terms;
  if (!(await roleOn(user, role))) throw OFF.deals();
  const id = subjectOf(deal.terms);
  return { card_id: cardId, role, subject: id ? { type: typeOf(deal.terms), id } : null, terms: deal.terms, said: [...(deal.said || []), cardEdits.markOf(cardId)], expires_at: card.payload.expires_at };
}

/** Whether this card is a deal's, so that the route for standing rules can hand it over. */
async function cardOf(userId, cardId) {
  if (!isUuid(cardId)) return null;
  const { data, error } = await supabaseAdmin.from('AgentStep').select('id, status, payload, result').eq('user_id', userId).eq('idempotency_key', cardId)
    .eq('type', 'proposal').eq('name', CARD).maybeSingle();
  if (error) throw new Error(`Card read failed: ${error.message}`);
  return data;
}

const nextRun = (now) => new Date(now.getTime() + FIRST_RUN_MS).toISOString();

/** POST /api/ai/rules with a deal's card: turns it on, or changes it, exactly as it was shown. */
/** How many jobs or items fit a search as it is turned on, so that Taken care of says the same as its page before the job's first pass. Unread: nothing is said. */
async function foundNow(user, config, now) {
  if (!['helper', 'buyer'].includes(config.role)) return {};
  try {
    if (config.role === 'buyer') {
      const find = require('./items/find');
      const read = await find.matchesFor({ user_id: user.id, config, created_at: now.toISOString() }, { now: now.getTime(), strict: false });
      return { found: find.together(read, config).length, found_private: read.private?.fits.length || null };
    }
    return { found: (await work.matchesFor({ user_id: user.id, config }, { now: now.getTime() })).fits.length };
  } catch (err) {
    logger.warn('deals.first_count_failed', { userId: user.id, error: err.message });
    return {};
  }
}

/**
 * What a new goal shouldn't take for its own: private things this person had agreed on before (items/private/find.js). An edit keeps the first answer,
 * and the private agreement the goal rests on.
 */
async function beforeOf(user, config, row) {
  if (config.role !== 'buyer') return {};
  const before = row ? row.config.before : await require('./items/private/find').agreedBefore(user);
  return { ...(before ? { before } : {}), ...(row?.config.agreed_in ? { agreed: row.config.agreed, agreed_in: row.config.agreed_in } : {}) };
}

async function confirm(user, card, now = new Date()) {
  const { deal, id: cardId } = card.payload;
  if (deal.repeat) return confirmRepeat(user, card, now);
  // A card that was used keeps only which deal it made.
  if (!(await (deal.terms ? roleOn(user, deal.terms.role) : dealsOn(user).then((on) => on || itemDealsOn(user))))) throw OFF.deals();
  const targetId = card.result?.ref || deal.rule_id || cardId;
  const row = await store.find(user.id, targetId);
  // The same tap again: what it did the first time, as it stands now. It never switches anything back on.
  if (row && row.config.card_id === cardId && store.isOver(row)) throw USED_UP();
  if (row && row.config.card_id === cardId) return { status: 200, rule: { ...ruleView(row), ...await atHomeAs(user, row, card.status === 'done' ? {} : deal) } };
  if (card.status === 'done') throw deal.rule_id || !row ? changed() : notFound();
  if (Date.parse(card.payload.expires_at) <= now.getTime()) throw new DealError(410, 'CARD_EXPIRED', 'These instructions are a while old. Read them once more.');
  if (await pauses.isPaused(user.id)) throw new DealError(409, 'PAUSED_ALL', 'Everything is paused. Resume first, then start this again.');
  // The task or the home may have changed since the preview.
  const live = await learn().use.liveFor(user);
  const again = await understood(user, { role: deal.terms.role, subject: { id: subjectOf(deal.terms), type: typeOf(deal.terms) }, given: isItem(deal.terms.role) ? schemaFor(deal.terms.role, live).validate(deal.terms, { stripUnknown: true }).value : deal.terms, raw: deal.terms, live, row }, now);
  if (again.problems.length) throw new DealError(409, 'TERMS_CHANGED', again.problems[0].line);
  // Forgotten, changed or put aside since, or the switch went off: what was read isn't what it would do.
  if (deal.terms.plan && !live) throw OFF.learning();
  if ((deal.terms.learned || []).length !== (again.terms.learned || []).length) throw new DealError(409, 'TERMS_CHANGED', 'What I remember changed. Read the instructions once more.');
  if (!deal.rule_id) await roomFor(user.id, deal.terms);
  await oneVoice(user.id, deal.terms);
  // Reviewed for the task as it was: one that asks for something else since is read again.
  if (again.gig && compare.changedSince(deal.terms, again.gig)) throw new DealError(409, 'TERMS_CHANGED', 'The task changed. Read the instructions once more.');
  if (again.listing && (again.terms.ask_cents !== deal.terms.ask_cents || again.terms.item_key !== deal.terms.item_key)) throw new DealError(409, 'TERMS_CHANGED', 'The listing changed. Read the instructions once more.');
  // For this instruction alone: whatever copies its terms to another one, a search that repeats for instance, takes no permission along.
  const auto = ['helper', 'poster'].includes(deal.terms.role) && deal.terms.auto ? { auto: { ...deal.terms.auto, rule_id: targetId, given_at: now.toISOString(), ...(deal.terms.role === 'poster' ? { before: await require('./reserve').endedOf(deal.terms.gig_id) } : {}) } } : {};
  const fields = {
    summary: deal.summary, config: {
      ...deal.terms, ...auto, ...await foundNow(user, deal.terms, now), ...await beforeOf(user, deal.terms, row), ...(row?.config.auto_passed ? { auto_passed: row.config.auto_passed } : {}), card_id: cardId,
      // One that a repeating one started stays one of its own, under its caps and quiet hours, whatever its owner changes in it.
      ...(live && row?.config.repeat_id ? { repeat_id: row.config.repeat_id, period: row.config.period, quiet: row.config.quiet } : {}),
    }, home_id: deal.home_id, enabled: true, paused_reason: null, ends_at: deal.ends_at, next_run_at: nextRun(now), updated_at: now.toISOString(),
  };
  let saved;
  if (deal.rule_id) {
    if (!row) throw notFound();
    const { data, error } = await supabaseAdmin.from('AgentRule').update({ ...fields, revision: deal.revision })
      .eq('id', row.id).eq('user_id', user.id).eq('revision', deal.from_revision).select(store.FIELDS).maybeSingle();
    if (error) throw new Error(`Deal save failed: ${error.message}`);
    if (!data) throw changed();
    saved = data;
  } else {
    const { data, error } = await supabaseAdmin.from('AgentRule').insert({ id: cardId, user_id: user.id, kind: store.KIND, revision: 1, created_at: now.toISOString(), ...fields }).select(store.FIELDS).single();
    if (error?.code === '23505') {
      const first = await store.find(user.id, cardId);
      if (first) return { status: 200, rule: { ...ruleView(first), ...await atHomeAs(user, first, deal) } };
      throw changed();
    }
    if (error) throw new Error(`Deal save failed: ${error.message}`);
    saved = data;
  }
  // Before the card counts as used, so that the same tap finishes it after a stop.
  const shared = await atHomeAs(user, saved, deal);
  await markUsed(card, saved.id, now);
  void noteYes(user.id, card);
  if (live) saved = await require('./learn/prefs').settle(user.id, saved);
  logger.info('deals.turned_on', { ruleId: saved.id, role: saved.config.role, revision: saved.revision });
  return { status: deal.rule_id ? 200 : 201, rule: { ...ruleView(saved), ...shared } };
}

/** "Just mine" or "Our home's", as the sheet said it, and how it stands now: { home_shared }, or nothing without the switch. */
const atHomeAs = async (user, row, deal) => { const shared = await household().settled(user, row, deal.share_home); return shared === null ? {} : { home_shared: shared }; };
const ruleView = (row) => ({ id: row.id, kind: row.kind || store.KIND, role: row.config.role, revision: row.revision, state: store.stateOf(row), enabled: row.enabled, ends_at: row.ends_at });

/** PATCH /api/ai/rules/:id for a deal: only off. Turning it on is reading it again and confirming. */
async function change(row, body) {
  if (body.enabled !== false) throw new DealError(409, 'REVIEW_FIRST', 'Read it once more before you start it again.', { revision: row.revision });
  if (!row.enabled) return { rule: ruleView(row) };
  const saved = await (row.kind === repeats().KIND ? repeats().pause(row) : store.change(row, { enabled: false, paused_reason: null })).catch((err) => {
    if (err instanceof DealError) throw err;
    logger.warn('deals.not_paused', { ruleId: row.id, error: err.message });
    throw new DealError(409, 'TRY_AGAIN', 'Nothing was paused. Try again in a moment.');
  });
  if (!saved) throw changed();
  return { rule: ruleView(saved) };
}

/** POST /api/ai/deals/:id/end: over for good. It stays in Off for a month. */
async function end(user, id) {
  const repeating = await repeats().find(user.id, id);
  if (repeating) return { rule: ruleView(await repeats().end(repeating)) };
  const row = await store.find(user.id, id);
  if (!row) throw notFound();
  if (store.isOver(row)) return { rule: ruleView(row) };
  // Their own ending, so that a yes that nothing is held for goes as well. Whatever else ends or pauses a search leaves that to them.
  const back = isItem(row.config.role) && await require('./spend/permission').endFor(row);
  const still = row.enabled ? 'the search still runs' : 'the search isn’t ended yet';
  const runs = () => new DealError(409, 'TRY_AGAIN', `${back ? `What I sent for you is canceled, and ${still}` : `${still[0].toUpperCase()}${still.slice(1)}`}. Try again in a moment.`);
  const saved = await store.finish(row, 'ended').catch((err) => {
    logger.warn('deals.not_stopped', { ruleId: row.id, error: err.message });
    throw runs();
  });
  if (!saved) throw back ? runs() : changed();
  return { rule: ruleView(saved) };
}

/** DELETE /api/ai/rules/:id for a deal: gone, with what it did and every preview that wasn't used. Bids, bookings and payments stay. */
async function remove(row) {
  // As "Stop looking": a yes that nothing is held for goes as well, and its seller hears it. Not when the search was paused or over already: then the question before says that what they
  // agreed on stays, also in the two minutes in which the permission still reads as if it stood (take_back_over).
  const nothing = 'Nothing was deleted. Try again in a moment.';
  const back = row.kind !== repeats().KIND && isItem(row.config.role) && await require('./spend/permission').endFor(row, { nothing, own: row.enabled && !store.isOver(row) });
  const { error: previews } = await supabaseAdmin.from('AgentRequest').delete().eq('user_id', row.user_id).eq('origin', 'chat').eq('kind', 'deal_preview');
  if (previews) throw new Error(`Deal previews delete failed: ${previews.message}`);
  if (row.kind === repeats().KIND) { await repeats().remove(row); return; }
  if (row.config.repeat_id) await repeats().noteGone(row);
  const { error } = await supabaseAdmin.from('AgentRule').delete().eq('id', row.id).eq('user_id', row.user_id).eq('kind', store.KIND);
  if (error) {
    logger.warn('deals.not_deleted', { ruleId: row.id, error: error.message });
    throw new DealError(409, 'TRY_AGAIN', back ? 'What I sent for you is canceled, and the search is still there. Try again in a moment.' : nothing);
  }
}

// ─── Its own page ──────────────────────────────────────────────────────────

/** What it did, newest first: [{ at, day, line }]. For a buyer also what sellers answered them meanwhile: read from the question itself, not written twice. */
async function historyOf(row, now) {
  const [{ data, error }, answered, back] = await Promise.all([
    supabaseAdmin.from('AgentRequest').select('id, summary, closed_at').eq('rule_id', row.id).eq('user_id', row.user_id).neq('kind', require('./progress').CHECKED).order('closed_at', { ascending: false }).limit(RUNS_SHOWN),
    row.config.role === 'buyer' ? require('./items/questions').answeredSince(row.user_id, row.config.kind, row.created_at).catch((err) => { logger.warn('deals.answers_unread', { ruleId: row.id, error: err.message }); return []; }) : [],
    row.config.role === 'buyer' ? require('./spend/reserve').takenBack(row).catch((err) => { logger.warn('deals.taken_back_unread', { ruleId: row.id, error: err.message }); return []; }) : [],
  ]);
  if (error) throw new Error(`Deal history read failed: ${error.message}`);
  const { pastDay } = require('../ai/plainTimes');
  return [...(data || []).map((run) => ({ at: new Date(run.closed_at).toISOString(), line: run.summary })), ...answered, ...back]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, RUNS_SHOWN).map((one) => ({ at: one.at, day: pastDay(words.at(one.at, now.zoneName), now), line: one.line }));
}


/** GET /api/ai/deals/:id */
async function page(user, id, at = new Date(), { all = false } = {}) {
  const shown = await pageOf(user, id, at, { all });
  // One that a repeating one started says so: stopping it leaves the next one to come.
  const row = shown.terms?.repeat_id ? await repeats().find(user.id, shown.terms.repeat_id) : null;
  return row ? require('./learn/repeatRows').asOneOf(row, shown, at) : shown;
}
async function pageOf(user, id, at, { all }) {
  const repeating = await repeats().find(user.id, id);
  if (repeating) {
    if (!(await learn().use.liveFor(user))) throw OFF.learning();
    return require('./learn/repeatRows').page(user, repeating, at);
  }
  const row = await store.find(user.id, id);
  if (!row || row.config.emptied) throw notFound();
  if (!(await roleOn(user, row.config.role))) throw OFF.deals();
  // One about a private match goes with that switch, and is there again with it.
  if (row.config.private_id && !(await privateOn(user))) throw OFF.deals();
  if (isItem(row.config.role)) {
    const [shown, atHome] = await Promise.all([historyOf(row, words.at(at, row.config.zone)).then((history) => board().page(user, row, { at, all, history })), household().forOwner(user, row).catch((err) => { logger.warn('household.owner_unread', { ruleId: row.id, error: err.message }); return null; })]);
    return atHome ? { ...shown, household: atHome } : shown;
  }
  const rows = require('./rows');
  const config = row.config;
  const now = words.at(at, config.zone);
  const helper = config.role === 'helper';
  const gig = helper ? null : await compare.readGig(config.gig_id).catch((err) => { if (err instanceof DealError) return null; throw err; });
  const until = words.at(config.until, config.zone);
  const paused = await pauses.isPaused(user.id);
  const found = helper && row.enabled && !paused && !store.isOver(row) ? await work.matchesFor(row, { now: at.getTime() }) : null;
  // The line at the top counts what the list below it shows.
  const counted = found ? { ...row, config: { ...config, found: found.fits.length } } : row;
  const bidStatus = await rows.helperBidStatus(user, [row], paused);
  const [view, history] = await Promise.all([rows.rowFor(counted, { now, paused, bidStatus, schedule: found?.schedule || null }), historyOf(row, now)]);
  // Seen: Needs you stops saying so, and its row has the same count. Not a change of the terms, so the revision stays.
  if (found && (config.fresh || config.found !== found.fits.length)) {
    const { error } = await supabaseAdmin.from('AgentRule').update({ config: { ...config, found: found.fits.length, fresh: null }, updated_at: new Date().toISOString() })
      .eq('id', row.id).eq('updated_at', row.updated_at);
    if (error) logger.warn('deals.seen_not_saved', { ruleId: row.id, error: error.message });
  }
  const said = helper ? terms.helperWords(config, now) : gig ? terms.posterWords(gig, config, now) : null;
  const count = found ? found.fits.length : 0;
  // Ended, or its task is taken or closed though the job hasn't looked yet.
  const over = store.isOver(row) || ['ended', 'fulfilled', 'closed'].includes(view.why);
  // When it really ended, which can be before the day it was set to end on.
  const ended = words.at(Date.parse(row.ends_at) <= at.getTime() ? row.ends_at : row.updated_at, config.zone);
  const summary = said ? said.summary.filter((item) => !over || !['Search ends', 'Compare until'].includes(item.label)) : [];
  const discussed = await require('./talk/brief').forDeal(user, row, { gig, at, live: row.enabled && !paused && !over });
  const negotiating = config.level === 'negotiate';
  // Its yeses stand until the poster picks or the helper takes them back, also once the search is paused or over.
  const yeses = helper ? (await require('./accept').standingYes([row.id])).map((bid) => require('./accept').viewOf(bid, at.getTime())) : [];
  // Whether I may also book somebody for this task, and what that waits for. Without its switch neither is there.
  const { does = null, ...booking } = !helper && gig && await autoHireOn(user) ? await require('./spend/taskBooking').forDeal(user, row, { at: at.getTime() }) : {};
  return {
    ...(helper ? { yeses, blocked: bidStatus?.blocked || null } : {}), ...booking,
    id: row.id, role: config.role, level: config.level, chosen_level: levels.chosenOf(config), talks: discussed.talks, would_offer: discussed.would, state: over ? 'over' : view.state === 'paused' ? 'paused' : store.stateOf(row), revision: row.revision,
    title: view.title, status_line: over ? 'ENDED' : store.stateOf(row) === 'on' ? (negotiating ? 'NEGOTIATING FOR YOU' : config.plan ? 'PLANNING YOUR WEEKEND' : helper ? 'SEARCH IN PROGRESS' : 'COMPARING BIDS') : 'PAUSED',
    line: view.line, progress: view.progress, sentence: (!over && does?.sentence) || (said ? said.sentence : view.detail.sentence),
    rows: [
      ...(said ? said.summary.filter((item) => (config.plan ? ['Target after costs', 'Saturday', 'Sunday', 'Distance', 'Minimum net rate', 'Between jobs', 'Maximum jobs'].includes(item.label) : helper ? ['Minimum net rate', 'Handle everything', 'First offer', 'Last offer', 'What you do and bring', 'New discussions a day'].includes(item.label) : ['Max total, with fees', 'Must include', 'First offer', 'Last offer'].includes(item.label))) : []),
      { label: over ? (helper ? 'Search ended' : 'Compared until') : helper ? 'Search ends' : 'Compare until', value: over ? `${words.shortDay(ended, now)} · ${words.hour(ended)}` : helper ? until.toFormat('ccc, LLL d') : `${words.shortDay(until, now)} · ${words.hour(until)}` },
    ],
    promise: over ? null : helper ? (config.plan ? 'I ask before each job. You send every bid yourself.' : config.auto ? view.detail.note : negotiating ? 'You send every bid yourself.' : 'You choose which bids to send.') : does ? does.promise : config.auto ? 'I reserve one helper inside your limit. You pay to book.' : 'You pick and pay.',
    matches: found ? [...found.fits, ...found.ask].map((item) => work.matchView(item, config, now)) : [],
    matches_line: found && count ? `${words.numberWord(count)} ${words.plural(count, 'job fits', 'jobs fit')}` : null,
    // Under the list, whether or not something fits yet.
    matches_note: found && !found.noHome && !found.adult ? `I’ll keep looking until ${until.toFormat('ccc, LLL d')}.${negotiating || config.auto ? '' : ' You choose which bids to send.'}` : null,
    none: found && !count ? {
      title: found.noHome ? 'Add your home to search near it.' : found.adult ? found.adult.error : yeses.length ? 'Nothing else fits yet.' : 'Nothing fits yet.', code: found.adult?.code || null, line: `I’ll keep looking until ${until.toFormat('ccc, LLL d')}.`, actions: ['Change search', 'Stop'],
    } : null,
    // 10B, for a weekend plan: what is paid, booked and only suggested, each by itself.
    ...(config.plan ? { schedule: found?.schedule ? require('./learn/weekend').view(found.schedule, config, now) : null } : {}),
    // What the sheet opens with; its owner's alone.
    terms: { ...config, card_id: undefined, auto_passed: undefined, review_why: undefined, booked_ids: undefined }, summary,
    controls: view.controls, history, link: gig ? `pantopus://gigs/${gig.id}/bids` : null,
  };
}

/**
 * The poster's own instruction for one task, for Compare bids: { terms, deal }. `terms` only while it runs; `deal`, { id, state, revision },
 * also while it is paused or over. Both null when there is none, or without the switch.
 */
async function forTask(user, gigId) {
  const row = await dealsOn(user) ? await store.forGig(user.id, gigId) : null;
  const discussing = await talks().talkOn(user);
  if (!row) return { terms: null, deal: null, discussing, prefer: null };
  const ended = Date.parse(row.ends_at) <= Date.now();
  const runs = row.enabled && !ended && !(await pauses.isPaused(user.id));
  // Whoever may be booked by itself is the one that is recommended here: everything on the list, as autoReserve.js asks it.
  const booking = runs && row.config.auto && await require('./spend/taskPermission').standing(row);
  return { discussing, terms: runs ? (booking ? { ...row.config, must_all: true } : row.config) : null, prefer: runs ? await learn().use.tieOf(row, 'task_time') : null, deal: { id: row.id, state: runs ? 'on' : store.isOver(row) || ended ? 'over' : 'paused', level: row.config.level, chosen_level: levels.chosenOf(row.config), revision: row.revision } };
}

/** One of this person's, of either kind, for the routes of standing rules. */
const findAny = async (userId, id) => await store.find(userId, id) || repeats().find(userId, id);

module.exports = { behindCard, preview, cardOf, confirm, change, end, remove, page, forTask, ruleView, readAgain, foundNow, beforeOf, said, findAny, DAY_MS };
