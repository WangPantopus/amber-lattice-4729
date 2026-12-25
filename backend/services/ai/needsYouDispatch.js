'use strict';

/**
 * "Needs you" for real-world dispatch (Track A spec §4, Sub-Wave 2A step 6; the Wave 2 contract addendum, "ta-ai" C).
 *
 * Read inside needsYou.js's own rules: built when it is read, as the person, from the dispatch service the screens
 * use; nothing is stored, nothing calls the model, and each source has needsYou's 1.5 seconds. Only while
 * `real_world_dispatch` is on for the person (needsYou.js asks).
 *
 *   requester:  quotes that arrived to compare, new terms to approve, a job to confirm done, a hold or deposit to pay
 *   candidate:  a quote request waiting on a business the person answers for (and, in 2B, on the person)
 *   fulfiller:  a booked job starting within 7 days, or one under way
 *
 * Privacy (D2-INV-3): a quote count says only what arrived, never "of 3", and nothing here reads, counts or hints at
 * a declined or expired invite. Titles carry the job's own title and the area, never an address.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { isUuid, clip, zoneOr } = require('./assistantKit');

const JOB_WITHIN_DAYS = 7;
const MAX_BUSINESSES = 10;

// The dispatch service's versioned surface (addendum "ta-core" L).
const v1 = () => require('../dispatch').v1;

// The links "Needs you" opens (addendum "ta-core" L, final).
const links = {
  dispatch: (id) => `pantopus://dispatch/${id}`,
  business: (businessId, dispatchId) => `pantopus://business/${businessId}/dispatch/${dispatchId}`,
};

const joined = (...parts) => parts.filter(Boolean).join(' · ') || null;

/** A job's window: the server's label when it wrote one; days ("Sat, Dec 19 – Fri, Dec 25") for a window a day or
 *  longer (a favor's days); else its start ("Tue 9:00 AM"). */
function windowWords(window, zone) {
  if (!window) return null;
  if (window.label) return clip(window.label, 40);
  const start = DateTime.fromISO(String(window.start_at || ''), { zone: 'utc' }).setZone(zoneOr(zone));
  const end = DateTime.fromISO(String(window.end_at || ''), { zone: 'utc' }).setZone(zoneOr(zone));
  if (!start.isValid) return null;
  if (end.isValid && end.diff(start, 'hours').hours >= 20) {
    const last = end.minus({ milliseconds: 1 });
    return start.hasSame(last, 'day') ? start.toFormat('ccc, LLL d') : `${start.toFormat('ccc, LLL d')} – ${last.toFormat('ccc, LLL d')}`;
  }
  return start.toFormat('ccc h:mm a');
}
const userFor = (read) => ({ id: read.userId, role: read.user?.role || null });
const listOf = (value, key) => (Array.isArray(value?.[key]) ? value[key] : []);

/** What a dispatch is, in words: its category as the server names it, never its address. */
function what(scopeOrCard) {
  return clip(scopeOrCard?.category_label, 50) || 'job';
}

// ─── The requester's side ──────────────────────────────────────────────────

/** The person's open requests, read once for whoever needs them (their rows here, and their quotes in needsYouToday). */
function myRequests(read) {
  read.dispatchMine ||= v1().listMine({ user: userFor(read), status: 'active', limit: 50, orThrow: read.strict === true }).then((found) => listOf(found, 'dispatches'));
  return read.dispatchMine;
}

