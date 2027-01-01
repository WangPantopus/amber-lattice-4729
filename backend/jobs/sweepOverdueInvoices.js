'use strict';

/**
 * sweepOverdueInvoices: each day, marks the business invoices whose due day has passed, sends each customer one polite
 * reminder and tells the business (services/businessMoney/overdueInvoices.js has the rules and the cut-off for old ones).
 * One server at a time.
 */

const logger = require('../utils/logger');

const JOB = 'sweepOverdueInvoices';

async function sweepOverdueInvoices() {
  const { withJobLock } = require('./jobLock');
  return withJobLock(JOB, 30 * 60, async () => {
    const outcome = await require('../services/businessMoney/overdueInvoices').sweep();
    if (outcome.marked || outcome.reminded || outcome.told) logger.info('sweepOverdueInvoices: done', outcome);
    return outcome;
  });
}

module.exports = sweepOverdueInvoices;
