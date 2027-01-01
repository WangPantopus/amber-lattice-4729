'use strict';

/**
 * Tasks you posted, and tasks you did (docs/product/insights-2026-12-25, part 3), where tasks are open. Offers are the
 * ones made and not taken back. "Looked" is people on Pantopus who opened the task, each once; a task posted before that
 * was counted says nothing about it instead of a number that is too low.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { readAllRows, readByIds } = require('../businessMoney/shared');
const { onlyReleasedGigs, releasedGig } = require('../gigSides');
const { canonicalGigCategory, VALID_CATEGORIES } = require('../magicTaskService');
const P = require('./page');
const periods = require('./period');
const { earnedOf, TAKEN: CHARGED } = require('./moneyFacts');

const DAY_MS = 24 * 60 * 60 * 1000;
const LISTED = 30;
const GONE = new Set(['withdrawn', 'expired']);
const TAKEN = new Set(['accepted', 'assigned']);
const AUTHORIZED_OR_CHARGED = new Set(['authorized', 'capture_pending', ...CHARGED]);
const COLUMNS = 'id, user_id, accepted_by, title, status, price, pay_type, pricing_mode, category, created_at, accepted_at, owner_confirmed_at, cancelled_by';
const open = () => { if (!isLaunchFeatureEnabled('open_gigs')) throw P.notFound(); };
const cents = (dollars) => Math.round((Number(dollars) || 0) * 100);

const tabs = (selected) => [{ key: 'posted', label: 'Tasks I posted', selected: selected === 'posted', path: 'tasks?view=posted' },
  { key: 'did', label: 'Tasks I did', selected: selected === 'did', path: 'tasks?view=did' }];

function priceText(gig) {
  const amount = cents(gig.price);
  if (gig.pricing_mode === 'free') return 'Unpaid';
  if (!(amount > 0)) return 'Taking offers';
  return gig.pay_type === 'hourly' ? `${P.short(amount)} an hour` : gig.pay_type === 'offers' ? `Up to ${P.short(amount)}` : P.short(amount);
}
const STATUS = { open: 'Open', assigned: 'Someone is on it', in_progress: 'Under way', completed: 'Done', cancelled: 'Cancelled' };

/** "42 minutes", "3 hours", "2 days": how long after it was posted. */
function wait(ms) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return P.plural(minutes, 'minute');
  if (minutes < 48 * 60) return P.plural(Math.round(minutes / 60), 'hour');
  return P.plural(Math.round(minutes / (24 * 60)), 'day');
}

/** Map task id → how many people looked, only for the tasks whose every look was counted. */
async function looksAt(gigs) {
  if (!gigs.length) return new Map();
  const read = P.must(await supabaseAdmin.rpc('gig_looks', { p_gig_ids: gigs.map((g) => g.id) }), 'looks') || {};
  const since = read.since ? new Date(read.since) : null;
  return new Map(gigs.filter((g) => since && new Date(g.created_at) >= since).map((g) => [g.id, Number(read.looks?.[g.id]) || 0]));
}

const offersOn = (gigIds) => readByIds(gigIds, (some) => supabaseAdmin.from('GigBid').select('id, gig_id, user_id, bid_amount, status, created_at').in('gig_id', some));

