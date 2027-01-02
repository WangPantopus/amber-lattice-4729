'use strict';

/**
 * "Needs you" for the simpler Today (docs/product/autopilot-v2/10-first-part-contract.md, section 3): one item that leads,
 * the rest behind one line, and "You're all set" only when everything has answered. Behind the switch `taken_care_of`.
 *
 * The same sources as needsYou.js, read as the person, plus what each app used to add by itself (a business's new orders,
 * ready pickups, bills, quotes, the next appointment, mail and tomorrow's bins), with the apps' own filters. Each source
 * has needsYou's 1.5 seconds. Here only a refusal (403 or 404) means there is nothing: anything else that fails makes the
 * answer `partial`, never `quiet`. Order and words are written in code, never by the model; nothing is stored.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isFeatureEnabledOrThrow } = require('../featureFlagService');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { together } = require('../../utils/sharedReads');
const { nextHouseholdPickup } = require('../addressCalendarService');
const { actingForBusiness } = require('../businessActing');
const { listReceived } = require('../businessMoney/receivedInvoices');
const { money } = require('../businessMoney/shared');
const moneyCards = require('../moneyCards');
const customerTransactions = require('../customerTransactions');
const { schedulingOn } = require('../scheduling/schedulingShared');
const { unopenedMail } = require('../mailUnread');
const { isUuid, clip, homesOf, firstNameOf, zoneOr } = require('./assistantKit');
const { sources: old, withinTime } = require('./needsYou');
const { dispatchSources, myRequests, businessSeats } = require('./needsYouDispatch');
const dealWords = require('../deals/words');
const takingCare = require('./takingCare');
const { todaysIdea, ideasOn } = require('../ideas');
const week = require('../week');
const homeAsks = require('../homeAsks');
const chatItems = require('../chatItems');
const orderHelp = require('../businessCommerce/orderHelp');
const newTime = require('../scheduling/newTime');
const planTell = require('../plans/planTell');
const planService = require('../plans/planService');
const { loadViewer } = require('../plans/planViewer');
const tables = require('../tables');
const away = require('../away');
const { zoneFor, inZone, iso, daysFrom, clock, dayWords, dayAndTime, capital, fullClock } = require('./plainTimes');

// The five steps of 07-ui-design-spec.md section 4.
const STEP = { closing: 1, commitment: 2, waiting: 3, timely: 4, optional: 5 };
const GROUPS = ['soon', 'today', 'later'];
// Something this close to closing, or to being due, is "Before 8:00".
const SOON_MS = 3 * 60 * 60 * 1000;
const TASK_DAYS = 7;
const PICKUPS_APART = 2;
const PICKUP_FROM_HOUR = 16;
const PICKUP_WORDS = { garbage: 'garbage', recycling: 'recycling', yard_waste: 'yard waste', bulk_pickup: 'bulk items' };
// A day without a time is saved as 9 AM that day, by every app and by the assistant.
const DAY_ONLY_HOUR = 9;

const joined = (...parts) => parts.filter(Boolean).join(' · ') || null;
const open = (label, link) => ({ kind: 'open', label, style: 'plain', link });
const listed = (words) => (words.length <= 1 ? words[0] || '' : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

// What an app may say it can open (`opens`), by the link.
const LINKS = [
  ['plan_requests', /^pantopus:\/\/plans\/[^/?]+\/requests$/], ['plan', /^pantopus:\/\/plans\/[^/?]+$/],
  ['task', /^pantopus:\/\/homes\/[^/]+\/tasks\//], ['home_members', /^pantopus:\/\/homes\/[^/]+\/members/],
  ['notifications', /^pantopus:\/\/notifications/], ['connections', /^pantopus:\/\/connections/],
  ['assistant', /^pantopus:\/\/assistant/], ['post', /^pantopus:\/\/posts\//], ['dispatch', /^pantopus:\/\/dispatch\//],
  ['business_dispatch', /^pantopus:\/\/business\/[^/]+\/dispatch\//], ['business_orders', /^pantopus:\/\/business(?:es\/[^/?]+\/orders(?:\?status=refund_asks)?|\/[^/]+\/orders\/[^/?]+)$/],
  ['order', /^pantopus:\/\/order\//], ['invoice', /^pantopus:\/\/invoice\//], ['activity', /^pantopus:\/\/activity/],
  ['chat', /^pantopus:\/\/chat\/[^/?]+$/], ['mailbox', /^pantopus:\/\/mailbox/], ['week', /^pantopus:\/\/week$/],
  ['table', /^pantopus:\/\/tables\/[^/]+$/], ['business_tables', /^pantopus:\/\/business\/[^/]+\/tables(?:\/[^/]+)?$/],
  ['away', /^pantopus:\/\/away(?:\?id=[0-9a-f-]{36})?$/],
  ['talk', /^pantopus:\/\/gigs\/[^/?]+\/talks\/[^/?]+$/], ['bid', /^pantopus:\/\/gigs\/[^/?]+\/bids\/[^/?]+$/],
  ['listing_talk', /^pantopus:\/\/listings\/[^/?]+\/talks\/[^/?]+$/], ['listing_offers', /^pantopus:\/\/listings\/[^/?]+\/offers$/], ['listing', /^pantopus:\/\/listings\/[^/?]+$/],
  ['listing_ask', /^pantopus:\/\/listings\/[^/?]+\/ask\/[^/?]+$/],
  ['bids', /^pantopus:\/\/gigs\/[^/?]+\/bids$/], ['deal', /^pantopus:\/\/deals\/[^/?]+$/], ['gig', /^pantopus:\/\/gigs\/[^/?]+$/],
];
const linkKind = (link) => LINKS.find(([, pattern]) => pattern.test(link))?.[0] || null;

// ─── What today's list already reads, said the new way ─────────────────────

// By the old list's type: its step, whether the chance is gone once its time passes, and the button.
const KNOWN = {
  plan_requests: { step: STEP.waiting, closes: true, label: 'See who asked' },
  home_invite: { step: STEP.waiting, closes: true, label: 'See the invitation', noLine: true },
  household_request: { step: STEP.waiting, label: 'See the request' },
  connection_request: { step: STEP.waiting, label: 'See the request' },
  question_answered: { step: STEP.timely, label: 'See the answers' },
  dispatch_changed: { step: STEP.waiting, label: 'See the new terms' },
  dispatch_done: { step: STEP.waiting, label: 'Take a look' },
  dispatch_quotes: { step: STEP.waiting, closes: true, label: 'See the quotes' },
  dispatch_pay: { step: STEP.waiting, closes: true, label: 'Go to the payment', verb: 'Pay' },
  dispatch_invite: { step: STEP.waiting, closes: true, label: 'See the request' },
  dispatch_item_offer: { step: STEP.waiting, closes: true, label: 'See the offers' },
  dispatch_item_pay: { step: STEP.waiting, closes: true, label: 'Go to the payment', verb: 'Pay' },
  dispatch_item_confirm: { step: STEP.waiting, label: 'Take a look' },
  dispatch_item_window: { step: STEP.waiting, label: 'See the time' },
  dispatch_job: { step: STEP.commitment, label: 'See the job', noLine: true },
};

/** Within three hours from now, also past midnight. */
const isNear = (at, now) => Boolean(at) && at > now && at.toMillis() - now.toMillis() <= SOON_MS;
/** What follows "by": the time today or in the next hours ("12:10 AM"), else the day. */
const byWords = (at, now) => (daysFrom(at, now) === 0 || isNear(at, now) ? clock(at, now) : dayWords(at, now));
const startsLine = (at, now) => `It starts ${daysFrom(at, now) === 0 || isNear(at, now) ? `at ${clock(at, now)}` : dayAndTime(at, now)}`;

