'use strict';

/**
 * Everything that is stored sealed for a home's sake, looked at as a whole (P35): the address of an order, the place a delivery photo was
 * taken, and the note on how to get in that a request on Dispatch has. What seals them is dispatch/sealing.js, one key for each purpose.
 *
 * Who a booking is for (a child, a pet) is kept the same way, and is one of them.
 *
 * For changing a key, and for the staff page that says how it stands. Counts and record ids come out of here, never what a text says.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const sealing = require('./dispatch/sealing');

const ORDERS = sealing.forPurpose('order_address');
const KINDS = [
  { kind: 'order_address', name: 'Addresses of orders', table: 'BusinessOrder', column: 'address_sealed', seal: ORDERS },
  { kind: 'delivery_place', name: 'Places of delivery photos', table: 'BusinessOrder', column: 'delivery_proof->>place', seal: ORDERS },
  { kind: 'booking_for_whom', name: 'Who bookings are for', table: 'Booking', column: 'for_whom->>sealed', seal: sealing.forPurpose('booking_for_whom') },
  { kind: 'access_note', name: 'Access notes', table: 'Dispatch', column: 'access_grant_encrypted', seal: sealing },
];
const PAGE = 200;

/** Every stored text of one kind, page after page: `each({ id, sealed })`. One that goes or comes meanwhile is no trouble. */
async function walk({ table, column }, each) {
  for (let after = null; ;) {
    let query = supabaseAdmin.from(table).select(`id, sealed:${column}`).not(column, 'is', null);
    if (after) query = query.gt('id', after);
    const { data, error } = await query.order('id').limit(PAGE);
    if (error) throw new Error(`sealed texts: ${error.message}`);
    for (const row of data) await each(row);
    if (data.length < PAGE) return;
    after = data[data.length - 1].id;
  }
}

/**
 * How every kind stands, and with `write` seals again what the key before sealed. Safe to stop, to repeat and to run twice at once: a text is
 * replaced only while it is the one that was read, and only by one that opens to the same words.
 * @returns {Promise<{ kind, name, key, current, older, unopened, moved, unopened_ids }[]>} `older` counts what still needs the key before.
 */
async function look({ write = false } = {}) {
  const found = [];
  for (const one of KINDS) {
    const sum = { kind: one.kind, name: one.name, key: one.seal.keysHere(), current: 0, older: 0, unopened: 0, moved: 0, unopened_ids: [] };

    await walk(one, async ({ id, sealed }) => {
      const state = one.seal.stateOf(sealed, id);
      if (state === 'unopened') sum.unopened_ids.push(id);
      if (state !== 'older' || !write || !one.seal.configured()) { sum[state] += 1; return; }
      const words = one.seal.open(sealed, id);
      const again = one.seal.seal(words, id);
      if (one.seal.open(again, id) !== words || one.seal.stateOf(again, id) !== 'current') throw new Error(`${one.kind} ${id}: what was sealed again doesn't open the same`);
      const { data: put, error } = await supabaseAdmin.rpc('reseal_private_text', { p_kind: one.kind, p_id: id, p_before: sealed, p_after: again });
      if (error) throw new Error(`${one.kind} ${id}: ${error.message}`);
      if (put) { sum.moved += 1; sum.current += 1; }
    });
    found.push(sum);
  }
  return found;
}

/** Whether the key before may go: nothing needs it and nothing is unexplained. */
const oldKeyMayGo = (found, keyName) => found.filter((one) => one.key.name === keyName).every((one) => one.key.now === 'set' && !one.older && !one.unopened);

module.exports = { look, oldKeyMayGo };
