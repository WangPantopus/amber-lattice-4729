'use strict';

/**
 * The write-back of a confirmed dispatch into the home's record (Real-World Dispatch, Stage 2).
 *
 * This is the stub: it records nothing. The dispatch engine calls `writeBack` right after a dispatch becomes
 * `confirmed` and again while it stays so; an answer of `skipped: 'stub'` leaves the dispatch `confirmed`, so the real
 * write-back gets its turn on a later read.
 *
 * @param {{ dispatch: object, actorId: string }} input  the Dispatch row at `confirmed`, and the requester who confirmed
 * @returns {Promise<{ home_log_id: string|null, skipped: string|null, customer: 'quote_rail'|'none', photos: number }>}
 */
async function writeBack() {
  return { home_log_id: null, skipped: 'stub', customer: 'none', photos: 0 };
}

module.exports = { writeBack, WRITE_BACK_VERSION: 1 };
