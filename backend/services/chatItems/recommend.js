'use strict';

/**
 * Recommending someone in a chat: a business, a booking page or a person's card (kinds.js) with the sender's own words and, when
 * it is true, "had a finished job with them".
 *
 * A message sends `metadata.item = { kind, id, words?, had_job?, job? }`. `job` ({ kind: 'task'|'booking'|'invoice', id }) only
 * names which job the screen was about; without it any finished job between the two counts. What is kept is
 * `{ kind, id, words?, had_job? }`: the words, and a yes. Never which job, when, what it cost, where or what the work was.
 * Without a finished job the card goes without the line.
 *
 * The words are read only through the card (`asRead`), so nobody gets them from the stored message (`withoutWords`), and the
 * message's own text, which the chat list, notifications and search show, never has them. Nothing else comes of a
 * recommendation: no review, no reward, no place in a list.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isBusinessInsider } = require('../businessMoney/shared');
const { loadChatPeople } = require('../chatPeople');
const { refuse } = require('./asks');
const { UUID } = require('./shape');

const KINDS = new Set(['business', 'booking_page', 'person']);
const WORDS_MAX = 300;
// The newest finished tasks between two people that are asked about, when the screen named none.
const TASKS_ASKED = 10;

const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

async function read(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

/** The account behind a card: { id, isBusiness }, or null for a home's booking page. Throws on a failed read. */
async function providerOf({ kind, id }) {
  if (kind !== 'booking_page') return { id, isBusiness: kind === 'business' };
  const page = await read(supabaseAdmin.from('BookingPage').select('owner_type, owner_user_id').eq('id', id).maybeSingle());
  return page?.owner_user_id ? { id: String(page.owner_user_id), isBusiness: page.owner_type === 'business' } : null;
}

/** Whether any of these people is the one recommended, or works there. */
async function isOwn(provider, userIds) {
  for (const userId of new Set(userIds.map(String))) {
    // eslint-disable-next-line no-await-in-loop -- one person, or a business and who writes for it
    if (same(provider.id, userId) || (provider.isBusiness && await isBusinessInsider(provider.id, userId))) return true;
  }
  return false;
}

// ─── A finished job ─────────────────────────────────────────────────────────

/** Done, paid for and not given back: what the count of someone's finished tasks goes by. */
const taskFinished = async (gigId, userId, providerId) => await read(supabaseAdmin.rpc('is_paid_task_completion',
  { p_gig_id: gigId, p_poster_id: userId, p_helper_id: providerId })) === true;

async function anyTaskFinished(userId, providerId) {
  const tasks = await read(supabaseAdmin.from('Gig').select('id').eq('user_id', userId).eq('accepted_by', providerId)
    .eq('status', 'completed').not('payment_id', 'is', null).order('created_at', { ascending: false }).limit(TASKS_ASKED));
  for (const { id } of tasks || []) {
    // eslint-disable-next-line no-await-in-loop -- the first is nearly always a yes
    if (await taskFinished(id, userId, providerId)) return true;
  }
  return false;
}

/**
 * Whether a business did and was paid for a job, by the rule that decides who may review it as a "Paid customer"
 * (reviewable_jobs): a visit that is over, a paid invoice, a paid quote whose visit is over. That a review closes after 60 days is no matter
 * here. Not a job: a shop order, a plan, a package, and money paid at a counter unless it was for a Crew Day visit.
 */
async function businessJobFinished(userId, businessId, { source = null, sourceId = null } = {}) {
  const rows = (await read(supabaseAdmin.rpc('reviewable_jobs', {
    p_user_id: userId, p_business_user_id: businessId, p_source: source, p_source_id: sourceId,
  })) || []).filter((row) => row.paid_customer === true && (!row.refusal || row.refusal === 'REVIEW_CLOSED'));
  if (rows.some((row) => row.source === 'booking')) return true;
  const idsOf = (name) => rows.filter((row) => row.source === name).map((row) => row.source_id).slice(0, 100);
  const [invoices, quotes] = [idsOf('invoice'), idsOf('quote')];
  if (invoices.length && (await read(supabaseAdmin.from('BusinessInvoice').select('id').in('id', invoices)
    .or('way_in.is.null,way_in.neq.counter_qr,crew_day_link_id.not.is.null').limit(1)) || []).length) return true;
  if (!quotes.length) return false;
  // A quote can be reviewed long after its deposit when the work never came, and is done once it is paid: its visit says that
  // the work is over.
  const done = (await read(supabaseAdmin.from('BusinessQuote').select('id').in('id', quotes).eq('status', 'done')) || []).map((row) => row.id);
  return done.length > 0 && (await read(supabaseAdmin.from('Booking').select('id').eq('owner_type', 'business').eq('owner_user_id', businessId)
    .in('policy_snapshot->>quote_id', done).is('cohost_of_booking_id', null).in('status', ['confirmed', 'completed'])
    .lt('end_at', new Date().toISOString()).limit(1)) || []).length > 0;
}

