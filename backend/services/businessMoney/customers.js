'use strict';

/**
 * "People you know" (Wave A, spec section 6B; business graph boards M3 and U1): the business's customer record
 * ("BusinessCustomer", written only by record_business_contact) as the business sees it, and as the person sees which
 * businesses keep one of them.
 *
 * Money invariant 8: the business sees a first name (by the person's Local Profile when they have one), how they first
 * came, what they bought and Pantopus vs its own; never a last name, address, distance, phone or email. Someone who
 * hid themselves, or a block either way, leaves the list and their history. Hiding keeps a private note that the two
 * have met (first_basis stays), so the business is never charged a newcomer's fee if they come back (decision S5).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { cameBy } = require('./invoicePayments');
const orderPayment = require('./orderPayment');
const shared = require('./shared');
const orderViews = require('../businessCommerce/orderViews');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FEATURE_WORDS = { invoice: 'an invoice', plan: 'a plan', booking: 'a booking', task: 'a task', package: 'a package',
  marketplace: 'a marketplace order', quote: 'a quote', mail_coupon: 'a mail coupon', catalog_order: 'an order' };

// How a customer first came to the business, in words (board M3), keyed by BusinessCustomer.first_way_in.
const WAY_WORDS = {
  map_list: 'the map', plans_you_like: 'Plans you like', today: 'Today', new_here: 'New here', friend: 'a friend',
  assistant: 'the assistant', own_invite: 'your invite', own_link: 'your link', follower: 'a follower', come_back: 'came back',
  // Earlier shop orders used direct for the same business page. Keep the recorded source and fee basis.
  direct: 'your page', business_page: 'your page', invoice: 'your invoice', pay_link: 'your pay link', counter_qr: 'your counter',
  booking_link: 'your booking link', directory: 'the directory', package_link: 'your package link',
  // Wave F: the discovery surfaces a first meeting can come from.
  business_map: 'the Business Map', pulse_reply: 'a Pulse reply', business_moment: 'a Business Moment',
  mail_coupon: 'a Digital Mail offer', search: 'a search', global_search: 'a search', mcp_agent: 'an AI assistant',
  task_match: 'a task you answered',
  crew_day: 'a Crew Day', // arranged by hand (crewDayHouseholds)
};

function monthOf(at) {
  return at ? String(at).slice(0, 7) : null;
}

function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

/** The business's blocks either way (a person blocked, or who blocked it, is never listed). */
async function blockedWith(businessId) {
  const { blockedUserIds } = require('../blockService');
  return blockedUserIds(businessId);
}

// An invoice-rail sale's words by how it was paid (BusinessInvoice.way_in): the customer record keeps 'invoice' for all.
const INVOICE_WAY_WORDS = { invoice: 'an invoice', pay_link: 'a payment link', counter_qr: 'a counter payment', crew_day: 'a Crew Day' };

/** For customers whose last dealing was on the invoice rail: user id → how their latest paid one was paid, in words. */
async function lastInvoiceWords(businessId, rows) {
  const ids = rows.filter((c) => c.last_feature === 'invoice').map((c) => c.user_id);
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('recipient_user_id, way_in, pay_link_token, crew_day_link_id, paid_at')
    .eq('business_user_id', businessId).eq('status', 'paid').in('recipient_user_id', ids)
    .order('paid_at', { ascending: false }).limit(1000);
  if (error) return new Map();
  const out = new Map();
  for (const inv of data || []) {
    if (out.has(inv.recipient_user_id)) continue;
    out.set(inv.recipient_user_id, INVOICE_WAY_WORDS[cameBy(inv)] || INVOICE_WAY_WORDS.invoice);
  }
  return out;
}

/** How many times the person has bought, however they paid. */
const visitsOf = (c) => Number(c.visit_count ?? c.paid_count ?? 0);

/** The calendar day of a moment where the business is ("2026-12-25"). */
const dayIn = (at, zone) => new Date(at).toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone });

/** One customer, as the team sees them; `zone` is the business's own, whose days these are. */
function rowView(c, names, lastWords = null, zone = 'UTC') {
  return {
    user_id: c.user_id,
    first_name: names.get(String(c.user_id))?.first || 'Customer',
    first_met: monthOf(c.first_met_at),
    first_feature: c.first_feature,
    way_in: c.first_way_in || null,
    way_text: WAY_WORDS[c.first_way_in] || null,
    brought_by: c.first_basis === 'pantopus' ? 'pantopus' : 'own',
    // How many times they bought and what they paid, however they paid it: at pickup too, not only by card.
    paid_count: visitsOf(c),
    paid_cents: Number(c.visit_cents ?? c.paid_cents ?? 0),
    paid_text: shared.money(Number(c.visit_cents ?? c.paid_cents ?? 0)),
    last_activity: c.last_activity_at ? dayIn(c.last_activity_at, zone) : null,
    last_feature: c.last_feature,
    last_text: `${visitsOf(c) > 1 ? 'last ' : ''}${lastWords?.get(c.user_id) || FEATURE_WORDS[c.last_feature] || 'a sale'}, ${c.last_activity_at
      ? new Date(c.last_activity_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone }) : ''}`.trim(),
    can_invoice: true,
    // The team's own tags and private note (Wave F, decision F2): never shown to the person, wiped when they hide or
    // a block is made.
    tags: Array.isArray(c.tags) ? c.tags : [],
    private_note: c.private_note || null,
    note_updated_at: c.note_updated_at || null,
  };
}

// ── Money for finance.view only (F-INV-4) ────────────────────

const ROW_MONEY = ['paid_cents', 'paid_text'];
const ITEM_MONEY = ['amount_cents', 'amount_text', 'tip_cents', 'refunded_cents'];

/** A customer row without what they paid (paid_count stays): for staff without finance.view. */
function rowWithoutMoney(row) {
  const out = { ...row };
  for (const key of ROW_MONEY) delete out[key];
  return out;
}

// The team's tags and note, which show only while business_insights_v2 is on (its kill switch takes them away too).
const NOTE_FIELDS = ['tags', 'private_note', 'note_updated_at'];

/** A customer row without the team's tags and note. */
function rowWithoutNotes(row) {
  const out = { ...row };
  for (const key of NOTE_FIELDS) delete out[key];
  return out;
}

/** A customer's dealings without any amount (kinds, dates and statuses stay): for staff without finance.view. */
function historyWithoutMoney(found) {
  return {
    ...found,
    customer: rowWithoutMoney(found.customer),
    history: found.history.map((item) => {
      const out = { ...item };
      for (const key of ITEM_MONEY) delete out[key];
      return out;
    }),
  };
}

// ── Tags and the private note (Wave F, spec 4.2.4) ────────────

const MAX_TAGS = 5;
const MAX_TAG_LENGTH = 24;
const MAX_NOTE_LENGTH = 500;
const TAG_FORM = /^[\p{L}\p{N}][\p{L}\p{N} -]*$/u;

function metaError(field, message) {
  return Object.assign(new Error(message), { statusCode: 422, code: 'VALIDATION', field });
}

/**
 * The tags and note a PATCH asks for, checked: undefined where it doesn't change one. Throws a 422 error.
 * tags: up to 5, each trimmed, 1–24 letters, digits, spaces or hyphens, the same tag (any case) once.
 * private_note: up to 500 characters, trimmed; null or "" clears it.
 */
function checkedMeta(body = {}) {
  const out = {};
  if (Object.prototype.hasOwnProperty.call(body, 'tags')) {
    if (!Array.isArray(body.tags)) throw metaError('tags', 'Tags must be a list.');
    const seen = new Set();
    const tags = [];
    for (const raw of body.tags) {
      if (typeof raw !== 'string') throw metaError('tags', 'Each tag must be text.');
      const tag = raw.trim().replace(/\s+/g, ' ');
      if (!tag || tag.length > MAX_TAG_LENGTH || !TAG_FORM.test(tag)) {
        throw metaError('tags', `A tag is 1 to ${MAX_TAG_LENGTH} letters, numbers, spaces or hyphens.`);
      }
      if (seen.has(tag.toLowerCase())) continue;
      seen.add(tag.toLowerCase());
      tags.push(tag);
    }
    if (tags.length > MAX_TAGS) throw metaError('tags', `Up to ${MAX_TAGS} tags.`);
    out.tags = tags;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'private_note')) {
    const raw = body.private_note;
    if (raw !== null && typeof raw !== 'string') throw metaError('private_note', 'The note must be text.');
    const note = raw === null ? '' : raw.trim();
    if (note.length > MAX_NOTE_LENGTH) throw metaError('private_note', `The note is at most ${MAX_NOTE_LENGTH} characters.`);
    out.privateNote = note || null;
  }
  if (out.tags === undefined && out.privateNote === undefined) throw metaError('tags', 'Send tags or private_note.');
  return out;
}