function fromOld(item, read) {
  const known = KNOWN[item.type] || { step: STEP.waiting, label: 'Take a look' };
  const at = item.due_at ? inZone(item.due_at, read.timeZone) : null;
  const ahead = at && at > read.now;
  return {
    id: item.id, type: item.type, step: known.step, closes: Boolean(known.closes),
    title: item.title, subtitle: item.subtitle || null,
    line: ahead && known.closes && !known.noLine ? `${known.verb || 'Answer'} by ${byWords(at, read.now)}` : null,
    deadline: at, hideAfter: known.closes && ahead ? at : null,
    link: item.link, subject: item.subject || null, actions: [open(known.label, item.link)],
  };
}

const stillComing = (item, read) => {
  const at = item.due_at ? inZone(item.due_at, read.timeZone) : null;
  const plan = item.subject.id;
  // The plan, then what they would say yes to: "Now Sunday at 9:00 AM, at Crown Park".
  const { title, timed, where } = item.changed;
  const changed = [timed && at ? dayAndTime(at, read.now) : null, where].filter(Boolean).join(', ');
  return {
    id: item.id, type: 'still_coming', step: STEP.waiting, closes: true, title: item.title, subtitle: title,
    line: changed ? `Now ${changed}` : null,
    deadline: at, hideAfter: at, link: item.link, subject: item.subject,
    actions: [
      { kind: 'still_coming', label: "I'm coming", style: 'filled', plan_id: plan, coming: true },
      { kind: 'still_coming', label: "Can't make it", style: 'plain', plan_id: plan, coming: false },
    ],
  };
};

const carried = (run) => async (read) => (await run(read)).map((item) => (item.type === 'still_coming' ? stillComing(item, read) : fromOld(item, read)));

/** What somebody asked them in a chat and still waits for: the question itself, and the chat it is answered in. */
async function chatAskItems(read) {
  return (await chatItems.waitingFor(read.userId, read.now.toMillis())).map(({ id, room_id: room, type, name, turned, card, ends_at: ends }) => {
    const at = ends ? inZone(ends, read.timeZone) : null;
    // One of the household's jobs is a question of its own; the others say what they are, with the words under it.
    const job = type === 'home_job';
    const link = `pantopus://chat/${room}`;
    return {
      id: `chat_ask:${id}`, type: 'chat_ask', step: STEP.waiting, closes: true, title: job ? `${name} asks: ${clip(card.title, 80)}` : turned ? `${name} suggests another time` : card.label,
      subtitle: job ? clip(card.detail, 160) : joined(clip(card.title, 80), type === 'time' && at ? capital(dayAndTime(at, read.now)) : null),
      line: job && at ? `Answer by ${byWords(at, read.now)}` : null, deadline: at, hideAfter: at, link, subject: { type: 'chat', id: room }, actions: [open('See the question', link)],
    };
  });
}

/** Plans somebody invited them to that they haven't answered: not "Maybe", which is an answer. */
async function planInviteItems(read) {
  return ((await read.plans()).invited || []).filter((card) => card.my_invite?.status === 'pending').map((card) => {
    const picking = card.dates?.state === 'picking';
    const starts = card.starts_at && !picking ? inZone(card.starts_at, read.timeZone) : null;
    const closes = !picking && card.asking_closes_at ? inZone(card.asking_closes_at, read.timeZone) : starts;
    const link = `pantopus://plans/${card.id}`;
    return {
      id: `plan_invite:${card.my_invite.id}`, type: 'plan_invite', step: STEP.waiting, closes: true,
      title: `${clip(card.business ? card.host.display_name : firstNameOf(card.host), 40) || 'Someone'} invited you to “${clip(card.title, 50)}”`, subtitle: picking ? 'Picking a date' : starts && capital(dayAndTime(starts, read.now)),
      line: closes ? `Answer by ${byWords(closes, read.now)}` : null, deadline: closes, hideAfter: closes, link, subject: { type: 'plan', id: card.id }, actions: [open('See the invitation', link)],
    };
  });
}

/** The person's own tasks, and overdue ones that are nobody's: another member's are theirs to do. */
async function taskItems(read) {
  const { now, timeZone, homeId } = read;
  const elsewhere = await old.otherHomes(read);
  const items = [];
  for (const { home, task } of await old.openTasks(read)) {
    const mine = String(task.assigned_to || '') === String(read.userId);
    if (task.assigned_to && !mine) continue;
    const can = task.capabilities || {};
    const due = task.due_at ? inZone(task.due_at, timeZone) : null;
    const days = due ? daysFrom(due, now) : null;
    const dayOnly = Boolean(due) && due.hour === DAY_ONLY_HOUR && due.minute === 0;
    const overdue = Boolean(due) && (days < 0 || (due < now && !dayOnly));
    if (!mine && !(overdue && (can.can_edit || can.can_complete))) continue;
    if (due && days > TASK_DAYS) continue;
    // "Coming up at home" on this screen lists the shown home's tasks from tomorrow on; one due in the next hours, past
    // midnight, can't wait there.
    const near = !dayOnly && isNear(due, now);
    if (due && days >= 1 && home.id === homeId && !near) continue;
    const link = `pantopus://homes/${home.id}/tasks/${task.id}`;
    let line = null;
    if (due && days === 0) line = dayOnly ? 'Due today' : `${overdue ? 'Was due at' : 'By'} ${clock(due, now)}`;
    else if (due) line = near ? `By ${clock(due, now)}` : `${overdue ? 'Was due' : 'Due'} ${dayWords(due, now)}`;
    items.push({
      id: `task:${task.id}`, type: 'task', step: STEP.commitment, title: clip(task.title, 70) || 'A task at home',
      subtitle: joined(mine ? 'For you' : 'For anyone at home', elsewhere.get(home.id)), line,
      deadline: dayOnly ? due.endOf('day') : due, hideAfter: null, link, subject: { type: 'task', id: task.id, home_id: home.id },
      actions: [
        ...(can.can_complete ? [{ kind: 'task_done', label: 'Done', style: 'filled', home_id: home.id, task_id: task.id }] : []),
        open('See the task', link),
      ],
    });
  }
  return items;
}

const NUDGE_TYPES = {
  plan_weather: { type: 'plan_weather', step: STEP.commitment },
  follow_up: { type: 'check_back', step: STEP.timely },
};

/** The plans that weather notices are about: Map id → { starts, at, room, title }. A plan that is off has none. */
async function plansUnderWeather(nudges, read) {
  const ids = [...new Set(nudges.filter(({ request }) => request?.kind === 'plan_weather' && request.subject?.type === 'plan').map(({ request }) => request.subject.id))].filter(isUuid);
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('Plan').select('post_id, status, chat_room_id, post:Post!inner(event_date, title)').in('post_id', ids);
  if (error) throw new Error(`Plans of weather notices read failed: ${error.message}`);
  return new Map((data || []).filter((plan) => plan.status === 'open').map((plan) => [plan.post_id, { starts: inZone(plan.post.event_date, read.timeZone), at: plan.post.event_date, room: plan.chat_room_id || null, title: clip(plan.post.title, 60) }]));
}

