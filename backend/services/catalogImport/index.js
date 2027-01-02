'use strict';

/**
 * The 60-second catalog importer (Wave D; wire contract §4 and the addendum's I1–I4): a business's website, photos of
 * its menu, a PDF, a CSV or a starter list, read into one review that its owner edits and publishes.
 *
 * Every import is a row of BusinessCatalogImportJob. It runs in this process: the request waits for it up to four
 * seconds and answers it whole, or answers "running" and the app polls. An import ends within 57 seconds; one whose
 * server went away is found out when it is next read.
 *
 * AI reads only for photos, PDFs and pages that declare nothing, at most 5 times in 24 hours and 15 in 30 days for a
 * business, and never while the business has paused Pantopus's help; the other lanes never use it and keep working past the limit. Uploads are held in memory for the read and
 * never stored; a job keeps the items, the site's host and path or the file's name, and nothing else of the source.
 */

const path = require('node:path');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { audit } = require('../businessActing');
const { siteOf } = require('../businessEnrichment/links');
const { buildJob, businessKindOf, htmlText, mergeLines, missesChoices } = require('./normalize');
const { SiteReader, websiteUrl } = require('./site');
const { readWebsite } = require('./urlDetectors');
const { readPagesWithAi } = require('./websiteAiExtractor');
const { kindOfUpload, readPhotos, openPdf, readPdfWithAi } = require('./visionExtractor');
const { readCsv } = require('./csvImporter');
const { listTemplates, templateLines } = require('./templates');
const { existingItems, matcher } = require('./duplicates');
const { readReview } = require('./review');
const { publishCatalog } = require('./autoWire');
const ai = require('./aiReading');
const { businessPaused } = require('../ai/businessPause');
const { ImportError, failure, invalid, asImportError, suggestedFor } = require('./errors');