/**
 * Sets the team's tags and/or private note on one customer. Answers the customer row as the list shows it, or null
 * when there is no such customer to the business (none, hidden themselves, or a block either way). The audit line
 * names who changed what, never the note's words or the tags.
 */
async function updateMeta(businessId, userId, { tags, privateNote }, actorId) {
  if (!UUID.test(String(userId || ''))) return null;
  const { data: record, error } = await supabaseAdmin.from('BusinessCustomer').select('user_id, hidden_at, private_note')
    .eq('business_user_id', businessId).eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`Failed to read the customer: ${error.message}`);
  if (!record || record.hidden_at) return null;
  if ((await blockedWith(businessId)).has(String(userId))) return null;
  const now = new Date().toISOString();
  const patch = { updated_at: now };
  if (tags !== undefined) patch.tags = tags;
  // Only a note that changes is stamped: the apps send the note with every save, a tags-only one included.
  const noteChanged = privateNote !== undefined && privateNote !== (record.private_note || null);
  if (noteChanged) Object.assign(patch, { private_note: privateNote, note_updated_at: now, note_updated_by: actorId });
  // Not over a hide that landed meanwhile.
  const { data: saved, error: saveError } = await supabaseAdmin.from('BusinessCustomer').update(patch)
    .eq('business_user_id', businessId).eq('user_id', userId).is('hidden_at', null).select('*').maybeSingle();
  if (saveError) throw new Error(`Failed to save: ${saveError.message}`);
  if (!saved) return null;
  // A block made while this was saved found nothing to wipe (its trigger runs once): wipe what was just written.
  if ((await blockedWith(businessId)).has(String(userId))) {
    await supabaseAdmin.from('BusinessCustomer').update({ tags: [], private_note: null, note_updated_at: null, note_updated_by: null })
      .eq('business_user_id', businessId).eq('user_id', userId);
    return null;
  }
  const { audit } = require('../businessActing');
  await audit({ businessUserId: businessId, actorUserId: actorId, action: 'customers.meta_update', targetType: 'User', targetId: userId,
    metadata: { ...(tags !== undefined ? { tag_count: tags.length } : {}),
      ...(noteChanged ? { note: privateNote ? 'set' : 'cleared' } : {}) } });
  const names = await shared.personNames([userId]);
  return rowView(saved, names, await lastInvoiceWords(businessId, [saved]), await shared.businessTimeZone(businessId));
}

/**
 * A page of the business's customers, most recent first. filter: all | pantopus | own | repeat | new (met this month).
 * q matches the first name shown; `tag` keeps those the team tagged so (any case). `cursor` is the last row's
 * "<last_activity_at>|<user_id>". Also answers the chips' counts and the tags the team uses (`tags_used`, most used
 * first).
 */
