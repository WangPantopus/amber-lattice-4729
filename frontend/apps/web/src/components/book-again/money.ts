// What a private visit with a price says about the poster's card: when the money is held and charged. Every sum is the server's.

import type { gigRequests } from '@pantopus/api';
import { moneyOf } from './words';

type Terms = gigRequests.GigRequestTerms;
type Card = gigRequests.GigRequestCard;

export const SECONDS = 'This can take a few seconds.';
export const CHOOSE_CARD = 'Choose the card to hold the money on.';
export const ENDS_FIRST = 'That card expires before the visit is over and paid. Choose another card, or an earlier day.';
export const ENTER_PRICE = 'Enter a price of $0.50 or more, or 0 for a free visit.';
/** For the helper, before anybody is booked. */
export const SET_OFF_LATER = 'The money is held before the visit. Don’t set off until you see that it’s held.';

/** An answer that didn't go because of the card: another one is chosen next. */
export const isAboutCard = (code: string | null): boolean => ['CARD_REQUIRED', 'CARD_EXPIRED', 'CARD_ENDS_FIRST', 'CARD_CHANGED', 'CARD_NEEDS_YOU'].includes(code ?? '');

/** Dollars as they were typed: 0 for a free visit, null for what is no price. */
export function typedPrice(text: string): number | null {
  const typed = text.trim().replace(/^\$\s*/, '').replace(/,(?=\d{3}(\D|$))/g, '');
  if (!/^(\d{1,6}(\.\d{0,2})?|\.\d{1,2})$/.test(typed)) return null;
  const dollars = Number(typed);
  return dollars === 0 || dollars >= 0.5 ? dollars : null;
}
/** "65" or "72.50", as someone would type it. */
export const priceText = (dollars: number): string => (Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2));

const endOf = ({ start, minutes }: Terms) => Date.parse(start) + minutes * 60_000;
/** Whether the card is still good once the visit is over and paid. */
export const lasts = (card: Card, terms: Terms): boolean => !card.good_until || endOf(terms) < Date.parse(card.good_until);
/** Null: not known of this card. */
const atOnce = (card: Card | null, terms: Terms): boolean | null => (card?.held_at_once_until ? endOf(terms) <= Date.parse(card.held_at_once_until) : null);

/** When the money is held and when it is charged, said before every press that leads there. `yes`: "Sam says yes"; null: both said yes already. */
export function heldWords(terms: Terms, card: Card | null, yes: string | null): string {
  const held = `${moneyOf(terms.price)} is held on ${card?.name ?? 'your card'}`;
  const once = yes ? `when ${yes}` : 'now';
  const now = atOnce(card, terms);
  const first = now === null ? `${held} ${once}. For a visit further ahead it is held the day before.`
    : now ? `${held} ${once}.` : `Nothing is held ${once}. ${held} the day before the visit.`;
  return `${first} It’s charged when you confirm the work. If you don’t answer or report a problem within three days after it’s marked done, it counts as confirmed. If you call the visit off before it starts, the hold is released; a late cancellation can cost a fee, which you see first.`;
}
/** Once both said yes: "Hold $65 and book Sam". */
export const bookWords = (name: string, terms: Terms, card: Card | null): string => (atOnce(card, terms) === false ? `Book ${name}` : `Hold ${moneyOf(terms.price)} and book ${name}`);

/** What is on the table: as agreed or suggested, else as asked. */
export const tableOf = ({ agreed, change, asked }: gigRequests.GigRequest): Terms => agreed ?? change ?? asked;
export const fits = (card: Card | null | undefined, terms: Terms): card is Card => Boolean(card && !card.expired && lasts(card, terms));
/** The card it was asked with can't do it any more, or is gone: it isn't offered again. */
export const needsAnother = (request: gigRequests.GigRequest): boolean => request.unpaid?.another_card === true || !fits(request.card, tableOf(request));