const WAIT_MS = 4000;
const JOB_MS = 57_000;
// Longer than any step goes without saying so: past it, the server that ran the import is gone.
const STALE_MS = 90_000;
// How often a publish says it is still going (a hundred services to switch on can outlast STALE_MS).
const BEAT_MS = 15_000;
const CLAIM_TRIES = 6;
const CLAIM_WAIT_MS = 300;
const DAILY_AI = 5;
const MONTHLY_AI = 15;
const DAY_MS = 24 * 60 * 60 * 1000;
const AUDIT_ACTION = 'catalog.import_published';
const TABLE = 'BusinessCatalogImportJob';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const iso = (value) => (value ? new Date(value).toISOString() : null);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The job as the apps read it. Only a review (or a published job's record of it) carries items. */
function jobView(job) {
  const past = new Date(job.expires_at).getTime() < Date.now();
  const status = past && job.status !== 'published' ? 'expired' : job.status;
  const shown = !past && ['ready_for_review', 'published'].includes(status);
  const items = shown ? job.extracted_items.map(({ ref: _ref, choices_left_out: _choices, ...item }) => item) : [];
  const failed = status === 'failed';
  return {
    id: job.id,
    lane: job.lane,
    source_ref: job.source_ref,
    detected_platform: job.detected_platform,
    status,
    progress_message: job.progress_message,
    item_count: shown ? items.length : 0,
    published_count: job.published_count,
    categories: shown ? job.extracted_categories : [],
    items,
    // A job that can be reviewed keeps its notes for the owner where a failed one keeps its reason.
    warnings: shown && job.error_message ? job.error_message.split('\n') : [],
    error_code: failed ? job.error_code : null,
    error_message: failed ? job.error_message : null,
    suggested_lanes: failed ? suggestedFor(job.error_code, job.lane) : [],
    ai_used: job.ai_tokens_used > 0,
    created_at: iso(job.created_at),
    updated_at: iso(job.updated_at),
    expires_at: iso(job.expires_at),
    published_at: iso(job.published_at),
  };
}

// ── Storing a job ────────────────────────────────────────────

async function createJob(row) {
  const { data, error } = await supabaseAdmin.from(TABLE).insert({ status: 'running', ...row }).select('*').single();
  if (error) throw error;
  return data;
}

/** Changes a job only while it is in `from`; null when it has moved on. */
async function changeJob(id, from, fields) {
  const { data, error } = await supabaseAdmin.from(TABLE).update({ ...fields, updated_at: new Date().toISOString() })
    .eq('id', id).in('status', from).select('*');
  if (error) throw error;
  return data[0] || null;
}

/** Sentences for the person waiting, at most one write a second, and none after the job has ended. */
function progressOf(job) {
  let last = 0;
  return (sentence) => {
    if (Date.now() - last < 1000) return;
    last = Date.now();
    changeJob(job.id, ['running'], { progress_message: String(sentence).slice(0, 200) }).catch(() => {});
  };
}

async function readProfile(businessId) {
  const [{ data: profile, error }, { data: user }] = await Promise.all([
    supabaseAdmin.from('BusinessProfile').select('business_type, categories').eq('business_user_id', businessId).maybeSingle(),
    supabaseAdmin.from('User').select('name').eq('id', businessId).maybeSingle(),
  ]);
  if (error) throw error;
  return { business_type: profile?.business_type, categories: profile?.categories || [], name: user?.name || '' };
}

/** Turns what a lane read into the review: one shape, the lines already in the catalog marked, notes for the owner. */
async function stageJob(job, { lines, confidence, businessKind, platform, notes = [], tokens }) {
  const built = buildJob(lines, { businessKind, confidence });
  if (!built.items.length) throw failure('IMPORT_EMPTY', { lane: job.lane });
  const match = matcher(await existingItems(job.business_user_id));
  const names = new Map(built.categories.map((category) => [category.temp_id, category.name]));
  for (const item of built.items) {
    item.duplicate_of_item_id = match({ ...item, duplicate_of_item_id: null, category_name: names.get(item.category_temp_id) })?.id || null;
  }
  const choices = built.items.filter(missesChoices).length;
  const warnings = [...notes, ...(choices ? [`${plural(choices, 'item has', 'items have')} more sizes, colors or other choices than we could bring over. Customers can't order ${choices === 1 ? 'it' : 'them'} until you add the choices.`] : []),
    ...(built.truncated ? [`We stopped at ${built.items.length} items.`] : [])];
  return changeJob(job.id, ['running'], {
    status: 'ready_for_review',
    detected_platform: platform,
    extracted_items: built.items,
    extracted_categories: built.categories,
    item_count: built.items.length,
    progress_message: `Found ${plural(built.items.length, 'item')}${built.categories.length ? ` in ${plural(built.categories.length, 'category', 'categories')}` : ''}`,
    error_code: null,
    error_message: warnings.length ? warnings.join('\n') : null,
    ...(tokens === undefined ? {} : { ai_tokens_used: tokens }),
  });
}

/**
 * Runs an import and answers what the request says: the review when it is done within four seconds, the running job
 * when it isn't, or the failure when it has already failed (it is on the job either way).
 * @param {object} job
 * @param {(tools: { signal: AbortSignal, progress: Function }) => Promise<object>} work  resolves to stageJob's options
 * @returns {Promise<{ status: 200|202, job: object, done: Promise }>}  `done` settles when the import has ended
 */
async function runJob(job, work) {
  const started = Date.now();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), JOB_MS);
  const run = (async () => {
    try {
      const read = await work({ signal: deadline.signal, progress: progressOf(job) });
      const done = await stageJob(job, read);
      logger.info('Catalog import read', { jobId: job.id, lane: job.lane, platform: read.platform, items: done?.item_count, ai: (read.tokens || 0) > 0, ms: Date.now() - started });
      return { job: done || job };
    } catch (err) {
      const known = asImportError(err, job.lane);
      if (!known) logger.error('Catalog import failed', { jobId: job.id, lane: job.lane, error: err.message });
      else logger.info('Catalog import ended without items', { jobId: job.id, lane: job.lane, code: known.code, ms: Date.now() - started });
      const error = known || failure('IMPORT_INTERRUPTED', { lane: job.lane });
      error.details = { ...error.details, job_id: job.id };
      await changeJob(job.id, ['running'], { status: 'failed', error_code: error.code, error_message: error.message, progress_message: null })
        .catch((saveError) => logger.error('Catalog import failure not saved', { jobId: job.id, error: saveError.message }));
      return { error };
    } finally { clearTimeout(timer); }
  })();
  let wait;
  const first = await Promise.race([run, new Promise((resolve) => { wait = setTimeout(() => resolve(null), WAIT_MS); })]);
  clearTimeout(wait);
  if (first?.error) throw first.error;
  if (first) return { status: 200, job: jobView(first.job), done: run };
  const { data } = await supabaseAdmin.from(TABLE).select('*').eq('id', job.id).maybeSingle();
  return { status: 202, job: jobView(data || job), done: run };
}

