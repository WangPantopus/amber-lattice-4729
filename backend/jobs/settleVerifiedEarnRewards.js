// Wave E mail campaign money: one queue, one module (jobs/campaignMoney.js has what each does and when).
const campaignMoneyJob = require('./campaignMoney');

module.exports = function settleVerifiedEarnRewards() {
  return campaignMoneyJob('settleVerifiedEarnRewards');
};
