const { reconcilePending } = require('../services/gigStopService');
const { sweep } = require('../services/gigLateFee');
module.exports = async function reconcileGigStop() {
  // One that can't go on doesn't keep the other from it: somebody was told by when there is an answer.
  const [stops, lateFees] = await Promise.allSettled([reconcilePending(100), sweep()]);
  if (stops.status === 'rejected') throw stops.reason;
  if (lateFees.status === 'rejected') throw lateFees.reason;
  return { ...stops.value, lateFees: lateFees.value };
};
