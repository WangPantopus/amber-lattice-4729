'use strict';

/**
 * A plan you host: who is coming, who hasn't answered, and the day after, how it went (docs/product/insights-2026-12-25,
 * part 3). For the person who hosts it; a business's plan is told about in its own Insights.
 *
 * How many people really came is known only for a paid plan's checked-in guests, and a person can't charge for a plan, so
 * the host is asked once, in one tap ("Plan".host_came_count; an answer without a number means they skipped it).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { DateTime } = require('luxon');
const P = require('./page');
const periods = require('./period');
const planService = require('../plans/planService');
const guests = require('../plans/planGuests');

const PLAN_COLUMNS = 'post_id, host_user_id, business_user_id, kind, status, spots, timezone, kids_welcome, audience, place_kind, bring_list, chip_in, date_options, photos, '
  + 'host_came_count, host_came_at';
const CAME_MAX = 500;

async function hosted(userId, postId) {
  const plan = P.must(await supabaseAdmin.from('Plan').select(PLAN_COLUMNS).eq('post_id', postId).maybeSingle(), 'plan');
  if (!plan || plan.business_user_id || plan.host_user_id !== userId) throw P.notFound();
  const post = P.must(await supabaseAdmin.from('Post').select('id, title, content, event_date, event_end_date').eq('id', postId).maybeSingle(), 'plan post');
  if (!post) throw P.notFound();
  return { plan, post };
}

/** Everyone who was asked or asked themselves, counted in people: adults and kids of whoever said yes, answers for the rest. */
async function peopleOf(plan) {
  const [requestRead, inviteRead] = await Promise.all([
    supabaseAdmin.from('PlanRequest').select('id, user_id, guest_name, status, party_size, kids_count, feedback').eq('post_id', plan.post_id).limit(1000),
    supabaseAdmin.from('PlanInvite').select('id, channel, status, invitee_user_id, needs_host_ok, guest_name, guest_adults, guest_kids, opened_at, answered_at')
      .eq('post_id', plan.post_id).neq('status', 'cancelled').limit(1000),
  ]);
  const requests = P.must(requestRead, 'requests') || [];
  const invites = P.must(inviteRead, 'invitations') || [];
  const noAccount = invites.filter((r) => r.guest_name && !r.invitee_user_id);
  const head = guests.headcountOf(plan, requests, noAccount);
  const yes = requests.filter((r) => r.status === 'accepted').length + noAccount.filter((r) => r.status === 'accepted' && !r.needs_host_ok).length;
  const counts = (await require('../plans/planInvites').hostInviteCounts([plan.post_id])).get(plan.post_id) || { pending: 0, declined: 0, maybe_accounts: 0 };
  const guestMaybes = noAccount.filter((r) => r.status === 'maybe').reduce((n, r) => n + (Number(r.guest_adults) || 1) + (Number(r.guest_kids) || 0), 0);
  // One line a person who was sent an invitation: the plan's own open link isn't sent to anyone.
  const sent = new Map();
  for (const r of invites.filter((i) => i.channel !== 'open')) {
    const key = r.invitee_user_id || r.id;
    sent.set(key, sent.get(key) || Boolean(r.opened_at || r.answered_at));
  }
  return {
    coming: head.adults + head.kids, yes, maybe: guestMaybes + (counts.maybe_accounts || 0), no: counts.declined || 0, silent: counts.pending || 0,
    waiting: requests.filter((r) => r.status === 'pending').length + noAccount.filter((r) => r.status === 'accepted' && r.needs_host_ok).length,
    waitlisted: requests.filter((r) => r.status === 'waitlisted').length,
    told: requests.filter((r) => r.feedback).length,
    sent: sent.size, opened: [...sent.values()].filter(Boolean).length,
  };
}