async function nudgeItems(read) {
  const found = await old.openNudges(read);
  const planOf = await plansUnderWeather(found, read);
  // A forecast for Saturday says nothing about a plan that is on Sunday now. The new time is checked afresh.
  const { isForStart, kindsNamed } = require('./nudges/plans');
  const nudges = found.filter(({ row, request }) => request?.kind !== 'plan_weather' || !planOf.has(request.subject?.id) || isForStart(row.idempotency_key, planOf.get(request.subject.id).at));
  // Once the host has written to the group since the forecast came, it is dealt with. A new and worse one comes as a notice of its own.
  const told = new Set((await Promise.all(nudges.map(async ({ row, request }) => {
    const plan = request?.kind === 'plan_weather' ? planOf.get(request.subject?.id) : null;
    if (!plan) return null;
    // Also when they had told the group of it at its worst before the notice came.
    const before = () => planTell.toldOfKinds({ post_id: request.subject.id, host_user_id: read.userId, chat_room_id: plan.room, post: { event_date: plan.at } }, kindsNamed(row.idempotency_key));
    return await tables.toldSince(read.userId, plan, row.created_at) || await before() ? row.id : null;
  }))).filter(Boolean));
  // The message for the group opens in the app itself, where it can (plans/planTell.js); else the assistant has it.
  const tells = planOf.size > 0 && Boolean(read.names?.has('plan_tell')) && await planTell.isOn(read.userId);
  return nudges.flatMap(({ row, request }) => {
    const { type, step } = NUDGE_TYPES[request?.kind] || { type: 'suggestion', step: STEP.optional };
    const weather = type === 'plan_weather';
    const starts = weather ? planOf.get(request.subject?.id)?.starts || null : null;
    // Rain over a plan matters until it starts: today's is a commitment of today, tomorrow's waits.
    if (weather && (!(starts > read.now) || told.has(row.id))) return [];
    const plan = weather && tells ? request.subject.id : null;
    const link = plan ? `pantopus://plans/${plan}` : `pantopus://assistant?nudge=${row.id}`;
    return {
      id: `nudge:${row.id}`, type, step, title: clip(row.title, 80) || 'A suggestion from Pantopus',
      // Which plan it is. The day a notice came says something only of the others.
      subtitle: weather ? planOf.get(request.subject.id).title : capital(dayWords(inZone(row.created_at, read.timeZone), read.now)),
      line: weather ? startsLine(starts, read.now) : null, deadline: starts, hideAfter: starts,
      link, subject: request?.subject || null, about: request?.subject || null,
      actions: plan ? [{ kind: 'plan_tell_open', label: 'Tell the group', style: 'filled', plan_id: plan, about: 'weather' }, open('Open the plan', link)] : [open('Take a look', link)],
    };
  });
}

// ─── What each app used to add by itself ───────────────────────────────────

/** New orders waiting for a yes, for each business where the person has a seat and their role handles orders. */
async function businessOrderItems(read) {
  const seats = await businessSeats(read);
  // An expired order may still be 'placed' while its worker catches up. Leave it
  // out before counting. A busy second shop must not crowd this one out of Today.
  const rows = await Promise.all(seats.map(async (seat) => {
    const { data, count, error } = await supabaseAdmin.from('BusinessOrder')
      .select('placed_at, accept_deadline_at', { count: 'exact' })
      .eq('business_user_id', seat.id).eq('status', 'placed')
      .or(`accept_deadline_at.is.null,accept_deadline_at.gt."${read.now.toUTC().toISO()}"`)
      .order('accept_deadline_at', { ascending: true, nullsFirst: false })
      .order('placed_at', { ascending: true }).limit(1);
    if (error || !Number.isSafeInteger(count) || Boolean(count) !== Boolean(data?.length)) {
      throw new Error('New orders read failed');
    }
    if (!count) return null;
    const acting = await actingForBusiness({ businessUserId: seat.id, actorUserId: read.userId, permission: 'orders.manage' });
    if (!acting.ok && ![403, 404].includes(acting.status)) throw new Error('Order access check failed');
    if (!acting.ok) return null;
    const [first] = data;
    const placed = first.placed_at ? inZone(first.placed_at, read.timeZone) : null;
    const next = first.accept_deadline_at ? inZone(first.accept_deadline_at, read.timeZone) : null;
    const link = `pantopus://businesses/${seat.id}/orders`;
    return {
      id: `business_orders:${seat.id}`, type: 'business_orders', step: STEP.closing,
      title: `${count} new ${count === 1 ? 'order' : 'orders'} at ${seat.name}`,
      subtitle: placed && count === 1 ? `It came in ${daysFrom(placed, read.now) === 0 ? `at ${clock(placed, read.now)}` : dayAndTime(placed, read.now)}` : null,
      line: next ? `${count === 1 ? 'Answer' : 'Next answer due'} by ${byWords(next, read.now)}` : null,
      deadline: next, hideAfter: next,
      link, subject: { type: 'business', id: seat.id }, actions: [open('See the orders', link)],
    };
  }));
  return rows.filter(Boolean);
}

/** Refunds a customer asked for, for each business where the person may give one and runs the orders. */
async function refundAskItems(read) {
  const seats = await businessSeats(read);
  if (!seats.length) return [];
  const waiting = await orderHelp.waitingAt(seats.map((seat) => seat.id), read.now.toMillis());
  const mine = seats.filter((seat) => waiting.has(seat.id));
  const allowed = await Promise.all(mine.map(async (seat) => {
    const acting = await Promise.all(['finance.manage', 'orders.manage'].map((permission) => actingForBusiness({ businessUserId: seat.id, actorUserId: read.userId, permission })));
    if (acting.some((one) => !one.ok && ![403, 404].includes(one.status))) throw new Error('Refund access check failed');
    return acting.every((one) => one.ok);
  }));
  return mine.filter((_, i) => allowed[i]).map((seat) => {
    const asked = waiting.get(seat.id);
    const until = inZone(asked[0].request.due_at, read.timeZone);
    const link = asked.length === 1 ? `pantopus://business/${seat.id}/orders/${asked[0].order.id}` : `pantopus://businesses/${seat.id}/orders?status=refund_asks`;
    return {
      id: `refund_asked:${seat.id}`, type: 'refund_asked', step: STEP.waiting, closes: true, title: `${orderHelp.countWords(asked.length)} at ${seat.name}`,
      subtitle: null, line: `Answer by ${byWords(until, read.now)}`, deadline: until, hideAfter: inZone(asked[asked.length - 1].request.due_at, read.timeZone),
      link, subject: { type: 'business', id: seat.id }, actions: [open(asked.length === 1 ? 'See the order' : 'See the orders', link)],
    };
  });
}

const REFUND_ANSWERS = {
  said_no: (name) => `${name} said no to a refund`, no_answer: (name) => `${name} didn't answer about a refund`, sent_back: () => 'Your bank sent a refund back',
  cant_refund: (name, why) => (why === 'dispute' ? 'Your bank is looking at a payment' : `${name} can't refund it any more`),
};

/** What became of a refund the person asked for, for a day: a no, no answer, or money the bank sent back. */
async function refundAnswerItems(read) {
  return (await orderHelp.answersFor(read.userId, read.now.toMillis())).map(({ order, name, state, cents, at, why }) => {
    const link = `pantopus://order/${order.id}`;
    return {
      id: `order_help:${order.id}`, type: 'order_help', step: STEP.waiting, title: REFUND_ANSWERS[state](name, why), subtitle: money(cents), line: null,
      deadline: null, hideAfter: inZone(at, read.timeZone).plus({ days: 1 }), link, subject: { type: 'order', id: order.id }, actions: [open('See the order', link)],
    };
  });
}

const TABLE_ITEMS = { held: 'table_answer', other_time: 'table_answer', said_no: 'table_no', no_answer: 'table_no', fell_through: 'table_lost' };

/**
 * A table that doesn't fit its plan any more (contract 15, 6.8), until it is kept, let go or fits again. One that is only held waits for
 * an answer in any case: when its plan is just at another time now, that item says so. Here it says until when, and is kept by taking it.
 */
