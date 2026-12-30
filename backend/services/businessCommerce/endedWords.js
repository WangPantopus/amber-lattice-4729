'use strict';

/**
 * What a buyer is told of an order that ended without being picked up (turned down, ran out of time, cancelled): what became of the card, the gift
 * card and the punch card's reward that paid for it. The notice (orderEvents.closed) and the order's page (orderViews, `ended_text`) say it with these
 * words alone, so that they can't say two things: the notice as it stood when it ended, the page as it stands now.
 *
 * Nothing is said to be back that isn't known to be, and nothing is promised that could still fail.
 */

const CARD = {
  released: 'Your card hold was released.',
  refunded: 'Your card payment is being refunded; your bank can take a few days to show it.',
  part: 'Part of your card payment is being refunded; your bank can take a few days to show it.',
  // Charged, and none of it back yet: a refund that is still to come, or a question at the bank.
  paid: 'Your card was charged, and nothing has come back yet. Your order shows when it does.',
  pending: "We're still settling your card. Your order shows when it's done.",
};
const gift = {
  back: (money) => `Your gift card has its ${money} back.`,
  later: (money) => `${money} is on its way back to your gift card.`,
  // Its own purchase was refunded since: nothing goes back to it.
  gone: () => 'The gift card on it can’t be used any more.',
};
// orderTender.closedReward's answers, and what the page alone may find: a punch card keeps its newest entries, and this order's may be gone by now.
const REWARD = {
  back: 'Your reward is back on your punch card.',
  ran_out: 'The reward you used on it has run out since.',
  unknown: "We couldn't put your reward back on your punch card.",
  later: "Your reward isn't back on your punch card yet. Your order shows when it is.",
  not_shown: 'Your punch card doesn’t show any more whether your reward is back.',
};

/**
 * @param {{ card?: 'released'|'refunded'|'part'|'paid'|'pending'|null, gift?: 'back'|'later'|'gone'|null, giftText?: string, reward?: string|null }} parts
 *   what the order had to give back, each null when it had none
 */
function endedText({ card = null, gift: onGift = null, giftText = '', reward = null }) {
  return [card ? CARD[card] || CARD.pending : null, onGift ? gift[onGift](giftText) : null, card || onGift ? null : 'Nothing was charged.', reward ? REWARD[reward] || REWARD.later : null]
    .filter(Boolean).join(' ');
}

module.exports = { endedText };
