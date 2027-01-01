'use strict';

/**
 * "Go to": the places in Pantopus a search asks for ("my receipts", "when is garbage day?"), for one person. The words are
 * read first (match.js) and only then the person: their switches, homes and businesses, and only what a found row needs.
 * A row whose screen would refuse them is left out, by the permission that screen's own route asks for.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isLaunchFeatureEnabled, aroundYouEnabled } = require('../../utils/featureFlags');
const { isFeatureEnabled } = require('../featureFlagService');
const homeAccess = require('../../utils/homePermissions');
const { homeNameFor } = require('../../utils/homeMailAccess');
const businessAccess = require('../../utils/businessPermissions');
const { getAllSeatsForUser } = require('../../utils/seatPermissions');
const { resolveLocation } = require('../context/locationResolver');
const propertyRecords = require('../../config/propertyRecords');
const similarHomes = require('../propertyRecords/similarHomes');
const homeRecords = require('../propertyRecords/homeRecord');
const mailStamps = require('../mailStamps');
const { DESTINATIONS } = require('./destinations');
const { matcher } = require('./match');
const { notEndedYet } = require('../../utils/homeAccessPolicy');

const ROWS = 3;
// More homes or businesses than this and their names are the way to choose, not a search row each.
const PLACES = 3;

const find = matcher(DESTINATIONS);
const byKey = new Map(DESTINATIONS.map((row) => [row.key, row]));

/** Read once however many rows ask for it. */
function once(read) {
  let answer;
  return () => (answer ??= read());
}

/** The homes a person lives in, their default first, each with what they may open there. `most`: how many of them. */
async function homesOf(userId, most = PLACES) {
  const [{ data, error }, location] = await Promise.all([
    supabaseAdmin.from('HomeOccupancy').select('home_id, verification_status, verification_source, home:home_id(id, name, address, created_by_user_id)')
      .eq('user_id', userId).eq('is_active', true).or(notEndedYet()).limit(10),
    resolveLocation(userId).catch(() => null),
  ]);
  if (error) throw new Error(`Homes read failed: ${error.message}`);
  const homes = [...new Map((data || []).filter((row) => row.home?.id).map((row) => [row.home.id, { ...row.home, name: homeNameFor(userId, row.home, row) }])).values()];
  const first = homes.some((home) => home.id === location?.homeId) ? location.homeId : homes[0]?.id;
  homes.sort((a, b) => Number(b.id === first) - Number(a.id === first));
  return Promise.all(homes.slice(0, most).map(async (home) => {
    const access = await homeAccess.getUserAccess(home.id, userId);
    return {
      id: home.id, name: home.name || home.address || 'Your home', isDefault: home.id === first,
      proven: access.hasAccess, isOwner: access.hasAccess && access.isOwner,
      rents: access.hasAccess && (access.effective_role_base || access.role_base) === 'lease_resident',
      permissions: new Set(access.hasAccess ? access.permissions : []),
    };
  }));
}

/** The businesses a person runs or works at, each with what they may open there. */
async function businessesOf(userId) {
  let teams = (await getAllSeatsForUser(userId)).map((seat) => ({ id: seat.business_user_id, name: seat.business_name }));
  if (!teams.length) {
    const { data, error } = await supabaseAdmin.from('BusinessTeam')
      .select('business_user_id, business:business_user_id(name, username)').eq('user_id', userId).eq('is_active', true).limit(10);
    if (error) throw new Error(`Businesses read failed: ${error.message}`);
    teams = (data || []).map((row) => ({ id: row.business_user_id, name: row.business?.name || row.business?.username }));
  }
  const found = await Promise.all(teams.slice(0, PLACES).map(async (team) => {
    const access = await businessAccess.getUserAccess(team.id, userId);
    return access.hasAccess && { id: team.id, name: team.name || 'Your business', isOwner: access.isOwner, permissions: new Set(access.permissions) };
  }));
  return found.filter(Boolean);
}

/** Whether Money gathers a business's invoices and payouts, as its own page decides it (GET …/money). */
async function moneyHubOn(businessId) {
  const on = await Promise.all(['business_pay_links', 'business_statement'].map((name) => isFeatureEnabled(name, String(businessId))));
  return on.some(Boolean);
}

