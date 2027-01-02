'use strict';

/**
 * "My partner can remind me": for one shop order that somebody will pick up, a person of the same household gets the reminder too. They see that there
 * is a pickup, at which shop, where and until when. Never what was ordered, what it cost, its number or its code, and nothing opens the order.
 *
 * Chosen from a card in Ask (shopTools.js), by the buyer alone. The person chosen hears at once who asked and can say no; the buyer can take it back.
 * Both do it on Taken care of, which ends every row by its id (followUps.cancel). It ends with the order, when the two don't share the home any more,
 * when one blocks the other, and when Taken care of is switched off for the person chosen, since they say no there.
 *
 * Carried like a reminder to order again (orderReminders.js): one AgentRequest row for an order, its id made from the buyer and the order, run by the
 * same job. The row is the chosen person's own (`user_id`), so their "Pause all" holds it; the buyer's is looked at too.
 *
 * `subject`  { type: 'order', id, by, since }   `by`: the buyer. Never sent to an app.
 * `outcome`  { no: [who said no to this order], ... }   kept when somebody else is chosen, so that nobody is asked again.
 *            told: the pickup (markOf) it was already reminded of by the very notice that said who asked, as it was so soon.
 * `due_at`   when the job looks at it next: an hour before the pickup time, and at least once an hour until then, since an order can end or move.
 *
 * It uses no model, so it goes on while the assistant is switched off.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isBlocked } = require('../blockService');
const pauses = require('./pauses');
const rules = require('./rules');
const { homesOf } = require('./assistantKit');
const { linkFor } = require('./appGuide');
const { idFrom } = require('../week/store');

const KIND = 'pickup_partner';
const HOUR_MS = 60 * 60 * 1000;
// How long before a pickup time it reminds, and how often it looks at the order until then.
const AHEAD_MS = HOUR_MS;
const LOOK_MS = HOUR_MS;
// An order without a time is looked at this often: it reminds once the shop has it ready.
const READY_LOOK_MS = 10 * 60 * 1000;
// A pickup can be fourteen days ahead, and later in the day than the asking.
const MOST_MS = 15 * 24 * HOUR_MS;
const MOST_ORDERS = 50;
const BATCH = 200;
const FIELDS = 'id, user_id, home_id, status, summary, subject, due_at, outcome, created_at, updated_at';
const ORDER_FIELDS = 'id, status, business_user_id, customer_user_id, location_id, fulfillment_mode, scheduled_for_at, pickup_window_end_at, created_at, placed_at';

class PartnerError extends Error {
  constructor(status, code, message) { super(message); Object.assign(this, { status, code }); }
}

const table = () => supabaseAdmin.from('AgentRequest');
const views = () => require('../businessCommerce/orderViews');
async function read(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`Pickup reminders: ${what} read failed: ${error.message}`);
  return data;
}

// ─── The order ─────────────────────────────────────────────────────────────

const isOpen = (order) => views().OPEN.includes(order?.status) && require('../businessCommerce/carSide').isPickup(order)
  && !(order.pickup_window_end_at && Date.parse(order.pickup_window_end_at) <= Date.now());

/** What may be said of these orders, by id: { shop, where, when, ends_at }. Nothing in it says what was ordered. */
async function tellable(orders) {
  if (!orders.length) return new Map();
  const shops = await views().businessCards(orders);
  return new Map(orders.map((order) => {
    const shop = shops.get(order.id);
    return [order.id, {
      shop: shop.name, where: shop.location_address, ends_at: order.pickup_window_end_at || null,
      when: views().scheduleKeys(order, shop.timezone).scheduled_pickup_text || (order.status === 'ready' ? 'Ready now, while the shop is open' : 'Once it is ready, while the shop is open'),
    }];
  }));
}

/** When and where it is for, as one mark: another one means that a card about it isn't true any more. */
const markOf = (order) => [order.scheduled_for_at && new Date(order.scheduled_for_at).toISOString(), order.pickup_window_end_at && new Date(order.pickup_window_end_at).toISOString(), order.location_id].join('|');