// ── AI reads ─────────────────────────────────────────────────

/** When the next AI read is free for a business whose other reads are `rows` (newest first), and which limit it is at. */
function quotaLeft(rows, now) {
  const times = rows.map((row) => new Date(row.created_at).getTime());
  const today = times.filter((time) => time > now - DAY_MS);
  const day = today.length >= DAILY_AI ? today[DAILY_AI - 1] + DAY_MS : 0;
  const month = times.length >= MONTHLY_AI ? times[MONTHLY_AI - 1] + 30 * DAY_MS : 0;
  return { resets: Math.max(day, month), monthly: month >= day };
}
const isEarlier = (a, b) => a.created_at < b.created_at || (a.created_at === b.created_at && a.id < b.id);

/**
 * Counts this import as an AI read before it starts (so two at once can't both take the last one), or throws
 * AI_QUOTA_EXCEEDED with when the next one is free. `giveBack` undoes it when nothing was read.
 *
 * An import holds its place (ai_tokens_used 1) while it looks at the others'. Two that want the last place see each
 * other: the one made first looks again until the other has stepped back, so one of them reads, and never both.
 */
async function takeAiTurn(job) {
  if (await businessPaused(job.business_user_id)) throw failure('AI_PAUSED', { lane: job.lane });
  if (!ai.available()) throw failure('AI_UNAVAILABLE', { lane: job.lane });
  const mark = async (tokens) => {
    const { error } = await supabaseAdmin.from(TABLE).update({ ai_tokens_used: tokens }).eq('id', job.id);
    if (error) throw error;
  };
  const others = async () => {
    const { data, error } = await supabaseAdmin.from(TABLE).select('id, created_at, ai_tokens_used, status').eq('business_user_id', job.business_user_id)
      .neq('id', job.id).gt('ai_tokens_used', 0).gte('created_at', new Date(Date.now() - 30 * DAY_MS).toISOString())
      .order('created_at', { ascending: false }).limit(MONTHLY_AI);
    if (error) throw error;
    return data;
  };
  let left;
  try {
    await mark(1);
    for (let attempt = 1; attempt <= CLAIM_TRIES; attempt += 1) {
      const rows = await others();
      left = quotaLeft(rows, Date.now());
      const claims = rows.filter((row) => row.ai_tokens_used === 1 && row.status === 'running');
      if (!left.resets || !claims.length || claims.some((row) => isEarlier(row, job))) break;
      if (attempt < CLAIM_TRIES) await new Promise((resolve) => { setTimeout(resolve, CLAIM_WAIT_MS); });
    }
  } catch (err) {
    // Nothing was read: the place isn't spent on a database that didn't answer.
    await mark(0).catch((backError) => logger.error('AI read not given back', { jobId: job.id, error: backError.message }));
    throw err;
  }
  if (left.resets) {
    await mark(0);
    throw failure('AI_QUOTA_EXCEEDED', {
      lane: job.lane,
      message: left.monthly ? "You've used this month's photo and website readings. A CSV or a starter list still works now." : null,
      details: { resets_at: new Date(left.resets).toISOString(), daily_limit: DAILY_AI, monthly_limit: MONTHLY_AI },
    });
  }
  return { giveBack: () => mark(0), used: (tokens) => mark(Math.max(tokens, 2)) };
}

const UNREAD = "We couldn't read all of it. Check that nothing is missing.";

