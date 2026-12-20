'use strict';

/**
 * The switches of Real-World Dispatch (Stage 2): `FeatureFlag` rows, read per caller. While `real_world_dispatch` is
 * off for someone, every /api/dispatch route answers 404 for them and no payload names any of this. The two sub-gates
 * (paid individual help, paid goods) also need the first one on. Never throws: unread is off.
 */

const { isFeatureEnabled } = require('../featureFlagService');
const logger = require('../../utils/logger');

const FLAG = 'real_world_dispatch';
const PAID_HELP_FLAG = 'real_world_dispatch_paid_help';
const PAID_GOODS_FLAG = 'real_world_dispatch_paid_goods';

async function on(flag, user) {
  // A signed-in person as `{ id, role }`, or their id alone (the flag service then reads the role itself).
  const who = typeof user === 'string' && user ? user : user?.id ? user : null;
  if (!who) return false;
  try {
    return Boolean(await isFeatureEnabled(flag, who));
  } catch (err) {
    logger.warn('dispatch.flag_unread', { flag, error: err.message });
    return false;
  }
}

/** Whether dispatch is on for this signed-in person (`{ id, role }`). */
const enabledFor = (user) => on(FLAG, user);
const paidHelpFor = async (user) => (await on(FLAG, user)) && on(PAID_HELP_FLAG, user);
const paidGoodsFor = async (user) => (await on(FLAG, user)) && on(PAID_GOODS_FLAG, user);

/**
 * The key the apps read on the profile they load at start: present only while dispatch is on for the person, so an
 * app draws nothing of it otherwise (and nothing on a server older than this).
 * @returns {Promise<{ dispatch?: { enabled: true, paid_help: boolean, paid_goods: boolean } }>}
 */
async function profileKey(user) {
  if (!(await enabledFor(user))) return {};
  const [paidHelp, paidGoods] = await Promise.all([on(PAID_HELP_FLAG, user), on(PAID_GOODS_FLAG, user)]);
  return { dispatch: { enabled: true, paid_help: paidHelp, paid_goods: paidGoods } };
}

module.exports = { FLAG, PAID_HELP_FLAG, PAID_GOODS_FLAG, enabledFor, paidHelpFor, paidGoodsFor, profileKey };
