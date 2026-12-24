'use strict';

/**
 * A job somebody added from Your week was their choice, and they were told nobody else is alerted. So it is on the household's
 * list, but no notification names it to anyone else until they take it.
 */
const quietFor = (task, userId) => task?.details?.origin === 'your_week'
  && String(task.created_by) !== String(userId) && String(task.assigned_to || '') !== String(userId);

module.exports = { quietFor };
