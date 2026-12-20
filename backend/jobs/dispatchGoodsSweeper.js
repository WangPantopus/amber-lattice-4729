'use strict';

/**
 * Item dispatches that need a nudge from the clock (Real-World Dispatch, Stage 2, Sub-Wave 2C), every 5 minutes:
 * offers and approvals that ran out, handoffs and returns nobody confirmed, things not brought back, pickups nobody
 * came for, and items and watches that lapsed. The steps and their rules are in services/dispatch/goods/sweeper.js.
 * Nothing runs while no item dispatch exists.
 */

const { sweep } = require('../services/dispatch/goods/sweeper');

module.exports = async function dispatchGoodsSweeper() {
  return sweep();
};