/** Runs one AI reading under the limit. Throws when it read nothing it could use. */
async function withAi(job, read) {
  const turn = await takeAiTurn(job);
  let result;
  try { result = await read(); } catch (err) { await turn.giveBack(); throw err; }
  if (result?.tokens) await turn.used(result.tokens);
  if (!result || result.failure) {
    if (!result?.tokens) await turn.giveBack();
    if (!result || result.failure === 'refusal') throw failure('IMPORT_EMPTY', { lane: job.lane });
    if (result.failure === 'unreadable') throw failure('FILE_UNREADABLE', { lane: job.lane });
    throw failure('AI_UNAVAILABLE', { lane: job.lane });
  }
  return { lines: result.lines, tokens: Math.max(result.tokens, 2), notes: result.partial ? [UNREAD] : [] };
}

// ── The lanes ────────────────────────────────────────────────

const FOREIGN = "Some prices weren't in US dollars, so we left them blank.";
/** What the review says when only the part that needs no AI was read, because the business paused Pantopus's help. */
const pausedNote = (err) => (err.code === 'AI_PAUSED' ? ['Pantopus’s help is paused for this business, so the rest wasn’t read. Check for anything missing.'] : []);

/** Lane 1: a website. */
async function startUrlImport({ businessId, actorUserId, url: typed, hint }) {
  const url = websiteUrl(typed);
  if (!url) throw invalid('url', 'Enter your website address, like sunrisebakery.com.');
  const ref = `${siteOf(url.hostname)}${url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')}`.slice(0, 300);
  // A second tap while it is still reading gets the same import.
  const { data: running, error } = await supabaseAdmin.from(TABLE).select('*').eq('business_user_id', businessId).eq('lane', 'url')
    .eq('source_ref', ref).eq('status', 'running').gte('updated_at', new Date(Date.now() - JOB_MS).toISOString())
    .order('created_at', { ascending: false }).limit(1);
  if (error) throw error;
  if (running.length) return { status: 202, job: jobView(running[0]) };

  const profile = await readProfile(businessId);
  const businessKind = hint || businessKindOf(profile);
  const job = await createJob({ business_user_id: businessId, actor_user_id: actorUserId, lane: 'url', source_ref: ref, progress_message: 'Opening your website…' });
  return runJob(job, async ({ signal, progress }) => {
    const site = new SiteReader({ userId: actorUserId, signal });
    let found;
    try {
      await site.open();
      found = await readWebsite({ site, url, typed, signal, progress, today: new Date().toISOString().slice(0, 10) });
    } finally { site.close(); }
    const notes = [...(found.foreign ? [FOREIGN] : []), ...(found.truncated ? ['Your shop has more products than we read in one go.'] : [])];
    const exact = { lines: found.lines, confidence: found.confidence, platform: found.platform, businessKind, notes };
    if (found.enough) return exact;
    progress('Reading your pages…');
    try {
      const read = await withAi(job, () => readPagesWithAi({ ...found, userId: actorUserId, signal }));
      // What the site declares itself is exact; the reading adds what it doesn't, and never the same thing again.
      const declared = found.lines.map((line) => ({ ...line, confidence: 'exact' }));
      return {
        lines: mergeLines([...declared, ...read.lines]), confidence: 'ai_extracted', platform: 'claude_web', businessKind,
        tokens: read.tokens, notes: [...notes, ...read.notes],
      };
    } catch (err) {
      if (!(err instanceof ImportError) || !found.lines.length) throw err;
      return { ...exact, notes: [...notes, ...pausedNote(err)] };
    }
  });
}

