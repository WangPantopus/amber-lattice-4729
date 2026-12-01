'use strict';

// Pulse, reinvented: reporting what a reader wrote on someone's post (coord CONTRACT 7b): a board's note, which every
// reader of the board is shown, or a question box's answer, which the post's author is. Neither is a reply, so the
// reply report (a PostReport row with the reply's comment_id) can't name it, and no report table has a column for an
// answer. A report is an ordinary UserReport of the person who wrote it, with the words in its details, one per answer
// and reporter (the id says which), as a card's report is (services/cardReports.js); the reviewer reads the words in
// the Reports queue. Once reported, that person's faces and notes on boards and their answers in the author's list are
// no longer shown to the person who reported them (reportedPeople, read by play.js), unless the report is dismissed.

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { REPORT_REASONS } = require('../postReportService');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DETAILS = 1000;

// Required when used: play.js requires this file for its faces.
// eslint-disable-next-line global-require
const play = () => require('./play');

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

const notFound = () => fail(404, 'PLAY_NOT_FOUND', 'This could not be found.');

/** The report's id for this answer and reporter, as a UUID: the same report again finds the same row. */
function reportIdOf(reportedId, reporterId, answerId) {
  const hex = crypto.createHash('sha256')
    .update(`pantopus:user-report:answer:v1:${String(reportedId).toLowerCase()}:${String(reporterId).toLowerCase()}:${String(answerId).toLowerCase()}`)
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * POST /play/:id/:item/answers/:answer/report — { reason, details? }: a board's note the reader was shown, or (for the
 * post's author) a question box's answer. Answers { reported, already_reported }. 404 for anything the reader isn't
 * shown, 400 for their own words or a reason that isn't one of the report reasons.
 */
async function report({ postId, itemId, answerId, reporterId, reason, details = null }) {
  if (!REPORT_REASONS.includes(reason)) throw fail(400, 'REPORT_INVALID', 'Choose a reason.');
  if (!UUID.test(String(answerId || ''))) throw notFound();
  const target = await play().reach(postId, reporterId);
  const item = target.items.find((candidate) => candidate.id === itemId);
  // A board's notes are shown to everyone reading the board; a question box's answers to the post's author alone.
  if (!item || !(item.kind === 'board' || (item.kind === 'question' && target.own))) throw notFound();
  const { data: answer, error } = await supabaseAdmin.from('PostAnswer').select('id, user_id, value')
    .eq('id', answerId).eq('post_id', target.id).eq('item', item.id).maybeSingle();
  if (error) throw new Error(`Failed to load the answer: ${error.message}`);
  const words = item.kind === 'board' ? answer?.value?.note : answer?.value?.text;
  if (!answer || typeof words !== 'string' || !words.trim()) throw notFound();
  if (String(answer.user_id) === String(reporterId)) throw fail(400, 'REPORT_INVALID', "You can't report your own.");
  const id = reportIdOf(answer.user_id, reporterId, answer.id);
  const what = item.kind === 'board' ? 'A note on a board' : 'An answer to a question box';
  const from = typeof details === 'string' && details.trim() ? `\n\nFrom the person who reported it: ${details.trim()}` : '';
  const text = `${what} on a ${target.moment ? 'Moment' : 'post'} (${target.id}, answer ${answer.id}): "${words.trim()}"${from}`;
  const { data: inserted, error: insertError } = await supabaseAdmin.from('UserReport').upsert({
    id, reported_user_id: answer.user_id, reported_by: reporterId, reason, details: text.slice(0, MAX_DETAILS),
  }, { onConflict: 'id', ignoreDuplicates: true }).select('id');
  if (insertError) throw new Error(`Failed to file the report: ${insertError.message}`);
  const created = Boolean(inserted?.length);
  if (created) {
    // eslint-disable-next-line global-require
    require('../adminAlerts').notifyReportToReview({ kind: 'user', reason, reportId: id })
      .catch((alertError) => logger.warn('play.answer_report_alert_failed', { error: alertError.message }));
  }
  logger.info('play.answer_reported', { postId: target.id, item: item.id, kind: item.kind, created });
  return { reported: true, already_reported: !created };
}

/**
 * The people `viewerId` has reported, whose report wasn't dismissed: their faces and notes on boards, and their answers
 * in the author's list, are not shown to the reader. A read that fails hides nobody.
 */
async function reportedPeople(viewerId) {
  if (!viewerId) return new Set();
  const { data, error } = await supabaseAdmin.from('UserReport').select('reported_user_id')
    .eq('reported_by', viewerId).or('status.is.null,status.neq.dismissed').limit(1000);
  if (error) {
    logger.warn('play.reported_people_unavailable', { error: error.message });
    return new Set();
  }
  return new Set((data || []).map((row) => String(row.reported_user_id)));
}

module.exports = { report, reportedPeople };
