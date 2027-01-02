// ============================================================
// PAYOUT SETUP
// Getting paid for tasks. Anybody may offer and be picked; the bank account
// is asked for once somebody was picked, and until it is there the money
// waits in their wallet. This says where somebody's setup stands, with the
// sentence and the button that go with it, so that the website and both
// phones say the same.
//
// It is the full setup, with what we know filled in: Stripe asks for a phone
// code, a birthday, an address, the last four digits of the social security
// number and a bank account, and pays nothing out before it knows them. It
// may ask for more after a while (`more_needed`), or refuse somebody
// (`refused`, and payeeRefusal in services/gigEligibility.js). Somebody may
// also disconnect from us, or close their account at Stripe (`disconnected`,
// written by stripe/stripeWebhooks.js): their money stays in the wallet.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { payeeKeeps, KEPT_COLUMNS } = require('./walletSettlementService');

const COLUMNS = 'stripe_account_id, payouts_enabled, details_submitted, requirements';
// A task somebody was picked for, up to its payment.
const TASK_AHEAD = ['assigned', 'in_progress', 'completed'];
// Money that isn't coming (any more).
const NO_MONEY = ['canceled', 'refunded_full', 'authorization_failed'];

const dollars = (cents) => `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`;
// Less can't be taken out (walletService.withdraw).
const LEAST_PAYOUT = 100;
// What Stripe asks about a business, answered for somebody who helps people with tasks: they have no website and sell nothing.
const TASK_HELPER_PROFILE = Object.freeze({
  mcc: '7299', url: 'https://pantopus.com', product_description: 'Helps people nearby with everyday tasks they find on Pantopus.',
});
const REFUSED = ['Stripe can’t pay you out.', 'Write to us, and we’ll look at it with you.'];
// Stripe has refused this person for good. Other reasons (something still due, being looked at) refuse nothing here.
const isRejected = (account) => String(account?.requirements?.disabled_reason || '').startsWith('rejected');

// They disconnected from us, or closed their account at Stripe. The old account stays in our records, and a new one in its place is nothing anybody can do by themselves.
const DISCONNECTED = ['Your account at Stripe was disconnected.', 'Write to us, and we’ll look at it with you.'];
const isDisconnected = (account) => Boolean(account && !account.payouts_enabled && account.requirements?.disconnected_at);

/** ready | start | unfinished | more_needed | checking | refused | disconnected */
function stateOf(account) {
  if (!account?.stripe_account_id) return 'start';
  if (account.payouts_enabled) return 'ready';
  const needs = account.requirements || {};
  if (isRejected(account)) return 'refused';
  if (isDisconnected(account)) return 'disconnected';
  if (!account.details_submitted) return 'unfinished';
  const open = [...(needs.currently_due || []), ...(needs.past_due || [])];
  return open.length > 0 ? 'more_needed' : 'checking';
}

/**
 * What the person reads, or null when they can be paid. `cents`: what this is about, when it is known. `waiting`: the
 * money is in the wallet already. `onTask`: said on a task that is ahead or under way.
 */
function viewOf(account, { cents = 0, waiting = false, onTask = false } = {}) {
  const state = stateOf(account);
  if (state === 'ready') return null;
  const money = cents > 0 ? dollars(cents) : null;
  const yours = money ? `Your ${money}` : 'Your money';
  const safe = waiting ? `${yours} waits in your wallet until then.`
    : `${onTask ? 'The work goes on as agreed, and your money' : 'What you earn'} waits in your wallet until then.`;
  const kept = waiting ? `${yours} waits safely in your wallet, and nothing is on its way to your bank.`
    : `${onTask ? 'The work goes on as agreed, and your money' : 'What you earn'} waits safely in your wallet. Nothing goes to your bank for now.`;
  const say = {
    start: [money ? `Add your bank account, so you can get your ${money}.` : 'Add your bank account, so you can be paid.',
      `Stripe, our payment partner, checks who you are and pays you. ${safe}`, 'Add bank account', 'setup'],
    unfinished: ['Your bank account isn’t added yet.', `You began, but Stripe doesn’t have everything it needs. ${safe}`, 'Go on', 'setup'],
    more_needed: ['Stripe has one more question.', `It needs the answer before it can pay you. ${safe}`, 'Answer it', 'setup'],
    checking: ['Stripe is checking your details.', `There’s nothing to do for you. ${safe}`, null, null],
    refused: [REFUSED[0], waiting ? `${REFUSED[1]} ${yours} stays in your wallet.` : REFUSED[1], 'Contact support', 'support'],
    disconnected: [DISCONNECTED[0], `${kept} ${DISCONNECTED[1]}`, 'Contact support', 'support'],
  }[state];
  return { state, title: say[0], line: say[1], button: say[2], action: say[3], amount_cents: cents || null };
}