function unfitItem({ row, state, view, unfit, say }, read) {
  const link = `pantopus://tables/${row.id}`;
  const of = (kind) => view.actions.filter((action) => action.kind === kind);
  const lead = { time: of('table_ask_again'), still: of('plan_change') }[unfit.kind] || of('table_let_go').map((action) => ({ ...action, label: 'Let it go', style: 'filled' }));
  const see = open('See it', link);
  const ends = state === 'taken' ? null : inZone(row.outcome.hold_until, read.timeZone);
  const keep = ends ? of('table_take') : [unfit.keep];
  return {
    id: `table_unfit:${row.id}`, type: 'table_unfit', step: STEP.commitment, closes: Boolean(ends), title: unfit.title, subtitle: unfit.subtitle,
    line: ends ? `${unfit.line}. Answer by ${say.when(row.outcome.hold_until)}` : unfit.line,
    deadline: ends, hideAfter: ends || inZone(row.outcome.at, read.timeZone), today: true, link, subject: { type: 'table', id: row.id },
    actions: lead.length ? [...lead, ...keep, see] : [see, ...keep],
  };
}

/** What a café answered about a table: a hold until it ends, a no for a day, and one that fell through until its day; and one that doesn't fit its plan any more. */
async function tableItems(read) {
  return (await tables.mine(read.user, { now: read.now.toMillis(), reader: read.timeZone })).flatMap((found) => {
    const { row, state, view, settled, moved, unfit, say } = found;
    const type = TABLE_ITEMS[state];
    if (unfit && !unfit.kept && (state === 'taken' || (type === 'table_answer' && unfit.kind !== 'time'))) return [unfitItem(found, read)];
    if (!type || settled) return [];
    const link = `pantopus://tables/${row.id}`;
    const ends = type === 'table_answer' ? inZone(row.outcome.hold_until, read.timeZone) : null;
    const until = ends || (type === 'table_no' ? inZone(row.closed_at || row.outcome.answer_by, read.timeZone).plus({ days: 1 }) : inZone(row.outcome.at, read.timeZone));
    return [{
      id: `${type}:${row.id}`, type, step: type === 'table_lost' ? STEP.commitment : STEP.waiting, closes: type === 'table_answer', title: view.title,
      // First the table, then the end of the hold: "Take it" never stands without the day and time it is for.
      subtitle: type !== 'table_answer' || state === 'other_time' ? moved?.line || view.line : moved?.line || `${say.When(row.outcome.at)}, for ${row.outcome.people}`,
      line: ends ? `Answer by ${say.when(row.outcome.hold_until)}` : null,
      deadline: ends, hideAfter: until, today: type === 'table_lost', link, subject: { type: 'table', id: row.id },
      actions: [...view.actions.filter((action) => action.kind !== 'table_elsewhere' || type !== 'table_answer'), open('See it', link)],
    }];
  });
}

/** Tables asked for at the cafés where the person runs orders or bookings. */
async function tableRequestItems(read) {
  const seats = await businessSeats(read);
  if (!seats.length) return [];
  const waiting = await tables.waitingAt(seats.map((seat) => seat.id), read.now.toMillis());
  const asked = seats.filter((seat) => waiting.has(seat.id));
  const allowed = await Promise.all(asked.map(async (seat) => {
    const acting = await Promise.all(tables.PERMISSIONS.map((permission) => actingForBusiness({ businessUserId: seat.id, actorUserId: read.userId, permission })));
    if (acting.some((one) => !one.ok && ![403, 404].includes(one.status))) throw new Error('Table access check failed');
    return acting.some((one) => one.ok);
  }));
  return asked.filter((_, i) => allowed[i]).map((seat) => {
    const rows = waiting.get(seat.id);
    const until = inZone(rows[0].outcome.answer_by, read.timeZone);
    const link = `pantopus://business/${seat.id}/tables${rows.length === 1 ? `/${rows[0].id}` : ''}`;
    return {
      id: `table_request:${seat.id}`, type: 'table_request', step: STEP.waiting, closes: true, title: tables.countWords(rows, read.now.toMillis()), subtitle: seat.name,
      // By the café's clock, with the time: it closes at that minute.
      line: `Answer by ${dayAndTime(until.setZone(rows[0].outcome.zone), read.now.setZone(rows[0].outcome.zone))}`, deadline: until, hideAfter: inZone(rows[rows.length - 1].outcome.answer_by, read.timeZone), link,
      subject: { type: 'business', id: seat.id }, actions: [open(rows.length === 1 ? 'See the request' : 'See the requests', link)],
    };
  });
}

/** The person's own orders ready to pick up: up to two on their own, more as one. One that is brought to them is "ready" too, with nothing for them to do. */
async function readyOrderItems(read) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('id, order_number, ready_at, business:business_user_id(name, username)')
    .eq('customer_user_id', read.userId).eq('status', 'ready').in('fulfillment_mode', ['pickup', 'curbside']).not('placed_at', 'is', null).order('ready_at', { ascending: true }).limit(50);
  if (error) throw new Error(`Ready orders read failed: ${error.message}`);
  const ready = data || [];
  const nameOf = (order) => clip(order.business?.name || order.business?.username, 50);
  const base = { type: 'order_ready', step: STEP.closing, line: null, deadline: null, hideAfter: null };
  if (ready.length > PICKUPS_APART) {
    const link = 'pantopus://activity?tab=active';
    return [{ ...base, id: 'order_ready:all', title: `${ready.length} orders are ready`, subtitle: [...new Set(ready.map(nameOf).filter(Boolean))].join(', ') || null,
      link, subject: null, actions: [open('Show codes', link)] }];
  }
  return ready.map((order) => {
    const link = `pantopus://order/${order.id}`;
    return { ...base, id: `order_ready:${order.id}`, title: order.order_number ? `Order ${order.order_number} is ready` : 'Your order is ready', subtitle: nameOf(order),
      link, subject: { type: 'order', id: order.id }, actions: [open('Show code', link)] };
  });
}

/** What the person owes now, one each. A payment a person already made is not a bill. */
async function billItems(read) {
  const { invoices } = await listReceived(read.userId, { pageSize: 50, state: 'owed' });
  return invoices.filter((invoice) => invoice.kind !== 'payment' && invoice.way_in !== 'person_pay').map((invoice) => {
    const asked = invoice.kind === 'request';
    // A due date is a day, saved at midnight UTC.
    const day = invoice.due_date ? new Date(invoice.due_date).toISOString().slice(0, 10) : null;
    const due = day ? DateTime.fromISO(day, { zone: zoneOr(read.timeZone) }).endOf('day') : null;
    const link = `pantopus://invoice/${invoice.id}`;
    const name = clip(invoice.from?.name, 50) || (asked ? 'Someone' : 'a business');
    const what = clip(moneyCards.whatFor(invoice), 60);
    return {
      id: `${asked ? 'money_request' : 'bill'}:${invoice.id}`, type: asked ? 'money_request' : 'bill', step: asked ? STEP.waiting : STEP.commitment,
      title: asked ? `${name} asked you for ${money(invoice.total_cents)}` : `Bill from ${name}, ${money(invoice.total_cents)}`,
      subtitle: what || null,
      line: due ? `${daysFrom(due, read.now) < 0 ? 'Was due' : 'Due'} ${dayWords(due, read.now)}` : null,
      deadline: due, hideAfter: null, link, subject: { type: 'invoice', id: invoice.id },
      actions: [open(asked ? 'See the request' : 'See the bill', link)],
    };
  });
}

