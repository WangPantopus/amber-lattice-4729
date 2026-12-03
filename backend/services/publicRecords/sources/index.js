'use strict';

/** The reader for each source key (config/publicRecordSources.js). A source with no reader here is refused. */
module.exports = {
  wa_lni_contractor: require('./waLni'),
  or_ccb: require('./orCcb'),
  irs_eo_bmf: require('./irsEoBmf'),
  nppes: require('./nppes'),
  fmcsa: require('./fmcsa'),
  or_sos: require('./registries').or_sos,
  ny_dos: require('./registries').ny_dos,
  co_sos: require('./registries').co_sos,
  ct_sos: require('./registries').ct_sos,
  fl_sunbiz: require('./registries').fl_sunbiz,
};