async function listCustomers(businessId, { q = '', filter = 'all', cursor = null, limit = 50, tag = null } = {}) {
  const page = Math.min(100, Math.max(1, Number(limit) || 50));
  const blocked = await blockedWith(businessId);
  const query = String(q || '').trim().toLowerCase().slice(0, 40);
  const wantedTag = typeof tag === 'string' ? tag.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 40) : '';
  const base = () => {
    let x = supabaseAdmin.from('BusinessCustomer').select('*').eq('business_user_id', businessId).is('hidden_at', null);
    if (wantedTag) x = x.neq('tags', '{}');
    if (filter === 'pantopus') x = x.eq('first_basis', 'pantopus');
    if (filter === 'own') x = x.eq('first_basis', 'own');
    if (filter === 'repeat') x = x.gte('visit_count', 2);
    if (filter === 'new') x = x.gte('first_met_at', monthStart());
    return x;
  };
  let after = null;
  if (cursor) {
    const [at, id] = String(cursor).split('|');
    if (!Number.isNaN(Date.parse(at)) && UUID.test(id || '')) after = { at: new Date(at).toISOString(), id };
  }
  // Read in chunks until a page of visible rows is filled (blocked people and a name search drop rows).
  const zone = await shared.businessTimeZone(businessId);
  const out = [];
  let scanFrom = after;
  let exhausted = false;
  for (let round = 0; round < 10 && out.length < page && !exhausted; round++) {
    let x = base().order('last_activity_at', { ascending: false }).order('user_id', { ascending: false }).limit(200);
    if (scanFrom) x = x.or(`last_activity_at.lt.${scanFrom.at},and(last_activity_at.eq.${scanFrom.at},user_id.lt.${scanFrom.id})`);
    const { data, error } = await x;
    if (error) throw new Error(`Failed to read customers: ${error.message}`);
    const rows = data || [];
    if (rows.length < 200) exhausted = true;
    if (!rows.length) break;
    scanFrom = { at: new Date(rows[rows.length - 1].last_activity_at).toISOString(), id: rows[rows.length - 1].user_id };
    const visible = rows.filter((r) => !blocked.has(String(r.user_id)));
    const [names, lastWords] = await Promise.all([shared.personNames(visible.map((r) => r.user_id)), lastInvoiceWords(businessId, visible)]);
    for (const r of visible) {
      if (query && !(names.get(String(r.user_id))?.first || '').toLowerCase().startsWith(query)) continue;
      if (wantedTag && !(r.tags || []).some((t) => String(t).toLowerCase() === wantedTag)) continue;
      out.push(rowView(r, names, lastWords, zone));
      if (out.length >= page) {
        scanFrom = { at: new Date(r.last_activity_at).toISOString(), id: r.user_id };
        exhausted = false;
        break;
      }
    }
  }
  const { counts, tagsUsed } = await customerSummary(businessId, blocked);
  return {
    customers: out,
    // A full page, or a scan that stopped before the end (a name or tag filter dropped rows): there may be more.
    next_cursor: (out.length >= page || !exhausted) && scanFrom ? `${scanFrom.at}|${scanFrom.id}` : null,
    counts,
    tags_used: tagsUsed,
  };
}

/** The chips' numbers and the team's tags in use (most used first, up to 20), over every visible customer. */
async function customerSummary(businessId, blocked) {
  const since = monthStart();
  // Prefer single-round-trip SQL aggregation so paginated customer pages do not stream every BusinessCustomer row.
  // Only fall back to full-table scan when the RPC is absent (pre-migration deploy or unmocked unit test); never
  // amplify real DB errors/timeouts into a full-table PostgREST scan.
  if (typeof supabaseAdmin.rpc === 'function') {
    const { data: agg, error: rpcError } = await supabaseAdmin.rpc('business_customer_summary', {
      p_business_user_id: businessId,
      p_since: since,
    });
    if (!rpcError && agg?.counts) {
      return {
        counts: {
          all: Number(agg.counts.all) || 0,
          new: Number(agg.counts.new) || 0,
          pantopus: Number(agg.counts.pantopus) || 0,
          own: Number(agg.counts.own) || 0,
          repeat: Number(agg.counts.repeat) || 0,
        },
        tagsUsed: Array.isArray(agg.tags_used) ? agg.tags_used.filter(Boolean) : [],
      };
    }
    if (rpcError && rpcError.code !== 'PGRST202' && rpcError.code !== '42883') {
      logger.warn('businessCustomers.summary_rpc_failed', { businessId, code: rpcError.code, error: rpcError.message });
      throw new Error(`Failed to count customers: ${rpcError.message}`);
    }
  }
  // Fallback only while the RPC has not yet been rolled out or when mocked unit tests omit supabaseAdmin.rpc.
  let data;
  try {
    data = await shared.readAllRows((from, to) => supabaseAdmin.from('BusinessCustomer')
      .select('user_id, first_basis, visit_count, first_met_at, tags', { count: 'exact' })
      .eq('business_user_id', businessId).is('hidden_at', null).order('user_id').range(from, to));
  } catch (err) {
    throw new Error(`Failed to count customers: ${err.message}`);
  }
  const rows = data.filter((r) => !blocked.has(String(r.user_id)));
  const tagUse = new Map();
  for (const r of rows) {
    for (const t of r.tags || []) {
      const key = String(t).toLowerCase();
      const seen = tagUse.get(key) || { tag: t, n: 0 };
      seen.n += 1;
      tagUse.set(key, seen);
    }
  }
  return {
    counts: {
      all: rows.length,
      new: rows.filter((r) => r.first_met_at >= since).length,
      pantopus: rows.filter((r) => r.first_basis === 'pantopus').length,
      own: rows.filter((r) => r.first_basis === 'own').length,
      repeat: rows.filter((r) => visitsOf(r) >= 2).length,
    },
    tagsUsed: [...tagUse.values()].sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag)).slice(0, 20).map((x) => x.tag),
  };
}