async function requesterItems(read) {
  const mine = await myRequests(read);
  const items = [];
  for (const dto of mine) {
    // Items between people are the goods rows' (below), never listed twice.
    if (!dto || !isUuid(dto.id) || dto.viewer_role !== 'requester' || dto.dispatch_kind === 'item') continue;
    const subject = { type: 'dispatch', id: dto.id };
    const link = links.dispatch(dto.id);
    const label = what(dto.scope);
    // A deposit or a card hold the person still has to authorize: 2A's deposit while pending_approval, and 2B's holds
    // (`actions.pay`, with the payment list ta-core 2B.9 gives).
    const payments = Array.isArray(dto.payment) ? dto.payment : [];
    const lapsedBook = ['scheduled', 'in_motion', 'reported_done'].includes(dto.status);
    const owed = payments.find((p) => (['none', 'pending'].includes(p?.state) || (lapsedBook && p?.state === 'released')) && p.amount_cents > 0) || null;
    const who = clip(dto.fulfiller?.name || dto.fulfiller_person?.name, 40);
    if (dto.pending_approval?.pay || dto.actions?.pay) {
      const amount = dto.pending_approval?.pay?.amount_text || owed?.amount_text || dto.price_text || null;
      items.push({ id: `dispatch_pay:${dto.id}`, type: 'dispatch_pay', title: `${dto.pending_approval?.pay ? 'Pay the deposit' : 'Put the hold on your card'}: ${label}`,
        subtitle: joined(amount, who), due_at: owed?.state === 'pending' ? owed?.hold_expires_at || null : null, link, subject });
      continue;
    }
    if (dto.status === 'changed') {
      items.push({ id: `dispatch_changed:${dto.id}`, type: 'dispatch_changed', title: 'New terms to approve', subtitle: joined(label, who), due_at: null, link, subject });
    } else if (dto.status === 'reported_done') {
      items.push({ id: `dispatch_done:${dto.id}`, type: 'dispatch_done', title: `Confirm it's done: ${label}`, subtitle: who, due_at: null, link, subject });
    } else if (['routing', 'offers_ready'].includes(dto.status) && !dto.pending_approval) {
      // Only quotes that arrived and still stand (the serializer's own rule); never a count of who was asked.
      const quotes = (Array.isArray(dto.quotes) ? dto.quotes : []).filter((q) => q && q.state === 'quoted');
      if (!quotes.length) continue;
      items.push({
        id: `dispatch_quotes:${dto.id}`, type: 'dispatch_quotes',
        title: `${quotes.length} ${quotes.length === 1 ? 'quote' : 'quotes'} for your ${label.toLowerCase()} job`,
        subtitle: quotes.length === 1 ? 'Look it over' : 'Compare and pick one',
        due_at: dto.routing_expires_at || null, link, subject,
      });
    }
  }
  return items;
}

// ─── The businesses the person answers for ─────────────────────────────────

/** Businesses where the person holds an active seat, with their names; the dispatch service checks quotes.manage. */
function seats(read) {
  read.dispatchSeats ||= (async () => {
    const { data, error } = await supabaseAdmin.from('BusinessTeam')
      .select('business_user_id, business:business_user_id(id, name, username)')
      .eq('user_id', read.userId).eq('is_active', true).limit(MAX_BUSINESSES);
    if (error) throw new Error(`Business seats read failed: ${error.message}`);
    const selfId = String(read.userId || '').toLowerCase();
    return (data || []).filter((row) => isUuid(row.business_user_id) && String(row.business_user_id).toLowerCase() !== selfId)
      .map((row) => ({ id: row.business_user_id, name: clip(row.business?.name || row.business?.username, 50) || 'your business' }));
  })();
  return read.dispatchSeats;
}

/** One list per business they hold a seat on, plus their own (a business account itself, or a person in 2B). */
async function perBusiness(read, run) {
  const businesses = [{ id: null, name: null }, ...(await seats(read))];
  const lists = await Promise.all(businesses.map((business) => run(business)
    .then((rows) => rows.map((row) => ({ business, row })))
    // A seat without quotes.manage (403), or nothing there (404), lists nothing.
    .catch((err) => {
      if ([403, 404].includes(err?.statusCode)) return [];
      throw err;
    })));
  return lists.flat();
}

// A business's invite or job opens on the business's screen; a person's own (2B) on the request itself.
const isPersonInvite = (row) => Boolean(row?.pool) || String(row?.deep_link || '').startsWith('/app/dispatch/');
const isPersonJob = (row) => ['favor', 'individual_paid'].includes(row?.route_mode);
const itemLink = (read, business, dispatchId, isPerson) => (business.id || !isPerson
  ? links.business(business.id || read.userId, dispatchId)
  : links.dispatch(dispatchId));

/**
 * The clock a job's time is written in: the business's own (its active location, as Wave C's quotes read it), else the
 * person's. A zone nobody set reads as UTC and is not used (a 9 AM visit would show as 5 PM).
 */
async function jobZone(read, business, hasBusinessJob) {
  const known = (zone) => (zone && zone !== 'UTC' && DateTime.local().setZone(zone).isValid ? zone : null);
  const businessId = business.id || (hasBusinessJob ? read.userId : null);
  const own = businessId ? known(await require('../businessMoney/shared').businessTimeZone(businessId)) : null;
  return own || known(read.timeZone) || zoneOr(null);
}

