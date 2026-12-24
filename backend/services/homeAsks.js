'use strict';

/**
 * Asking someone at home to do one job, once (docs/product/autopilot-v2/12-your-week-contract.md, section 7).
 *
 * The request is a message in the chat of the two, with the card `home_job` (services/chatItems/asks.js): the message is what
 * counts, and nothing else decides who has the job. It is the asker's until the other says yes. The yes makes the task of the
 * person who gave it; without the task there is no yes. The words are fixed here: they never say where the asker is, when they
 * will be home or why they ask.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { getUserAccess } = require('../utils/homePermissions');
const homeRecordService = require('./homeRecordService');

// What can be asked: the task a yes makes.
const JOBS = {
  bins: { task: 'Put the bins out' },
};

const refuse = (status, code, message) => Object.assign(new Error(message), { status, code });
const NOT_AT_HOME = () => refuse(409, 'NOT_AT_HOME', "You two don't share this home any more, so this can't be answered.");

/** The task a request made, or null. Throws on a failed read. */
async function taskOf(homeId, messageId) {
  const { data, error } = await supabaseAdmin.from('HomeTask').select('id, status, assigned_to, created_by')
    .eq('home_id', homeId).eq('details->>ask', String(messageId)).limit(1);
  if (error) throw new Error(`Task read failed: ${error.message}`);
  return (data && data[0]) || null;
}

/** Takes away the task a request made, as the person who made it. One that is done stays. */
async function dropTask(homeId, messageId) {
  const task = await taskOf(homeId, messageId);
  if (!task || task.status === 'done') return;
  try {
    await homeRecordService.mutate({ homeId, actorId: task.created_by, kind: 'task', action: 'delete', recordId: task.id });
  } catch (err) {
    if (err.code !== 'HOME_RECORD_NOT_FOUND') throw err;
  }
}

/** "I'll do it": the task and the yes are one step. The task is found again by the message, so two taps make one. */
async function accept({ ask, answerer, asker, messageId }) {
  const job = JOBS[ask.job];
  if (!job || !ask.home_id) throw refuse(409, 'NO_ACTION', "This can't be answered here.");
  const access = await getUserAccess(ask.home_id, asker);
  if (!access.hasAccess) throw NOT_AT_HOME();
  try {
    const { newTaskVisibility } = require('./ai/actionCards');
    await homeRecordService.mutate({
      homeId: ask.home_id, actorId: String(answerer), kind: 'task', action: 'create', requestId: String(messageId).toLowerCase(),
      payload: {
        task_type: 'chore', title: job.task, due_at: ask.due_at, assigned_to: String(answerer),
        visibility: await newTaskVisibility(ask.home_id, String(answerer), null),
        details: { origin: 'home_ask', ask: String(messageId).toLowerCase(), job: ask.job },
      },
    });
  } catch (err) {
    if (err.statusCode === 403 || err.statusCode === 404) throw NOT_AT_HOME();
    throw err;
  }
  return {
    state: 'accepted',
    reply: { text: "I'll do it.", alone: true },
    // Not recorded because the asker took it back, or its time passed: the task goes too. While it is still open the next tap
    // finds the same task, and when a tap at the same moment was recorded, the task is that one's.
    undo: async (state) => {
      if (state === 'accepted' || state === 'open') return;
      await dropTask(ask.home_id, messageId).catch((err) => logger.warn('home_ask.task_left', { messageId, error: err.message }));
    },
  };
}

/** "I can't after all": the job is the asker's again, and the task goes. */
async function handBack({ ask, messageId }) {
  const task = await taskOf(ask.home_id, messageId);
  if (task?.status === 'done') throw refuse(409, 'ALREADY_DONE', "You've already done this one.");
  return {
    state: 'returned',
    reply: { text: "Sorry, I can't after all.", alone: true },
    after: () => dropTask(ask.home_id, messageId).catch((err) => logger.warn('home_ask.task_left', { messageId, error: err.message })),
  };
}

module.exports = { JOBS, accept, handBack, taskOf, dropTask };