/** The chips' numbers: everyone, new this month, from Pantopus, yours, repeat (blocked and hidden people left out). */
async function customerCounts(businessId, blocked) {
  return (await customerSummary(businessId, blocked)).counts;
}

async function customerOrders(businessId, userId) {
  const fields = 'id, order_number, status, payment_mode, total_cents, payment_id, placed_at, completed_at, closed_at, accepted_at, pickup_window_end_at';
  const read = (columns) => supabaseAdmin.from('BusinessOrder').select(columns)
    .eq('business_user_id', businessId).eq('customer_user_id', userId).not('placed_at', 'is', null)
    .order('placed_at', { ascending: false }).limit(100);
  let result = await read(`${fields}, pickup_proof, pickup_code_required, handed_over_by_user_id, counter_paid_at`);
  // Older databases have the pickup window, but no code or separate counter receipt.
  if (['42703', 'PGRST204'].includes(result.error?.code)) result = await read(fields);
  if (result.error) throw new Error(`Failed to read customer orders: ${result.error.message}`);
  return result;
}

function orderStatus(order) {
  // A clock closure proves neither handover nor payment. Keep a separate counter receipt.
  const closed = orderViews.unconfirmed(order);
  if (order.payment_mode === 'pay_at_pickup' && (closed || order.status === 'completed')) {
    const collected = order.counter_paid_at || (!closed && orderViews.paymentState(order) === 'collected_at_pickup');
    return collected ? 'paid_at_pickup' : 'payment_not_recorded';
  }
  return closed ? 'closed' : order.status;
}

/**
 * One customer's dealings with this business, newest first: its invoices, pay-links and counter payments (paid or
 * open), bookings, packages, plan spots and checks, refunds and quotes. Nothing when they hid themselves or a block stands
 * either way (an open payment stays reachable by its own id in the business's ledger).
 */