async function inviteItems(read) {
  const now = Date.now();
  const rows = await perBusiness(read, async (business) => listOf(
    await v1().listInvites({ user: userFor(read), businessId: business.id, limit: 50 }), 'invites'));
  return rows
    .filter(({ row }) => row && isUuid(row.id) && isUuid(row.dispatch_id) && row.status === 'sent'
      && (!row.expires_at || Date.parse(row.expires_at) > now))
    .map(({ business, row }) => ({
      id: `dispatch_invite:${row.id}`, type: 'dispatch_invite',
      title: { favor: `Can you help? ${what(row)}`, paid: `Paid help request: ${what(row)}` }[row.pool] || `Quote request: ${what(row)}`,
      subtitle: joined(clip(row.area_label, 40), clip(row.distance_text, 30), row.pool === 'paid' ? clip(row.what_you_get_text || row.offer_text, 40) : null,
        business.name ? `for ${business.name}` : null),
      due_at: row.expires_at || null,
      link: itemLink(read, business, row.dispatch_id, isPersonInvite(row)),
      subject: { type: 'dispatch_invite', id: row.id, dispatch_id: row.dispatch_id, ...(business.id ? { business_id: business.id } : {}) },
    }));
}

// ─── The accepted fulfiller's jobs ─────────────────────────────────────────

async function jobItems(read) {
  const soon = Date.now() + JOB_WITHIN_DAYS * 24 * 60 * 60 * 1000;
  const rows = await perBusiness(read, async (business) => {
    const jobs = listOf(await v1().listJobs({ user: userFor(read), businessId: business.id, status: 'active', limit: 50 }), 'dispatches');
    if (jobs.length) business.zone ||= await jobZone(read, business, jobs.some((job) => !isPersonJob(job)));
    return jobs;
  });
  return rows
    .filter(({ row }) => {
      if (!row || !isUuid(row.id) || row.dispatch_kind === 'item') return false;
      if (row.status === 'in_motion') return true;
      const start = Date.parse(row.scheduled_window?.start_at);
      return row.status === 'scheduled' && (!Number.isFinite(start) || start <= soon);
    })
    .map(({ business, row }) => ({
      id: `dispatch_job:${row.id}`, type: 'dispatch_job',
      title: joined(what(row.scope), row.status === 'in_motion' ? 'Under way' : windowWords(row.scheduled_window, business.zone)),
      subtitle: joined(clip(row.area_label, 40), business.name ? `for ${business.name}` : null),
      due_at: row.scheduled_window?.start_at || null,
      link: itemLink(read, business, row.id, isPersonJob(row)),
      subject: { type: 'dispatch', id: row.id, ...(business.id ? { business_id: business.id } : {}) },
    }));
}

// ─── Items between people (2C) ─────────────────────────────────────────────

/** The goods service's rows (ta-goods 2C.13: offers to answer, a hold to pay, a handoff or a return to confirm, a new
 *  pickup time asked), titled here. Item titles are the owner's own words. */
const ITEM_TITLES = {
  dispatch_item_offer: (row) => `${row.offer_count > 1 ? `${row.offer_count} offers` : 'An offer'} on ${clip(row.title, 50) || 'your item'}`,
  dispatch_item_pay: (row) => `Pay to hold ${clip(row.title, 50) || 'the item'}`,
  dispatch_item_confirm: (row) => `Confirm the handoff: ${clip(row.title, 50) || 'the item'}`,
  dispatch_item_window: (row) => `New pickup time asked: ${clip(row.title, 50) || 'your item'}`,
};

async function goodsItems(read) {
  let goods;
  try {
    goods = require('../dispatch/goods');
  } catch {
    return [];
  }
  const rows = await goods.needsYouFor(userFor(read), { orThrow: read.strict === true });
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => ITEM_TITLES[row?.kind] && isUuid(row.dispatch_id))
    .map((row) => ({
      id: `${row.kind}:${row.dispatch_id}`, type: row.kind, title: ITEM_TITLES[row.kind](row),
      subtitle: row.kind === 'dispatch_item_offer' ? 'Approve one or pass' : null,
      due_at: row.due_at || null, link: links.dispatch(row.dispatch_id), subject: { type: 'dispatch', id: row.dispatch_id },
    }));
}

/** needsYou.js's sources for dispatch, each run with its own time limit. */
const dispatchSources = [
  ['dispatch_requester', requesterItems],
  ['dispatch_invite', inviteItems],
  ['dispatch_job', jobItems],
  ['dispatch_goods', goodsItems],
];

module.exports = { dispatchSources, myRequests, businessSeats: seats };