/** What it says of the bring list and chipping in, where the host has them: rows, or none. */
async function extrasRows(plan) {
  const [bring, chip] = [require('../plans/planBring'), require('../plans/planChipIn')];
  const extras = require('../plans/planExtras');
  if (!extras.takesExtras(plan)) return { rows: [], open: 0, chipped: null };
  const [bringOn, chipOn] = await Promise.all([plan.bring_list ? bring.enabledFor(plan.host_user_id) : false, plan.chip_in ? chip.enabledFor(plan.host_user_id) : false]);
  const items = bringOn ? plan.bring_list?.items || [] : [];
  const open = items.filter((i) => !i.claim).length;
  let chipped = null;
  if (chipOn) {
    const keys = new Set(await extras.keysIn(plan));
    const paid = [...chip.paidSet(plan.chip_in)].filter((k) => keys.has(k)).length;
    chipped = P.line('Chipped in', P.cash(paid * plan.chip_in.amount_cents), 'As people marked it. It went straight to you');
  }
  return { rows: items.length ? [P.line('Bring list', `${items.length - open} of ${items.length} covered`)] : [], open, chipped };
}

function dayWords(post, plan, zone, now) {
  if (!post.event_date) return 'No date yet';
  const start = DateTime.fromJSDate(new Date(post.event_date), { zone }).setLocale('en-US');
  const today = DateTime.fromJSDate(now, { zone }).startOf('day');
  const days = Math.round(start.startOf('day').diff(today, 'days').days);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return start.toFormat(start.year === today.year || (days > 0 && days < 60) ? 'ccc, LLL d' : 'LLL d, yyyy');
}

/** The one tap: everyone, a few fewer, and Other. With two or fewer coming there is nothing to guess between. */
function cameChoices(coming, postId) {
  const step = Math.max(1, Math.round(coming / 8));
  const numbers = [coming, coming - step, coming - 2 * step].filter((n) => n > 0);
  return [...numbers.map((n, i) => ({ kind: 'came', label: i === 0 && n > 1 ? `All ${P.num(n)}` : P.num(n), id: postId, count: n })), { kind: 'came_other', label: 'Other', id: postId }];
}

