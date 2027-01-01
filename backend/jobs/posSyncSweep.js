'use strict';

/**
 * Once an hour: registers (Square, Shopify) nobody has read whole for most of a day are read again (services/posSync#sweep).
 * Their notices arrive one by one and are answered before they are applied, so one that fails would never come back.
 */
async function posSyncSweep() {
  return require('../services/posSync').sweep();
}

module.exports = posSyncSweep;
