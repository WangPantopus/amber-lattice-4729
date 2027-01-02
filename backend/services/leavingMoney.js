/**
 * Somebody deletes their account: the money kept under it (routes/users.js, DELETE /account). The books never go with an account: no
 * payment, refund, payout or wallet line is deleted. So an account with money in its wallet, or with any of these, is refused
 * before anything changes, and one that began while the deletion ran stops it.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const { money } = require('./businessMoney/shared');

/** The least a withdrawal takes (walletService.withdraw). */
const LEAST_CENTS = 100;
const SUPPORT = 'Contact support, and we close your account with you.';
/** After a withdrawal the wallet has history, which refuses the deletion too: said at once, not on the next try. */
const THEN_SUPPORT = 'Then contact support, and we close your account with you.';
/** As the wallet's own rule (walletService): sent, but Stripe's transfer isn't recorded yet. Its job records it or gives it back. */
const UNDER_WAY = (query) => query.eq('type', 'withdrawal').is('stripe_transfer_id', null).neq('status', 'reversed');

/** Withdrawals still being sent. */
async function withdrawalsUnderWay(userId) {
  const { count, error } = await UNDER_WAY(supabaseAdmin.from('WalletTransaction').select('id', { count: 'exact', head: true }).eq('user_id', userId));
  if (error) throw error;
  return count || 0;
}

/**
 * The sum still in the wallet and the way out of it, in the wallet page's own parts: what can be withdrawn, what waits for a tax ID, what
 * is on hold for a dispute and what is owed. Null when the wallet is empty.
 */
async function walletLeft(userId) {
  const walletService = require('./walletService');
  const wallet = await walletService.getWallet(userId);
  const balance = Number(wallet?.balance || 0);
  if (balance <= 0) return null;
  const [hold, owed, rewards] = await Promise.all([
    walletService.getDisputeHold(userId), walletService.getOpenDebt(userId), require('./campaignMoney/earn').rewardHold(userId, { fresh: true }),
  ]);
  const free = Math.max(0, balance - hold.cents - owed - rewards.cents);
  const parts = [`You still have ${money(balance)} in your wallet.`];
  if (balance < LEAST_CENTS) parts.push(`That's less than the ${money(LEAST_CENTS)} a withdrawal needs. ${SUPPORT}`);
  else if (wallet.frozen) parts.push(`It can't be withdrawn right now. ${SUPPORT}`);
  else if (rewards.cents > 0 || hold.cents > 0) {
    if (rewards.cents > 0) parts.push(`${money(rewards.cents)} of it waits for your tax ID: add that to your payout account first, then withdraw the money.`);
    if (hold.cents > 0) parts.push(`${money(hold.cents)} of it is on hold while a payment dispute is open. You can withdraw it once that is settled.`);
    parts.push(THEN_SUPPORT);
  } else if (free >= LEAST_CENTS) parts.push(`Withdraw it first. ${THEN_SUPPORT}`);
  else parts.push(`It is needed for a payment that was refunded or disputed. ${SUPPORT}`);
  return { balance, text: parts.join(' ') };
}

/** The first of the books that has a line of theirs, or null: a payment of theirs or to them, a payout, a line in the wallet. */
async function books(userId) {
  for (const [table, mine] of [
    ['Payment', (query) => query.or(`payer_id.eq.${userId},payee_id.eq.${userId}`)],
    ['Payout', (query) => query.eq('user_id', userId)],
    ['WalletTransaction', (query) => query.eq('user_id', userId)],
  ]) {
    const { data, error } = await mine(supabaseAdmin.from(table).select('id')).limit(1);
    if (error) throw error;
    if (data?.length) return table;
  }
  return null;
}

module.exports = { withdrawalsUnderWay, walletLeft, books };