async function history(businessId, userId) {
  if (!UUID.test(String(userId || ''))) return null;
  const { data: record, error } = await supabaseAdmin.from('BusinessCustomer').select('*')
    .eq('business_user_id', businessId).eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`Failed to read the customer: ${error.message}`);
  if (!record || record.hidden_at) return null;
  if ((await blockedWith(businessId)).has(String(userId))) return null;

  const [{ data: toIt }, { data: forIt }, { data: invoices }, { data: bookings }, { data: quotes }, { data: orders }] = await Promise.all([
    supabaseAdmin.from('Payment').select('id, amount_total, refunded_amount, tip_cents, payment_status, sold_type, payment_type, captured_at, metadata, booking_id')
      .eq('payer_id', userId).eq('payee_id', businessId).not('captured_at', 'is', null).is('gig_id', null).limit(200),
    supabaseAdmin.from('Payment').select('id, amount_total, refunded_amount, tip_cents, payment_status, sold_type, payment_type, captured_at, metadata, booking_id')
      .eq('payer_id', userId).eq('metadata->>business_user_id', businessId).not('captured_at', 'is', null).limit(200),
    supabaseAdmin.from('BusinessInvoice').select('id, status, total_cents, way_in, created_at, memo, payment_id, plan_post_id')
      .eq('business_user_id', businessId).eq('recipient_user_id', userId).in('status', ['sent', 'viewed', 'overdue']).is('plan_post_id', null)
      // A counter payment the customer started and left is nothing the business asked for: never an open item.
      .or('way_in.is.null,way_in.neq.counter_qr')
      // Nor is a Crew Day's card hold.
      .is('crew_day_booking_id', null)
      // Nor is a quote's deposit, until it is paid.
      .or('quote_part.is.null,quote_part.neq.deposit').limit(100),
    supabaseAdmin.from('Booking').select('id, start_at, status, payment_id, created_at').eq('owner_type', 'business')
      .eq('owner_id', businessId).eq('invitee_user_id', userId).order('start_at', { ascending: false }).limit(100),
    // Its quotes (Wave C), each once: a quote's earlier versions are the same quote.
    supabaseAdmin.from('BusinessQuote').select('id, status, title, total_cents, created_at, accepted_at, expires_at, room_id')
      .eq('business_user_id', businessId).eq('customer_user_id', userId).neq('status', 'replaced')
      .order('created_at', { ascending: false }).limit(100),
    // Its storefront orders (Wave D) that reached the business, paid by card or at pickup.
    customerOrders(businessId, userId),
  ]);
  const payments = new Map([...(toIt || []), ...(forIt || [])].map((p) => [p.id, p]));
  const items = [];
  const kindWords = { invoice: 'Invoice', pay_link: 'Pay-link', booking: 'Booking', package: 'Package', plan_spot: 'Plan spot',
    plan_bill: 'Plan check', plan_tip: 'Tip', catalog_order: 'Order', gift_card: 'Gift card' };
  for (const p of payments.values()) {
    const kind = p.metadata?.way_in === 'counter_qr' ? 'counter_qr'
      : p.sold_type || (p.payment_type === 'booking_payment' ? 'booking' : p.payment_type === 'package_payment' ? 'package' : 'invoice');
    items.push({
      at: p.captured_at, kind, what: { counter_qr: 'At the counter', crew_day: 'Crew Day' }[p.metadata?.way_in] || kindWords[kind] || 'Sale',
      amount_cents: p.amount_total, amount_text: shared.money(p.amount_total), tip_cents: p.tip_cents || 0,
      refunded_cents: p.refunded_amount || 0, status: p.payment_status === 'refunded_full' ? 'refunded' : 'paid',
      payment_id: p.id, invoice_id: p.metadata?.type === 'invoice_payment' ? p.metadata.invoice_id : null,
      ...(p.metadata?.type === 'catalog_order' ? { order_id: p.metadata.order_id || null } : {}),
    });
  }
  const own = await orderPayment.paymentsOf(orders || []);
  for (const o of orders || []) {
    // A card order that was charged is in the payments above; these are the ones with no payment to show: paid at
    // pickup (Pantopus never touched the money), or ended before the card was charged.
    if (o.payment_id && payments.has(o.payment_id)) continue;
    // Nor one paid by card at the counter or by its link: that payment is above.
    if (orderPayment.moneyOf(own.get(o.id), o.counter_paid_at || o.completed_at)) continue;
    items.push({ at: o.completed_at || o.closed_at || o.placed_at, kind: 'catalog_order', what: `Order ${o.order_number}`,
      amount_cents: o.total_cents, amount_text: shared.money(o.total_cents),
      status: orderStatus(o),
      order_id: o.id, payment_id: null });
  }
  for (const inv of invoices || []) {
    items.push({ at: inv.created_at, kind: inv.way_in || 'invoice', what: inv.way_in === 'pay_link' ? 'Pay-link' : 'Invoice',
      amount_cents: inv.total_cents, amount_text: shared.money(inv.total_cents), status: 'open', invoice_id: inv.id, payment_id: null });
  }
  for (const b of bookings || []) {
    if (b.payment_id && payments.has(b.payment_id)) continue;
    items.push({ at: b.start_at || b.created_at, kind: 'booking', what: 'Booking', amount_cents: 0, amount_text: b.payment_id ? null : 'Free',
      status: b.status, booking_id: b.id, payment_id: b.payment_id || null });
  }
  for (const q of quotes || []) {
    // In the timeline at its latest step: when it was accepted, else when it was sent.
    items.push({ at: q.accepted_at || q.created_at, kind: 'quote', what: q.title || 'Quote', amount_cents: q.total_cents,
      amount_text: shared.money(q.total_cents),
      // Expiry is read from the clock, never stored (services/quotes).
      status: q.status === 'sent' && Date.parse(q.expires_at) <= Date.now() ? 'expired' : q.status, quote_id: q.id, accepted_at: q.accepted_at || null,
      chat_room_id: q.room_id || null, payment_id: null });
  }
  items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const names = await shared.personNames([userId]);
  return { customer: rowView(record, names, await lastInvoiceWords(businessId, [record]), await shared.businessTimeZone(businessId)), history: items };
}

// ── The person's side (U1) ───────────────────────────────────

// The switches that show a business its customers, and so show a person "Businesses that know me": the monthly
// statement's (Wave A) or Insights v2's (Wave F, which records a customer when they accept a quote).
const CUSTOMER_SWITCHES = ['business_statement', 'business_insights_v2'];