/** This person's own orders that are still to be picked up, the soonest first: [{ order, told }]. */
async function toPickUp(buyerId) {
  const rows = await read(supabaseAdmin.from('BusinessOrder').select(ORDER_FIELDS).eq('customer_user_id', buyerId).in('status', views().OPEN).not('placed_at', 'is', null)
    .order('created_at', { ascending: false }).limit(MOST_ORDERS), 'orders');
  const orders = rows.filter((order) => String(order.customer_user_id) === String(buyerId) && isOpen(order))
    .sort((a, b) => (Date.parse(a.scheduled_for_at) || 0) - (Date.parse(b.scheduled_for_at) || 0));
  const told = await tellable(orders);
  return orders.map((order) => ({ order, told: told.get(order.id) }));
}

const orderOf = (buyerId, orderId) => read(supabaseAdmin.from('BusinessOrder').select(ORDER_FIELDS).eq('id', orderId).eq('customer_user_id', buyerId).maybeSingle(), 'order');

// ─── Who can be asked ──────────────────────────────────────────────────────

/** Whether this person has the page on which they would say no. Throws when it can't be read. */
const canSayNo = (userId) => require('../featureFlagService').isFeatureEnabledOrThrow(pauses.SWITCH, { id: userId });

/** Whether these two share this home, the buyer may set a reminder there, and neither blocked the other. Who can't say no isn't asked; neither are children and teenagers. */
async function stands(buyerId, homeId, memberId) {
  if (!homeId || await isBlocked(buyerId, memberId) || !await canSayNo(memberId)) return false;
  const people = await require('../homeAsks').peopleAtHome(homeId, buyerId);
  return people.some((one) => one.may_give && String(one.user_id) === String(memberId)) && (await rules.householdStanding(buyerId, homeId, memberId)).ok;
}

/** Whether they want reminders of their home at all. Who doesn't isn't offered, and nobody is told why. */
const wantsReminders = async (userId) => (await rules.memberPrefs(userId)).home_reminders_enabled !== false;

/** Everyone of the buyer's households who can be asked: [{ user_id, name, home_id }]. */
async function people(buyerId) {
  const { homes } = await homesOf(buyerId, { orThrow: true });
  const out = new Map();
  for (const home of homes) {
    // eslint-disable-next-line no-await-in-loop -- one home, seldom two
    for (const one of await require('../homeAsks').peopleAtHome(home.id, buyerId)) {
      // eslint-disable-next-line no-await-in-loop -- somebody blocked never has `may_give`
      if (!out.has(one.user_id) && one.may_give && await canSayNo(one.user_id) && await wantsReminders(one.user_id)
        && (await rules.householdStanding(buyerId, home.id, one.user_id)).ok) out.set(one.user_id, { user_id: one.user_id, name: one.name, home_id: home.id });
    }
  }
  return [...out.values()];
}

// ─── The row ───────────────────────────────────────────────────────────────

const idOf = (buyerId, orderId) => idFrom(KIND, buyerId, orderId);
const rowOf = (id) => read(table().select(FIELDS).eq('id', id).eq('kind', KIND).maybeSingle(), 'row');
const stamp = (row) => new Date(Math.max(Date.now(), (Date.parse(row?.updated_at) || 0) + 1)).toISOString();
/** Writes over the row as it was read. Null: somebody changed it meanwhile. */
async function write(row, changes) {
  const rows = await read(table().update({ updated_at: stamp(row), ...changes }).eq('id', row.id).eq('kind', KIND).eq('updated_at', row.updated_at).select(FIELDS), 'write');
  return rows?.[0] || null;
}
const over = (row, status, outcome) => write(row, { status, outcome: { ...row.outcome, ...outcome }, closed_at: stamp(row) });
const refusals = (row) => row?.outcome?.no || [];
const saidNo = (row, memberId) => refusals(row).includes(String(memberId));

/** Whether it is time to remind: within the hour before a pickup time, or the shop has an order without one ready. */
const isTime = (order, now) => (order.scheduled_for_at ? Date.parse(order.scheduled_for_at) - AHEAD_MS <= now : order.status === 'ready');
/** When to look at it next. */
function nextLook(order, now) {
  if (!order.scheduled_for_at) return new Date(order.status === 'ready' ? now : now + READY_LOOK_MS).toISOString();
  return new Date(Math.min(Math.max(Date.parse(order.scheduled_for_at) - AHEAD_MS, now), now + LOOK_MS)).toISOString();
}

