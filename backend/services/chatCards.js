'use strict';

/**
 * The live cards on a page of chat messages: money (services/moneyCards) and quotes (services/quotes/quoteCards), each
 * a Map of message id → card for this viewer. Both look at the messages first, so a page with neither reads nothing.
 * Never throws.
 */

const moneyCards = require('./moneyCards');
const quoteCards = require('./quotes/quoteCards');

/** `identityUserId` is who the viewer reads as (a business, in its inbox); `actorUserId` is the signed-in person. */
async function cardsForChat(messages, identityUserId, actorUserId) {
  const [money, quotes] = await Promise.all([
    moneyCards.cardsForMessages(messages, identityUserId),
    quoteCards.cardsForMessages(messages, identityUserId, actorUserId),
  ]);
  return { money, quotes };
}

module.exports = { cardsForChat };
