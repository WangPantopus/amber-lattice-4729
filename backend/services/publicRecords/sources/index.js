'use strict';

/** The reader for each source key (config/publicRecordSources.js). A source with no reader here is refused. */
module.exports = {
  wa_lni_contractor: require('./waLni'),
  or_ccb: require('./orCcb'),
  irs_eo_bmf: require('./irsEoBmf'),
  nppes: require('./nppes'),
  fmcsa: require('./fmcsa'),
};
