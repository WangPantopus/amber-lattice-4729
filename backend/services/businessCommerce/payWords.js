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

/**
 * `slot`: the later pickup time asked for, as pickupSlots.check answers it. Null when that time can't be had: then there is nothing to promise.
 * `taxKnown`: false until the address of an order that is brought or shipped is known: what their own card pays may still grow.
 * `asksFirst`: something in the bag was counted too long ago for this order to be accepted by itself (stockCheck.js).
 */
function payWords({ name, mode, settings, dueCents, giftCard, wantsSlot, slot, asksFirst = false, ships = false, taxKnown = true }) {
  if (wantsSlot && !slot) return null;
  // One that is shipped: two days from when it is sent.
  const minutes = ships ? require('./orderShipping').ACCEPT_MS / 60000 : slot ? slot.accept_within_minutes : settings.accept_timeout_minutes;
  const until = minutes ? `within ${spanText(minutes)}` : `by ${momentText(slot.accept_deadline_at, slot.timezone)}`;
  const has = minutes ? `has ${spanText(minutes)}` : `has until ${momentText(slot.accept_deadline_at, slot.timezone)}`;
  const due = shared.money(dueCents);
  const gift = giftCard?.applied ? shared.money(giftCard.applied_cents) : null;
  // A gift card can't pay the tax Pantopus sends in: said first, with what their own card pays.
  const tax = giftCard?.tax_text ? `${giftCard.tax_text} ` : gift && !taxKnown ? 'Sales tax is added once we know the address, and may go on your own card. ' : '';
  const same = (text) => ({ bag: `${tax}${text}`, card: `${tax}${text}` });
  if (mode === 'pay_at_pickup') return same(`Nothing to pay now. ${name} ${has} to accept. Cancel free until they do.`);
  if (settings.auto_accept_prepaid && !asksFirst) {
    const now = dueCents > 0 ? `, so ${due} is charged now${gift ? ` and ${gift} is taken from your gift card` : ''}` : gift ? `, so ${gift} is taken from your gift card now` : '';
    return same(`Accepted right away${now}. You can’t cancel it yourself after that. You can still ask for help${now ? ' or a refund' : ''}.`);
  }
  if (settings.auto_accept_prepaid) {
    // The shop looks first. Said so that it is true as well where an older server answers and accepts it right away: nothing here says that it will wait.
    const maybe = `This may have run out since ${name} last counted.`;
    const when = `when ${name} accepts. That can be right away, or ${until} if they look first. Cancel free until they accept.`;
    if (dueCents > 0) {
      const aside = gift ? ` ${gift} is set aside on your gift card, and goes back on it if they don’t.` : '';
      return { bag: `${tax}${maybe} We hold ${gift ? due : 'it'}, then charge only ${when}${aside}`, card: `${tax}${maybe} We hold ${due} on your card, then charge it only ${when}${aside}` };
    }
    return same(`${maybe} ${gift ? `${gift} is set aside on your gift card, and used only ${when} If they don’t, it goes back on the card.` : `There’s nothing to pay. The order is on ${when}`}`);
  }
  if (dueCents > 0) {
    const aside = gift ? ` ${gift} is set aside on your gift card, and goes back on it if they don’t.` : '';
    return { bag: `${tax}We hold ${gift ? due : 'it'}, then charge only if ${name} accepts ${until}.${aside} Cancel free until they accept.`,
      card: `${tax}We hold ${due} on your card, then charge it only if ${name} accepts ${until}.${aside} Cancel free until they accept.` };
  }
  return same(gift ? `${gift} is set aside on your gift card, and used only if ${name} accepts ${until}. If they don’t, it goes back on the card.${taxKnown ? ' No other card needed.' : ''} Cancel free until they accept.`
    : `There’s nothing to pay. ${name} ${has} to accept. Cancel free until they do.`);
}

module.exports = { payWords };
