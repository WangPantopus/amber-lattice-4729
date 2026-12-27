// ============================================================
// JOB: Lapse Task Offers
// Offers nobody picked in time lapse, and the helper is told; a poster whose first offer is about to lapse is reminded
// once (services/gigPriceRules.js). Runs every 10 minutes.
// ============================================================

const logger = require('../utils/logger');
const { lapseOffers, remindToPick } = require('../services/gigPriceRules');

async function lapseGigOffers() {
  for (const [name, step] of [['lapse', lapseOffers], ['remind', remindToPick]]) {
    try {
      const count = await step();
      if (count > 0) logger.info(`[lapseGigOffers] ${name}`, { count });
    } catch (err) {
      logger.error(`[lapseGigOffers] ${name} failed`, { error: err.message });
    }
  }
}

module.exports = lapseGigOffers;