/** Who reminds of this order now, and who said no to it: { user_id: string|null, no: string[] }. */
async function standingOf(buyerId, orderId) {
  const row = await rowOf(idOf(buyerId, orderId));
  return { user_id: row?.status === 'waiting' ? row.user_id : null, no: refusals(row) };
}

/**
 * The buyer's tap. Everything is looked at again: that it is their order, still to be picked up and as the card showed it, and that the other person
 * still lives with them. Another person for the same order takes the place of the one before, who hears that it isn't theirs any more.
 * @returns {Promise<{ status: number, name: string, id: string }>}
 */
async function set({ buyerId, orderId, memberId, homeId, mark }) {
  const order = await orderOf(buyerId, orderId);
  if (!order || !isOpen(order)) throw new PartnerError(410, 'CARD_EXPIRED', "That order isn't waiting to be picked up any more.");
  if (markOf(order) !== mark) throw new PartnerError(409, 'TERMS_CHANGED', 'The pickup changed since this card was made. Ask again to see it as it is now.');
  if (!await stands(buyerId, homeId, memberId) || !await wantsReminders(memberId)) throw new PartnerError(409, 'TERMS_CHANGED', "Pantopus can't ask them to remind you any more. Ask again and choose somebody of your household.");
  const [told, name] = await Promise.all([tellable([order]).then((map) => map.get(order.id)), rules.firstName(memberId)]);
  const id = idOf(buyerId, orderId);
  // Paused by one of them, no reminder goes out: then the word of who asked isn't one either.
  const paused = (await pauses.pausedAmong([memberId, buyerId])).size > 0;
  for (let round = 0; round < 3; round += 1) {
    const row = await rowOf(id); // eslint-disable-line no-await-in-loop -- again only when somebody else wrote it
    if (row?.status === 'waiting' && String(row.user_id) === String(memberId)) return { status: 200, name, id };
    if (saidNo(row, memberId)) throw new PartnerError(409, 'PARTNER_SAID_NO', `${name} said no to this one. You can ask somebody else at home.`);
    const since = new Date().toISOString();
    // So soon that the word of who asked is the reminder too: one notice, not two within minutes. The job looks later, should that one not get out.
    const soon = !paused && isTime(order, Date.now());
    const next = {
      user_id: memberId, home_id: homeId, origin: 'nudge', kind: KIND, status: 'waiting', summary: 'A pickup to be reminded of',
      subject: { type: 'order', id: order.id, by: buyerId, since }, due_at: soon ? new Date(Date.now() + READY_LOOK_MS).toISOString() : nextLook(order, Date.now()),
      outcome: refusals(row).length ? { no: refusals(row) } : {}, closed_at: null,
    };
    let saved;
    if (row) saved = await write(row, next); // eslint-disable-line no-await-in-loop
    else {
      const { data, error } = await table().insert({ id, ...next }).select(FIELDS).single(); // eslint-disable-line no-await-in-loop
      if (error && error.code !== '23505') throw new Error(`Pickup reminder save failed: ${error.message}`);
      saved = data;
    }
    if (!saved) continue;
    const buyer = await rules.firstName(buyerId); // eslint-disable-line no-await-in-loop
    // eslint-disable-next-line no-await-in-loop
    const notice = await rules.notify(memberId, {
      title: `${buyer} asked you to remember a pickup`,
      body: soon ? `${[told.shop, told.where].filter(Boolean).join(', ')}. ${told.when}. This is the reminder too. You can say no.` : `${told.shop}. ${told.when}. Pantopus will remind you then. You can say no.`,
      link: linkFor('rules_settings'), key: `pickup-partner:${id}:${since}:told`, ruleId: id, kind: 'pickup_partner_set',
    });
    if (soon && notice) await write(saved, { outcome: { ...saved.outcome, told: mark }, due_at: new Date(Date.now() + LOOK_MS).toISOString() }); // eslint-disable-line no-await-in-loop
    // eslint-disable-next-line no-await-in-loop -- who moved out or blocked them hears nothing
    if (row?.status === 'waiting' && await stands(buyerId, row.home_id, row.user_id)) {
      // eslint-disable-next-line no-await-in-loop
      await rules.notify(row.user_id, {
        title: "That pickup isn't yours to remember any more", body: `${buyer} asked somebody else at home. Pantopus won't remind you of it.`,
        link: linkFor('rules_settings'), key: `pickup-partner:${id}:${row.subject.since}:instead`, ruleId: id, kind: 'pickup_partner_off',
      });
    }
    return { status: 201, name, id };
  }
  throw new PartnerError(409, 'TERMS_CHANGED', 'This was changed somewhere else just now. Ask again.');
}

