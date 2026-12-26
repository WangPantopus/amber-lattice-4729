/**
 * The owner's letter: each morning, before the mail round, the businesses whose week (on Mondays) or month (on the first)
 * has just ended where they are (services/businessInsights/ownerLetter.js). Running it again the same day writes nothing twice.
 */
const { writeDue } = require('../services/businessInsights/ownerLetter');

module.exports = async function ownerLetters() {
  await writeDue();
};
