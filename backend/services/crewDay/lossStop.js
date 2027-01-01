'use strict';

/**
 * The memory of the pilot's loss stop (docs/product/crew-day/README.md). The sum itself is added up afresh each time (./paidRoutes.js);
 * what can't be added up afresh is that it once reached its limit, after money came back. That is written down the moment it is seen,
 * by every step that takes money and by the clock each minute, as events for staff: 'reached', then 'under', then maybe 'reached' again.
 *
 *  - Nothing here is ever changed or taken away, so the events are the history of the stop.
 *  - Each event's id comes from the one before it and its state. Two servers that see the same thing at once write it once.
 *  - They stand on a day of a business that has a payment, where there is one: such a business and its days can't be deleted.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const store = require('./store');

const KIND = 'loss_limit';
const idAfter = (last, state) => {
  const hex = crypto.createHash('sha256').update(`crew-day-loss:${last?.id || 'first'}:${state}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/** All of it, the newest first: [{ id, state, at, loss_cents, recovered_cents, limit_cents }]. */
async function history() {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, data, created_at').eq('kind', KIND).order('created_at', { ascending: false }).limit(200);
  if (error) throw store.unavailable('loss_stop', error);
  return (data || []).map((e) => ({ id: e.id, at: e.created_at, state: e.data.state, loss_cents: e.data.loss_cents, recovered_cents: e.data.recovered_cents, limit_cents: e.data.limit_cents }));
}

/** The day it is written on: one with a loss, else one of a business with a payment, else the oldest there is. */
async function dayFor(losses) {
  const own = losses.find((one) => one.day_id);
  if (own) return own.day_id;
  const first = async (query) => {
    const { data, error } = await query.order('created_at').limit(1).maybeSingle();
    if (error) throw store.unavailable('loss_stop_day', error);
    return data?.id || null;
  };
  const crews = [...new Set(losses.map((one) => one.business_user_id).filter(Boolean))];
  return (crews.length && await first(supabaseAdmin.from('CrewDay').select('id').in('business_user_id', crews))) || first(supabaseAdmin.from('CrewDay').select('id').neq('status', 'draft'));
}

/**
 * Writes down what changed since the newest of `past`, which was read BEFORE the sum was added up. `now`: { loss_cents, recovered_cents,
 * limit_cents, losses }. Answers the history as it is then. While the sum is at its limit everything new is refused anyway, written
 * down or not; below it nothing opens until 'under' stands.
 */
async function note(past, now) {
  const last = past[0] || null;
  const state = now.loss_cents >= now.limit_cents ? 'reached' : 'under';
  if (last ? last.state === state : state === 'under') return past;
  const day = await dayFor(now.losses);
  if (!day) {
    // Only a street's link was ever paid, and there is no day to open or reserve either. It is written with the first one there is.
    logger.error('crewDay.loss_stop_unwritten', { state });
    return past;
  }
  const id = idAfter(last, state);
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ id, crew_day_id: day, actor_role: 'system', kind: KIND, visible_to: 'operator',
    data: { state, loss_cents: now.loss_cents, recovered_cents: now.recovered_cents, limit_cents: now.limit_cents } });
  if (error && error.code !== '23505') throw store.unavailable('loss_stop_write', error);
  if (!error) logger.warn('crewDay.loss_stop', { state, loss_cents: now.loss_cents, limit_cents: now.limit_cents });
  // Read back: nothing opens on a memory that isn't there.
  const written = await history();
  if (!written.some((one) => one.id === id)) throw store.unavailable('loss_stop_unread', new Error(`${state} was not kept`));
  return written;
}

module.exports = { history, note };
