// VERIFY2 (home_verify_v2, off until the founder turns it on; with it off neither pass changes or sends anything).
//   ownerChecks    hourly: owners whose ID matched the county's owner of record and whose 7 days passed with no objection are approved
//   saleQuestions  daily: people verified before a sale the county has since recorded are asked if they still live there
module.exports = {
  ownerChecks: async () => require('../services/ownerCheck').completeDue(),
  saleQuestions: async () => require('../services/homeVerifyV2').askAfterSales(),
};
