'use strict';

/**
 * Turning a deal on, changing it, stopping it, and its own page (docs/product/deal-agent/02-pilot-contract.md, sections 8 to 10).
 *
 * A preview checks the terms, fills in the defaults and stores what it showed as a card. It gives no permission. Confirming names only the
 * card, so what is saved is exactly what was read; the card is good for half an hour and for one revision. A new deal takes the card's own
 * id, so a tap that is sent twice can't make two.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUuid, clip } = require('../ai/assistantKit');
const pauses = require('../ai/pauses');
const { hasPermission } = require('../../utils/businessPermissions');
const { DealError, dealsOn, OFF } = require('./switches');
const store = require('./store');
const terms = require('./terms');
const words = require('./words');
const places = require('./places');
const compare = require('./compare');
const work = require('./work');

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

/** Terms read again for the person: what the sheet shows, with every default filled in. */
async function understood(user, { role, subject, given }, now) {
  if (role === 'poster') {
    const gig = await gigFor(user.id, subject?.id);
    return { ...terms.forPoster(gig, given, now), gig };
  }
  const home = await places.homeOf(user.id);
  return { ...terms.forHelper(home, given, now), home };
}

// The database keeps an object's fields in its own order, so a window is compared by what it says.
const searchKey = (one) => JSON.stringify([[...one.categories].sort(), one.radius_miles, one.windows.map(({ days, from, to }) => `${days.join('')} ${from} ${to}`).sort()]);
const sameSearch = (a, b) => searchKey(a) === searchKey(b);

/** POST /api/ai/deals/preview */
async function preview(user, { role, subject = null, terms: raw = {}, rule_id: ruleId = null, revision = null }, now = new Date()) {
  const { value: given, error } = (role === 'poster' ? terms.posterSchema : terms.helperSchema).validate(raw || {}, { abortEarly: true, stripUnknown: true });
  if (error) throw new DealError(400, 'TERMS_INVALID', 'Something in these instructions isn’t right. Check them again.', { field: error.details[0]?.path?.[0] ?? null });
  let row = null;
  if (ruleId) {
    row = await store.find(user.id, ruleId);
    if (!row || row.config.role !== role) throw notFound();
    if (revision != null && row.revision !== revision) throw changed();
  } else if (role === 'poster') row = await store.forGig(user.id, subject?.id);
  const read = await understood(user, { role, subject: role === 'poster' ? { id: row?.config.gig_id || subject?.id } : null, given }, now);
  if (!row) {
    const rows = (await store.mine(user.id)).filter((one) => !store.isOver(one));
    const same = role === 'helper' && rows.find((one) => one.config.role === 'helper' && sameSearch(one.config, read.terms));
    if (same) throw new DealError(409, 'DEAL_EXISTS', 'You already have this search.', { rule_id: same.id });
    if (rows.length >= store.LIMIT) throw new DealError(409, 'DEAL_LIMIT', `Pantopus can handle ${store.LIMIT} at a time. Stop one first.`);
  }
  const next = row ? row.revision + 1 : 1;
  const expiresAt = new Date(now.getTime() + CARD_MS).toISOString();
  const cardId = read.problems.length ? null : await storeCard(user.id, {
    title: read.title, expiresAt,
    deal: { rule_id: row?.id || null, from_revision: row?.revision || null, revision: next, terms: read.terms, home_id: read.home?.id || null, summary: clip(read.sentence, 200), ends_at: read.ends.toUTC().toISO() },
  });
  return {
    card_id: cardId, expires_at: cardId ? expiresAt : null, rule_id: row?.id || null, revision: next, title: read.title,
    terms: read.terms, summary: read.summary, allowed: read.allowed, never: read.never, others_see: read.others_see, ends_line: read.ends_line, problems: read.problems,
  };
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
async function confirm(user, card, now = new Date()) {
  if (!(await dealsOn(user))) throw OFF.deals();
  const { deal, id: cardId } = card.payload;
  const targetId = deal.rule_id || cardId;
  const row = await store.find(user.id, targetId);
  // The same tap again: what it did the first time, as it stands now. It never switches anything back on.
  if (row && row.config.card_id === cardId) return { status: 200, rule: ruleView(row) };
  if (card.status === 'done') throw deal.rule_id || !row ? changed() : notFound();
  if (Date.parse(card.payload.expires_at) <= now.getTime()) throw new DealError(410, 'CARD_EXPIRED', 'These instructions are a while old. Read them once more.');
  if (await pauses.isPaused(user.id)) throw new DealError(409, 'PAUSED_ALL', 'Everything is paused. Resume first, then start this again.');
  // The task or the home may have changed since the preview.
  const again = await understood(user, { role: deal.terms.role, subject: { id: deal.terms.gig_id }, given: deal.terms }, now);
  if (again.problems.length) throw new DealError(409, 'TERMS_CHANGED', again.problems[0].line);
  const fields = {
    summary: deal.summary, config: { ...deal.terms, card_id: cardId }, home_id: deal.home_id, enabled: true, paused_reason: null, ends_at: deal.ends_at, next_run_at: nextRun(now), updated_at: now.toISOString(),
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
      if (first) return { status: 200, rule: ruleView(first) };
      throw changed();
    }
    if (error) throw new Error(`Deal save failed: ${error.message}`);
    saved = data;
  }
  const { error: markError } = await supabaseAdmin.from('AgentStep').update({ status: 'done', done_at: now.toISOString(), updated_at: now.toISOString(), result: { ref: saved.id } }).eq('id', card.id);
  if (markError) logger.warn('deals.card_mark_failed', { userId: user.id, error: markError.message });
  logger.info('deals.turned_on', { ruleId: saved.id, role: saved.config.role, revision: saved.revision });
  return { status: deal.rule_id ? 200 : 201, rule: ruleView(saved) };
}