/** GET /api/insights/task/:id: a task you posted; one you did opens on "Tasks I did". */
async function taskPage(userId, gigId, { now = new Date() } = {}) {
  open();
  const gig = P.must(await releasedGig(gigId, COLUMNS), 'task');
  if (gig && gig.user_id !== userId && gig.accepted_by === userId) return didPage(userId, { now });
  if (!gig || gig.user_id !== userId) throw P.notFound();
  const [bids, looks] = await Promise.all([offersOn([gigId]), looksAt([gig])]);
  const made = bids.filter((b) => !GONE.has(b.status));
  const people = new Set(made.map((b) => b.user_id)).size;
  const looked = looks.get(gigId);
  const first = bids.length ? Math.min(...bids.map((b) => Date.parse(b.created_at))) : null;
  const budget = gig.pay_type === 'hourly' ? 0 : cents(gig.price);
  const fits = budget > 0 ? made.filter((b) => cents(b.bid_amount) <= budget) : [];
  const waiting = made.filter((b) => ['pending', 'countered'].includes(b.status));
  const isOpen = gig.status === 'open';
  // Taken at its price without an offer, or every offer it had is gone again: neither is "nobody made an offer".
  const none = gig.accepted_by ? 'someone took it' : bids.length ? `the ${bids.length === 1 ? 'offer it had was' : 'offers it had were'} taken back or ran out` : 'nobody has made an offer';
  const offered = people === 0 ? none : `${P.num(people)} made an offer`;
  const title = looked === undefined ? (people > 0 ? `${P.people(people)} made an offer.` : gig.accepted_by || bids.length ? `${P.sentence(none)}.` : isOpen ? 'No offers yet.' : 'No offers.')
    : looked === 0 && people === 0 && !bids.length && !gig.accepted_by ? (isOpen ? 'Nobody has looked yet.' : 'Nobody looked at it.')
      // An offer can come from a list without the task being opened.
      : looked < Math.max(people, 1) ? (people > 0 ? `${P.people(people)} made an offer.` : `${P.sentence(none)}.`)
        : `${P.people(looked)} looked, and ${offered}${people === 0 && isOpen && !bids.length ? ' yet' : ''}.`;
  const edit = { kind: 'edit_task', label: 'Edit task', id: gigId };
  const see = { kind: 'see_offers', label: waiting.length === 1 ? 'See the offer' : 'See the offers', id: gigId, about: 'task' };
  const fitting = fits.filter((b) => waiting.includes(b)).length;
  let next = null;
  if (isOpen && fitting > 0) next = P.next(`${P.plural(fitting, 'offer')} ${fitting === 1 ? 'fits' : 'fit'} your budget.`, 'Offers can be withdrawn, so it helps to answer today.', see);
  else if (isOpen && waiting.length > 0) {
    next = P.next(`${P.plural(waiting.length, 'offer')} ${waiting.length === 1 ? 'is' : 'are'} waiting.`,
      budget > 0 ? `The lowest is ${P.short(Math.min(...waiting.map((b) => cents(b.bid_amount))))}. You can answer with your own price.` : 'Offers can be withdrawn, so it helps to answer today.', see);
  } else if (isOpen && now - new Date(gig.created_at) > DAY_MS) {
    next = P.next(bids.length ? 'No offers waiting.' : `It has been up for ${wait(now - new Date(gig.created_at))}.`,
      cents(gig.price) > 0 && gig.pricing_mode !== 'free' ? 'A photo, a day that works, or a little more room in the price may help.' : 'A photo, or a day that works, may help.', edit);
  }
  return P.page({ tabs: tabs('posted'), cards: [
    P.head(`${STATUS[gig.status] || 'Your task'} · ${priceText(gig)}`, gig.title),
    P.card('happened', { kicker: 'What happened', title, size: 'large', rows: [
      first && P.line('First offer came in', wait(first - Date.parse(gig.created_at))),
      budget > 0 && made.length > 0 && P.line('Within your budget', `${P.num(fits.length)} of ${P.num(made.length)}`),
      bids.length > made.length && P.line('Taken back or run out', P.num(bids.length - made.length)),
    ] }),
    next,
  ] });
}

/** GET /api/insights/tasks?view=posted: every task you posted, open ones first. */
async function postedPage(userId, { now = new Date() } = {}) {
  open();
  const zone = await periods.zoneOf(userId);
  // Count only published Tasks, even while the author can still undo a post.
  const gigs = await readAllRows((a, b) => onlyReleasedGigs(supabaseAdmin.from('Gig').select(COLUMNS, { count: 'exact' }))
    .eq('user_id', userId).order('created_at', { ascending: false }).order('id').range(a, b));
  if (!gigs.length) {
    return P.page({ tabs: tabs('posted'), cards: [P.card('happened', { kicker: 'Tasks I posted', title: 'You haven’t posted a task yet.', size: 'large',
      body: 'When you do, you’ll see who looked and what they offered here.', actions: [{ kind: 'new_task', label: 'Post a task' }] })] });
  }
  const shown = [...gigs.filter((g) => g.status === 'open'), ...gigs.filter((g) => g.status !== 'open')].slice(0, LISTED);
  const [looks, bids] = await Promise.all([looksAt(shown), offersOn(shown.map((g) => g.id))]);
  const offers = new Map();
  for (const b of bids) if (!GONE.has(b.status)) offers.set(b.gig_id, (offers.get(b.gig_id) || 0) + 1);
  const nowOpen = gigs.filter((g) => g.status === 'open').length;
  const done = gigs.filter((g) => g.status === 'completed').length;
  const more = [nowOpen > 0 && `${P.num(nowOpen)} ${nowOpen === 1 ? 'is' : 'are'} open`, done > 0 && `${P.num(done)} ${done === 1 ? 'is' : 'are'} done`].filter(Boolean);
  return P.page({ tabs: tabs('posted'), cards: [
    P.card('happened', { kicker: 'All time', title: `You posted ${P.plural(gigs.length, 'task')}${more.length ? `. ${P.listed(more)}` : ''}.`, size: 'large' }),
    P.card('tasks', { kicker: 'Each one', note: gigs.length > LISTED ? `The newest ${LISTED} of ${P.num(gigs.length)}.` : null, rows: shown.map((g) => {
      const looked = looks.get(g.id);
      const n = offers.get(g.id) || 0;
      const taken = n === 0 && Boolean(g.accepted_by);
      return P.item(g.title, looked !== undefined ? `${P.num(looked)} looked` : taken ? 'Taken' : P.plural(n, 'offer'),
        [STATUS[g.status], looked !== undefined && !taken && P.plural(n, 'offer'), periods.dayText(g.created_at, zone, now)].filter(Boolean).join(' · '), { kind: 'insights', label: g.title, path: `task/${g.id}` });
    }) }),
  ] });
}

