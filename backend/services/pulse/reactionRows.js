'use strict';

// One read of `post_reaction_counts` for readers that ask for the same posts at the same moment. A page of posts or
// Moments shows each one's reactions twice over for a reader with `pulse_reinvented` on (as emoji, and as the five
// signals), and both are made from the same rows: the two reads went out side by side with the same ids. They now
// share one. Nothing is kept once the read has answered.

const supabaseAdmin = require('../../config/supabaseAdmin');

const inFlight = new Map();

/** The RPC's own answer, { data, error }, for these post ids. */
function reactionRows(ids) {
  const key = [...ids].sort().join(',');
  const waiting = inFlight.get(key);
  if (waiting) return waiting;
  const read = Promise.resolve(supabaseAdmin.rpc('post_reaction_counts', { p_post_ids: ids }))
    .finally(() => inFlight.delete(key));
  inFlight.set(key, read);
  return read;
}

module.exports = { reactionRows };