async function accountOf(userId) {
  const { data, error } = await supabaseAdmin.from('StripeAccount').select(COLUMNS).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

/** For the picked helper of a paid task, on its page: null for anybody who can be paid, and where no money is coming. */
async function forTask(gig, userId) {
  if (!gig?.payment_id || String(gig.accepted_by) !== String(userId) || !TASK_AHEAD.includes(gig.status)) return null;
  const account = await accountOf(userId);
  if (stateOf(account) === 'ready') return null;
  const { data: payment, error } = await supabaseAdmin.from('Payment').select(`payee_id, ${KEPT_COLUMNS}`)
    .eq('id', gig.payment_id).maybeSingle();
  if (error) throw error;
  if (!payment || String(payment.payee_id) !== String(userId) || NO_MONEY.includes(payment.payment_status)) return null;
  return viewOf(account, { cents: payeeKeeps(payment), waiting: payment.payment_status === 'transferred', onTask: true });
}

/** Whether a paid task is ahead of this person or under way. */
async function hasTaskAhead(userId) {
  const { data, error } = await supabaseAdmin.from('Gig').select('id').eq('accepted_by', userId).in('status', ['assigned', 'in_progress'])
    .not('payment_id', 'is', null).limit(1);
  if (error) throw error;
  return data.length > 0;
}

/** In the wallet: with money waiting there that can be taken out, a paid task ahead, or a setup that was begun. Null otherwise. */
async function forWallet(userId, balanceCents) {
  const account = await accountOf(userId);
  if (stateOf(account) === 'ready') return null;
  if (balanceCents >= LEAST_PAYOUT) return viewOf(account, { cents: balanceCents, waiting: true });
  return account || (await hasTaskAhead(userId)) ? viewOf(account) : null;
}

/** The sentence after "added to your wallet": how it gets to the bank. Never fails a notice. */
async function lineAfterIncome(userId) {
  const anytime = ' You can withdraw to your bank anytime.';
  try {
    const state = stateOf(await accountOf(userId));
    if (state === 'ready' || state === 'checking') return anytime;
    if (state === 'disconnected') return ` It waits there safely: your account at Stripe was disconnected, so nothing goes to your bank. ${DISCONNECTED[1]}`;
    return state === 'refused' ? ` ${REFUSED.join(' ')}` : ' It waits there. Add your bank account to get it.';
  } catch (err) {
    logger.warn('payoutSetup.line_not_read', { userId, error: err.message });
    return anytime;
  }
}

/**
 * Where Stripe leads back to: once somebody is through with its page, and once that page has run out. `web`: the website's own two
 * pages. A phone opens Stripe in the app's browser, where nobody is signed in, so a page without a sign-in says to go back to the app.
 */
function returnPages(platform, web) {
  const site = process.env.CLIENT_URL || process.env.APP_URL || 'http://localhost:3000';
  const pages = ['ios', 'android'].includes(platform) ? ['/payout-setup/done', '/payout-setup/done?again=1'] : web;
  return pages.map((page) => `${site}${page}`);
}

module.exports = { stateOf, viewOf, returnPages, accountOf, forTask, forWallet, lineAfterIncome, isRejected, isDisconnected, dollars, LEAST_PAYOUT, TASK_HELPER_PROFILE, REFUSED };
