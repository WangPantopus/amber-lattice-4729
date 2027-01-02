'use strict';

/**
 * "Save to my home" for a finished Task: GET and POST /api/gigs/:gigId/home-save. Confirming a Task keeps its receipt
 * private (20261229400800); it goes into a home's record only here, when its poster has read what is saved and who can
 * read it, and presses Save. The same rules as for a service request (services/dispatch/writeBack.js); everything is
 * asked again, behind locks, by the database function that writes the entry (gig_home_record).
 *
 * What is kept: the Task's title, the day the work was finished, the short public name of whoever did it ("Lena H."), and
 * the price only when it is ticked. Nothing else of the helper's, and never photos, notes, messages or the address.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { contentCreationLimiter } = require('../middleware/rateLimiter');
const { loadTaskPersonName } = require('../utils/listingCreatorIdentity');
const { fail, notFound, unavailable, validation, isUuid, same } = require('./dispatch/errors');
const homes = require('./dispatch/homes');

const denied = () => fail(403, 'HOME_RECORD_DENIED', 'You need permission to view and edit this home’s maintenance history.');
const refusals = {
  denied,
  // A 409: the iPhone app reads no code from a 403, and this one is a thing to do, not a no.
  no_age: () => fail(409, 'HOME_RECORD_AGE', 'Only adults can save to a home’s record, and we don’t know your age yet. Add your date of birth in your profile, then try again.'),
  taken: () => fail(409, 'HOME_RECORD_UNAVAILABLE', 'This task can’t be saved to this home.'),
  changed: () => fail(409, 'HOME_REVIEW_CHANGED', 'What would be saved, or who can read it, has changed. Look at it again before you save.'),
};

/** One entry for a Task, however often Save is pressed: the same id as in gig_home_record. */
function entryId(gigId) {
  const hex = crypto.createHash('sha256').update(`pantopus:gig-home-log:v1:${String(gigId).toLowerCase()}`).digest('hex');
  return hex.slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/** Whether this person may do all of this with the home's maintenance record now. */
async function may(homeId, userId, needed) {
  const { data, error } = await supabaseAdmin.rpc('home_record_context', { p_home_id: homeId, p_user_id: userId });
  if (error) throw unavailable();
  return data?.allowed === true && data.private === false && Array.isArray(data.permissions)
    && needed.every((permission) => data.permissions.includes(permission));
}

/** What a person calls these homes: [{ id, name, address }], in the order given. */
async function named(ids) {
  if (!ids.length) return [];
  const { data, error } = await supabaseAdmin.from('Home').select('id, name, address, city').in('id', ids);
  if (error) throw unavailable();
  const rows = new Map((data || []).map((row) => [String(row.id), row]));
  return ids.filter((id) => rows.has(String(id))).map((id) => {
    const row = rows.get(String(id));
    const address = [row.address, row.city].filter(Boolean).join(', ') || null;
    return { id: row.id, name: row.name || address || 'Your home', address };
  });
}

/** The homes this person may write to now. Which one is theirs to say, so nothing is suggested. */
async function writableHomes(userId) {
  const ids = await homes.verifiedHomeIds(userId);
  const open = await Promise.all(ids.map((id) => may(id, userId, ['home.view', 'maintenance.view', 'maintenance.edit'])));
  return named(ids.filter((id, i) => open[i]));
}

/** The Task, for the person who posted it, once the work is confirmed. A business's Task is not one person's. */
async function finishedTask(gigId, userId) {
  if (!isUuid(gigId) || !userId) throw notFound();
  const { data, error } = await supabaseAdmin.from('Gig').select('id, status, accepted_by, owner_confirmed_at')
    .eq('id', gigId).eq('user_id', userId).maybeSingle();
  if (error) throw unavailable();
  if (!data) throw notFound();
  if (data.status !== 'completed' || !data.owner_confirmed_at) {
    throw fail(409, 'HOME_RECORD_UNAVAILABLE', 'You can save a task to your home once the work is confirmed.');
  }
  return data;
}

/** The Task's entry, and where it is, as long as this person may read that home's record. */
async function savedEntry(gigId, userId) {
  const { data, error } = await supabaseAdmin.from('HomeMaintenanceLog').select('home_id, created_by')
    .or(`id.eq.${entryId(gigId)},gig_id.eq.${gigId}`).limit(1);
  if (error) throw unavailable();
  const row = data?.[0];
  if (!row) return null;
  const visible = same(row.created_by, userId) && await may(row.home_id, userId, ['maintenance.view']);
  return { home: visible ? (await named([row.home_id]))[0] : null };
}

async function record(gig, userId, homeId, { review = null, showPrice = false } = {}) {
  if (!isUuid(homeId)) throw validation('home_id', 'Choose the home to save to.');
  // Named as for a stranger: everybody in the home reads it, and whoever joins later.
  const helper = gig.accepted_by ? await loadTaskPersonName(gig.accepted_by, null, []) : null;
  const { data, error } = await supabaseAdmin.rpc('gig_home_record', {
    p_gig_id: gig.id, p_actor_id: userId, p_home_id: homeId, p_helper: helper, p_show_price: showPrice, p_review: review,
  });
  if (error || !data) {
    logger.warn('gig.home_save_unavailable', { gigId: gig.id, error: error?.message });
    throw unavailable();
  }
  if (refusals[data.result]) throw refusals[data.result]();
  return data;
}

/** It is saved by now: a name that can't be read doesn't turn that into a no. */
const savedIn = async (homeId) => ({ saved: true, home: (await named([homeId]).catch(() => []))[0] || null });

/**
 * GET. Without `homeId`: { saved: true, home } once it is saved, or { saved: false, homes } to choose from (none: there
 * is nothing to offer). With it: every field that would be saved there, how many others can read it, and `review`, the
 * version of all that.
 */
async function preview({ userId, gigId, homeId = null }) {
  const gig = await finishedTask(gigId, userId);
  const entry = await savedEntry(gig.id, userId);
  if (entry) return entry.home ? { saved: true, home: entry.home } : { saved: false, homes: [] };
  if (!homeId) return { saved: false, homes: await writableHomes(userId) };
  const data = await record(gig, userId, homeId);
  if (data.result === 'saved') return savedIn(homeId);
  if (data.result !== 'preview' || !Number.isSafeInteger(data.other_readers)) throw unavailable();
  return { saved: false, home: (await named([homeId]))[0], review: data.review, service: data.service, done_at: data.done_at,
    done_by: data.done_by, price_cents: data.price_cents, other_readers: data.other_readers };
}

/** POST { save: true, home_id, review, show_price }: once, and only what was read. */
async function save({ userId, gigId, body }) {
  const known = ['save', 'home_id', 'review', 'show_price'];
  if (body?.save !== true || typeof body.review !== 'string' || !/^[0-9a-f]{64}$/.test(body.review)
    || ![undefined, true, false].includes(body.show_price) || Object.keys(body).some((key) => !known.includes(key))) {
    throw validation('review', 'Look at what would be saved, then save it.');
  }
  const gig = await finishedTask(gigId, userId);
  const data = await record(gig, userId, body.home_id, { review: body.review, showPrice: body.show_price === true });
  if (data.result !== 'saved') throw unavailable();
  return savedIn(body.home_id);
}

const answer = (act) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    return res.json(await act(req));
  } catch (err) {
    if (err?.statusCode) return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}) });
    logger.error('Saving a task to a home failed', { gigId: req.params.gigId, error: err?.message });
    return res.status(500).json({ error: 'We couldn’t do that right now. Please try again.', code: 'INTERNAL_ERROR' });
  }
};

module.exports = {
  preview,
  save,
  getRoute: answer((req) => preview({ userId: req.user.id, gigId: req.params.gigId, homeId: req.query.home_id || null })),
  postRoute: [contentCreationLimiter, answer((req) => save({ userId: req.user.id, gigId: req.params.gigId, body: req.body }))],
};
