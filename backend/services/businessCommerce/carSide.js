'use strict';

/**
 * Pickup at the car (V2.1 M16): the shop brings the order out.
 *
 *  - The shop turns it on itself, with where to park (`car_side_enabled`, `car_side_instructions`). Off, nobody is offered it.
 *  - The buyer chooses it in the bag, and the order is placed as `curbside`. In everything else it is a pickup like any other: its times, its
 *    code, its money and its no-show rule are the same. Someone who walks in all the same gets their order at the counter.
 *  - "I'm here" is a tap, once the order is ready and from the day it is for: someone who comes the morning after can say it too. Nobody's position is asked for or kept.
 *  - What to look for ("Blue Subaru, by the door") is for whoever may handle the shop's orders: it is in no notice, email, list or log line, and
 *    the database empties it as soon as the order isn't open any more.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const placeWords = require('./placeWords');

const MODE = 'curbside';
/** Every way to pick an order up oneself, for a query that is about pickups. */
const PICKUP_MODES = ['pickup', MODE];
const WORD_MAX = 60;

const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });

const isCarSide = (order) => order?.fulfillment_mode === MODE;
const isPickup = (order) => PICKUP_MODES.includes(order?.fulfillment_mode);
const asked = (body) => body?.fulfillment_mode === MODE;
/** Where to park at this location (else at the shop), while it brings orders out; else null. */
const whereToPark = (settings, locationId = null) => (settings.car_side_enabled && settings.ordering_enabled ? placeWords.at(settings, locationId).car_side_instructions : null);

const NOT_OFFERED = { status: 409, code: 'CAR_SIDE_OFF', message: "They don't bring orders out to the car right now. You can pick this up inside." };

const zoneOf = (business) => business?.timezone || 'America/Los_Angeles';
const dayOf = (at, zone) => (at ? DateTime.fromMillis(typeof at === 'number' ? at : Date.parse(at), { zone }).toISODate() : null);
/** The day it is picked up on: the chosen one's, or for an order for now the day it was ready. */
const pickupDay = (order, zone) => dayOf(order.scheduled_for_at || order.ready_at, zone);
/** Its day, or one after: the order stays open for whoever comes late. (YYYY-MM-DD, so the later day is the greater text.) */
const isItsDay = (order, business, nowMs) => (pickupDay(order, zoneOf(business)) || '') <= dayOf(nowMs, zoneOf(business));

const arrivalOf = (order) => (order.car_arrival && order.car_arrival.at ? { at: order.car_arrival.at, word: order.car_arrival.word || null } : null);

/** For the buyer's own page of an open order they chose this for; else nothing. */
function buyerKeys(order, business, nowMs = Date.now()) {
  if (!isCarSide(order) || !['placed', 'accepted', 'preparing', 'ready'].includes(order.status)) return {};
  const here = arrivalOf(order);
  return { car_side: {
    instructions: business?.car_side_instructions || null,
    can_say_here: order.status === 'ready' && isItsDay(order, business, nowMs),
    here_at: here?.at || null, word: here?.word || null,
  } };
}

/**
 * Where to come, on the buyer's order: at the car it is where to park. In words that also hold in an app that doesn't know of this yet, and shows
 * them as the shop's pickup instructions. (A page that has `car_side` draws that instead.)
 */
const whereToCome = (order, business) => (isCarSide(order) && business?.car_side_instructions
  ? `They bring it to your car. Where to park: ${business.car_side_instructions} When you’re there, open this order on pantopus.com and tap “I’m here”.` : business?.pickup_instructions || null);

/** For the shop's screens: that it goes out to a car, and, to whoever may handle orders, who is there. */
function shopKeys(order, perms = {}) {
  if (!isCarSide(order)) return {};
  const here = arrivalOf(order);
  return { car_side: { here_at: perms.manage && here ? here.at : null, word: perms.manage && here ? here.word : null } };
}

function wordFrom(sent) {
  const word = typeof sent === 'string' ? sent.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (word.length < 2) throw fail(400, 'VALIDATION', 'Say what they should look for, like “Blue Subaru, by the door”.', { field: 'word' });
  if ([...word].length > WORD_MAX) throw fail(400, 'VALIDATION', `Keep it to ${WORD_MAX} characters.`, { field: 'word' });
  return word;
}

/** `first`: only while nobody has said it yet; null when somebody has, a moment ago. */
async function write(order, arrival, { first = false } = {}) {
  let ask = supabaseAdmin.from('BusinessOrder').update({ car_arrival: arrival, updated_at: new Date().toISOString() })
    .eq('id', order.id).eq('status', 'ready').eq('fulfillment_mode', MODE);
  if (first) ask = ask.is('car_arrival', null);
  const { data, error } = await ask.select('*').maybeSingle();
  if (error) {
    logger.error('carSide.unsaved', { orderId: order.id, error: error.message });
    throw fail(503, 'UNAVAILABLE', "We couldn't tell them right now. Please try again.");
  }
  if (!data && first) return null;
  // It was handed over, or called off, a moment ago.
  if (!data) throw fail(409, 'ORDER_ALREADY_CLOSED', 'This order has moved on. Look at it again.');
  return data;
}

/** "I'm here". `business`: views.businessCards()'s. Answers { order, first }: whether the shop hears of it for the first time. */
async function arrive(order, sentWord, business, nowMs = Date.now()) {
  if (!isCarSide(order)) throw fail(409, 'NOT_CAR_SIDE', 'You chose to pick this up inside.');
  if (order.status !== 'ready') {
    throw ['placed', 'accepted', 'preparing'].includes(order.status) ? fail(409, 'NOT_READY', "It isn't ready yet. This page says when it is.")
      : fail(409, 'ORDER_ALREADY_CLOSED', 'This order is closed.');
  }
  if (!isItsDay(order, business, nowMs)) throw fail(409, 'NOT_TODAY', "This order isn't for today.");
  const word = wordFrom(sentWord);
  let before = arrivalOf(order);
  if (!before) {
    const now = await write(order, { at: new Date(nowMs).toISOString(), word }, { first: true });
    if (now) return { order: now, first: true };
    // Two taps at once: the other one was first, and the shop has heard.
    const { data } = await supabaseAdmin.from('BusinessOrder').select('car_arrival').eq('id', order.id).maybeSingle();
    before = data ? arrivalOf(data) : null;
  }
  return { order: await write(order, { at: before?.at || new Date(nowMs).toISOString(), word }), first: false };
}

/** Tapped too early: they aren't there yet. */
async function leave(order) {
  if (!arrivalOf(order)) return order;
  return write(order, null);
}

module.exports = { MODE, PICKUP_MODES, NOT_OFFERED, isCarSide, isPickup, asked, whereToPark, buyerKeys, whereToCome, shopKeys, arrive, leave };
