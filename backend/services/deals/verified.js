'use strict';

/**
 * Pantopus books a helper by itself only when both, whoever hires and whoever is hired, have a verified home and a verified identity (the founder, December 27, 2026; docs/product/deal-agent/21-hiring-hold-contract.md,
 * section 3). What somebody lacks is said here and nowhere else: on the permission's page, before each step of a booking, and for a helper's own "Handle everything". The database asks the same once more
 * (hiring_lacks). What can't be read is neither: it throws, and is asked again. Nobody hears it of the other one.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const homes = require('../dispatch/homes');
const personIdentity = require('../personIdentity');
const { currentOccupancy, NON_RESIDENT_ROLES, resolveHomeRole } = require('../../utils/homeAccessPolicy');

const NOT_VERIFIED = 'NOT_VERIFIED';
const SAID = {
  poster: 'To let Pantopus hire for you, we first need to know who you are and where you live. The same goes for everybody you can be matched with.',
  helper: 'To let Pantopus say yes to jobs for you, we first need to know who you are and where you live. The same goes for everybody you can be matched with.',
};
const homeRow = (state, mark, { line = null, button = null } = {}) => ({ kind: 'home', title: 'Your home', state, mark, line, button });
const VERIFY = (homeId) => ({ label: 'Verify my home', action: 'verify_home', home_id: homeId });

/** Where the way to a verified home stands: none, one that isn't verified, one that is being looked at, or done. */
async function homeNeed(userId) {
  if ((await homes.verifiedHomeIds(userId)).length) return homeRow('done', 'Verified');
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('home_id, verification_status, role, role_base, is_active, start_at, access_start_at, end_at, access_end_at').eq('user_id', userId).eq('is_active', true).order('created_at', { ascending: true }).limit(20);
  if (error) throw new Error(`Homes read failed: ${error.message}`);
  const mine = data.find((one) => {
    const role = resolveHomeRole(one);
    return currentOccupancy(one) && role && !NON_RESIDENT_ROLES.has(role) && role !== 'restricted_member';
  });
  if (!mine) return homeRow('missing', 'Not verified yet', { button: { label: 'Add my home', action: 'add_home' } });
  const [{ data: cards, error: unread }, document] = await Promise.all([supabaseAdmin.from('HomePostcardCode').select('id').eq('home_id', mine.home_id).eq('user_id', userId).eq('status', 'pending').gt('expires_at', new Date().toISOString()).limit(1), require('../homeFastCheckService').documentInReview(mine.home_id, userId)]);
  if (unread) throw new Error(`Postcards read failed: ${unread.message}`);
  if (document) return homeRow('checking', 'Being checked', { line: 'A person at Pantopus is looking at your document.' });
  if (cards.length) return homeRow('checking', 'Being checked', { line: 'Your postcard is on its way. Enter its code when it comes.', button: VERIFY(mine.home_id) });
  return homeRow('not_verified', 'Not verified yet', { button: VERIFY(mine.home_id) });
}

/** Both rows, home first. One button at most: the next step that they can take. */
async function needsOf(userId) {
  const [home, identity] = await Promise.all([homeNeed(userId), personIdentity.need(userId)]);
  return [home, home.button ? { ...identity, button: null } : identity];
}
const lacks = (needs) => needs.some((one) => one.state !== 'done');
/** Why Pantopus can't match them by itself: { code, line, fix, needs }, or null. `side`: poster or helper. */
async function refusal(userId, side) {
  const needs = await needsOf(userId);
  return lacks(needs) ? { code: NOT_VERIFIED, line: SAID[side], fix: 'verify', needs } : null;
}
/** Only whether they have both. */
const hasBoth = async (userId) => !lacks(await needsOf(userId));

module.exports = { NOT_VERIFIED, SAID, needsOf, refusal, hasBoth };
