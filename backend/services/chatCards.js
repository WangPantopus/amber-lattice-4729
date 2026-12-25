'use strict';

/**
 * The live cards in chat: one entry per kind. A message about something in Pantopus stores what it points to (a kind and
 * an id); the card is read live for each viewer, so nobody sees more than they may.
 *
 * To add a kind, add one entry to KINDS:
 *  - `kind`: metadata.kind on the message, which only the server writes (none for `item`: chatItems.admit checks it);
 *  - `marks`: the metadata keys that go with it, taken off anything a client sends;
 *  - `field`: where the card sits on the message each app reads;
 *  - `cards(messages, { identityUserId, actorUserId })`: a Map of message id → card for this viewer. It looks at the
 *    messages first, so a page without its kind reads nothing, and it never throws.
 */

const moneyCards = require('./moneyCards');
const quoteCards = require('./quotes/quoteCards');
const chatItems = require('./chatItems');

const KINDS = [
  {
    kind: 'money_request',
    marks: ['invoice_id'],
    field: 'money_request',
    cards: (messages, { identityUserId }) => moneyCards.cardsForMessages(messages, identityUserId),
  },
  {
    kind: 'quote',
    marks: ['quote_id'],
    field: 'quote',
    cards: (messages, { identityUserId, actorUserId }) => quoteCards.cardsForMessages(messages, identityUserId, actorUserId),
  },
  // A voice call (services/calls/calls.js): all of it is on the message itself, so there is nothing to read.
  { kind: 'voice_call', marks: [], field: 'voice_call', cards: () => new Map() },
  // Anything else in Pantopus: a thing someone sent, a Pantopus link, a request (services/chatItems).
  { marks: [], field: 'item', cards: (messages, viewer) => chatItems.cardsForMessages(messages, viewer) },
];

const SERVER_KINDS = new Set(KINDS.map(({ kind }) => kind).filter(Boolean));
const SERVER_MARKS = [...new Set(KINDS.flatMap(({ marks }) => marks))];

/**
 * Message id → the fields to put on it (`{ money_request: card }`). `identityUserId` is who the viewer reads as (a
 * business, in its inbox); `actorUserId` is the signed-in person.
 */
async function cardsForChat(messages, identityUserId, actorUserId) {
  const read = await Promise.all(KINDS.map(({ cards }) => cards(messages, { identityUserId, actorUserId })));
  const fields = new Map();
  KINDS.forEach(({ field }, index) => {
    for (const [messageId, card] of read[index]) {
      if (card) fields.set(messageId, { ...fields.get(messageId), [field]: card });
    }
  });
  return fields;
}

/** What a client sent as metadata, without a card's marks: only the server writes a card. */
function withoutCardMarks(metadata) {
  if (!SERVER_KINDS.has(metadata.kind)) return metadata;
  const rest = { ...metadata };
  for (const key of ['kind', ...SERVER_MARKS]) delete rest[key];
  return rest;
}

module.exports = { cardsForChat, withoutCardMarks };
