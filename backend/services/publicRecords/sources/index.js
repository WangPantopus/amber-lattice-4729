'use strict';

const openData = require('./openDataRegistries');
const federalLists = require('./federalLists');
const localPublic = require('./localPublicRegistries');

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
  wa_doh_health: require('./waTrades').wa_doh_health,
  wa_del_childcare: require('./waTrades').wa_del_childcare,
  wa_lcb_liquor: require('./waTrades').wa_lcb_liquor,
  ...openData,
  ...federalLists,
  ...localPublic,
  ...require('./additionalRegistries'),
};
