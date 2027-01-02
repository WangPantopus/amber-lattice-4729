// ============================================================
// CLOSED REPORTS CLEANUP JOB
// A report about a post, a reply or an item for sale keeps what that said
// when it was reported and who wrote it, so that deleting or changing it
// doesn't empty the admin's list. Not for good: KEPT_DAYS after the admin
// has closed the report, the title, the words and the person are emptied
// (the founder's decision, December 27, 2026). The report itself stays,
// with its reason and how it was decided.
// A report that is still open, or open again, keeps everything.
// Runs daily at 4:50 AM UTC, a batch at a time; running it twice changes
// nothing more.
// The same run first deletes the first names of shops' walk-in lines, a day
// after the line's day (walkInLine.forgetNames, which never fails this job).
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

const KEPT_DAYS = 90;
const CLOSED = ['resolved', 'dismissed'];
const BATCH = 500;
const KEPT = {
  PostReport: ['reported_title', 'reported_words', 'writer_id', 'made_up_name'],
  ListingReport: ['item_title', 'item_words', 'seller_id'],
};

async function empty(table, cutoff) {
  const something = KEPT[table].map((column) => `${column}.not.is.null`).join(',');
  const due = (query) => query.in('status', CLOSED).lt('resolved_at', cutoff);
  const { data, error } = await due(supabaseAdmin.from(table).select('id')).or(something).order('resolved_at').limit(BATCH);
  if (error) throw error;
  if (!data.length) return 0;
  // Asked again here, so that a report opened again meanwhile keeps its words.
  const done = await due(supabaseAdmin.from(table).update(Object.fromEntries(KEPT[table].map((column) => [column, null])))
    .in('id', data.map((report) => report.id))).select('id');
  if (done.error) throw done.error;
  return done.data.length;
}

async function closedReportsCleanup() {
  await require('../services/scheduling/walkInLine').forgetNames();
  const cutoff = new Date(Date.now() - KEPT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const emptied = { posts: await empty('PostReport', cutoff), items: await empty('ListingReport', cutoff) };
  if (emptied.posts || emptied.items) logger.info('[ClosedReportsCleanup] Words of old closed reports emptied', emptied);
  return emptied;
}

module.exports = closedReportsCleanup;
