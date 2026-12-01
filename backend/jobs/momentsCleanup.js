/**
 * Moments housekeeping (every 10 minutes; services/moments). Moments end on time without it: every read checks the end
 * time itself. This job:
 *   1. finishes a picture check an upload left running (the process restarted mid-check), and checks again the live
 *      Moments whose check couldn't run (no AI key, a timeout), until it gives up after momentCheck.MAX_ATTEMPTS;
 *   2. deletes the files of Moments that ended 7 days ago, unless a review holds them (held, or a report still open);
 *   3. checks again the cutouts pinned on a picture whose check couldn't run, and deletes the files of removed pins;
 *   4. checks again a Live Photo's motion whose check couldn't run.
 * Each step leaves the rows it finishes behind (their state changes), and pages past the ones it can't finish yet, so
 * none can block the rest.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const store = require('../services/moments/momentStore');
const momentCheck = require('../services/moments/momentCheck');

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_FILES_MS = 7 * DAY_MS;
// An upload's answer waits 12 s for the check; one still checking after this was left behind.
const STUCK_CHECK_MS = 2 * 60 * 1000;
const BATCH = 25;
const MAX_PAGES = 8;

async function page(filter, offset) {
  const { data, error } = await filter(supabaseAdmin.from('Post').select(store.MOMENT_SELECT).eq('is_story', true))
    .order('story_expires_at', { ascending: true })
    .order('id', { ascending: true })
    .range(offset, offset + BATCH - 1);
  if (error) throw new Error(error.message);
  return data || [];
}

// Runs `handle(row)` (true: done, the row leaves the query) over every matching row, up to MAX_PAGES pages a run.
// Rows it couldn't finish stay in the query, so the next page starts past them.
async function each(filter, handle, label) {
  let offset = 0;
  let done = 0;
  for (let p = 0; p < MAX_PAGES; p += 1) {
    const rows = await page(filter, offset);
    let finished = 0;
    for (const row of rows) {
      try {
        if (await handle(row)) finished += 1;
      } catch (error) {
        logger.warn(`[momentsCleanup] ${label} failed`, { momentId: row.id, error: error.message });
      }
    }
    done += finished;
    if (rows.length < BATCH) break;
    offset += rows.length - finished;
  }
  return done;
}

// The pictures a stored Moment's check reads; when they can't be read the check counts as one that couldn't run.
async function checkStored(row) {
  try {
    return await momentCheck.checkPictures(await momentCheck.storedPictures(row),
      { madeUpName: row.identity_context_type === 'pen_name' });
  } catch (error) {
    logger.warn('[momentsCleanup] pictures unreadable', { momentId: row.id, error: error.message });
    return { status: 'unchecked', reasons: [], error: 'pictures unreadable' };
  }
}

function finishStuckChecks(nowIso) {
  const stuckBefore = new Date(Date.now() - STUCK_CHECK_MS).toISOString();
  return each((q) => q.gt('story_expires_at', nowIso).is('archived_at', null)
    .eq('post_metadata->moment->>state', 'checking')
    .lt('post_metadata->moment->>checking_since', stuckBefore),
  async (row) => Boolean(await momentCheck.finishUpload(row, await checkStored(row))), 'stuck check');
}

function recheck(nowIso) {
  return each((q) => q.gt('story_expires_at', nowIso).is('archived_at', null)
    .eq('moderation_state', 'live')
    .eq('post_metadata->moment->>state', 'live')
    .eq('post_metadata->moment->check->>status', 'unchecked'),
  async (row) => Boolean(await momentCheck.applyRecheck(row, await checkStored(row))), 'recheck');
}

// Photo and video Moments that ended KEEP_FILES_MS ago and still have files: recorded ones, or bytes an upload stored
// before it stopped (store.purgeFiles clears the whole folder). Held ones wait for review (a removed one doesn't).
// A kept Moment (posted while its author's `pulse_reinvented` switch was on: My Atlas, coord CONTRACT 6e) keeps its
// files for its author, unless moderation removed it or its author deleted it (Delete tries at once; when that try
// failed, or a review held the files then, this is the only retry, and without it they stayed in storage for good).
// A text card has no picture, but a kept one can hold the files of pins dropped on it, so a deleted or removed kept
// text card is cleared too.
function purgeEnded() {
  const endedBefore = new Date(Date.now() - KEEP_FILES_MS).toISOString();
  return each((q) => q.lt('story_expires_at', endedBefore)
    .or('post_metadata->moment->>kind.neq.text,post_metadata->moment->>kept.eq.true')
    .is('post_metadata->moment->>purged_at', null)
    // Nor one its author kept as a post that stays ("Keep this?"), posted before their switch was on (so not `kept`),
    // unless moderation removed it or its author deleted it.
    .or('post_metadata->moment->>kept_post_at.is.null,archive_reason.eq.moderation,archive_reason.eq.manual')
    .or('moderation_state.neq.held,archive_reason.eq.moderation')
    .or('post_metadata->moment->>kept.is.null,archive_reason.eq.moderation,archive_reason.eq.manual'),
  (row) => store.purgeFiles(row), 'purge');
}

// Pins on a Moment's picture (Pulse, reinvented; coord CONTRACT 8b): cutouts whose picture check couldn't run are
// checked again, and the files of removed pins are deleted. Only rows the switch-on routes wrote; none exist otherwise.
async function pinHousekeeping() {
  const pins = require('../services/pulse/pins');
  const result = { pinsChecked: 0, pinFiles: 0 };
  try {
    result.pinsChecked = await pins.recheckCutouts();
    result.pinFiles = await pins.sweepRemovedFiles();
  } catch (error) {
    logger.warn('[momentsCleanup] pins failed', { error: error.message });
  }
  return result;
}

// A Live Photo's motion (Pulse, reinvented; coord CONTRACT 10b) whose picture check couldn't run when it was sent is
// checked again from its kept frames, so it doesn't stay hidden from everyone but its author for good.
async function motionHousekeeping() {
  try {
    return await require('../services/pulse/motion').recheckUnchecked();
  } catch (error) {
    logger.warn('[momentsCleanup] motion failed', { error: error.message });
    return 0;
  }
}

async function momentsCleanup() {
  const nowIso = new Date().toISOString();
  const stuck = await finishStuckChecks(nowIso);
  const rechecked = await recheck(nowIso);
  const purged = await purgeEnded();
  const { pinsChecked, pinFiles } = await pinHousekeeping();
  const motionsChecked = await motionHousekeeping();
  if (stuck || rechecked || purged || pinsChecked || pinFiles || motionsChecked) {
    logger.info('[momentsCleanup] done', { stuck, rechecked, purged, pinsChecked, pinFiles, motionsChecked });
  }
}

module.exports = momentsCleanup;
