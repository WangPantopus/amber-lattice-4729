/**
 * Somebody deletes their account: the money kept under it, in one place for the whole deletion (routes/users.js, DELETE /account).
 * An account with any payment is refused before this is asked, so a payment seen here began while the deletion ran: it may still
 * be taken, and no Payment or Refund is ever deleted. The wallet's lines and the payouts there at the start go with the account.
 * One that came since (a reward, a refund, a withdrawal) is somebody's money on its way, and stops the deletion.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const shared = require('./businessMoney/shared');

const LEDGERS = ['WalletTransaction', 'Payout'];
/** As the wallet's own rule (walletService): sent, but Stripe's transfer isn't recorded yet. Its job records it or gives it back. */
const isUnderWay = (line) => line.type === 'withdrawal' && !line.stripe_transfer_id && line.status !== 'reversed';

const readAll = (table, columns, userId) => shared.readAllRows((from, to) => supabaseAdmin.from(table)
  .select(columns, { count: 'exact' }).eq('user_id', userId).order('id').range(from, to));

/**
 * What is there at the start of the deletion. Throws when it can't be read.
 * @returns {Promise<{ underWay: number, cameSince: () => Promise<string|null>, erase: () => Promise<void> }>}
 *   underWay: withdrawals still being sent. cameSince: the table in which money showed up since, or null.
 *   erase: the wallet's lines and the payouts that were there at the start, and no others.
 */
async function atStart(userId) {
  const lines = await readAll('WalletTransaction', 'id, type, status, stripe_transfer_id', userId);
  const known = {
    WalletTransaction: new Set(lines.map((line) => line.id)),
    Payout: new Set((await readAll('Payout', 'id', userId)).map((payout) => payout.id)),
  };
  return {
    underWay: lines.filter(isUnderWay).length,
    async cameSince() {
      const { data, error } = await supabaseAdmin.from('Payment').select('id').or(`payer_id.eq.${userId},payee_id.eq.${userId}`).limit(1);
      if (error) throw error;
      if (data?.length) return 'Payment';
      for (const table of LEDGERS) {
        // eslint-disable-next-line no-await-in-loop -- two short reads
        const rows = await readAll(table, 'id', userId);
        if (rows.some((row) => !known[table].has(row.id))) return table;
      }
      return null;
    },
    async erase() {
      for (const table of LEDGERS) {
        const ids = [...known[table]];
        for (let at = 0; at < ids.length; at += 100) {
          // eslint-disable-next-line no-await-in-loop -- a hundred at a time: a longer list overruns the request's URL
          const { error } = await supabaseAdmin.from(table).delete().eq('user_id', userId).in('id', ids.slice(at, at + 100));
          if (error) throw Object.assign(error, { table });
        }
      }
    },
  };
}

module.exports = { atStart };