// The normalizer leaves unknown words untouched. Only category labels from the app belong in a report or link.
function kindsOf(gigs) {
  const kinds = new Map();
  for (const g of gigs) {
    const category = canonicalGigCategory(g.category);
    if (category !== 'Other' && VALID_CATEGORIES.includes(category)) kinds.set(category, (kinds.get(category) || 0) + 1);
  }
  return [...kinds].sort((a, b) => b[1] - a[1]);
}

/** Keep ambiguous matches out, including two accepted offers for the same task. */
function uniqueBy(rows, key) {
  const index = new Map();
  for (const row of rows) index.set(row[key], index.has(row[key]) ? null : row);
  return index;
}

// The bid is in dollars. The linked acceptance and payment are in cents. A listing budget, a charge total
// (which can include other costs) and a payout each answer a different question.
function agreedPrice(gig, bid, payment, attempt) {
  const sameParties = (row) => row?.gig_id === gig.id && row.payer_id === gig.user_id && row.payee_id === gig.accepted_by;
  if (!sameParties(payment) || payment.payment_type !== 'gig_payment' || String(payment.currency).toUpperCase() !== 'USD'
    || !AUTHORIZED_OR_CHARGED.has(payment.payment_status)) return null;
  if (!bid?.id || bid.status !== 'accepted' || bid.user_id !== gig.accepted_by) return null;
  const amount = cents(bid.bid_amount);
  if (!Number.isSafeInteger(amount) || amount < 50 || Number(bid.bid_amount) !== amount / 100 || payment.amount_subtotal !== amount
    || !Number.isSafeInteger(payment.amount_total) || payment.amount_total < amount) return null;
  // Instant acceptance records an accepted bid and a tagged payment directly, without a checkout attempt.
  if (payment.instant === 'true') {
    return gig.engagement_mode === 'instant_accept' && attempt === undefined && payment.attempt_id == null ? amount : null;
  }
  return sameParties(attempt) && attempt.state === 'accepted' && attempt.id && attempt.id === payment.attempt_id
    && attempt.bid_id === bid.id && attempt.currency === 'usd' && attempt.amount === amount ? amount : null;
}

async function priceCard(userId, done) {
  const fixed = done.filter((g) => g.id && g.user_id && g.user_id !== userId && g.accepted_by === userId && g.payment_id
    && Date.parse(g.accepted_at) <= Date.parse(g.owner_confirmed_at)
    && g.pay_type === 'fixed' && (g.pricing_mode == null || g.pricing_mode === 'fixed_total'));
  if (!fixed.length) return null;
  const ids = fixed.map((g) => g.payment_id);
  const [payments, attempts, bids] = await Promise.all([
    readByIds(ids, (some) => supabaseAdmin.from('Payment')
      .select('id, gig_id, payer_id, payee_id, amount_subtotal, amount_total, payment_type, payment_status, currency, attempt_id:metadata->>acceptance_attempt_id, instant:metadata->>instant_accept_v1')
      .eq('payee_id', userId).in('id', some)),
    readByIds(ids, (some) => supabaseAdmin.from('GigPaymentAcceptance')
      .select('id, gig_id, bid_id, payment_id, payer_id, payee_id, state, amount, currency').eq('payee_id', userId).in('payment_id', some)),
    readByIds(fixed.map((g) => g.id), (some) => supabaseAdmin.from('GigBid')
      .select('id, gig_id, user_id, status, bid_amount').eq('user_id', userId).eq('status', 'accepted').in('gig_id', some)),
  ]);
  const payment = uniqueBy(payments, 'id');
  const attempt = uniqueBy(attempts, 'payment_id');
  const bid = uniqueBy(bids, 'gig_id');
  const bands = [
    { label: 'Under $110', through: 10999, tasks: [] },
    { label: '$110–$174.99', through: 17499, tasks: [] },
    { label: '$175–$250', through: 25000, tasks: [] },
    { label: 'Over $250', through: Infinity, tasks: [] },
  ];
  let priced = 0;
  for (const g of uniqueBy(fixed, 'id').values()) {
    if (!g) continue;
    const amount = agreedPrice(g, bid.get(g.id), payment.get(g.payment_id), attempt.get(g.payment_id));
    if (amount == null) continue;
    bands.find((band) => amount <= band.through).tasks.push(g);
    priced++;
  }
  if (!priced) return null;
  return P.card('tasks', { kicker: 'Agreed prices · Last 90 days',
    title: priced === done.length ? `${P.plural(priced, 'finished task')} at a fixed price`
      : `Fixed prices for ${P.num(priced)} of ${P.plural(done.length, 'finished task')}`,
    body: 'Prices in US dollars before fees and tips.',
    rows: bands.filter((band) => band.tasks.length).map(({ label, tasks }) =>
      P.line(label, P.plural(tasks.length, 'task'), kindsOf(tasks).slice(0, 2).map(([name, n]) => `${name} (${P.num(n)})`).join(' · ') || null)),
  });
}

