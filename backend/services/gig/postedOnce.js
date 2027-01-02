'use strict';

/**
 * A task that was sent with the app's own id (`client_request_id`, one for each form) is posted once, however late it is
 * sent again: the phones keep a form whose answer never came and offer to post it later. The task's id is made from that id
 * and who sends it, so the primary key admits one, also when two arrive together, and nobody finds another person's.
 * Without an id a post goes as before (utils/sentTwice.js: the same words within a minute).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { idFrom } = require('../../utils/sentTwice');
const { hasPermission } = require('../../utils/businessPermissions');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the person reads in place of a second task. Which words were sent the first time isn't kept, so it says "if". */
function noticeOf(status, canEdit) {
  if (status === 'cancelled') return 'You already posted this task, and it was canceled. Nothing new was posted. To post it again, start a new task.';
  return `You already posted this task. If you changed anything here since then, it wasn't saved.${canEdit ? ' Edit the task to change it.' : ''}`;
}

/**
 * For a route that posts a task, before its body is checked: a day that has passed since must not refuse a task that is there.
 * `columns`: what the route reads of it, with id, user_id and status; `answer(row, req)`: what it answers of it.
 * Sets `req.postedOnce` for the insert: { id, answered() }, where answered() answers with the row of a request that was faster.
 */
function postedOnce({ columns, answer }) {
  return async (req, res, next) => {
    const key = req.body?.client_request_id;
    // A household task keeps the request it came with (homeTaskGigService). One that isn't an id is refused by the check.
    if (typeof key !== 'string' || !UUID.test(key) || req.body.home_task_source) return next();
    const userId = req.user.id;
    const id = idFrom('gig-post', userId, key.toLowerCase());
    const answered = async () => {
      const { data: row, error } = await supabaseAdmin.from('Gig').select(columns).eq('id', id).maybeSingle();
      if (error) throw error;
      if (!row) return false;
      const own = row.user_id === userId;
      res.set('Cache-Control', 'private, no-store');
      // Posted for a business: only while they may still post for it.
      if (!own && !(await hasPermission(row.user_id, userId, 'gigs.post'))) {
        res.status(403).json({ error: 'You do not have permission to post tasks for this business' });
        return true;
      }
      const canEdit = row.status === 'open' && (own || await hasPermission(row.user_id, userId, 'gigs.manage'));
      const notice = noticeOf(row.status, canEdit);
      res.status(200).json({ ...answer(row, req), message: notice, already_posted: { notice, can_edit: canEdit } });
      return true;
    };
    try {
      if (await answered()) return undefined;
    } catch (err) {
      logger.error('Earlier task post unread', { userId, error: err.message });
      return res.status(503).json({ error: "We couldn't check whether this task was already posted. Please try again.", code: 'UNAVAILABLE' });
    }
    req.postedOnce = { id, answered };
    return next();
  };
}

module.exports = { postedOnce };
