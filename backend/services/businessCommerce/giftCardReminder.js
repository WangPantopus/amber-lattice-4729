'use strict';

/**
 * "Tell me when a gift card gets low": one switch of the person who holds the cards, off until they turn it on, kept in "PersonChoice"
 * (`gift_card_low`). It covers every gift card on their account.
 *
 * They are told when an accepted order takes a card from LOW_CENTS or more to less than that, and not again for that card until money has
 * come back onto it. What another order still holds counts as theirs: it can come back. A card an order used up says nothing: the bag said so.
 * The notice can show on a locked phone, so it names no business and no amount. In their quiet hours it waits in the bell without a push;
 * while they have paused everything ("Pause all", ai/pauses.js) there is none. Nor is there one afterwards of an order from while it was off or
 * paused, whenever that order's charge is looked at again (wantedSince).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');

const giftCards = () => require('./giftCards');
const pauses = () => require('../ai/pauses');

const CHOICE = 'gift_card_low';
const LOW_CENTS = 1000;
const TYPE = 'gift_card_low';
const NOTICE = Object.freeze({ title: 'A gift card of yours is getting low', body: 'Open Pantopus to see what’s left.' });

const refused = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const unavailable = () => refused(503, 'UNAVAILABLE', "We couldn't do that right now. Please try again.");

/** Whether this person turned it on. Throws when it can't be read. */
async function isOn(userId) {
  const { data, error } = await supabaseAdmin.from('PersonChoice').select('value').eq('user_id', userId).eq('choice', CHOICE).maybeSingle();
  if (error) throw new Error(`Gift card reminder read failed: ${error.message}`);
  return data?.value?.on === true;
}

/** The switch as the person's list of gift cards shows it, in words that are the same on the web and both apps. */
async function viewOf(userId, on) {
  const paused = on && await pauses().isPaused(userId).catch(() => false);
  return {
    on,
    title: 'Tell me when a gift card gets low',
    text: paused ? 'You paused everything, so no notice comes until you resume.'
      : `One notice when less than ${shared.money(LOW_CENTS)} is left on a card. It never names the shop or the amount.`,
  };
}

/** The switch, or null when it can't be read now: then the list comes without it. */
async function read(userId) {
  try {
    return await viewOf(userId, await isOn(userId));
  } catch (err) {
    logger.warn('giftCards.reminder_unread', { error: err.message });
    return null;
  }
}

/** `PUT /api/gift-cards/low-balance` { on }: turns it on or off. Off takes the row away. */
async function set(userId, body = {}) {
  if (typeof body?.on !== 'boolean') throw refused(400, 'VALIDATION', 'Choose on or off.', { field: 'on' });
  const { error } = body.on
    ? await supabaseAdmin.from('PersonChoice').upsert({ user_id: userId, choice: CHOICE, value: { on: true }, updated_at: new Date().toISOString() }, { onConflict: 'user_id,choice' })
    : await supabaseAdmin.from('PersonChoice').delete().eq('user_id', userId).eq('choice', CHOICE);
  if (error) {
    logger.error('giftCards.reminder_not_kept', { error: error.message });
    throw unavailable();
  }
  return { low_balance: await viewOf(userId, body.on) };
}

/**
 * Whether this person wants to hear of an order accepted at `at` (ms), asked right before it is said: it is on, nothing is paused, and neither
 * of the two was changed since that order. Any change of their settings counts, as a pause leaves no trace once it is over: rather no
 * notice than one of a time they didn't want any.
 */
async function wantedSince(userId, at) {
  const [choice, settings, enabled] = await Promise.all([
    supabaseAdmin.from('PersonChoice').select('value, updated_at').eq('user_id', userId).eq('choice', CHOICE).maybeSingle(),
    supabaseAdmin.from('UserNotificationPreferences').select('autopilot_paused_at, updated_at').eq('user_id', userId).maybeSingle(),
    giftCards().enabledFor(userId),
  ]);
  if (choice.error || settings.error) throw new Error((choice.error || settings.error).message);
  // Strictly: a change in the very same millisecond doesn't show that it came first.
  const before = (row) => !row || Date.parse(row.updated_at) < at;
  return enabled && choice.data?.value?.on === true && !settings.data?.autopilot_paused_at && before(choice.data) && before(settings.data);
}

/** What last put money on a card: a new low after it is news again. */
async function lastRaise(cardId) {
  const { data, error } = await supabaseAdmin.from('BusinessGiftCardLedger').select('id').eq('gift_card_id', cardId)
    .in('entry_kind', ['issue', 'refund_credit']).order('created_at', { ascending: false }).order('id').limit(1).maybeSingle();
  if (error || !data) throw new Error(error?.message || 'no ledger line');
  return data.id;
}

/** After an accepted order was paid from its gift card (orderTender.capture): tells the card's holder if that made it low. Never throws. */
async function afterSpending(order) {
  try {
    const card = await giftCards().readCard(order.gift_card_id);
    const holder = card?.recipient_user_id;
    if (!holder || !['active', 'depleted'].includes(card.status) || card.initial_cents < LOW_CENTS) return;
    const acceptedAt = Date.parse(order.accepted_at);
    if (Number.isNaN(acceptedAt) || !(await isOn(holder))) return;
    const left = card.balance_cents + await heldOn(card.id);
    if (left <= 0 || left >= LOW_CENTS || left + order.gift_card_applied_cents < LOW_CENTS) return;
    const { quietHoursOf, inQuietHours } = require('../plans/planNotifications');
    const quiet = inQuietHours(await quietHoursOf(holder), new Date());
    const idempotencyKey = `gift-card-low:${card.id}:${await lastRaise(card.id)}`;
    // Last of all: they may have turned it off, or paused, while the rest was read.
    if (!(await wantedSince(holder, acceptedAt))) return;
    await require('../notificationService').createNotification({
      userId: holder, type: TYPE, ...NOTICE, icon: '🎁', context: 'personal', link: '/app/rewards', idempotencyKey, sendPush: !quiet,
    });
  } catch (err) {
    logger.warn('giftCards.low_not_told', { giftCardId: order?.gift_card_id, error: err.message });
  }
}

/** What orders nobody has accepted yet hold of a card. */
async function heldOn(cardId) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('gift_card_applied_cents').eq('gift_card_id', cardId).in('status', ['pending_payment', 'placed']);
  if (error) throw new Error(error.message);
  return (data || []).reduce((sum, row) => sum + (row.gift_card_applied_cents || 0), 0);
}

module.exports = { LOW_CENTS, read, set, afterSpending };
