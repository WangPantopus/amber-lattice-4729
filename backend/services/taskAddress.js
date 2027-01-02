'use strict';

/**
 * From when a helper reads where a task is, and what belongs to it. Two things can hold it back, and both must be over:
 *   - Pantopus booked them by itself (docs/product/deal-agent/21-hiring-hold-contract.md, section 8). Nobody has looked at such a booking yet: until
 *     `Gig.address_from` the helper reads what they read before, the area. It is null for every booking by hand.
 *   - A Need now task whose money isn't held (docs/product/gigs-set-prices/README.md): the helper has it at once, and the address once the amount is
 *     held on the poster's card. The payment itself is asked, because `Gig.payment_status` follows it a moment later.
 * What wasn't read stays closed.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { timeWords } = require('./gigConfirm');

// Beside the exact point and the address, which utils/locationPrivacy.js keeps (resolveGigPrecision asks the same column).
const WITH_THE_ADDRESS = ['access_notes', 'special_instructions', 'pickup_address', 'dropoff_address', 'pickup_notes', 'dropoff_notes', 'remote_details', 'delivery_proof_qr', 'exact_zip', 'exact_address', 'exact_city', 'exact_state',
  'exact_location', 'pickup_location', 'dropoff_location', 'origin_home_id', 'origin_user_place_id', 'origin_place_id', 'geocode_place_id', 'ai_draft_json'];

// The money is held, or was charged. A payment that isn't here (being held, refused, let go) keeps the address closed.
const MONEY_STANDS = ['authorized', 'capture_pending', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full', 'disputed'];
// Whether the money lets it open, as `fill` found out. A symbol, so that it never leaves with a task's answer.
const MONEY = Symbol('whether the money of a task is held');
const isNeedNow = (gig) => require('./gigPriceRules').priceStyle(gig) === 'need_now';
const isHelper = (gig, viewerId) => Boolean(viewerId && gig) && String(gig.accepted_by) === String(viewerId);

function moneyStands({ price, payment_id: paymentId, started_at: startedAt, payment }) {
  // Work that has started had its money held (POST /:gigId/start asks for it), and the helper has been there: a hold that ends on a long job takes nothing back.
  if (startedAt) return true;
  // Nothing to hold: it opens as it is taken.
  if (!paymentId) return price != null && Number(price) === 0;
  // A hold whose day has passed can't be charged any more, also while the payment still says "authorized" because nobody has heard of it yet.
  if (payment?.payment_status === 'authorized' && Date.parse(payment.authorization_expires_at) <= Date.now()) return false;
  // A hold that is let go waits in the same state as money that goes back: only the second was ever charged.
  return MONEY_STANDS.includes(payment?.payment_status) || (payment?.payment_status === 'refund_pending' && Boolean(payment.captured_at));
}

// A booking that ended before release keeps a closed gate, even if its helper remains on the history.
// PostgreSQL returns 'infinity' for it. Only a known, finite release time may open an automatic booking.
function waitsForItsTime(gig, now) {
  if (gig.address_from == null) return false;
  const opens = Date.parse(gig.address_from);
  return !Number.isFinite(opens) || opens > now || Date.parse(gig.cancelled_at) <= opens;
}
const waitsForMoney = (gig) => gig[MONEY] !== true && (gig[MONEY] === false || gig.engagement_mode === undefined || isNeedNow(gig));

function isHeldBack(gig, viewerId, now = Date.now()) {
  return isHelper(gig, viewerId) && (waitsForItsTime(gig, now) || waitsForMoney(gig));
}

/** Before anything of the place is shown: what a list or a page didn't read, for the tasks this person was picked for. Unread, those stay closed. */
async function fill(gigs, viewerId) {
  const mine = (gigs || []).filter((gig) => isHelper(gig, viewerId)
    && (gig.address_from === undefined || (gig[MONEY] === undefined && (gig.engagement_mode === undefined || isNeedNow(gig)))));
  if (!mine.length) return gigs;
  const { data, error } = await supabaseAdmin.from('Gig')
    .select('id, address_from, engagement_mode, price, payment_id, started_at, payment:Payment!gig_payment_id_fkey(payment_status, captured_at, authorization_expires_at)').in('id', mine.map((gig) => gig.id));
  const known = new Map((error ? [] : data || []).map((row) => [row.id, row]));
  for (const gig of mine) {
    const row = known.get(gig.id);
    gig.address_from = row ? row.address_from : gig.address_from ?? 'infinity';
    gig[MONEY] = Boolean(row) && (!isNeedNow(row) || moneyStands(row));
  }
  return gigs;
}
/** Takes out of a task's answer what comes with the address. */
function holdBack(shown) {
  for (const key of WITH_THE_ADDRESS) delete shown[key];
  require('./gigAnswers').hidePrivateAnswers(shown);
  return shown;
}
const UNAVAILABLE = 'The private details of this booking are unavailable.';
/** Why a helper doesn't read the rest yet, in place of it. */
function laterLine(gig, now = Date.now()) {
  if (waitsForItsTime(gig, now)) {
    return !Number.isFinite(Date.parse(gig.address_from)) || Date.parse(gig.cancelled_at) <= Date.parse(gig.address_from)
      ? UNAVAILABLE : `You read the rest with the address, from ${timeWords(gig.address_from)}.`;
  }
  return gig.status === 'assigned' ? 'You see the address as soon as the money is held.' : UNAVAILABLE;
}

module.exports = { isHeldBack, fill, holdBack, laterLine };
