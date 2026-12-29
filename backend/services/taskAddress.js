'use strict';

/**
 * From when the helper of an automatic booking reads where a task is, and what belongs to it (docs/product/deal-agent/21-hiring-hold-contract.md, section 8). Nobody has looked at such a booking yet: until
 * `Gig.address_from` the helper reads what they read before, the area. It is null for every booking by hand, and nothing changes there.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { timeWords } = require('./gigConfirm');

// Beside the exact point and the address, which utils/locationPrivacy.js keeps (resolveGigPrecision asks the same column).
const WITH_THE_ADDRESS = ['access_notes', 'special_instructions', 'pickup_address', 'dropoff_address', 'pickup_notes', 'dropoff_notes', 'remote_details', 'delivery_proof_qr', 'exact_zip', 'exact_address', 'exact_city', 'exact_state',
  'exact_location', 'pickup_location', 'dropoff_location', 'origin_home_id', 'origin_user_place_id', 'origin_place_id', 'geocode_place_id', 'ai_draft_json'];

// A booking that ended before release keeps a closed gate, even if its helper remains on the history.
// PostgreSQL returns 'infinity' for it. Only a known, finite release time may open an automatic booking.
function isHeldBack(gig, viewerId, now = Date.now()) {
  if (!viewerId || gig?.address_from == null || String(gig.accepted_by) !== String(viewerId)) return false;
  const opens = Date.parse(gig.address_from);
  return !Number.isFinite(opens) || opens > now || Date.parse(gig.cancelled_at) <= opens;
}

/** For a list that picked its columns without it: read for the tasks this person was picked for, before anything of the place is shown. Unread, those stay closed. */
async function fill(gigs, viewerId) {
  const mine = (gigs || []).filter((gig) => viewerId && String(gig.accepted_by) === String(viewerId) && gig.address_from === undefined);
  if (!mine.length) return gigs;
  const { data, error } = await supabaseAdmin.from('Gig').select('id, address_from').in('id', mine.map((gig) => gig.id));
  const known = new Map((data || []).map((row) => [row.id, row.address_from]));
  for (const gig of mine) gig.address_from = error || !known.has(gig.id) ? 'infinity' : known.get(gig.id);
  return gigs;
}
/** Takes out of a task's answer what comes with the address. */
function holdBack(shown) {
  for (const key of WITH_THE_ADDRESS) delete shown[key];
  require('./gigAnswers').hidePrivateAnswers(shown);
  return shown;
}
const laterLine = (gig) => !Number.isFinite(Date.parse(gig.address_from)) || Date.parse(gig.cancelled_at) <= Date.parse(gig.address_from)
  ? 'The private details of this booking are unavailable.'
  : `You read the rest with the address, from ${timeWords(gig.address_from)}.`;

module.exports = { isHeldBack, fill, holdBack, laterLine };
