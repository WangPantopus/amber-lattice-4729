'use strict';

/**
 * Tasks made for somebody by Your week, or by their yes to "Can you put the bins out?" (services/homeAsks.js). They are on the
 * household's list like any other, but no notification, briefing or suggestion names one to anybody but the person who made it
 * and the one who has it. The mark says nothing about where the task came from: every household member's app can read it.
 */
const ORIGIN = 'house_job';
const quietFor = (task, userId) => task?.details?.origin === ORIGIN
  && String(task.created_by) !== String(userId) && String(task.assigned_to || '') !== String(userId);

module.exports = { ORIGIN, quietFor };