/** Quotes a business sent by itself, as one, and new times suggested for the person's bookings. */
async function answerItems(read) {
  const bookings = schedulingOn();
  const { items } = await customerTransactions.list(read.account, { filter: 'action_needed', kind: bookings ? 'booking,quote' : 'quote', limit: 50 }, { orThrow: true });
  const out = [];
  let quotes = items.filter((item) => item.kind === 'quote' && item.needs_action);
  if (quotes.length && read.dispatch) {
    // A "What do you need?" request compares its own quotes in its own row.
    const own = new Set((await myRequests(read)).flatMap((request) => (request?.quotes || []).map((quote) => quote?.quote_id)).filter(Boolean));
    quotes = quotes.filter((item) => !own.has(item.id));
  }
  if (quotes.length) {
    const ends = quotes.map((item) => item.action?.by).filter(Boolean).map((at) => inZone(at, read.timeZone)).filter((at) => at > read.now).sort((a, b) => a - b);
    const link = 'pantopus://activity?tab=active';
    out.push({
      id: 'quote:waiting', type: 'quote', step: STEP.waiting, closes: true,
      title: quotes.length === 1 ? '1 quote waiting from a local pro' : `${quotes.length} quotes waiting from local pros`,
      subtitle: [...new Set(quotes.map((item) => clip(item.business?.name, 50)).filter(Boolean))].slice(0, 3).join(', ') || null,
      line: ends[0] ? `Answer by ${byWords(ends[0], read.now)}` : null, deadline: ends[0] || null,
      hideAfter: ends.length === quotes.length ? ends[ends.length - 1] : null, link, subject: null,
      actions: [open(quotes.length === 1 ? 'See the quote' : 'See the quotes', link)],
    });
  }
  const suggested = items.filter((one) => one.kind === 'booking' && one.action?.key === 'answer_new_time');
  const answers = await newTime.actionsFor(read.account, suggested.map((item) => item.id));
  for (const item of suggested) {
    const link = 'pantopus://activity?tab=bookings';
    const start = item.starts_at ? inZone(item.starts_at, read.timeZone) : null;
    out.push({
      id: `booking_new_time:${item.id}`, type: 'booking_new_time', step: STEP.waiting, closes: true,
      title: `New time for ${clip(item.title, 60) || 'your booking'}`, subtitle: joined(clip(item.detail_text, 80), clip(item.business?.name, 50)),
      line: answers.get(item.id)?.line || null, deadline: start, hideAfter: start, link, subject: { type: 'booking', id: item.id },
      actions: [...(answers.get(item.id)?.actions || []), open('See the new time', link)],
    });
  }
  return out;
}

/** The next appointment of today and tomorrow the business said yes to (one with a new time to answer is above). */
async function appointmentItems(read) {
  const { bookingsOf } = require('../scheduling/myBookings');
  const { describeBookings } = require('../scheduling/bookingPlace');
  const found = await bookingsOf(read.account, { from: read.now.toUTC().toISO(), to: read.now.startOf('day').plus({ days: 2 }).toUTC().toISO(), orThrow: true });
  const next = found.filter((b) => b.status === 'confirmed' && !b.cohost_of_booking_id
    && !(b.proposed_start_at && String(b.proposed_by) !== String(read.userId))).sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))[0];
  if (!next) return [];
  const words = (await describeBookings([next], { viewer: 'customer', viewerId: read.userId })).get(next.id) || {};
  const at = inZone(next.start_at, read.timeZone);
  const link = 'pantopus://activity?tab=bookings';
  return [{
    id: `appointment:${next.id}`, type: 'appointment', step: STEP.commitment, title: `Appointment ${dayWords(at, read.now)} at ${fullClock(at)}`,
    subtitle: joined(clip(words.service_name, 60), clip(words.with_name, 50)), line: null, deadline: at, hideAfter: at, link,
    subject: { type: 'booking', id: next.id }, actions: [open('See the booking', link)],
  }];
}

async function mailItems(read) {
  const count = await unopenedMail(read.userId, read.now.toJSDate());
  if (!count) return [];
  const link = 'pantopus://mailbox';
  return [{ id: 'mail:unopened', type: 'mail', step: STEP.timely, title: 'You have mail', subtitle: `${count} unopened`, line: null, deadline: null, hideAfter: null,
    link, subject: null, actions: [open('Open Mail', link)] }];
}

/** Tomorrow's bins, from 4 PM where the home is, and only for days the household set. */
async function pickupItems(read) {
  const { pickup, timeZone } = await nextHouseholdPickup(read.homeId, { userId: read.userId, now: read.now.toJSDate(), windowDays: 2 }).catch((err) => {
    if ([403, 404].includes(err?.statusCode) || [403, 404].includes(err?.status)) return { pickup: null };
    throw err;
  });
  if (!pickup || pickup.days_until !== 1) return [];
  const there = read.now.setZone(zoneOr(timeZone));
  if (there.hour < PICKUP_FROM_HOUR) return [];
  // Asked of somebody at home: with a yes the bins aren't the asker's any more, and the one who said it has a task that says so.
  const { ask, taken } = await homeAsks.binsOf(read.userId, read.homeId, pickup.date);
  if (taken) return [];
  return [{ id: `pickup:${read.homeId}:${pickup.date}`, type: 'pickup_tomorrow', step: STEP.commitment, title: 'Pickup is tomorrow',
    subtitle: joined(capital(listed(pickup.kinds.map((kind) => PICKUP_WORDS[kind]))), ask && BINS_BACK[ask.state]?.(ask.name)), line: null, deadline: null, today: true, hideAfter: there.endOf('day'),
    link: null, subject: { type: 'home', id: read.homeId }, actions: [{ kind: 'pickup_days', label: 'See pickup days', style: 'plain' }] }];
}

// How a request for the bins ended without a yes that holds.
const BINS_BACK = {
  declined: (name) => `${name} can't this time`, returned: (name) => `${name} can't after all`, closed: (name) => `${name} didn't answer`,
};

/**
 * "Sam can't take the bins", or didn't answer: for a day, and only until the pickup itself is tomorrow's item. Somebody who won't be there
 * is led to the page about being away, and the line about home leaves the bins out then (`awayParts`).
 */
async function binsBackItems(read) {
  const asks = await homeAsks.mine(read.userId, read.now.toJSDate());
  const found = await Promise.all(asks.map(async (ask) => {
    const silent = ask.state === 'closed';
    const ended = silent ? ask.answer_by : ask.answered_at;
    if (!['declined', 'returned', 'closed'].includes(ask.state) || !ended) return [];
    const evening = inZone(ask.due_at, read.timeZone);
    const until = DateTime.min(inZone(ended, read.timeZone).plus({ days: 1 }), evening.set({ hour: PICKUP_FROM_HOUR, minute: 0 }));
    if (until <= read.now || asks.some((other) => other !== ask && other.home_id === ask.home_id && other.date === ask.date && ['asked', 'accepted', 'done'].includes(other.state))) return [];
    // Somebody else at home may have found a person for them.
    if ((await homeAsks.asksFor(ask.home_id, ask.date)).some((other) => ['accepted', 'done'].includes(other.state))) return [];
    const day = dayWords(evening, read.now);
    // They aren't for somebody who won't be there: then nobody has them. Only on their own screen, in an app that has that page.
    const gone = read.names?.has('away') ? await away.binsAway(read.userId, ask.home_id, ask.date, read.now.toJSDate()) : null;
    if (gone?.hidden || (gone && (await homeAsks.remindedAt(ask.home_id, read.userId)).length)) return [];
    return [{
      id: `home_ask:${ask.id}`, type: 'home_ask_back', step: STEP.timely, title: silent ? `${ask.name} didn't answer about the bins` : `${ask.name} can't take the bins`,
      subtitle: `${gone ? 'Nobody has them' : "They're yours"} ${/^(today|tomorrow)$/.test(day) ? day : `on ${day}`}`, line: null, deadline: null, hideAfter: until, link: gone?.link || null,
      subject: { type: 'home', id: ask.home_id }, actions: gone ? [open('Take a look', gone.link)] : [{ kind: 'pickup_days', label: 'See pickup days', style: 'plain' }],
      ...(gone ? { private: true, away: { home: ask.home_id, date: ask.date } } : {}),
    }];
  }));
  return found.flat();
}