/** Lane 2: photos of a menu, or one PDF. `files` are multer's, in memory; nothing here keeps them past the read. */
async function startVisionImport({ businessId, actorUserId, files, hint }) {
  const kind = await kindOfUpload(files);
  const profile = await readProfile(businessId);
  const businessKind = hint || businessKindOf(profile);
  const lane = kind === 'pdf' ? 'pdf' : 'photo_vision';
  const platform = kind === 'pdf' ? 'pdf' : 'claude_vision';
  const job = await createJob({
    business_user_id: businessId, actor_user_id: actorUserId, lane, detected_platform: platform,
    source_ref: kind === 'pdf' ? fileName(files[0], 'menu.pdf') : plural(files.length, 'photo'),
    progress_message: kind === 'pdf' ? 'Reading your PDF…' : files.length > 1 ? 'Reading your photos…' : 'Reading your photo…',
  });
  // The only hold on the uploads from here: each one goes as soon as it has been read (visionExtractor.js).
  const uploads = files.map((file) => file.buffer);
  for (const file of files) file.buffer = null;
  return runJob(job, async ({ signal }) => {
    const base = { confidence: 'ai_extracted', platform, businessKind };
    if (kind === 'photos') return { ...base, ...await withAi(job, () => readPhotos(uploads, { userId: actorUserId, signal })) };
    const opened = await openPdf(uploads[0], { signal });
    try {
      return { ...base, ...await withAi(job, () => readPdfWithAi(uploads, opened, { userId: actorUserId, signal })) };
    } catch (err) {
      // A plain price list is read without AI when AI isn't there for it.
      if (!(err instanceof ImportError) || !opened.plain) throw err;
      return { ...base, lines: opened.plain, notes: pausedNote(err) };
    }
  });
}

const fileName = (file, fallback) => (htmlText(path.basename(String(file?.originalname || '')), 120) || fallback);

/** Lane 2's spreadsheet. */
async function startFileImport({ businessId, actorUserId, file }) {
  // Read before there is a job: a file that isn't a catalog leaves nothing behind.
  const read = readCsv(file.buffer);
  const profile = await readProfile(businessId);
  const job = await createJob({ business_user_id: businessId, actor_user_id: actorUserId, lane: 'csv', detected_platform: 'csv', source_ref: fileName(file, 'catalog.csv'), progress_message: `Reading ${read.words}…` });
  return runJob(job, async () => ({ lines: read.lines, confidence: 'exact', platform: 'csv', businessKind: businessKindOf(profile) }));
}

/** Lane 3: the starter lists, the business's own trade first, and one of them as a review. */
async function getTemplates({ businessId }) {
  return listTemplates(await readProfile(businessId));
}
async function startTemplateImport({ businessId, actorUserId, templateKey }) {
  const { label, lines } = templateLines(templateKey);
  const job = await createJob({ business_user_id: businessId, actor_user_id: actorUserId, lane: 'template', detected_platform: 'template', source_ref: templateKey, progress_message: `Opening the ${label.toLowerCase()} list…` });
  return runJob(job, async () => ({
    lines, confidence: 'exact', platform: 'template', businessKind: 'other', notes: ['These are starting prices and times. Change them to yours.'],
  }));
}

// ── Reading and publishing a job ─────────────────────────────

async function findJob(businessId, jobId) {
  const none = new ImportError(404, 'NOT_FOUND', "We couldn't find that import.");
  if (!UUID.test(String(jobId))) throw none;
  const { data, error } = await supabaseAdmin.from(TABLE).select('*').eq('id', jobId).eq('business_user_id', businessId).maybeSingle();
  if (error) throw error;
  if (!data) throw none;
  if (data.status !== 'running' || Date.now() - new Date(data.updated_at).getTime() < STALE_MS) return data;
  // Nobody is running it any more: a review that was being published is a review again, a reading is over.
  const fields = data.extracted_items.length ? { status: 'ready_for_review', progress_message: `Found ${plural(data.item_count, 'item')}` }
    : { status: 'failed', error_code: 'IMPORT_INTERRUPTED', error_message: failure('IMPORT_INTERRUPTED').message, progress_message: null };
  return await changeJob(data.id, ['running'], fields) || findJob(businessId, jobId);
}

async function getJob({ businessId, jobId }) {
  return { job: jobView(await findJob(businessId, jobId)) };
}

