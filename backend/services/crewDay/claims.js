'use strict';

/**
 * A claim on the room there is for new paid commitments (./paidRoutes.js), from the moment it is written until it is known what
 * became of it (docs/product/crew-day/README.md). Time alone never gives room back.
 *
 *  - Kept on the row it is for: `proposal.claim` for a home that reserves, `extra.claim` for extra work being approved:
 *    { mark, state, since, moved_at }.
 *  - `mark` is drawn by chance and new for each attempt. Every step is written only where it still stands: going to the bank,
 *    committing, giving back. Whoever settles an old claim takes its mark away first, so the server that wrote it can neither go
 *    to the bank nor commit any more, however late it wakes up.
 *  - `written`: no bank was asked, and none can be before the next step is written. Left alone for a minute it is given back.
 *  - `asking`: a bank was asked, or may have been. It is given back only once the bank has said what it has, and what it has is
 *    let go. Without an answer it goes on counting, for hours if it must.
 *  - One that was given back leaves `claim_ended` beside where it stood, { marks, became, at }, until the next attempt: a late answer
 *    that knows only an old mark reads what became of it. It is no claim, so nothing counts it and nothing waits for it.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const money = require('./money');

const { CrewDayError } = rules;
// Only when somebody looks after it. What is found then decides, never the time.
const LEFT_ALONE_MS = 60 * 1000;
const TRIES = 6;
const COLUMN = { home: 'proposal', extra: 'extra' };

const nowIso = () => new Date().toISOString();
/** Every mark an attempt had: its own, and those of whoever settled it. */
const marksOf = (claim) => [...(claim.marks || []), claim.mark];
const of = (booking, kind) => booking?.[COLUMN[kind]]?.claim || null;
/** What it is kept in, without it and without what became of the last one. */
function without(json) {
  const { claim: _claim, claim_ended: _ended, ...rest } = json || {};
  return Object.keys(rest).length ? rest : null;
}
const BUSY = () => new CrewDayError(409, 'CHANGED', 'Your card is being checked right now. Refresh in a moment to see where it stands.');
const UNSURE = () => new CrewDayError(503, 'HOLD_UNSURE', 'Your bank hasn\'t answered yet, so we can\'t say what became of your yes. We keep asking. Please try again in a few minutes.');

/** Writes `next(now)` where the row is still as read. `next` answers undefined to leave it. The row, or null when it was left. */
async function change(bookingId, kind, next) {
  for (let left = TRIES; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else changed the row */
    const now = await money.readBooking(bookingId);
    const claim = now ? next(now) : undefined;
    if (claim === undefined) return null;
    const done = await money.patch(bookingId, { [COLUMN[kind]]: { ...(without(now[COLUMN[kind]]) || {}), ...(claim ? { claim } : { claim_ended: { marks: marksOf(of(now, kind)), became: 'given_back', at: nowIso() } }) } }, (q) => q.eq('updated_at', now.updated_at));
    if (done) return done;
    /* eslint-enable no-await-in-loop */
  }
  throw store.unavailable('claim_write', new Error('it kept changing'));
}
/** The same, only where this mark still stands. */
const under = (bookingId, kind, mark, next) => change(bookingId, kind, (now) => { const claim = of(now, kind); return claim?.mark === mark ? next(claim) : undefined; });

/** A new claim, where `may(now)` and none stands: its mark. */
async function write(bookingId, kind, may) {
  const mark = crypto.randomUUID();
  const at = nowIso();
  const done = await change(bookingId, kind, (now) => (!of(now, kind) && may(now) ? { mark, state: 'written', since: at, moved_at: at } : undefined));
  if (!done) throw BUSY();
  return mark;
}
/** The last step before a bank is asked: the row as it is then, or null when the mark is gone. */
const asking = (bookingId, kind, mark) => under(bookingId, kind, mark, (claim) => ({ ...claim, state: 'asking', moved_at: nowIso() }));
const giveBack = (bookingId, kind, mark) => under(bookingId, kind, mark, () => null);
/** Whoever commits does it only where this still holds. */
const stands = (kind, mark) => (q) => q.eq(`${COLUMN[kind]}->claim->>mark`, mark);

/**
 * What became of a claim: 'none' (there is none), 'free' (given back), 'busy' (somebody is at it) or 'unknown' (the bank doesn't say,
 * and it goes on counting). `mine`: the mark of the attempt that asks this about itself, which is over.
 */
async function settle(bookingId, kind, { mine = null } = {}) {
  const booking = await money.readBooking(bookingId);
  const claim = of(booking, kind);
  if (!claim) return 'none';
  const own = mine === claim.mark;
  if (mine && !own) return 'busy';
  if (!own && claim.moved_at && Date.now() - Date.parse(claim.moved_at) < LEFT_ALONE_MS) return 'busy';
  if (claim.state === 'written') return await giveBack(bookingId, kind, claim.mark) ? 'free' : 'busy';
  if (!own && money.claimLive(booking.hold_claimed_at)) return 'busy';
  // From here on whoever wrote it can do nothing with it, and what a bank said yes to meanwhile is let go by both.
  const mark = crypto.randomUUID();
  const fenced = await under(bookingId, kind, claim.mark, (was) => ({ ...was, mark, marks: marksOf(was), moved_at: nowIso() }));
  if (!fenced) return 'busy';
  if (await money.allKnown(fenced, kind === 'extra' ? { cents: fenced.extra.amount_cents, since: claim.since, fenced: true } : {})) return await giveBack(bookingId, kind, mark) ? 'free' : 'busy';
  await under(bookingId, kind, mark, (was) => ({ ...was, moved_at: null }));
  return 'unknown';
}
/** What a row that was read says of an attempt's mark: 'stands', 'given_back', or null when the row knows nothing of it. */
function became(booking, kind, mark) {
  const claim = of(booking, kind);
  if (claim && marksOf(claim).includes(mark)) return 'stands';
  const ended = booking?.[COLUMN[kind]]?.claim_ended;
  return ended?.marks?.includes(mark) ? ended.became : null;
}
/** Before the same home tries again. */
async function mustBeSettled(bookingId, kind) {
  const became = await settle(bookingId, kind);
  if (became === 'busy') throw BUSY();
  if (became === 'unknown') throw UNSURE();
}

/** Every minute: claims that were left, the ones looked at longest ago first. */
async function run() {
  const result = { claims_settled: 0, claims_unknown: 0 };
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('id, proposal, extra').or('proposal->claim.not.is.null,extra->claim.not.is.null').order('updated_at').limit(100);
  if (error) throw store.unavailable('claims', error);
  for (const booking of data || []) {
    for (const kind of Object.keys(COLUMN).filter((one) => of(booking, one))) {
      try {
        const became = await settle(booking.id, kind); // eslint-disable-line no-await-in-loop -- few
        if (became === 'free') result.claims_settled += 1;
        if (became === 'unknown') result.claims_unknown += 1;
      } catch (err) {
        logger.warn('crewDay.claim_later', { bookingId: booking.id, error: err.message });
      }
    }
  }
  return result;
}

module.exports = { of, without, write, asking, giveBack, stands, became, settle, mustBeSettled, UNSURE, run };
