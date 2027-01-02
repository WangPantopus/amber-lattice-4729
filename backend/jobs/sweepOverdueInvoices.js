'use strict';

/**
 * sweepOverdueInvoices: each day, marks the business invoices whose due day has passed, sends each customer one polite
 * reminder and tells the business (services/businessMoney/overdueInvoices.js has the rules and the cut-off for old ones).
 * One server at a time.
 * The same run first deletes the first names of shops' walk-in lines whose day is over (walkInLine.forgetNames): at 17:05 UTC
 * that is every line in the US. And what bookings said about a child or a pet, 30 days after the visit (bookingForWhom.clearOld).
 * Both outside the lock and never throwing, so no part can keep another from running.
 */

const logger = require('../utils/logger');

const JOB = 'sweepOverdueInvoices';

async function sweepOverdueInvoices() {
  await require('../services/scheduling/walkInLine').forgetNames();
  await require('../services/scheduling/bookingForWhom').clearOld();
  const { withJobLock } = require('./jobLock');
  return withJobLock(JOB, 30 * 60, async () => {
    const outcome = await require('../services/businessMoney/overdueInvoices').sweep();
    if (outcome.marked || outcome.reminded || outcome.told) logger.info('sweepOverdueInvoices: done', outcome);
    return outcome;
  });
}

module.exports = sweepOverdueInvoices;