const tellBuyer = (row, told, { title, body, key }) => rules.notify(row.subject.by, {
  title, body, link: `/order/${row.subject.id}`, key: `pickup-partner:${row.id}:${row.subject.since}:${key}`, ruleId: row.id, kind: 'pickup_partner_off', metadata: { order_id: row.subject.id },
});

/** From Taken care of, by its id: the person chosen says no, or the buyer takes it back. Null: it is neither's. */
async function endById(userId, id) {
  for (let round = 0; round < 4; round += 1) {
    const row = await rowOf(id); // eslint-disable-line no-await-in-loop
    const mine = row && String(row.user_id) === String(userId);
    if (!row || (!mine && String(row.subject?.by) !== String(userId))) return null;
    // What it is about stays here: the person chosen never gets the order's id.
    const answer = (now) => ({ id: now.id, summary: now.summary, due_at: now.due_at, status: now.status, subject: null });
    if (row.status !== 'waiting') return answer(row);
    const ended = await over(row, 'cancelled', mine ? { no: [...refusals(row), String(userId)] } : { taken_back: true }); // eslint-disable-line no-await-in-loop
    if (!ended) continue;
    if (mine) {
      const order = await orderOf(row.subject.by, row.subject.id); // eslint-disable-line no-await-in-loop
      if (order && isOpen(order)) {
        const [told, name] = await Promise.all([tellable([order]), rules.firstName(userId)]); // eslint-disable-line no-await-in-loop
        // eslint-disable-next-line no-await-in-loop
        await tellBuyer(row, told, { title: `${name} can't remind you this time`, body: `Your pickup at ${told.get(order.id).shop}: ${told.get(order.id).when}.`, key: 'no' });
      }
    }
    return answer(ended);
  }
  throw new Error('The pickup reminder kept changing');
}

// ─── What a screen shows ───────────────────────────────────────────────────

/** For Taken care of: [{ id, mine, name, shop, where, when, at, order_id }]. `mine`: the buyer's own order, which alone has its id; else `name` asked them. */
async function list(userId) {
  const [asked, open] = await Promise.all([
    read(table().select(FIELDS).eq('user_id', userId).eq('origin', 'nudge').eq('kind', KIND).eq('status', 'waiting').limit(MOST_ORDERS), 'rows'),
    read(supabaseAdmin.from('BusinessOrder').select('id').eq('customer_user_id', userId).in('status', views().OPEN).order('created_at', { ascending: false }).limit(MOST_ORDERS), 'orders'),
  ]);
  const own = open.length ? await read(table().select(FIELDS).in('id', open.map((order) => idOf(userId, order.id))).eq('kind', KIND).eq('status', 'waiting'), 'rows') : [];
  const rows = [...own, ...asked];
  if (!rows.length) return [];
  const orders = (await read(supabaseAdmin.from('BusinessOrder').select(ORDER_FIELDS).in('id', rows.map((row) => row.subject.id)), 'orders')).filter(isOpen);
  const [orderById, told] = [new Map(orders.map((order) => [order.id, order])), await tellable(orders)];
  const out = [];
  for (const row of rows) {
    const order = orderById.get(row.subject.id);
    const mine = String(row.subject.by) === String(userId);
    if (!order || String(order.customer_user_id) !== String(row.subject.by)) continue;
    // Who moved out, or was blocked, sees nothing of it from that moment.
    // eslint-disable-next-line no-await-in-loop -- one, seldom two
    if (!await stands(row.subject.by, row.home_id, row.user_id)) continue;
    const name = await rules.firstName(mine ? row.user_id : row.subject.by); // eslint-disable-line no-await-in-loop
    out.push({ id: row.id, mine, name, ...told.get(order.id), at: order.scheduled_for_at || null, ...(mine ? { order_id: order.id } : {}) });
  }
  return out;
}