/** GET /api/insights/plan/:id */
async function planPage(userId, postId, { now = new Date() } = {}) {
  const { plan, post } = await hosted(userId, postId);
  const zone = plan.timezone || (await periods.zoneOf(userId));
  const [who, looks, extras] = await Promise.all([
    peopleOf(plan), supabaseAdmin.rpc('plan_looks', { p_post_id: postId, p_host_user_id: userId }), extrasRows(plan),
  ]);
  const looked = Number(P.must(looks, 'looks')) || 0;
  const title = post.title || 'Your plan';
  const start = post.event_date ? new Date(post.event_date) : null;
  const end = post.event_end_date ? new Date(post.event_end_date) : start && new Date(start.getTime() + 2 * 60 * 60 * 1000);
  const cancelled = plan.status === 'cancelled';
  const over = !cancelled && Boolean(end) && end <= now;
  const kicker = `Your plan · ${cancelled ? 'Cancelled' : dayWords(post, plan, zone, now)}`;
  const openPlan = (label) => ({ kind: 'open_plan', label, id: postId });
  const guestsWith = who.coming - who.yes;

  if (over) {
    const photosOn = plan.photos && await require('../plans/planPhotos').enabledFor(plan.host_user_id).catch(() => false);
    const answered = Boolean(plan.host_came_at);
    const came = plan.host_came_count;
    const again = await require('../plans/planExtras').enabledFor(require('../plans/planSamePeople').FLAG, userId).catch(() => false);
    const kept = [again && who.coming > 0 && plan.kind !== 'playdate' && 'the same people', extras.rows.length > 0 && 'the same list'].filter(Boolean);
    return P.page({ cards: [
      P.head(kicker, title),
      !answered && who.coming > 0 && P.card('came', { kicker: 'One tap to finish', title: 'How many people came?', choices: cameChoices(who.coming, postId),
        note: 'Not counting you. Only you see your answer. You can skip it.', actions: [{ kind: 'came_skip', label: 'Skip', id: postId }] }),
      P.card('happened', { kicker: 'What happened',
        ...(came == null ? (who.coming === 0 ? { title: 'Nobody said they’d come.', size: 'large' } : {}) : { title: came === 0 ? 'Nobody came.' : `${P.people(came)} came.`, size: 'large' }),
        rows: [
          P.line('Said they’d come', P.num(who.coming), guestsWith > 0 ? 'With guests' : null),
          P.line('Told you how it went', P.num(who.told)),
          extras.chipped,
          photosOn && P.line('Photos added', P.num((plan.photos?.items || []).length)),
        ],
        actions: answered && who.coming > 0 ? [{ kind: 'came_other', label: came == null ? 'Say how many came' : 'Change how many came', id: postId }] : [] }),
      P.next('Want to do it again?', `You can start from this plan${kept.length ? `, with ${P.listed(kept)}` : ''}.`,
        { kind: 'plan_again', label: 'Plan the next one', id: postId, ...(kept.includes('the same people') ? { about: 'same_people' } : {}) }),
    ] });
  }

  const answer = who.coming === 0 ? (who.yes + who.maybe + who.no === 0 && who.waiting === 0 ? 'Nobody has answered yet.' : 'Nobody is coming yet.')
    : `${P.people(who.coming)} ${who.coming === 1 ? 'is' : 'are'} coming.`;
  let next = null;
  if (!cancelled && who.waiting > 0) {
    next = P.next(`${P.people(who.waiting)} ${who.waiting === 1 ? 'is' : 'are'} waiting for your OK.`,
      `${who.waiting === 1 ? 'Someone' : 'They'} asked to join.${who.silent > 0 ? ` ${P.num(who.silent)} of the people you invited ${who.silent === 1 ? 'hasn’t' : 'haven’t'} answered yet.` : ''}`,
      openPlan('Answer them'));
  } else if (!cancelled && who.silent > 0) {
    next = P.next(`${P.people(who.silent)} ${who.silent === 1 ? 'hasn’t' : 'haven’t'} answered yet.`, 'A quick message may help them decide.', openPlan('Open the plan'));
  } else if (!cancelled && extras.open > 0) {
    next = P.next(`${P.plural(extras.open, 'thing')} on the list ${extras.open === 1 ? 'is' : 'are'} still open.`, 'Ask someone who’s coming, or bring it yourself.', openPlan('Open the list'));
  }
  return P.page({ cards: [
    P.head(kicker, title),
    P.card('happened', { kicker: 'What happened', title: cancelled ? 'You cancelled it.' : answer, size: 'large', rows: [
      P.line('Said yes', P.num(who.yes), guestsWith > 0 ? `And ${P.plural(guestsWith, 'guest')}` : null),
      P.line('Maybe', P.num(who.maybe)),
      P.line('Can’t come', P.num(who.no)),
      P.line('Haven’t answered', P.num(who.silent)),
      who.waiting > 0 && P.line('Waiting for your OK', P.num(who.waiting), 'They asked to join'),
      who.waitlisted > 0 && P.line('On the waitlist', P.num(who.waitlisted)),
      who.sent > 0 && P.line('Opened the invite', `${P.num(who.opened)} of ${P.num(who.sent)}`),
      P.line('Looked at the plan', P.num(looked), looked > 0 ? 'Every opening of its link counts' : null),
      (extras.rows.length > 0 || extras.chipped) && P.RULE,
      ...extras.rows, extras.chipped,
    ] }),
    next,
  ] });
}

/** POST /api/insights/plan/:id/came { count } — null skips the question. Answers the page as it now reads. */
async function sayWhoCame(userId, postId, count, { now = new Date() } = {}) {
  if (count !== null && !(Number.isInteger(count) && count >= 0 && count <= CAME_MAX)) throw P.fail(400, 'INVALID_COUNT', `Type a number from 0 to ${CAME_MAX}.`);
  const { plan, post } = await hosted(userId, postId);
  const ended = post.event_end_date || post.event_date;
  if (plan.status === 'cancelled' || !ended || new Date(ended) > now) throw P.fail(409, 'NOT_OVER', 'You can say who came once the plan is over.');
  P.must(await supabaseAdmin.from('Plan').update({ host_came_count: count, host_came_at: now.toISOString() }).eq('post_id', postId).eq('host_user_id', userId).select('post_id'), 'came');
  return planPage(userId, postId, { now });
}

module.exports = { planPage, sayWhoCame, CAME_MAX };