/** "Your week is ready" (services/week): one quiet item, after everything else that waits. */
async function weekItems(read, homeId, deviceZone, names) {
  // An app that can't open it isn't shown it, and its person hasn't passed it over.
  if (names && !names.has('week')) return [];
  const found = await week.item({ user: read.user, homeId, deviceZone, now: read.now.toJSDate() });
  if (!found) return [];
  const link = 'pantopus://week';
  return [{
    id: `your_week:${found.id}`, type: 'your_week', step: STEP.optional, title: found.title, subtitle: found.subtitle, line: null, deadline: null,
    hideAfter: found.closes, link, subject: null, actions: [open('Take a look', link), { kind: 'week_not_now', label: 'Not now', style: 'plain', week_id: found.id }],
  }];
}

/**
 * Home while you're away (services/away): a line about home, and two quiet items after everything else. `private`: they never leave the
 * app's own screens. An app that doesn't say it opens the page is told nothing, not even that something waits elsewhere.
 */
async function awayParts(read) {
  const [bins, homes] = await Promise.all([read.binsBack().catch(() => []), read.homes()]);
  const found = await away.today({
    user: read.user, opens: read.names, homeId: read.homeId || homes.defaultHomeId, said: bins.flatMap((item) => item.away || []), now: read.now.toJSDate(),
  });
  return {
    away: found.away, gone: found.gone,
    items: found.items.map(({ hide_after: until, link, ...item }) => ({
      ...item, step: STEP.optional, line: null, deadline: null, hideAfter: inZone(until, read.timeZone), link, subject: null, actions: [open('Take a look', link)], private: true,
    })),
  };
}

/** The clock at home, for somebody whose phone tells another time. */
async function homeClock(read, deviceZone) {
  return away.homeClock({ homeId: read.homeId || (await read.homes()).defaultHomeId, deviceZone, zone: read.timeZone, now: read.now });
}

/** A new time that was suggested for a task they are booked for: the old one stands until they answer (services/gigNewTime.js). */
async function newTimeItems(read) {
  const found = await require('../gigNewTime').waitingFor(read.user.id, read.now.toMillis());
  return found.map((item) => {
    const until = inZone(item.until, read.timeZone);
    const link = `pantopus://gigs/${item.gig_id}`;
    return {
      id: `gig_new_time:${item.id}`, type: 'gig_new_time', step: STEP.closing, closes: true, title: `${item.name} suggests a new time: ${item.title}`, subtitle: null,
      line: `${dealWords.near(inZone(item.start, read.timeZone), read.now)}${item.old ? ` instead of ${dealWords.near(inZone(item.old, read.timeZone), read.now)}` : ''}`,
      deadline: until, hideAfter: until, link, subject: { type: 'gig', id: item.gig_id }, actions: [open('Answer', link)],
    };
  });
}

/**
 * Bids to compare, jobs that fit, and the person's own bids on tasks that changed (docs/product/deal-agent/02-pilot-contract.md, section 11).
 * Nothing for people without those switches. A limit or a minimum is never in here.
 */
async function dealItems(read) {
  const found = await require('../deals/rows').waitingFor(read.account, { now: read.now.toMillis() });
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  return [
    ...found.compare.map((item) => {
      const until = inZone(item.until, read.timeZone);
      const link = `pantopus://gigs/${item.gig_id}/bids`;
      return {
        id: `deal_bids:${item.deal_id}`, type: 'deal_bids', step: STEP.waiting, closes: true, title: `${dealWords.numberWord(item.count)} ${dealWords.plural(item.count, item.word)}: ${item.title}`, subtitle: null,
        line: `Review by ${dealWords.dueWhen(until, read.now)}`, deadline: until, hideAfter: until, link, subject: { type: 'gig', id: item.gig_id }, actions: [open(item.count === 1 ? `See the ${item.word}` : `Compare ${item.word}s`, link)],
      };
    }),
    ...found.talks.map((item) => {
      const until = inZone(item.until, read.timeZone);
      const [title, line, button] = {
        offer: [`${item.name} suggests terms: ${item.title}`, 'For discussion. Nothing is booked', 'See the offer'], question: [`${item.name} has a question: ${item.title}`, 'Your answer completes your offer', 'Answer it'],
        send: [`Send your ${item.price} bid: ${item.title}`, `${item.name} likes these terms. Nothing is booked yet`, 'See the terms'], book: [`Review the ${item.price} booking: ${item.title}`, `${item.name} sent the bid you settled on`, 'Review it'],
      }[item.kind];
      return {
        id: `deal_talk:${item.talk_id}:${item.kind}`, type: 'deal_talk', step: STEP.waiting, closes: true, title, subtitle: null, line, deadline: until, hideAfter: until, link: item.link, subject: { type: 'gig', id: item.gig_id }, actions: [open(button, item.link)],
      };
    }),
    ...found.outdated.map((item) => {
      const until = inZone(item.until, read.timeZone);
      const link = `pantopus://gigs/${item.gig_id}`;
      return {
        id: `bid_outdated:${item.bid_id}`, type: 'bid_outdated', step: STEP.waiting, closes: true, title: `Check your ${item.word}: ${item.title}`, subtitle: null, line: 'The task changed', deadline: until, hideAfter: until,
        link, subject: { type: 'gig', id: item.gig_id }, actions: [open('Check it', link)],
      };
    }),
    // Reserved for two hours at most, and nobody is booked before it is paid.
    ...(found.reserved || []).map((item) => {
      const until = inZone(item.until, read.timeZone);
      return {
        id: `bid_reserved:${item.bid_id}`, type: 'bid_reserved', step: STEP.closing, closes: true, title: `Pay to book ${item.name}: ${item.title}`, subtitle: null, line: `Reserved until ${dealWords.near(until, read.now)}`, deadline: until, hideAfter: until,
        link: item.link, subject: { type: 'gig', id: item.gig_id }, actions: [open('See it', item.link)],
      };
    }),
    ...found.matches.map((item) => {
      const link = `pantopus://deals/${item.deal_id}`;
      return {
        id: `deal_matches:${item.deal_id}`, type: 'deal_matches', step: STEP.optional, closes: false, title: `${count(item.count, 'job fits', 'jobs fit')} your ${['Weekend work', 'Weekend plan'].includes(item.title) ? 'weekend' : 'search'}`, subtitle: null, line: null,
        deadline: null, hideAfter: null, link, subject: { type: 'deal', id: item.deal_id }, actions: [open('See them', link)],
      };
    }),
  ];
}

/**
 * Things bought and sold (docs/product/deal-agent/07-items-contract.md, section 10): offers to compare, new items that fit, this person's own offers
 * on items that changed, and what people want to know about something they sell: how many, never who. Nothing for people without that switch.
 */
