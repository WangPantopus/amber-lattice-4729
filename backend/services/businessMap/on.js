'use strict';

const { isFeatureEnabled } = require('../featureFlagService');
const logger = require('../../utils/logger');

/** Is the business map on for this signed-in person? Anything but a clear yes is off. */
async function businessMapOn(user) {
  if (!user?.id) return false;
  try {
    // Optional sign-in carries no role: by id, the flag service reads it (for the internal-team setting).
    return (await isFeatureEnabled('business_map', user.role === undefined ? user.id : user)) === true;
  } catch (err) {
    logger.warn('business_map.flag_failed', { error: err.message });
    return false;
  }
}

module.exports = { businessMapOn };
