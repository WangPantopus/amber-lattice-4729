// ============================================================
// PAYOUT SETUP REMINDERS JOB
// Somebody who helps with paid tasks and can't be paid out yet hears of it
// when they are picked and when money reaches their wallet. This is what
// comes after: three days later, then once a week four times, then once a
// month, until the bank account is there. Nothing is said when less waits
// than can be taken out and no paid task is ahead, while Stripe is checking,
// or where Stripe has refused.
// Runs daily at 17:40 UTC, in the daytime from Hawaii to New York.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const notifications = require('../services/notificationService');
const walletService = require('../services/walletService');
const { stateOf, dollars, LEAST_PAYOUT } = require('../services/payoutSetup');

const DAY = 24 * 60 * 60 * 1000;
const AFTER_NEWS = 3 * DAY;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
// The first one and four more, a week apart; then a month.
const WEEKLY = 5;
const PAGE = 1000;
// The ids go in the request line, so a read takes this many people.
const PEOPLE_PER_READ = 50;
const ASKED = ['start', 'unfinished', 'more_needed'];

const must = ({ data, error }) => { if (error) throw error; return data || []; };

/** Every row, by id: a thousand at a time. */
async function pages(read) {
  const all = [];
  for (let after = null; ;) {
    const page = must(await read(after));
    all.push(...page);
    if (page.length < PAGE) return all;
    after = page.at(-1).id;
  }
}

const from = (query, after) => (after ? query.gt('id', after) : query).order('id').limit(PAGE);

/** What one person reads. `cents` waits in the wallet, or `task` is ahead. */
function words(state, { cents, task }) {
  const paid = `you can be paid for “${task}”`;
  if (state === 'more_needed') return { title: 'Stripe has one more question', body: `Answer it, so ${cents > 0 ? `your ${dollars(cents)} can be paid out` : paid}.` };
  return cents > 0 ? { title: `Your ${dollars(cents)} waits in your wallet`, body: 'Add your bank account, so it can be paid out.' }
    : { title: 'Add your bank account', body: `So ${paid}.` };
}

async function remind(userId, account, tasks, now) {
  const [credit, last] = await Promise.all([
    supabaseAdmin.from('WalletTransaction').select('created_at').eq('user_id', userId).eq('direction', 'credit').eq('status', 'completed')
      .order('created_at', { ascending: false }).limit(1).then(must),
    supabaseAdmin.from('Notification').select('created_at').eq('user_id', userId).eq('type', 'payout_onboarding_nudge')
      .order('created_at', { ascending: false }).limit(WEEKLY).then(must),
  ]);
  const news = Math.max(0, ...credit.map((row) => Date.parse(row.created_at)), ...tasks.map((task) => Date.parse(task.accepted_at) || 0));
  // Since the last pick or the last money. An earlier row of reminders only keeps a week's distance.
  const since = last.filter((row) => Date.parse(row.created_at) > news).length;
  const between = since >= WEEKLY ? MONTH : WEEK;
  if (now - news < AFTER_NEWS || (last[0] && now - Date.parse(last[0].created_at) < between)) return false;
  // What can be taken out: money that is owed or disputed doesn't wait for a bank account.
  const wallet = await walletService.getWallet(userId);
  const balance = Number(wallet?.balance) || 0;
  const kept = balance > 0 ? (await walletService.getDisputeHold(userId)).cents + await walletService.getOpenDebt(userId) : 0;
  const cents = Math.max(0, balance - kept);
  if (cents < LEAST_PAYOUT && tasks.length === 0) return false;
  const say = words(stateOf(account), { cents: cents >= LEAST_PAYOUT ? cents : 0, task: tasks[0]?.title });
  await notifications.createNotification({
    userId, type: 'payout_onboarding_nudge', ...say, icon: '🏦', link: '/app/wallet',
    metadata: cents >= LEAST_PAYOUT ? { amount: cents } : {}, idempotencyKey: `payout-setup:${userId}:${new Date(now).toISOString().slice(0, 10)}`,
  });
  return true;
}

async function payoutSetupReminders(now = Date.now()) {
  const [wallets, gigs] = await Promise.all([
    pages((after) => from(supabaseAdmin.from('Wallet').select('id, user_id').gte('balance', LEAST_PAYOUT), after)),
    pages((after) => from(supabaseAdmin.from('Gig').select('id, title, accepted_by, accepted_at').in('status', ['assigned', 'in_progress'])
      .not('payment_id', 'is', null).not('accepted_by', 'is', null), after)),
  ]);
  const people = new Map(wallets.map((row) => [row.user_id, []]));
  for (const gig of gigs) people.set(gig.accepted_by, [...(people.get(gig.accepted_by) || []), gig]);
  const ids = [...people.keys()];
  let sent = 0;
  for (let i = 0; i < ids.length; i += PEOPLE_PER_READ) {
    const batch = ids.slice(i, i + PEOPLE_PER_READ);
    const [accounts, businesses] = await Promise.all([
      supabaseAdmin.from('StripeAccount').select('user_id, stripe_account_id, payouts_enabled, details_submitted, requirements').in('user_id', batch).then(must),
      // A business is paid through its own setup and has nobody who reads its notices.
      supabaseAdmin.from('User').select('id').in('id', batch).eq('account_type', 'business').then(must),
    ]);
    const skip = new Set(businesses.map((row) => row.id));
    for (const userId of batch) {
      const account = accounts.find((row) => row.user_id === userId);
      if (skip.has(userId) || !ASKED.includes(stateOf(account))) continue;
      try {
        if (await remind(userId, account, people.get(userId), now)) sent += 1;
      } catch (err) {
        logger.warn('payoutSetupReminders: one person not reminded', { userId, error: err.message });
      }
    }
  }
  return { sent };
}

module.exports = payoutSetupReminders;
