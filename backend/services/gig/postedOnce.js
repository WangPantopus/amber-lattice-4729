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
 * The task this person posted with this id: null when there is none, else { row, allowed, already_posted }. Posted for a
 * business, it is theirs only while they may still post for it (`allowed`). Throws when it can't be read.
 */
async function postedWith(userId, key, columns) {
  const { data: row, error } = await supabaseAdmin.from('Gig').select(columns).eq('id', taskIdOf(userId, key)).maybeSingle();
  if (error) throw error;
  if (!row) return null;
  const own = row.user_id === userId;
  if (!own && !(await hasPermission(row.user_id, userId, 'gigs.post'))) return { row, allowed: false };
  const canEdit = row.status === 'open' && (own || await hasPermission(row.user_id, userId, 'gigs.manage'));
  return { row, allowed: true, already_posted: { notice: noticeOf(row.status, canEdit), can_edit: canEdit } };
}

const taskIdOf = (userId, key) => idFrom('gig-post', userId, key.toLowerCase());
const unread = (res, userId, err) => {
  logger.error('Earlier task post unread', { userId, error: err.message });
  return res.status(503).json({ error: "We couldn't check whether this task was already posted. Please try again.", code: 'UNAVAILABLE' });
};
const notAllowed = (res) => res.status(403).json({ error: 'You do not have permission to post tasks for this business' });

/**
 * Whether a form whose answer never came was posted. Any 200 also says that this server keeps these ids, so the form may be
 * sent again with its own; an older server has no such address. An id that isn't there, or is another person's: not posted.
 */
async function wasPosted(req, res) {
  const key = req.params.clientRequestId;
  res.set('Cache-Control', 'private, no-store');
  if (!UUID.test(key)) return res.status(400).json({ error: 'Invalid client_request_id' });
  try {
    const found = await postedWith(req.user.id, key, 'id, user_id, status');
    if (!found) return res.json({ posted: false });
    if (!found.allowed) return notAllowed(res);
    return res.json({ posted: true, gig: { id: found.row.id, status: found.row.status }, already_posted: found.already_posted });
  } catch (err) {
    return unread(res, req.user.id, err);
  }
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
    const answered = async () => {
      const found = await postedWith(userId, key, columns);
      if (!found) return false;
      res.set('Cache-Control', 'private, no-store');
      if (found.allowed) res.status(200).json({ ...answer(found.row, req), message: found.already_posted.notice, already_posted: found.already_posted });
      else notAllowed(res);
      return true;
    };
    try {
      if (await answered()) return undefined;
    } catch (err) {
      return unread(res, userId, err);
    }
    req.postedOnce = { id: taskIdOf(userId, key), answered };
    return next();
  };
}

module.exports = { postedOnce, wasPosted };