/** The job an invoice was for: a task's, a quote's or a booking's bill is that job. Null: not theirs, or not this business's. */
async function jobOfInvoice(invoiceId, userId, businessId) {
  const invoice = await read(supabaseAdmin.from('BusinessInvoice').select('id, gig_id, quote_id')
    .eq('id', invoiceId).eq('recipient_user_id', userId).eq('business_user_id', businessId).maybeSingle());
  if (!invoice) return null;
  if (invoice.gig_id) return { kind: 'task', id: invoice.gig_id };
  if (invoice.quote_id) return { source: 'quote', sourceId: invoice.quote_id };
  const [booking] = await read(supabaseAdmin.from('Booking').select('id').eq('balance_invoice_id', invoice.id).limit(1)) || [];
  return booking ? { source: 'booking', sourceId: booking.id } : { source: 'invoice', sourceId: invoice.id };
}

/**
 * Whether `userId` really had a finished and paid job with this provider: the one named, else any. Not known (a failed read)
 * is no: the line is never said on a guess.
 */
async function hadFinishedJob({ userId, provider, job = null }) {
  try {
    if (!job) return await anyTaskFinished(userId, provider.id) || (provider.isBusiness && await businessJobFinished(userId, provider.id));
    if (!UUID.test(String(job.id || ''))) return false;
    if (job.kind === 'task') return await taskFinished(job.id, userId, provider.id);
    if (!provider.isBusiness) return false;
    if (job.kind === 'booking') return await businessJobFinished(userId, provider.id, { source: 'booking', sourceId: job.id });
    if (job.kind !== 'invoice') return false;
    const found = await jobOfInvoice(job.id, userId, provider.id);
    if (!found) return false;
    return found.kind === 'task' ? await taskFinished(found.id, userId, provider.id) : await businessJobFinished(userId, provider.id, found);
  } catch (error) {
    logger.warn('chat_items.job_unread', { error: error.message });
    return false;
  }
}

// ─── Before sending ─────────────────────────────────────────────────────────

/**
 * What the send sheet may offer with this card: { words_max, had_job }, or null where there is nothing to recommend (another
 * kind of thing, themselves, their own business) or it isn't known.
 */
async function offer({ ref, userId, job }) {
  if (!KINDS.has(ref.kind)) return null;
  try {
    const provider = await providerOf(ref);
    if (!provider || await isOwn(provider, [userId])) return null;
    return { words_max: WORDS_MAX, had_job: await hadFinishedJob({ userId, provider, job }) };
  } catch (error) {
    logger.warn('chat_items.recommend_unread', { kind: ref.kind, error: error.message });
    return null;
  }
}

/** The sender's words as they are kept: plain text on one line. Throws the sentence to show. */
function wordsFrom(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw refuse(400, 'BAD_WORDS', "These words can't be sent.");
  const words = value.replace(/\s+/g, ' ').trim();
  if (words.length > WORDS_MAX) throw refuse(400, 'WORDS_TOO_LONG', `Your words can have at most ${WORDS_MAX} characters.`);
  return words || null;
}

/** What is kept with the card of a message being sent, beside its kind and id. Throws the sentence to show. */
async function toKeep({ sent, ref, senderUserId, actorUserId }) {
  if (!KINDS.has(ref.kind)) return {};
  const words = wordsFrom(sent.words);
  const wantsLine = sent.had_job === true;
  if (!words && !wantsLine) return {};
  const provider = await providerOf(ref);
  if (!provider) return {};
  if (await isOwn(provider, [senderUserId, actorUserId])) throw refuse(403, 'OWN_BUSINESS', "You can't recommend yourself or your own business. Send it without your words.");
  const job = sent.job && typeof sent.job === 'object' ? sent.job : null;
  const hadJob = wantsLine && await hadFinishedJob({ userId: senderUserId, provider, job });
  return { ...(words ? { words } : {}), ...(hadJob ? { had_job: true } : {}) };
}

// ─── Reading ────────────────────────────────────────────────────────────────

/** A message's metadata as it leaves the server: what it points to, without the sender's words. They are on the card. */
function withoutWords(metadata) {
  const item = metadata?.item;
  if (!item || typeof item !== 'object' || !('words' in item || 'had_job' in item)) return metadata;
  return { ...metadata, item: { kind: item.kind, id: item.id } };
}

/** Whether what was sent is someone to recommend, by whoever sent it. */
const isRecommendable = (message) => KINDS.has(message?.metadata?.item?.kind);

/**
 * `card(message, card)` for one reader and these messages: the card with the sender's words and line, and null for one whose
 * sender and reader have a block between them, either way. Throws when the blocks can't be read.
 * @param {{ messages: object[], readerId: string, viewers: object[] }} p  `viewers`: the reader, and the business they read as
 */
async function asRead({ messages, readerId, viewers }) {
  const senders = messages.filter((message) => message.metadata.item.had_job === true).map((message) => message.user_id);
  const [blocks, people] = await Promise.all([Promise.all(viewers.map((viewer) => viewer.blocked())), senders.length ? loadChatPeople(senders) : new Map()]);
  return (message, card) => {
    const mine = same(message.user_id, readerId);
    if (!mine && blocks.some((blocked) => blocked.has(String(message.user_id)))) return null;
    const { words, had_job: hadJob } = message.metadata.item;
    if (!card.available || (!words && hadJob !== true)) return card;
    const who = mine ? 'You' : people.get(String(message.user_id))?.displayName?.split(/\s+/)[0] || 'They';
    return { ...card, words: typeof words === 'string' ? words : null, job_line: hadJob === true ? `${who} had a finished job with them` : null };
  };
}

module.exports = { offer, toKeep, withoutWords, isRecommendable, asRead };