async function itemItems(read) {
  const [asked, privately, found] = await Promise.all([require('../deals/items/questions').waitingFor(read.account), require('../deals/items/private/asks').waitingFor(read.account), require('../deals/items/board').waitingFor(read.account, read.now.toMillis())]);
  const at = (value) => inZone(value, read.timeZone);
  return [...found.talks.map((item) => {
    const [title, line, button] = {
      offer: [`${item.name} suggests terms: ${item.title}`, 'For discussion. Nothing is sold', 'See the offer'], send: [`Send your ${item.price} offer: ${item.title}`, `${item.name} likes these terms. Nothing is bought yet`, 'See the terms'], accept: [`Review the ${item.price} offer: ${item.title}`, `${item.name} sent the offer you settled on`, 'Review it'],
    }[item.kind];
    return { id: `listing_talk:${item.talk_id}:${item.kind}`, type: 'listing_talk', step: STEP.waiting, closes: true, title, subtitle: null, line, deadline: at(item.until), hideAfter: at(item.until), link: item.link, subject: { type: 'listing', id: item.listing_id }, actions: [open(button, item.link)] };
  }), ...found.outdated.map((item) => ({
    id: `offer_outdated:${item.offer_id}`, type: 'offer_outdated', step: STEP.waiting, closes: true, title: `Look at your offer again: ${item.title}`, subtitle: null, line: 'The seller corrected something', deadline: at(item.until), hideAfter: at(item.until),
    link: item.link, subject: { type: 'listing', id: item.listing_id }, actions: [open('Look at it', item.link)],
  })), ...found.offers.map((item) => ({
    id: `deal_offers:${item.deal_id}`, type: 'deal_offers', step: STEP.waiting, closes: true, title: `${dealWords.numberWord(item.count)} ${dealWords.plural(item.count, 'offer')}: ${item.title}`, subtitle: null, line: `Review by ${dealWords.dueWhen(at(item.until), read.now)}`, deadline: at(item.until), hideAfter: at(item.until),
    link: item.link, subject: { type: 'listing', id: item.listing_id }, actions: [open(item.count === 1 ? 'See the offer' : 'See the offers', item.link)],
  })), ...found.matches.map((item) => ({
    id: `deal_items:${item.deal_id}`, type: 'deal_items', step: STEP.timely, closes: false, title: `${dealWords.numberWord(item.count)} ${dealWords.plural(item.count, 'fits', 'fit')}: ${dealWords.lower(item.title)}`, subtitle: null, line: null, deadline: null, hideAfter: null,
    link: item.link, subject: { type: 'deal', id: item.deal_id }, actions: [open('See what fits', item.link)],
  })), ...asked.map((item) => ({
    id: `listing_ask:${item.listing_id}:${item.key}`, type: 'listing_ask', step: STEP.waiting, closes: false, title: item.question, subtitle: item.title, line: item.line, deadline: null, hideAfter: null,
    link: item.link, subject: { type: 'listing', id: item.listing_id }, actions: [open('Answer it', item.link)],
  })), ...privately.map((item) => ({
    // About something only people it fits can see (08-private-matches-contract.md, section 6).
    id: `private_ask:${item.id}:${item.key}`, type: 'listing_ask', step: STEP.waiting, closes: false, title: item.question, subtitle: item.title, line: item.line, deadline: null, hideAfter: null,
    link: item.link, subject: { type: 'dispatch', id: item.id }, actions: [open('Answer it', item.link)],
  }))];
}

// ─── The order and the words ───────────────────────────────────────────────

/** A suggestion about a plan, post or task that already has its own item says nothing new. */
function withoutRepeats(items) {
  const has = new Set(items.filter((item) => !item.about && item.subject?.id).map((item) => `${item.subject.type}:${item.subject.id}`));
  return items.filter((item) => item.type !== 'suggestion' || !item.about?.id || !has.has(`${item.about.type}:${item.about.id}`));
}

/** Its step and its group. What closes within three hours is as urgent as it gets. */
function placed(item, now) {
  const near = isNear(item.deadline, now);
  const step = item.closes && near ? STEP.closing : item.step;
  let group = 'later';
  // An order that may be answered until tomorrow is still the first of its group, but it isn't "Before 8:00".
  if ((step === STEP.closing && (near || !(item.deadline > now))) || (step === STEP.commitment && near)) group = 'soon';
  // Someone who waits for an answer waits today, however late the answer may come.
  else if (item.today || [STEP.waiting, STEP.timely].includes(step) || (item.deadline && daysFrom(item.deadline, now) <= 0)) group = 'today';
  return { ...item, step, group };
}