/** What a publish that already happened answered, from the business's audit log. */
async function answerAgain(job) {
  const { data, error } = await supabaseAdmin.from('BusinessAuditLog').select('metadata').eq('business_user_id', job.business_user_id)
    .eq('action', AUDIT_ACTION).eq('target_id', job.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  const none = {
    created_count: job.published_count, updated_count: 0, images_rehosted_count: 0, images_skipped_count: 0, orderable_count: 0, bookable_count: 0,
    ordering_enabled: false, payout_ready: false, pay_at_pickup_enabled: false, skipped_count: 0, images_pending_count: 0, quote_count: 0,
    booking_blocked: null, ordering_blocked: null,
  };
  return { ...none, ...data?.metadata?.result };
}

/**
 * The items are live: the job says so, whatever was made of it meanwhile (a server that stalled past STALE_MS finds it
 * back in review). Failing to write it is no failure of the publish: sending it again writes the same rows.
 */
async function markPublished(job, result) {
  const count = result.created_count + result.updated_count;
  const fields = {
    status: 'published', published_at: new Date().toISOString(), published_count: count, progress_message: `Published ${plural(count, 'item')}`,
  };
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      if (await changeJob(job.id, ['running', 'ready_for_review'], fields)) return;
      logger.warn('Published import had already ended', { jobId: job.id });
      return;
    } catch (err) {
      logger.error('Published import not marked', { jobId: job.id, attempt, error: err.message });
      if (attempt < 3) await new Promise((resolve) => { setTimeout(resolve, 500 * attempt); });
    }
  }
}

async function publishJob({ businessId, actorUserId, jobId, body }) {
  const job = await findJob(businessId, jobId);
  if (job.status === 'published') return answerAgain(job);
  if (job.status === 'expired' || new Date(job.expires_at).getTime() < Date.now()) {
    throw new ImportError(409, 'IMPORT_EXPIRED', 'This import is more than a week old. Start a new one.', { details: { status: 'expired' } });
  }
  const notReady = (status) => new ImportError(409, 'IMPORT_NOT_READY', status === 'failed' ? "That import didn't finish. Start a new one." : 'This import is still being worked on. Give it a moment.', { details: { status } });
  if (job.status !== 'ready_for_review') throw notReady(job.status);
  const review = readReview(job, body);
  // "running" with its items still there is a publish in progress: a second tap finds it and waits.
  const claimed = await changeJob(job.id, ['ready_for_review'], { status: 'running', progress_message: 'Publishing your catalog…' });
  if (!claimed) throw notReady('running');
  let result;
  // Every step of a long publish counts as alive, so nobody reading the job takes it for an abandoned one.
  const beat = setInterval(() => { changeJob(job.id, ['running'], {}).catch(() => {}); }, BEAT_MS);
  try {
    result = await publishCatalog({ job, businessId, actorUserId, ...review, onStep: progressOf(job) });
    await audit({
      businessUserId: businessId, actorUserId, action: AUDIT_ACTION, targetType: TABLE, targetId: job.id,
      metadata: { lane: job.lane, platform: job.detected_platform, source: job.source_ref, result },
    });
  } catch (err) {
    logger.error('Catalog publish failed', { jobId: job.id, businessId, error: err.message, code: err.code });
    await changeJob(job.id, ['running'], { status: 'ready_for_review', progress_message: job.progress_message }).catch(() => {});
    throw new ImportError(503, 'PUBLISH_FAILED', "That didn't go through. Nothing is lost: try publishing again.");
  } finally { clearInterval(beat); }
  await markPublished(job, result);
  return result;
}

/**
 * The daily cleanup (jobs/catalogImportCleanup.js): what was read goes a week after it was; the job's line stays. Three
 * narrow updates, each the shape of a partial index, so a table of old imports isn't read to find the few to clear.
 */
async function clearExpired(now = new Date()) {
  const at = now.toISOString();
  const bare = { extracted_items: [], extracted_categories: [], updated_at: at };
  const update = async (fields, narrow) => {
    const { data, error } = await narrow(supabaseAdmin.from(TABLE).update(fields).lt('expires_at', at)).select('id');
    if (error) throw error;
    return data.length;
  };
  const ended = { ...bare, status: 'expired', progress_message: null };
  const waiting = await update(ended, (query) => query.in('status', ['ready_for_review', 'failed']));
  // Left running by a server that went away, and never asked about since.
  const left = await update(ended, (query) => query.eq('status', 'running'));
  const cleared = await update(bare, (query) => query.eq('status', 'published').neq('extracted_items', '[]'));
  return { expired: waiting + left, cleared };
}

module.exports = {
  startUrlImport, startVisionImport, startFileImport, startTemplateImport, getTemplates, getJob, publishJob, clearExpired,
};