const ruleView = (row) => ({ id: row.id, kind: store.KIND, role: row.config.role, revision: row.revision, state: store.stateOf(row), enabled: row.enabled, ends_at: row.ends_at });

/** PATCH /api/ai/rules/:id for a deal: only off. Turning it on is reading it again and confirming. */
async function change(row, body) {
  if (body.enabled !== false) throw new DealError(409, 'REVIEW_FIRST', 'Read it once more before you start it again.', { revision: row.revision });
  if (!row.enabled) return { rule: ruleView(row) };
  const saved = await store.change(row, { enabled: false, paused_reason: null });
  if (!saved) throw changed();
  return { rule: ruleView(saved) };
}

/** POST /api/ai/deals/:id/end: over for good. It stays in Off for a month. */
async function end(user, id) {
  const row = await store.find(user.id, id);
  if (!row) throw notFound();
  if (store.isOver(row)) return { rule: ruleView(row) };
  const saved = await store.finish(row, 'ended');
  if (!saved) throw changed();
  return { rule: ruleView(saved) };
}

/** DELETE /api/ai/rules/:id for a deal: gone, with what it did. Bids, bookings and payments are not its to delete. */
async function remove(row) {
  const { error } = await supabaseAdmin.from('AgentRule').delete().eq('id', row.id).eq('user_id', row.user_id).eq('kind', store.KIND);
  if (error) throw new Error(`Deal delete failed: ${error.message}`);
}

// ─── Its own page ──────────────────────────────────────────────────────────

/** What it did, newest first: [{ at, day, line }]. */
async function historyOf(row, now) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').select('id, summary, closed_at').eq('rule_id', row.id).eq('user_id', row.user_id)
    .order('closed_at', { ascending: false }).limit(RUNS_SHOWN);
  if (error) throw new Error(`Deal history read failed: ${error.message}`);
  const { pastDay } = require('../ai/plainTimes');
  return (data || []).map((run) => ({ at: new Date(run.closed_at).toISOString(), day: pastDay(words.at(run.closed_at, now.zoneName), now), line: run.summary }));
}

const STATUS = { on: 'SEARCH IN PROGRESS', paused: 'PAUSED', over: 'ENDED' };

/** GET /api/ai/deals/:id */
async function page(user, id, at = new Date()) {
  const row = await store.find(user.id, id);
  if (!row) throw notFound();
  const rows = require('./rows');
  const config = row.config;
  const now = words.at(at, config.zone);
  const helper = config.role === 'helper';
  const gig = helper ? null : await compare.readGig(config.gig_id).catch((err) => { if (err instanceof DealError) return null; throw err; });
  const until = words.at(config.until, config.zone);
  const paused = await pauses.isPaused(user.id);
  const [view, history] = await Promise.all([rows.rowFor(row, { now, paused }), historyOf(row, now)]);
  const found = helper && row.enabled && !paused ? await work.matchesFor(row, { now: at.getTime() }) : null;
  // Seen: Needs you stops saying so. Not a change of the terms, so the revision stays.
  if (found && config.fresh) {
    const { error } = await supabaseAdmin.from('AgentRule').update({ config: { ...config, fresh: null } }).eq('id', row.id).eq('revision', row.revision);
    if (error) logger.warn('deals.seen_not_saved', { ruleId: row.id, error: error.message });
  }
  const said = helper ? terms.helperWords(config, now) : gig ? terms.posterWords(gig, config, now) : null;
  const count = found ? found.fits.length : 0;
  return {
    id: row.id, role: config.role, state: view.state === 'paused' ? 'paused' : store.stateOf(row), revision: row.revision,
    title: view.title, status_line: helper ? STATUS[store.stateOf(row)] : { on: 'COMPARING BIDS', paused: 'PAUSED', over: 'ENDED' }[store.stateOf(row)],
    line: view.line, sentence: said ? said.sentence : view.detail.sentence,
    rows: [
      ...(said ? said.summary.filter((item) => (helper ? item.label === 'Minimum net rate' : ['Total limit, with fees', 'Must include'].includes(item.label))) : []),
      { label: helper ? 'Search ends' : 'Compare until', value: helper ? until.toFormat('ccc, LLL d') : `${words.shortDay(until, now)} · ${words.hour(until)}` },
    ],
    promise: helper ? 'You choose which bids to send.' : 'You pick and pay.',
    matches: found ? [...found.fits, ...found.ask].map((item) => work.matchView(item, config, now)) : [],
    matches_line: found && count ? `${words.numberWord(count)} ${words.plural(count, 'job fits', 'jobs fit')}` : null,
    none: found && !count ? {
      title: found.noHome ? 'Add your home to search near it.' : 'Nothing fits yet.', line: `I’ll keep looking until ${until.toFormat('ccc, LLL d')}.`, actions: ['Change search', 'Stop'],
    } : null,
    // What the sheet opens with; its owner's alone.
    terms: { ...config, card_id: undefined }, summary: said ? said.summary : [],
    controls: view.controls, history, link: gig ? `pantopus://gigs/${gig.id}/bids` : null,
  };
}

/** The poster's running instruction for one task, for Compare bids: its terms, or null. */
async function termsFor(user, gigId) {
  if (!(await dealsOn(user))) return null;
  const row = await store.forGig(user.id, gigId);
  return row && row.enabled && Date.parse(row.ends_at) > Date.now() && !(await pauses.isPaused(user.id)) ? row.config : null;
}

module.exports = { preview, cardOf, confirm, change, end, remove, page, termsFor, ruleView, DAY_MS };