/** GET /api/insights/tasks?view=did: the tasks you did, over their last 90 days. */
async function didPage(userId, { now = new Date() } = {}) {
  open();
  const zone = await periods.zoneOf(userId);
  const span = periods.periodOf('90', zone, now);
  const [earned, bids, gigs] = await Promise.all([
    earnedOf(userId, span),
    readAllRows((a, b) => supabaseAdmin.from('GigBid').select('id, status', { count: 'exact' }).eq('user_id', userId).gte('created_at', span.from).lt('created_at', span.to).order('id').range(a, b)),
    readAllRows((a, b) => supabaseAdmin.from('Gig').select(`${COLUMNS}, payment_id, engagement_mode`, { count: 'exact' }).eq('accepted_by', userId).order('id').range(a, b)),
  ]);
  const inSpan = (at) => at && Date.parse(at) >= Date.parse(span.from) && Date.parse(at) < Date.parse(span.to);
  const done = gigs.filter((g) => g.status === 'completed' && inSpan(g.owner_confirmed_at));
  // Theirs to finish: done, or left before the end. One the other person called off, or still under way, isn't counted.
  const left = gigs.filter((g) => g.status === 'cancelled' && g.cancelled_by === userId && inSpan(g.accepted_at)).length;
  const times = new Map();
  for (const g of gigs.filter((x) => x.status === 'completed')) times.set(g.user_id, (times.get(g.user_id) || 0) + 1);
  const again = new Set(done.filter((g) => times.get(g.user_id) > 1).map((g) => g.user_id)).size;
  const taskCents = (earned.kinds.task || 0) + (earned.kinds.tip || 0);
  const offered = bids.filter((b) => b.status !== 'withdrawn').length;
  const accepted = bids.filter((b) => TAKEN.has(b.status)).length;
  if (!done.length && !offered && !taskCents) {
    return P.page({ tabs: tabs('did'), cards: [P.card('happened', { kicker: span.title, title: 'No tasks in the last 90 days.', size: 'large',
      body: 'Finish one and you’ll see what it came to here.', actions: [{ kind: 'find_tasks', label: 'See tasks nearby' }] })] });
  }
  const [top, n] = kindsOf(done)[0] || [null, 0];
  // Older tasks or a failed agreement lookup must never hide the person's existing earnings and activity.
  const prices = await priceCard(userId, done).catch(() => null);
  const next = top && done.length >= 3 && n * 2 > done.length
    ? P.next(n === done.length ? `All ${P.num(n)} of your tasks were in ${top}.` : `${P.num(n)} of your ${P.num(done.length)} tasks were in ${top}.`, 'If you want more like them, start there.',
      { kind: 'find_tasks', label: `See ${top} tasks nearby`, category: top }) : null;
  return P.page({ tabs: tabs('did'), cards: [
    P.card('happened', { kicker: span.title, size: 'large',
      title: taskCents > 0 && done.length > 0 ? `You earned ${P.cash(taskCents)} from ${P.plural(done.length, 'task')}.` : taskCents > 0 ? `You earned ${P.cash(taskCents)}.`
        : done.length > 0 ? `You finished ${P.plural(done.length, 'task')}.` : 'No finished tasks in the last 90 days.',
      body: taskCents > 0 ? 'After fees.' : null,
      rows: [
        earned.kinds.tip > 0 && P.line('Tips', P.cash(earned.kinds.tip), 'Included above'),
        offered > 0 && P.line('Offers accepted', `${P.num(accepted)} of ${P.num(offered)}`),
        again > 0 && P.line('People who hired you again', P.num(again)),
        done.length + left > 0 && P.line('Finished', `${P.num(done.length)} of ${P.num(done.length + left)}`),
      ] }),
    prices,
    next,
  ] });
}

module.exports = { taskPage, postedPage, didPage };
