'use strict';

/**
 * Texts to a phone number. There is no provider yet, so none can go out: `isAvailable` says so, and `sendSms` answers that nothing was
 * sent. Whoever offers a text asks `isAvailable` first and goes by what `sendSms` answers.
 *
 * With a provider (the founder's choice: SMS_PROVIDER, SMS_API_KEY and SMS_FROM_NUMBER) both change here. Neither the number nor the words
 * of a text belong in a log: they name people, and can hold a link that is meant for one of them.
 *
 * Two other kinds of text have their own senders: the code that verifies a phone (accountPhone.js) and a shop's alert about an order that
 * waits (businessCommerce/orderEvents.js).
 */

const logger = require('../utils/logger');

/** Whether a text can go out at all. */
const isAvailable = () => false;

/**
 * Sends one text.
 * @param {{ to: string, body: string }} text  the number (E.164) and the words
 * @returns {Promise<{ success: boolean, error?: string }>}
 */
async function sendSms(_text) {
  logger.warn('A text was not sent: no provider is set up');
  return { success: false, error: 'SMS_NOT_CONFIGURED' };
}

module.exports = { isAvailable, sendSms };
