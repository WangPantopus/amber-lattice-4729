// ============================================================
// JOB: Need now, each minute
// Somebody waits at the other end, so nothing here waits for the
// quarter of an hour or the hour: a task nobody took in time is closed
// and its poster told (services/needNow.js), and a helper whose money
// couldn't be held in time is let go (services/gigHoldEnd.js). Of Need now
// tasks only, and no card is tried.
// ============================================================

const { closeUntaken } = require('../services/needNow');
const { letGoUnheld } = require('../services/gigHoldEnd');
const logger = require('../utils/logger');

async function needNowRound() {
  await closeUntaken().catch((err) => logger.error('needNowRound: tasks nobody took were not closed', { error: err.message }));
  await letGoUnheld({ needNow: true }).catch((err) => logger.error('needNowRound: tasks without their money were not let go', { error: err.message }));
}

module.exports = needNowRound;
