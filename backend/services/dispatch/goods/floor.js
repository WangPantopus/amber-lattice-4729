'use strict';

/**
 * The standing price floor of an item for sale (spec §4 Sub-Wave 2C: "seller sets one standing price floor
 * (`AgentRule`)"; contract addendum 2C.3). One `AgentRule` row of kind `item_floor` an item. Policy code reads it
 * when an offer arrives: an offer under the floor is turned away at once, kindly, and the owner never hears of it.
 * The model never decides this and never sees the floor; no serializer returns it to anyone but the owner.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const { fail, isUuid } = require('../errors');
const { LIMITS } = require('./policy');

const KIND = 'item_floor';
const FIELDS = 'id, user_id, home_id, kind, summary, config, enabled, paused_reason, run_count, updated_at';
const KEPT = 50;
const dollars = (cents) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

/** The floor's row for an item, or null. Throws when it cannot be read (a caller must not guess a floor). */
async function readFloor(dispatchId) {
  const { data, error } = await supabaseAdmin.from('AgentRule').select(FIELDS)
    .eq('kind', KIND).eq('config->>dispatch_id', dispatchId).maybeSingle();
  if (error) throw new Error(`Floor read failed: ${error.message}`);
  return data || null;
}

/** The floor in cents: the owner's, or the asking price when they set none. */
function floorCents(rule, askCents) {
  const own = rule?.enabled ? Number(rule.config?.floor_cents) : NaN;
  return Number.isSafeInteger(own) && own > 0 ? Math.min(own, askCents) : askCents;
}

const summaryFor = (title, cents) => `Turn away offers under ${dollars(cents)} for '${String(title).slice(0, 120)}'`.slice(0, 200);

/**
 * Sets (or changes) an item's floor. `floorCentsWanted` null means "the asking price".
 * → the row. Throws the engine's refusal (400 VALIDATION, `floor_cents`) for a floor out of range.
 */
async function setFloor({ dispatchId, ownerId, homeId, title, askCents, floorCentsWanted = null }) {
  // A floor always names its item: the one-floor-an-item index cannot see a row that names none.
  if (!isUuid(dispatchId)) throw new Error('A floor needs its item');
  const wanted = floorCentsWanted == null ? null : Number(floorCentsWanted);
  if (wanted != null && !(Number.isSafeInteger(wanted) && wanted >= LIMITS.min_price_cents && wanted <= askCents)) {
    throw fail(400, 'VALIDATION', 'The lowest price you would take is between $5 and your asking price.', { field: 'floor_cents' });
  }
  const at = new Date().toISOString();
  const existing = await readFloor(dispatchId);
  const config = { ...(existing?.config || {}), dispatch_id: dispatchId, floor_cents: wanted };
  const fields = { summary: summaryFor(title, wanted ?? askCents), config, enabled: true, paused_reason: null, updated_at: at };
  if (existing) {
    const { data, error } = await supabaseAdmin.from('AgentRule').update(fields).eq('id', existing.id).select(FIELDS).single();
    if (error) throw new Error(`Floor save failed: ${error.message}`);
    return data;
  }
  const { data, error } = await supabaseAdmin.from('AgentRule')
    .insert({ user_id: ownerId, home_id: homeId || null, kind: KIND, ...fields, created_at: at }).select(FIELDS).single();
  // Two saves at once: the unique index keeps one row, and that row is the answer.
  if (error && error.code === '23505') return readFloor(dispatchId);
  if (error) throw new Error(`Floor save failed: ${error.message}`);
  return data;
}

/** When this person may next offer under the asking price, or null when they may now. */
function offerAgainAt(rule, personId, now = Date.now()) {
  const last = Date.parse(rule?.config?.turned_away?.[personId]);
  if (!Number.isFinite(last)) return null;
  const again = last + LIMITS.retry_under_ask_hours * 60 * 60 * 1000;
  return again > now ? new Date(again).toISOString() : null;
}

const TRY_MS = 5000;
/**
 * One price under the asking price is looked at at a time, for one person: several sent in the same moment would tell where the floor is by which
 * of them are turned away. Notes the try before anything about the price is answered. → the rule as it is then, or null while another try of theirs
 * is being looked at
 */
async function takeTurn(rule, personId, now = Date.now()) {
  let current = rule;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const trying = Object.fromEntries(Object.entries(current.config?.trying || {}).filter(([, at]) => now - Date.parse(at) < TRY_MS));
    if (trying[personId]) return null;
    const { data, error } = await supabaseAdmin.from('AgentRule')
      .update({ config: { ...current.config, trying: { ...trying, [personId]: new Date(now).toISOString() } }, updated_at: new Date().toISOString() })
      .eq('id', current.id).eq('updated_at', current.updated_at).select(FIELDS).maybeSingle();
    if (error) throw new Error(`Floor try not noted: ${error.message}`);
    if (data) return data;
    // Somebody else's offer, or the owner's change, came first: read again.
    current = await readFloor(rule.config.dispatch_id);
    if (!current) return null;
  }
  return null;
}

/** A try that failed before anything was answered about its price: their next one doesn't wait for it. Never throws. */
async function giveTurnBack(rule, personId) {
  try {
    const mine = rule.config.trying[personId];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await readFloor(rule.config.dispatch_id);
      if (!current || current.config?.trying?.[personId] !== mine) return;
      const { [personId]: _over, ...trying } = current.config.trying;
      const { data, error } = await supabaseAdmin.from('AgentRule').update({ config: { ...current.config, trying }, updated_at: new Date().toISOString() })
        .eq('id', current.id).eq('updated_at', current.updated_at).select('id').maybeSingle();
      if (error) throw new Error(error.message);
      if (data) return;
    }
  } catch (err) {
    logger.warn('dispatch.goods.turn_not_given_back', { ruleId: rule.id, error: err.message });
  }
}

/**
 * Notes that an offer under the floor was turned away: only the person and the time (never the amount), the newest
 * fifty, for the wait before another offer under the asking price. Never throws: the offer was already answered.
 */
async function noteTurnedAway(rule, personId, now = Date.now()) {
  if (!rule) return;
  const entries = Object.entries({ ...(rule.config?.turned_away || {}), [personId]: new Date(now).toISOString() })
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1])).slice(0, KEPT);
  const { error } = await supabaseAdmin.from('AgentRule')
    .update({ config: { ...rule.config, turned_away: Object.fromEntries(entries) }, run_count: (rule.run_count || 0) + 1, updated_at: new Date(now).toISOString() })
    .eq('id', rule.id);
  if (error) logger.warn('dispatch.goods.floor_note_failed', { ruleId: rule.id, error: error.message });
}

/** The item closed: its floor stops, and who was turned away is forgotten. Never throws. */
async function endFloor(dispatchId) {
  try {
    const rule = await readFloor(dispatchId);
    if (!rule) return;
    const { turned_away: _gone, trying: _tried, ...config } = rule.config || {};
    const { error } = await supabaseAdmin.from('AgentRule')
      .update({ enabled: false, paused_reason: 'ended', config, updated_at: new Date().toISOString() }).eq('id', rule.id);
    if (error) throw new Error(error.message);
  } catch (err) {
    logger.warn('dispatch.goods.floor_end_failed', { dispatchId, error: err.message });
  }
}

module.exports = { KIND, readFloor, floorCents, setFloor, offerAgainAt, takeTurn, giveTurnBack, noteTurnedAway, endFloor, summaryFor };
