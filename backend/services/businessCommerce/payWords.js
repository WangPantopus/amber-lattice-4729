'use strict';

/**
 * What a buyer reads beside the button before they order: what happens with their money, until when the shop answers and whether they can
 * still cancel. Written here once, so that the web and both apps say the same (docs/product/buying-journey/pickup, pickup-pay-* and
 * pickup-accepts-at-once).
 *
 * A time is said ("by Tue, Dec 29, 10 am") only where it stands still while they pay. Where it runs from the moment the order is sent, how
 * long the shop has is said instead ("within 15 minutes").
 */

const { DateTime } = require('luxon');
const shared = require('../businessMoney/shared');

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const spanText = (minutes) => (minutes % 60 === 0 ? plural(minutes / 60, 'hour') : plural(minutes, 'minute'));
const momentText = (iso, zone) => {
  const t = DateTime.fromISO(iso, { zone, locale: 'en-US' });
  return `${t.toFormat(t.minute ? 'ccc, LLL d, h:mm' : 'ccc, LLL d, h')} ${t.hour < 12 ? 'am' : 'pm'}`;
};

/** `slot`: the later pickup time asked for, as pickupSlots.check answers it. Null when that time can't be had: then there is nothing to promise. */
function payWords({ name, mode, settings, dueCents, giftCard, wantsSlot, slot }) {
  if (wantsSlot && !slot) return null;
  const minutes = slot ? slot.accept_within_minutes : settings.accept_timeout_minutes;
  const until = minutes ? `within ${spanText(minutes)}` : `by ${momentText(slot.accept_deadline_at, slot.timezone)}`;
  const has = minutes ? `has ${spanText(minutes)}` : `has until ${momentText(slot.accept_deadline_at, slot.timezone)}`;
  const due = shared.money(dueCents);
  const gift = giftCard?.applied ? shared.money(giftCard.applied_cents) : null;
  const same = (text) => ({ bag: text, card: text });
  if (mode === 'pay_at_pickup') return same(`Nothing to pay now. ${name} ${has} to accept. Cancel free until they do.`);
  if (settings.auto_accept_prepaid) {
    const now = dueCents > 0 ? `, so ${due} is charged now${gift ? ` and ${gift} is taken from your gift card` : ''}` : gift ? `, so ${gift} is taken from your gift card now` : '';
    return same(`Accepted right away${now}. You can’t cancel it yourself after that. You can still ask for help${now ? ' or a refund' : ''}.`);
  }
  if (dueCents > 0) {
    const aside = gift ? ` ${gift} is set aside on your gift card, and goes back on it if they don’t.` : '';
    return { bag: `We hold ${gift ? due : 'it'}, then charge only if ${name} accepts ${until}.${aside} Cancel free until they accept.`,
      card: `We hold ${due} on your card, then charge it only if ${name} accepts ${until}.${aside} Cancel free until they accept.` };
  }
  return same(gift ? `${gift} is set aside on your gift card, and used only if ${name} accepts ${until}. If they don’t, it goes back on the card. No other card needed. Cancel free until they accept.`
    : `There’s nothing to pay. ${name} ${has} to accept. Cancel free until they do.`);
}

module.exports = { payWords };