// ─── The job ───────────────────────────────────────────────────────────────

/** One that is due to be looked at. True: the reminder went out. */
async function visit(row, now) {
  const { by, id, since } = row.subject;
  const order = await orderOf(by, id);
  // Picked up, called off, over, or the order is gone.
  if (!order || !isOpen(order) || now - Date.parse(since) > MOST_MS) {
    await over(row, 'done', { ended: 'order' });
    return false;
  }
  const words = await tellable([order]);
  const { shop, where, when, ends_at: endsAt } = words.get(order.id);
  // Whatever it is that stands in the way, the buyer hears only that it won't come: why is the other person's own.
  const cant = async (why) => {
    if (await over(row, 'couldnt', { error: why })) await tellBuyer(row, words, { title: "Your pickup reminder didn't go out", body: `Pantopus couldn't remind anybody else of your pickup at ${shop}: ${when}.`, key: 'not-sent' });
    return false;
  };
  // Told of this very pickup when they were asked: that notice was the reminder.
  const told = row.outcome?.told === markOf(order);
  if (!await stands(by, row.home_id, row.user_id)) {
    if (!told) return cant('left');
    // It did go out: it ends without a word.
    await over(row, 'done', { ended: 'left' });
    return false;
  }
  // Not yet, or told already: it only waits for the order to end, or to move to another time.
  if (told || !isTime(order, now)) {
    await write(row, { due_at: told ? new Date(now + LOOK_MS).toISOString() : nextLook(order, now) });
    return false;
  }
  if (!await wantsReminders(row.user_id)) return cant('off');
  // Everything paused by one of them: it waits, and goes out late only while it can still be picked up.
  if ((await pauses.pausedAmong([row.user_id, by])).size) return false;
  // From here on it is this server's. Whoever said no or took it back before this has won.
  const mine = await write(row, { outcome: { ...row.outcome, sending: true } });
  if (!mine) return false;
  const key = `pickup-partner:${row.id}:${since}`;
  const buyer = await rules.firstName(by);
  const notice = await rules.notify(row.user_id, {
    title: `Pickup at ${shop}`, body: `${[where, when].filter(Boolean).join('. ')}. ${buyer} asked Pantopus to remind you.`, link: linkFor('rules_settings'), key, ruleId: row.id, kind: KIND,
    expiresAt: endsAt ? Date.parse(endsAt) : now + 12 * HOUR_MS,
  });
  if (!notice) {
    // Sent before a stop in the middle, or not at all: then the next run tries again.
    const sent = await read(supabaseAdmin.from('Notification').select('id').eq('user_id', row.user_id).eq('idempotency_key', key).limit(1), 'notice');
    if (!sent.length) return false;
  }
  await over(mine, 'done', { sending: undefined, notification_id: notice?.id || null });
  return Boolean(notice);
}

/** Every 5 minutes, with the check-backs. */
async function run({ now = Date.now() } = {}) {
  const { data, error } = await pauses.dueRows('user_id', (select) => table().select(select(FIELDS))
    .eq('origin', 'nudge').eq('kind', KIND).eq('status', 'waiting').lte('due_at', new Date(now).toISOString()).order('due_at', { ascending: true }).limit(BATCH));
  if (error) throw new Error(`Due pickup reminders read failed: ${error.message}`);
  let sent = 0;
  for (const row of data || []) {
    try {
      if (await visit(row, now)) sent += 1; // eslint-disable-line no-await-in-loop
    } catch (err) {
      // It stays as it is: the next run finds it.
      logger.warn('pickup_partner.not_run', { id: row.id, error: err.message });
    }
  }
  if (sent) logger.info('pickup_partner.run', { sent });
  return { sent };
}

module.exports = { KIND, PartnerError, toPickUp, markOf, people, standingOf, set, endById, list, run };
