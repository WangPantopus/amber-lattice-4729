'use strict';

/**
 * Who may call whom. The one place that decides: a start and an answer both ask here, and nothing is kept, so a block or
 * an ended connection counts from that moment.
 *
 * For now: two people's own accounts, connected to each other, with no block either way. To let more people call
 * (someone hired for a task, a business), widen canCall.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');

function unavailable() {
  return Object.assign(new Error('Calls are not available right now. Please try again.'), { status: 503, code: 'UNAVAILABLE' });
}

/** True when a may call b. Throws (503) when it can't be read: never a yes by default. */
async function canCall(a, b) {
  if (!a || !b || String(a).toLowerCase() === String(b).toLowerCase()) return false;
  const either = (from, to) => `and(${from}.eq.${a},${to}.eq.${b}),and(${from}.eq.${b},${to}.eq.${a})`;
  const [accounts, connection, block] = await Promise.all([
    supabaseAdmin.from('User').select('id, account_type').in('id', [a, b]),
    supabaseAdmin.from('Relationship').select('id').eq('status', 'accepted').or(either('requester_id', 'addressee_id')).limit(1),
    supabaseAdmin.from('UserBlock').select('id').or(either('blocker_user_id', 'blocked_user_id')).limit(1),
  ]);
  if (accounts.error || connection.error || block.error) throw unavailable();
  return accounts.data.length === 2 && accounts.data.every((account) => account.account_type === 'individual')
    && connection.data.length > 0 && block.data.length === 0;
}

module.exports = { canCall, unavailable };
