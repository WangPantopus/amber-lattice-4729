'use strict';

/**
 * Someone who ordered without an account and lost the email: the links to their orders once more (V2.4 M04).
 *
 *  - Asking answers the same, and as fast, whether the address has orders or not. What was found only shows in the one
 *    email that goes to that address, never on the page.
 *  - The link is the one the order was placed with, worked out again (orderEvents.guestOrderLink). It opens what it always
 *    did: the shop and how far the order is. The rest waits for six digits sent to the same address (guestProof.js).
 *  - One address gets it at most every ten minutes and five times a day, whoever asks. The times are kept on the address's
 *    newest order, beside those of its codes, so every server counts the same and a restart forgets nothing.
 *  - The address and the links are never logged.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const guestCheckout = require('../guestCheckout');
const events = require('./orderEvents');
const views = require('./orderViews');

const DAY_MS = 24 * 60 * 60 * 1000;
const WAIT_MS = 10 * 60 * 1000;
const MAILS_A_DAY = 5;
const ORDERS_IN_ONE = 5;
const LOOK_BACK_DAYS = 90;
const ENDED = new Set(['completed', 'declined', 'cancelled', 'expired', 'no_show']);

const ANSWER = { title: 'Check your email', text: 'If an order placed without an account uses this email, its link is on its way. It can take a few minutes.' };

/** The times it was mailed in the last day, oldest first. */
const sentTimes = (order, now) => (Array.isArray(order.guest_proof?.links) ? order.guest_proof.links : []).map(Date.parse).filter((at) => at > now - DAY_MS && at <= now + WAIT_MS).sort((a, b) => a - b);

/**
 * Puts the times on the order, only if its codes stand as they were read (guest_order_proof changes the same field) and it is still this
 * address's: saved to an account or with its address put right since, nothing is written and nothing is mailed.
 */
async function keepTimes(order, times, email) {
  const next = { ...(order.guest_proof || {}), links: times.map((at) => new Date(at).toISOString()) };
  const change = supabaseAdmin.from('BusinessOrder').update({ guest_proof: next }).eq('id', order.id).eq('guest_email', email).is('customer_user_id', null);
  const { data, error } = await (order.guest_proof ? change.eq('guest_proof', JSON.stringify(order.guest_proof)) : change.is('guest_proof', null)).select('id, guest_proof').maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** Marks this mail on the order. Digits asked for in the same moment changed the field: it is read again. Null when another ask was first. */
async function mark(order, now, email) {
  for (let from = order, tries = 0; from && tries < 4; tries += 1) {
    const marked = await keepTimes(from, [...sentTimes(from, now), now], email); // eslint-disable-line no-await-in-loop -- one after another
    if (marked) return marked;
    // eslint-disable-next-line no-await-in-loop -- the same
    const { data, error } = await supabaseAdmin.from('BusinessOrder').select('id, guest_proof').eq('id', order.id).eq('guest_email', email).is('customer_user_id', null).maybeSingle();
    if (error) throw new Error(error.message);
    if (data && sentTimes(data, now).some((at) => now - at < WAIT_MS)) return null;
    from = data;
  }
  return null;
}

async function mailLinks(email) {
  const now = Date.now();
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('guest_email', email).is('customer_user_id', null).not('guest_token_hash', 'is', null)
    .neq('status', 'pending_payment').gte('created_at', new Date(now - LOOK_BACK_DAYS * DAY_MS).toISOString()).order('created_at', { ascending: false }).order('id').limit(50);
  if (error) throw new Error(error.message);
  if (!data?.length) return;
  const times = data.flatMap((order) => sentTimes(order, now)).sort((a, b) => a - b);
  if (times.length >= MAILS_A_DAY || (times.length && now - times[times.length - 1] < WAIT_MS)) return;

  // What still waits to be picked up first, then the latest.
  const shown = [...data.filter((o) => !ENDED.has(o.status)), ...data.filter((o) => ENDED.has(o.status))].slice(0, ORDERS_IN_ONE);
  const [cards, links] = await Promise.all([views.businessCards(shown), Promise.all(shown.map((order) => events.guestOrderLink(order)))]);
  const lines = shown.map((order, i) => {
    const shop = cards.get(order.id);
    const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(shop?.timezone ? { timeZone: shop.timezone } : {}) }).format(new Date(order.placed_at || order.created_at));
    return { link: links[i], text: `${order.order_number} at ${shop?.name || 'the business'}, ${day}` };
  }).filter((line) => line.link);
  if (!lines.length) return;

  // Marked before it is sent. Of two that ask at once, one gets to mark it.
  const marked = await mark(data[0], now, email);
  if (!marked) return;
  const many = lines.length > 1;
  const words = `You asked for the ${many ? 'links to your orders' : 'link to your order'}.`;
  const after = "If you didn't ask for this, you can ignore it. Nothing about your orders has changed.";
  const p = (inner) => `<p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;color:#374151;">${inner}</p>`;
  const esc = guestCheckout.escapeText;
  const sent = await require('../emailService').sendEmail({
    to: email, subject: many ? 'The links to your orders' : `The link to your order ${shown[links.findIndex(Boolean)].order_number}`,
    text: [words, ...lines.map((line) => `${line.text}\n${line.link}`), after].join('\n\n'),
    html: [p(words), ...lines.map((line) => p(`<a href="${esc(line.link)}">${esc(line.text)}</a>`)), p(after)].join(''),
  }).catch((err) => ({ success: false, error: err.message }));
  // Nothing went out, so the next try needn't wait.
  if (sent?.success === false) {
    await keepTimes(marked, sentTimes(marked, now).filter((at) => at !== now), email).catch(() => null);
    throw new Error('not sent');
  }
}

/** POST /api/orders/link-again { email }. The lookup begins after the answer, so nothing about it shows in the time it takes. */
function again(body = {}) {
  const email = guestCheckout.emailFrom(body.email);
  setImmediate(() => mailLinks(email).catch((err) => logger.warn('businessCommerce.link_again_failed', { error: err.message })));
  return ANSWER;
}

module.exports = { again };