const timeOf = (item) => (item.deadline ? item.deadline.toMillis() : Infinity);
const inOrder = (a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.step - b.step || timeOf(a) - timeOf(b) || 0;

/** "Before 8:00": the hour after the last thing in it is due; "Now" when none has a time. */
function soonWords(items, now) {
  const last = Math.max(...items.map(timeOf).filter((ms) => Number.isFinite(ms) && ms > now.toMillis()));
  if (!Number.isFinite(last)) return null;
  const at = DateTime.fromMillis(last, { zone: now.zone });
  const hour = +at === +at.startOf('hour') ? at : at.startOf('hour').plus({ hours: 1 });
  return +hour === +now.endOf('day') + 1 ? 'midnight' : clock(hour, now);
}

function moreLine(more, now, count = more.length) {
  if (count < 1) return null;
  const next = Math.min(...more.map(timeOf).filter((ms) => ms > now.toMillis()));
  const at = Number.isFinite(next) ? DateTime.fromMillis(next, { zone: now.zone }) : null;
  // The end of the day is "due today", not a time to be ready by.
  const timed = at && (at.hasSame(now, 'day') || isNear(at, now)) && +at !== +at.endOf('day');
  return `${count} more${timed ? `, next by ${clock(at, now)}` : ''}`;
}

/** `late`: something is overdue, and then nothing can wait. */
function pageLine(soon, count, words, late) {
  if (!soon) return null;
  const first = words ? `${soon} before ${words}.` : `${soon} ${soon === 1 ? 'needs' : 'need'} you now.`;
  return count > soon && !late ? `${first} The rest can wait.` : first;
}

const view = ({ id, type, group, title, subtitle, line, deadline, hideAfter, link, subject, actions, private: hidden }) => ({
  id, type, group, title, subtitle, line, deadline: deadline ? iso(deadline.toMillis()) : null, hide_after: hideAfter ? iso(hideAfter.toMillis()) : null, link, subject, actions,
  ...(hidden ? { private: true } : {}),
});

/** The same line for an app that keeps another item first: all but that one. Without its id it is taken to be one that still waits. */
const moreLineKept = (items, kept, now) => (kept ? moreLine(items.filter((item) => item.id !== kept), now) : moreLine(items, now, items.length - 1));

const quietWords = (now) => ({
  title: "You're all set.",
  line: now.hour >= 22 || now.hour < 4 ? 'Have a good night.' : `Enjoy your ${now.hour < 12 ? 'morning' : now.hour < 17 ? 'afternoon' : 'evening'}.`,
});

/** The names an app sent in `opens`, or null when it sent none (then nothing is left out). */
function openNames(opens) {
  if (opens == null) return null;
  return new Set((Array.isArray(opens) ? opens : [opens]).flatMap((names) => String(names).split(',')).map((name) => name.trim()).filter(Boolean));
}

const canOpen = (item, names) => !names || (item.link ? names.has(linkKind(item.link)) : item.actions.some((action) => names.has(action.kind)));

/**
 * GET /api/ai/needs-you?view=today.
 * @param {{ user: object, homeId?: string|null, opens?: string|null, kept?: string|null, deviceZone?: string|null, now?: Date }} ctx
 *   user: the signed-in person (req.user). kept: the id of the item the app keeps first on its screen.
 */
async function build({ user, homeId = null, opens = null, kept = null, deviceZone = null, now: at = new Date() }) {
  // Only apps with the simpler Today ask for this, and they draw every kind of plan: the four things the Plans routes hear
  // from them (`biz=1`, `more=1`, `guests=1`, `extras=1`). Without these, whole plans don't exist for the reader.
  const viewer = { id: user.id, role: user.role || null, plansBiz: true, plansMore: true, plansGuests: true, plansExtras: true };
  let partial = false;
  const failed = (source, error) => {
    partial = true;
    logger.warn('needs_you.source_failed', { userId: user.id, view: 'today', source, error: error?.message });
  };
  const flag = (name) => isFeatureEnabledOrThrow(name, viewer).catch((err) => { failed(`flag:${name}`, err); return false; });
  const [zone, plans, dispatch, ideas, weekly, trips] = await Promise.all([
    zoneFor(user.id, deviceZone), flag('plans'), flag('real_world_dispatch'), ideasOn(viewer), week.weekOn(viewer),
    // Read by `flag` first: a switch that can't be read makes the list partial, like any other.
    flag(away.SWITCH).then((on) => on && away.isOn(viewer)).catch(() => false),
  ]);
  let homes = null;
  let listed_ = null;
  let reader_ = null;
  let back = null;
  const names = openNames(opens);
  // Who they are to Plans: for their own plans, and for a plan nearby as Today's idea.
  const reader = () => (reader_ ||= loadViewer(viewer));
  const read = {
    userId: user.id, user: viewer, account: user, timeZone: zone, now: DateTime.fromJSDate(at, { zone }), dispatch, strict: true, names,
    homeId: isUuid(homeId) ? homeId.toLowerCase() : null, homes: () => (homes ||= homesOf(user.id, { orThrow: true })),
    plans: () => (listed_ ||= reader().then(planService.listMine)), binsBack: () => (back ||= binsBackItems(read)),
  };
  const mail = isLaunchFeatureEnabled('mailbox');
  const sources = [
    ['business_orders', businessOrderItems],
    ['orders', readyOrderItems],
    ['refunds_asked', refundAskItems],
    ['refund_answers', refundAnswerItems],
    ['tables', tableItems],
    ['table_requests', tableRequestItems],
    ['plans', plans ? carried(old.planItems) : null],
    ['plan_invites', plans ? planInviteItems : null],
    ['chat_asks', chatAskItems],
    ['tasks', taskItems],
    ['bills', billItems],
    ['appointment', schedulingOn() ? appointmentItems : null],
    ['pickup', read.homeId ? pickupItems : null],
    ['home_asks', () => read.binsBack()],
    ['answers', answerItems],
    ['home_invite', carried(old.inviteItems)],
    ['household_request', carried(old.householdRequestItems)],
    ['connection_request', carried(old.connectionItems)],
    ...(dispatch ? dispatchSources.map(([name, run]) => [name, carried(run)]) : []),
    ['new_times', isLaunchFeatureEnabled('open_gigs') ? newTimeItems : null],
    ['deals', isLaunchFeatureEnabled('open_gigs') ? dealItems : null],
    ['items', isLaunchFeatureEnabled('marketplace') ? itemItems : null],
    ['mail', mail ? mailItems : null],
    ['question_answered', carried(old.questionItems)],
    ['nudges', nudgeItems],
  ].filter(([, run]) => run);
  // The line under Needs you is told beside it, and so are Today's one idea (Finding things) and Your week: none of them makes
  // the list partial. What waits at home does.
  // It goes first: its reads follow one another the longest, and only so many of the request's are sent at a time.
  const [taking, results, idea, weekFound, home, clockAtHome] = await Promise.all([
    withinTime(takingCare.summary(user.id, at, user)).catch((err) => {
      logger.warn('needs_you.taking_care_failed', { userId: user.id, error: err.message });
      return null;
    }),
    Promise.allSettled(sources.map(([, run]) => withinTime(run(read)))),
    ideas ? withinTime(todaysIdea({ user: viewer, opens: names, now: at, reader })).catch(() => null) : null,
    weekly ? withinTime(weekItems(read, homeId, deviceZone, names)).catch((err) => {
      logger.warn('needs_you.week_failed', { userId: user.id, error: err.message });
      return [];
    }) : [],
    // Also after its switch went off: what was paused from there can still be turned on again.
    names?.has('away') ? withinTime(awayParts(read)).catch((err) => {
      // Not whose: it is slowest for somebody with travel dates. For somebody without the switch nothing is missing.
      logger.warn('needs_you.away_failed', { error: err.message });
      if (trips) partial = true;
      return { away: null, items: [], gone: false };
    }) : { away: null, items: [], gone: false },
    trips ? withinTime(homeClock(read, deviceZone)).catch(() => null) : null,
  ]);
  const found = [];
  results.forEach((result, i) => (result.status === 'fulfilled' ? found.push(...result.value) : failed(sources[i][0], result.reason)));

  // After everything else that waits, suggestions too. Jobs for the house aren't for somebody who is away.
  found.push(...(home.gone ? [] : weekFound), ...home.items);

  const all = withoutRepeats(found).filter((item) => !item.hideAfter || item.hideAfter > read.now);
  const items = all.filter((item) => canOpen(item, names)).map((item) => placed(item, read.now)).sort(inOrder);
  const elsewhere = all.filter((item) => !canOpen(item, names) && item.step !== STEP.optional).length;
  const [lead = null, ...more] = items;
  const soon = items.filter((item) => item.group === 'soon');
  const before = soon.length ? soonWords(soon, read.now) : null;
  const titles = { soon: before ? `Before ${before}` : 'Now', today: 'Today', later: 'Later' };
  const state = partial ? 'partial' : items.length || elsewhere ? 'items' : 'quiet';
  return {
    view: 'today',
    as_of: iso(at),
    time_zone: zone,
    state,
    lead: lead ? view(lead) : null,
    more: more.map(view),
    more_line: moreLine(more, read.now),
    // For an app that keeps another item first until the person has looked away (10-first-part-contract.md, 3.7).
    more_line_kept: moreLineKept(items, kept, read.now),
    page_line: pageLine(soon.length, items.length, before, items.some((item) => item.deadline && item.deadline < read.now)),
    groups: GROUPS.filter((key) => items.some((item) => item.group === key)).map((key) => ({ key, title: titles[key] })),
    // While something at home is open, the line about home stands in its place.
    quiet: state === 'quiet' && !home.away?.open ? quietWords(read.now) : null,
    problem: !partial ? null : lead
      ? { title: "We couldn't check everything.", line: 'Something else may be waiting.' }
      : { title: "We couldn't check what needs you", line: "Something may be waiting. Things you've set up, like a weekly plan, may still go ahead." },
    elsewhere: elsewhere ? { count: elsewhere, line: `${elsewhere} ${elsewhere === 1 ? 'thing is' : 'things are'} waiting in the Pantopus phone app.` } : null,
    taking_care: taking,
    // One timely idea, only on a day when nothing needs the person and they haven't paused what Pantopus does
    // (11-finding-things-contract.md, section 7). The field exists only for people with that switch.
    ...(ideas ? { idea: state === 'quiet' && taking && !taking.paused ? idea : null } : {}),
    // Home while you're away (16-home-while-away-contract.md, section 7): both fields exist only for people with that switch.
    ...(trips ? { away: home.away, home_clock: clockAtHome } : {}),
  };
}

// Its sources ask the same things of the database at the same moment: those are read once, and not all at once.
const needsYouToday = (ctx) => together(() => build(ctx));

module.exports = { needsYouToday };