/** Whether the county's value of their default home can be compared with others on its street, as the Money page shows it. */
async function hasTaxComparison(reads) {
  const home = propertyRecords.enabled() && (await reads.homes()).find((one) => one.isDefault && one.isOwner);
  if (!home) return false;
  const { data, error } = await supabaseAdmin.from('Home').select('*').eq('id', home.id).maybeSingle();
  if (error || !data) return false;
  return Boolean(await similarHomes.forHome(data, await homeRecords.liveCopy(data)));
}

function readerFor(user) {
  return { homes: once(() => homesOf(user.id)), businesses: once(() => businessesOf(user.id)) };
}

/** Whether everything a row waits for is on. `business`: the one the row would open, for what is switched per business. */
async function isOn(row, user, reads, business) {
  for (const need of row.when || []) {
    if (need.launch && !isLaunchFeatureEnabled(need.launch)) return false;
    if (need.flag && !await isFeatureEnabled(need.flag, { id: user.id, role: user.role || null })) return false;
    if (need.around && !aroundYouEnabled()) return false;
    if (need.stamps && !mailStamps.enabled()) return false;
    if (need.tax && !await hasTaxComparison(reads)) return false;
    if (need.moneyHub && !(business && await moneyHubOn(business.id))) return false;
    if (need.hasBusiness && !(await reads.businesses()).length) return false;
  }
  return true;
}

const OPENS_HOME = {
  lives: () => true,
  proven: (home) => home.proven,
  owner: (home) => home.isOwner,
  payer: (home) => home.isOwner || home.rents,
  unproven: (home) => !home.proven,
};
const homeOpens = (row, home) => (Array.isArray(row.home) ? row.home.some((permission) => home.permissions.has(permission))
  : OPENS_HOME[row.home](home));

const shown = (row, more = {}) => ({ key: row.key, icon: row.icon, title: row.title, detail: row.detail || '', path: row.path, ...more });

/** A home's row for each home of theirs that opens it; the step before it for somebody who has no home yet. */
async function homeRows(row, reads) {
  const homes = await reads.homes();
  if (!homes.length) {
    const add = byKey.get('add_home');
    return [shown(add, { detail: row.needed ? `First step for ${row.needed}` : add.detail })];
  }
  const opens = homes.filter((home) => (!row.default || home.isDefault) && homeOpens(row, home));
  if (!opens.length && row.needed && homes.every((home) => !home.proven)) {
    const [home] = homes;
    const verify = byKey.get('verify_address');
    return [shown(verify, { detail: `First step for ${row.needed}`, path: verify.path(home.id), home_id: home.id })];
  }
  return opens.map((home) => shown(row, {
    detail: homes.length > 1 ? home.name : row.detail, path: typeof row.path === 'function' ? row.path(home.id) : row.path, home_id: home.id,
  }));
}

/** A business's row for each business of theirs that opens it. "My business" of somebody without one is adding it. */
async function businessRows(row, user, reads) {
  const businesses = await reads.businesses();
  if (!businesses.length) return row.key === 'biz_home' ? [shown(byKey.get('add_business'))] : [];
  const rows = await Promise.all(businesses.map(async (business) => {
    const may = row.business === 'team' || business.isOwner || row.business.some((permission) => business.permissions.has(permission));
    if (!may || !await isOn(row, user, reads, business)) return null;
    return shown(row, { title: row.title.replace('{name}', business.name), detail: row.detail || business.name, path: row.path(business.id), business_id: business.id });
  }));
  return rows.filter(Boolean);
}

async function rowsOf(row, user, reads) {
  try {
    if (row.business) return await businessRows(row, user, reads);
    if (!await isOn(row, user, reads)) return [];
    return row.home ? await homeRows(row, reads) : [shown(row)];
  } catch (err) {
    // One that couldn't be read is left out; the others are still right.
    logger.warn('go_to.row_failed', { key: row.key, error: err.message });
    return [];
  }
}

/**
 * @param {{ id: string, role?: string }} user
 * @param {string} text  what they typed
 * @returns {Promise<{ key: string, icon: string, title: string, detail: string, path: string, home_id?: string, business_id?: string }[]>}
 */
async function goTo(user, text) {
  const found = find(text);
  if (!found.length) return [];
  const reads = readerFor(user);
  const rows = (await Promise.all(found.map(({ row }) => rowsOf(row, user, reads)))).flat();
  const seen = new Set();
  return rows.filter(({ path }) => !seen.has(path) && seen.add(path)).slice(0, ROWS);
}

module.exports = { goTo, homesOf };
