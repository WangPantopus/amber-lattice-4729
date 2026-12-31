'use strict';

/** Once an hour: shops whose counts are too old to go by are asked to confirm or change them, at most once a week (services/businessCommerce/countNotice.js). */
module.exports = async function oldCountNotice() {
  await require('../services/businessCommerce/countNotice').askAll();
};