/** Whether a person sees "Businesses that know me": either switch on for them, or for any business that knows them. */
async function myBusinessesOn(userId, businessIds) {
  const { getFlag, _flagAllowsUser } = require('../featureFlagService');
  const flags = (await Promise.all(CUSTOMER_SWITCHES.map((name) => getFlag(name)))).filter(Boolean);
  if (!flags.length) return false;
  if (flags.some((flag) => flag.enabled_globally)) return true;
  for (const flag of flags) {
    const beta = new Set((flag.beta_user_ids || []).map(String));
    if (beta.has(String(userId)) || businessIds.some((id) => beta.has(String(id)))) return true;
  }
  const { data: user } = await supabaseAdmin.from('User').select('id, role').eq('id', userId).maybeSingle();
  return flags.some((flag) => _flagAllowsUser(flag, user));
}

/** Every business that keeps a record of this person, hidden ones included (marked). */
async function myBusinesses(userId) {
  const { data, error } = await supabaseAdmin.from('BusinessCustomer')
    .select('business_user_id, first_met_at, visit_count, hidden_at, business:business_user_id(id, name, username, profile_picture_url)')
    .eq('user_id', userId).order('last_activity_at', { ascending: false }).limit(500);
  if (error) throw new Error(`Failed to read your businesses: ${error.message}`);
  const rows = data || [];
  if (!(await myBusinessesOn(userId, rows.map((r) => r.business_user_id)))) return null;
  const me = (await shared.personNames([userId])).get(String(userId));
  return {
    businesses: rows.map((r) => ({
      business_user_id: r.business_user_id,
      business_name: r.business?.name || r.business?.username || 'A business',
      username: r.business?.username || null,
      logo_url: r.business?.profile_picture_url || null,
      first_met: monthOf(r.first_met_at),
      paid_count: visitsOf(r),
      hidden_at: r.hidden_at,
      knows_you_as: me?.first || null,
    })),
    note: 'These businesses keep a record of you because you paid, booked or joined something with them. They see your first name and what you bought, and your whole name on a booking or an invoice. Never your address, phone or email.',
  };
}

const HIDE_TEXT = "You're removed from {name}'s customer list. Pantopus keeps a private note that you've met so the business isn't charged a newcomer fee if you return.";

/**
 * "Hide me from this business": idempotent. Answers the row's hidden_at, or null when no such record exists. The
 * business's tags and private note on the person are wiped with it.
 */
async function hideMe(userId, businessUserId) {
  if (!UUID.test(String(businessUserId || ''))) return null;
  const { data: row, error } = await supabaseAdmin.from('BusinessCustomer').select('hidden_at, business:business_user_id(name, username)')
    .eq('user_id', userId).eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw new Error(`Failed to read the record: ${error.message}`);
  if (!row) return null;
  let hiddenAt = row.hidden_at;
  if (!hiddenAt) {
    const { data: updated, error: updateError } = await supabaseAdmin.from('BusinessCustomer')
      // The team's tags and private note go with it (F-INV-1; the database's own trigger clears them too).
      .update({ hidden_at: new Date().toISOString(), updated_at: new Date().toISOString(), tags: [], private_note: null,
        note_updated_at: null, note_updated_by: null })
      .eq('user_id', userId).eq('business_user_id', businessUserId).is('hidden_at', null).select('hidden_at').maybeSingle();
    if (updateError) throw new Error(`Failed to hide you: ${updateError.message}`);
    hiddenAt = updated?.hidden_at || (await supabaseAdmin.from('BusinessCustomer').select('hidden_at')
      .eq('user_id', userId).eq('business_user_id', businessUserId).maybeSingle()).data?.hidden_at;
  }
  const name = row.business?.name || row.business?.username || 'this business';
  return { hidden_at: hiddenAt, text: HIDE_TEXT.replace('{name}', name) };
}

module.exports = { listCustomers, customerCounts, history, myBusinesses, myBusinessesOn, hideMe, rowView, rowWithoutMoney, historyWithoutMoney,
  rowWithoutNotes,
  checkedMeta, updateMeta, WAY_WORDS, CUSTOMER_SWITCHES, MAX_TAGS, MAX_NOTE_LENGTH };
