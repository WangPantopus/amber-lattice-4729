'use strict';

/**
 * The role-scoped serializer of Real-World Dispatch (Stage 2): the ONLY way a "Dispatch" or a "DispatchInvite" row
 * leaves the server (D2-INV-2, D2-INV-3). No route, tool or notice answers a row or picks columns itself.
 *
 * Four viewers, each built from nothing (a key is added only where the role may read it; nothing is ever copied from
 * the row and trimmed afterwards):
 *
 *   requester   the person who asked. Reads everything of their own request; of the businesses, only who they chose to
 *               ask (as they chose them: that list never changes and carries no status) and the quotes that arrived
 *               and still stand. Never an invite that was declined, is unanswered, was released or ran out, as a
 *               status, a count, a time or a word.
 *   invited     a business with an open invite. Before and after it quotes: the area's name, an approximate distance,
 *               the whitelisted scope and the wanted window. Never the requester (id, name, picture), the home, a
 *               street, a postal code, a point, the typed words, the access note, the dispatch's status, or anything
 *               about the other businesses.
 *   released    a business whose invite was released or ran out: its own invite's state and the category. Nothing else.
 *   fulfiller   the accepted business. From `scheduled` on, the customer's display name (what any business sees of a
 *               customer). The street address only while the dispatch is `scheduled` or `in_motion` and the access
 *               window has not ended; the access note only inside the window. Both lock again when the work is
 *               reported done and at every close.
 *
 * A business that declined has no view at all (the routes answer 404 before reaching this file).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { money } = require('../businessMoney/shared');
const quoteCards = require('../quotes/quoteCards');
const scope = require('./scope');
const sealing = require('./sealing');
const candidates = require('./candidates');
const afterDone = require('./afterDone');
const homesOf = require('./homes');
const { serviceForHome } = require('./writeBack');
const { unavailable, same } = require('./errors');
const { notEndedYet } = require('../../utils/homeAccessPolicy');

const iso = (value) => (value ? new Date(value).toISOString() : null);
const key = (id) => String(id || '').toLowerCase();
const UNLOCKED = ['scheduled', 'in_motion'];
const SHOWS_STATUS = ['requester', 'fulfiller'];
const ACCESS_KINDS = ['exterior_only', 'porch_pickup', 'gate_code', 'smart_lock_token', 'person_present'];

const businessRef = (user) => (user ? { id: user.id, name: user.name || user.username, username: user.username, avatar_url: user.profile_picture_url || null } : null);

/** A window as it is answered: its times, and a label (the sender's own words, else the day of its start at the home). */
function windowOf(startAt, endAt, label = null, zone = undefined) {
  if (!startAt && !endAt && !label) return null;
  return scope.labelled({ start_at: startAt || null, end_at: endAt || null, label }, zone);
}

/** The time zone of a dispatch's home (kept in its packet), for the days written about it. */
const zoneFor = (dispatch) => scope.zoneOf(dispatch?.scope_packet);

// Two jobs at one address can have different requesters. Never share one
// resident's grant with another job just because the home ids match.
async function homeDisclosures(rows, requester) {
  const groups = new Map();
  for (const row of rows) {
    const pair = `${key(row.home_id)}:${key(row.origin_user_id)}`;
    if (!groups.has(pair)) groups.set(pair, []);
    groups.get(pair).push(row);
  }
  const visible = new Set();
  const records = new Set();
  const reviewable = new Set();
  const batches = [...groups.values()];
  for (let i = 0; i < batches.length; i += 4) {
    await Promise.all(batches.slice(i, i + 4).map(async (group) => {
      const { home_id: homeId, origin_user_id: userId } = group[0];
      const logs = requester ? group.filter((row) => row.home_log_id) : [];
      const candidates = requester ? group.filter((row) => !row.home_log_id && serviceForHome(row)) : [];
      const grant = await homesOf.disclosure(homeId, userId, logs.length + candidates.length > 0).catch(() => null);
      if (!grant) return;
      for (const row of group) visible.add(row.id);
      if (!grant.record) return;
      for (const row of candidates) reviewable.add(row.id);
      if (!logs.length) return;
      const { data, error } = await supabaseAdmin.from('HomeMaintenanceLog').select('id')
        .eq('home_id', homeId).eq('created_by', userId).in('id', logs.map((row) => row.home_log_id));
      if (error) return;
      const matched = new Set((data || []).map((log) => log.id));
      for (const row of logs) if (matched.has(row.home_log_id)) records.add(row.id);
    }));
  }
  return { visible, records, reviewable };
}

/**
 * Everything the serializers read beside the rows themselves, for these dispatches and this viewer. Only what the
 * role may be given is read at all: the home's address is never loaded for an invited or released business.
 *
 * @param {object[]} dispatches
 * @param {object} viewer  { role: 'requester'|'business', userId, businessId? }
 * @param {object[]} invites  every invite of these dispatches (requester), or the viewer's own (business)
 */
async function load(dispatches, viewer, invites) {
  const requester = viewer.role === 'requester';
  const userIds = new Set();
  const quoteIds = new Set();
  const photoIds = new Set();
  const homeRows = [];
  const customerIds = new Set();
  for (const invite of invites) {
    // Of people who were asked, nothing is read for the requester at all: not even their rows.
    if (requester && invite.candidate_type === 'business') userIds.add(key(invite.candidate_id));
    if (invite.quote_id && ['quoted', 'accepted'].includes(invite.status)) quoteIds.add(key(invite.quote_id));
  }
  for (const dispatch of dispatches) {
    for (const id of dispatch.scope_packet?.photo_file_ids || []) photoIds.add(key(id));
    for (const id of dispatch.completion_proof?.media_file_ids || []) photoIds.add(key(id));
    if (requester) {
      if (dispatch.accepted_fulfiller_id) userIds.add(key(dispatch.accepted_fulfiller_id));
      if (dispatch.home_id && same(dispatch.origin_user_id, viewer.userId)) homeRows.push(dispatch);
    } else if (same(dispatch.accepted_fulfiller_id, viewer.businessId)) {
      // Who the customer is: only for a job that was really booked (never one chosen and then called off before it).
      if (BOOKED.includes(dispatch.status)) customerIds.add(String(dispatch.origin_user_id));
      if (dispatch.home_id && addressOpenFor(dispatch)) homeRows.push(dispatch);
    }
  }
  const { visible, records, reviewable } = await homeDisclosures(homeRows, requester);
  const homeIds = new Set(homeRows.filter((row) => visible.has(row.id)).map((row) => key(row.home_id)));
  const read = async (query) => {
    const { data, error } = await query;
    if (error) throw unavailable();
    return data || [];
  };
  const [users, files, homes, cards] = await Promise.all([
    userIds.size ? read(supabaseAdmin.from('User').select('id, name, username, profile_picture_url, average_rating, review_count').in('id', [...userIds])) : [],
    photoIds.size ? read(supabaseAdmin.from('File').select('id, file_url, is_deleted').in('id', [...photoIds])) : [],
    homeIds.size ? read(supabaseAdmin.from('Home').select('id, address, address2, city, state, zipcode').in('id', [...homeIds])) : [],
    // The requester's quote cards, as Wave C draws them for a customer.
    requester && quoteIds.size ? quoteCards.readRows([...quoteIds], viewer.userId).catch((err) => {
      logger.warn('dispatch.quote_cards_unread', { error: err.message });
      throw unavailable();
    }) : new Map(),
  ]);
  // A customer as any business sees one (money invariant 8): a first name and a last initial, their Local Profile's
  // where they have one, never the private account's full name.
  const names = customerIds.size ? await require('../businessMoney/shared').personNames([...customerIds]) : new Map();
  return {
    customers: new Map([...names.entries()].map(([id, name]) => [key(id), name])),
    users: new Map(users.map((row) => [key(row.id), row])),
    files: new Map(files.filter((row) => !row.is_deleted && row.file_url).map((row) => [key(row.id), { id: row.id, url: row.file_url }])),
    homes: new Map(homes.map((row) => [key(row.id), row])),
    visible,
    records,
    reviewable,
    cards,
    licences: new Map(),
    distances: new Map(),
  };
}

// A job that was booked (and whatever became of it after): the statuses where the business knows its customer.
const BOOKED = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention', 'confirmed', 'recorded', 'refunded'];

const photosIn = (context, ids) => (ids || []).map((id) => context.files.get(key(id))).filter(Boolean);

// ── Parts ────────────────────────────────────────────────────

/** The street address is open to the accepted business only while the work is on and the access window has not ended. */
function addressOpenFor(dispatch, now = Date.now()) {
  return UNLOCKED.includes(dispatch.status) && Boolean(dispatch.access_expires_at) && now < Date.parse(dispatch.access_expires_at);
}

/** The access note itself opens later than the address: only from the window's start. */
function noteOpenFor(dispatch, now = Date.now()) {
  return addressOpenFor(dispatch, now) && Boolean(dispatch.access_valid_from) && now >= Date.parse(dispatch.access_valid_from);
}

function addressOf(home) {
  if (!home) return null;
  return { line1: home.address, line2: home.address2 || null, city: home.city, state: home.state, postal_code: home.zipcode };
}

/** `withNote`: whether this viewer may read the note's words right now. */
function accessOf(dispatch, withNote) {
  const sealed = dispatch.access_grant_encrypted || null;
  const access = {
    kind: ACCESS_KINDS.includes(dispatch.access_kind) ? dispatch.access_kind : null,
    has_instructions: Boolean(sealed),
    valid_from: iso(dispatch.access_valid_from),
    expires_at: iso(dispatch.access_expires_at),
  };
  if (withNote && sealed) {
    const note = sealing.open(sealed, dispatch.id);
    if (note != null) access.instructions = note;
  }
  return access;
}

function proofOf(dispatch, context) {
  const proof = dispatch.completion_proof;
  // A decision or a problem alone, on work that was never marked done, is no proof of work.
  if (!proof || !(proof.reported_at || proof.notes || proof.media_file_ids?.length)) return null;
  return { notes: proof.notes || null, media: photosIn(context, proof.media_file_ids), reported_at: iso(proof.reported_at) };
}

function inviteState(invite, now = Date.now()) {
  // The time to answer, then (quoted) the quote's own "good until".
  if (['sent', 'quoted'].includes(invite.status) && invite.expires_at && Date.parse(invite.expires_at) <= now) return 'expired';
  return invite.status;
}

const INVITE_TEXT = {
  sent: 'Waiting for your quote',
  quoted: 'Quote sent',
  accepted: 'You got the job',
  released: 'This request was filled. Thanks for looking at it.',
  expired: 'This request has closed.',
};

// A person asked for a favor or paid help is asked for a yes, never for a quote.
const PERSON_INVITE_TEXT = { ...INVITE_TEXT, sent: 'Waiting for your answer', accepted: 'You said yes' };

/**
 * What a business, or a person who was asked, reads about its own invite. Never called for a declined one.
 * `business_id` is the id the invite was sent to: a business, or for a person's invite that person's own id (never a
 * business: the apps tell the two apart by `pool`).
 */
function inviteDTO(invite, zone = undefined) {
  const state = inviteState(invite);
  const text = invite.candidate_type === 'person' ? PERSON_INVITE_TEXT : INVITE_TEXT;
  return {
    id: invite.id,
    dispatch_id: invite.dispatch_id,
    business_id: invite.candidate_id,
    status: state,
    status_text: text[state] || text.expired,
    sent_at: iso(invite.sent_at),
    expires_at: iso(invite.expires_at),
    responded_at: iso(invite.responded_at),
    quote_id: invite.quote_id || null,
    quote_cents: invite.quote_cents ?? null,
    quote_text: invite.quote_cents != null ? money(invite.quote_cents) : null,
    deposit_cents: invite.deposit_cents ?? null,
    proposed_window: invite.proposed_window ? windowOf(invite.proposed_window.start_at, invite.proposed_window.end_at, invite.proposed_window.label, zone) : null,
  };
}

/** The quotes that arrived and still stand, for the requester's side-by-side. */
function quotesOf(dispatch, invites, context) {
  const out = [];
  for (const invite of invites) {
    if (!['quoted', 'accepted'].includes(invite.status)) continue;
    if (!invite.quote_id) {
      // A price given on the invite itself (a Crew Day): there is no Wave C quote and no card of one.
      if (invite.quote_cents == null || !invite.terms_digest || invite.candidate_type !== 'business') continue;
      const crew = context.users.get(key(invite.candidate_id));
      const stars = Number(crew?.average_rating);
      out.push({
        invite_id: invite.id, business: businessRef(crew), rating: Number(crew?.review_count) > 0 && Number.isFinite(stars) ? Math.round(stars * 10) / 10 : null,
        review_count: Number(crew?.review_count) || 0, license_verified: Boolean(context.licences.get(licenceKey(invite.candidate_id, dispatch.scope_packet?.category || null))),
        quote_id: null, quote_card: null, total_cents: invite.quote_cents, total_text: money(invite.quote_cents),
        deposit_cents: 0, deposit_text: null, scope_notes: invite.quote_scope_notes || null,
        proposed_window: invite.proposed_window ? windowOf(invite.proposed_window.start_at, invite.proposed_window.end_at, invite.proposed_window.label, zoneFor(dispatch)) : null,
        terms_digest: invite.terms_digest, room_id: null, state: invite.status, _deposit_state: 'none', _deposit_invoice_id: null,
      });
      continue;
    }
    const row = context.cards.get(key(invite.quote_id));
    if (!row) continue;
    const card = quoteCards.cardFromRow(row, 'customer');
    // One the business took back, changed, or that ran out is not a quote any more (the invite follows on the next read).
    const standing = invite.status === 'accepted' ? ['sent', 'accepted', 'done'].includes(card.state) : card.state === 'sent';
    if (!standing) continue;
    const user = context.users.get(key(invite.candidate_id));
    const rating = Number(user?.average_rating);
    out.push({
      invite_id: invite.id,
      business: businessRef(user) || card.business,
      rating: Number(user?.review_count) > 0 && Number.isFinite(rating) ? Math.round(rating * 10) / 10 : null,
      review_count: Number(user?.review_count) || 0,
      license_verified: Boolean(context.licences.get(licenceKey(invite.candidate_id, dispatch.scope_packet?.category || null))),
      quote_id: invite.quote_id,
      quote_card: card,
      total_cents: row.quote.total_cents,
      total_text: money(row.quote.total_cents),
      deposit_cents: card.deposit_cents,
      deposit_text: card.deposit_text,
      scope_notes: invite.quote_scope_notes || null,
      proposed_window: invite.proposed_window ? windowOf(invite.proposed_window.start_at, invite.proposed_window.end_at, invite.proposed_window.label, zoneFor(dispatch)) : null,
      terms_digest: invite.terms_digest,
      room_id: row.quote.room_id || null,
      state: invite.status,
      _deposit_state: card.deposit_state,
      _deposit_invoice_id: row.quote.deposit_invoice_id || row.deposit?.id || null,
    });
  }
  return out.sort((a, b) => a.total_cents - b.total_cents || String(a.invite_id).localeCompare(String(b.invite_id)));
}

/** How a requester reads the person helping them: a first name and the last name's initial. */
function personName(user) {
  const parts = String(user?.name || user?.username || 'Someone').trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

const crewDayOf = (dispatch) => require('./crewDays').viewFor(dispatch);

const NO_ACTIONS = { route: false, approve: false, cancel: false, confirm: false, attention: false, mark_in_motion: false, report_done: false, quote: false, accept: false, decline: false, pay: false, refund: false };

// As they said it (store.CANCEL_REASONS); "other" says nothing more.
const CANCELLED_BECAUSE = { changed_plans: ': your plans changed', found_someone_else: ': you found someone else', too_expensive: ': too expensive' };

function requesterText(dispatch, quotes, approved) {
  const when = dispatch.scheduled_start_at ? ` for ${scope.dayLabel(dispatch.scheduled_start_at, zoneFor(dispatch))}` : '';
  switch (dispatch.status) {
    case 'drafting': return 'Not sent yet';
    case 'routing': return ['favor', 'individual_paid'].includes(dispatch.route_mode) ? 'Asking people nearby' : 'Waiting for quotes';
    case 'offers_ready':
      if (approved) return approved === 'deposit' ? 'Finish paying the deposit to book it' : 'Finish booking';
      return quotes.length === 1 ? '1 quote to look at' : `${quotes.length} quotes to look at`;
    case 'scheduled': return `Scheduled${when}`;
    case 'changed': return 'New terms to approve';
    case 'in_motion': return 'On the way';
    case 'reported_done': return "Marked done. Confirm when you've looked.";
    case 'confirmed':
    case 'recorded': return 'Done';
    case 'needs_attention': return 'Paused: the Pantopus team has been told';
    case 'unfilled': return ['favor', 'individual_paid'].includes(dispatch.route_mode) ? 'Nobody could take this one' : 'No quotes came in';
    // Why is the requester's own: whoever was asked or does it reads the plain word.
    case 'cancelled': return `Cancelled${CANCELLED_BECAUSE[dispatch.cancellation_reason] || ''}`;
    case 'refunded': return 'Refunded';
    default: return '';
  }
}

function fulfillerText(dispatch) {
  const when = dispatch.scheduled_start_at ? ` for ${scope.dayLabel(dispatch.scheduled_start_at, zoneFor(dispatch))}` : '';
  switch (dispatch.status) {
    case 'offers_ready': return 'Chosen: waiting for the deposit';
    case 'scheduled': return `Scheduled${when}`;
    case 'changed': return 'Waiting for the customer to approve new terms';
    case 'in_motion': return 'On the way';
    case 'reported_done': return ['favor', 'individual_paid'].includes(dispatch.route_mode) ? 'Marked done. Waiting for them to confirm.' : 'Marked done. Waiting for the customer to confirm.';
    case 'confirmed':
    case 'recorded': return 'Done';
    case 'needs_attention': return 'Paused: the Pantopus team has been told';
    case 'cancelled': return 'Cancelled';
    case 'refunded': return 'Refunded';
    default: return '';
  }
}

// A candidate that isn't the accepted one reads a rebook as any other request: "rebook" beside the area and the home's
// facts would narrow who is asking to a few past customers.
const routeModeFor = (dispatch, role) => (['invited', 'released'].includes(role) && dispatch.route_mode === 'direct_rebook' ? 'business_quote' : dispatch.route_mode);

function base(dispatch, role, scopeView) {
  return {
    id: dispatch.id,
    viewer_role: role,
    dispatch_kind: dispatch.dispatch_kind,
    route_mode: routeModeFor(dispatch, role),
    license_required: Boolean(dispatch.license_required),
    area_label: dispatch.area_label || null,
    // Once somebody has it, the time they agreed on is `scheduled_window`: the one first wished for isn't shown beside it.
    scope: scopeView?.preferred_window && dispatch.accepted_fulfiller_id && dispatch.scheduled_start_at && role !== 'invited' && role !== 'released' ? { ...scopeView, preferred_window: null } : scopeView,
    created_at: iso(dispatch.created_at),
    updated_at: iso(dispatch.updated_at),
  };
}

// ── The four views ───────────────────────────────────────────

/**
 * The requester's own dispatch. `invites`: every invite of it (their statuses are read here and never written out,
 * but for the quotes that stand). `withNote`: open the sealed access note (one dispatch read by itself; never a list).
 */
function forRequester(dispatch, invites, context, { supportUrl = null, withNote = false, payment = null, roomId = null } = {}) {
  const quotes = quotesOf(dispatch, invites, context);
  const approved = invites.find((invite) => invite.status === 'accepted') || null;
  const approvedQuote = approved ? quotes.find((quote) => same(quote.invite_id, approved.id)) : null;
  const status = dispatch.status;
  const depositPaid = approvedQuote?._deposit_state === 'paid';
  // The business's final bill is out (or paid): calling the job off is no longer the requester's.
  const billed = ['billed', 'paid'].includes(approvedQuote?.quote_card?.balance_state);
  const pending = status === 'offers_ready' && approved
    ? { invite_id: approved.id,
      pay: approvedQuote && approvedQuote.deposit_cents > 0 && !depositPaid && approvedQuote._deposit_invoice_id
        ? { invoice_id: approvedQuote._deposit_invoice_id, amount_cents: approvedQuote.deposit_cents, amount_text: money(approvedQuote.deposit_cents) } : null }
    : null;
  const accepted = dispatch.accepted_fulfiller_id ? context.users.get(key(dispatch.accepted_fulfiller_id)) : null;
  const person = dispatch.accepted_fulfiller_type === 'person';
  const fulfiller = accepted && !person ? businessRef(accepted) : null;
  const home = context.visible.has(dispatch.id) ? context.homes.get(key(dispatch.home_id)) : null;
  const packet = home ? dispatch.scope_packet : { ...dispatch.scope_packet, home_facts: null };
  const closed = ['confirmed', 'recorded', 'cancelled', 'refunded', 'unfilled'].includes(status);
  // A deposit is the business's to give back: how to call the job off while it is paid, and that it comes back once it was.
  const job = approved?.quote_id ? context.cards.get(key(approved.quote_id)) : null;
  const deposit = job ? quoteCards.cardFromRow(job, 'customer') : null;
  const moneyNote = depositPaid && !billed && ['scheduled', 'changed', 'in_motion'].includes(status)
    ? `To cancel, message ${fulfiller?.name || 'the business'}. They call it off, and your ${money(deposit.deposit_cents)} deposit comes back.`
    : status === 'cancelled' && deposit?.deposit_state === 'refunded' ? `Your ${money(deposit.deposit_cents)} deposit goes back to your card.` : null;
  return {
    ...base(dispatch, 'requester', scope.forViewer(packet, 'requester', photosIn(context, packet?.photo_file_ids))),
    status,
    status_text: requesterText(dispatch, quotes, !approved ? null : pending?.pay ? 'deposit' : 'booking'),
    scheduled_window: windowOf(dispatch.scheduled_start_at, dispatch.scheduled_end_at, null, zoneFor(dispatch)),
    price_cents: dispatch.price_cents || 0,
    price_text: dispatch.price_cents ? money(dispatch.price_cents) : null,
    deposit_cents: dispatch.deposit_cents || 0,
    deposit_text: dispatch.deposit_cents ? money(dispatch.deposit_cents) : null,
    linked_quote_id: dispatch.linked_quote_id || null,
    room_id: approvedQuote?.room_id || roomId || null,
    completion_proof: proofOf(dispatch, context),
    attention: status === 'needs_attention' ? { opened_at: iso(dispatch.updated_at), support_url: supportUrl } : null,
    // What happens by itself without an answer, and what support decided: nothing of either for a request without them.
    confirm_note: afterDone.silenceWords(dispatch),
    support_note: require('./problems').noteFor(dispatch, 'payer'),
    money_note: moneyNote,
    // On the dispatch rail (paid help, a Crew Day): where the card hold or the payment stands.
    ...(payment ? { payment } : {}),
    ...(crewDayOf(dispatch) ? { crew_day: crewDayOf(dispatch) } : {}),
    // The person who said yes to a favor or paid help: a first name and an initial, once they have accepted.
    ...(person && accepted ? { fulfiller_person: { id: accepted.id, name: personName(accepted), avatar_url: accepted.profile_picture_url || null } } : {}),
    home_id: home ? dispatch.home_id : null,
    routing_expires_at: iso(dispatch.routing_expires_at),
    // Who they chose to ask, exactly as they chose: every invite, whatever became of it, in the order sent, no status.
    invited_businesses: invites.filter((invite) => invite.candidate_type === 'business')
      .map((invite) => businessRef(context.users.get(key(invite.candidate_id)))).filter(Boolean),
    // eslint-disable-next-line no-unused-vars
    quotes: quotes.map(({ _deposit_state, _deposit_invoice_id, ...quote }) => quote),
    fulfiller,
    pending_approval: home ? pending : null,
    home_log_id: home && context.records.has(dispatch.id) ? dispatch.home_log_id : null,
    terms_digest: dispatch.terms_digest || null,
    address: addressOf(home) || undefined,
    // The note's words only where one dispatch is read by itself (`withNote`); a list says there is one.
    access: !home || (closed && !dispatch.access_kind) ? undefined : accessOf(dispatch, withNote),
    actions: {
      ...NO_ACTIONS,
      review_home_save: Boolean(home && context.reviewable?.has(dispatch.id)),
      route: Boolean(home) && status === 'drafting',
      // Also once a quote is chosen and the booking isn't finished: the same call again finishes it.
      approve: Boolean(home) && ((status === 'offers_ready' && quotes.length > 0)
        || (status === 'changed' && dispatch.route_mode === 'crew_day')),
      // With a deposit paid, calling the job off is the business's (it refunds it): the requester messages them.
      cancel: ['drafting', 'routing', 'offers_ready'].includes(status) || (['scheduled', 'changed', 'in_motion'].includes(status) && !depositPaid && !billed),
      // A hold of the requester's own that still wants its card (paid help not sent yet; a Crew Day quote chosen).
      pay: !closed && Array.isArray(payment) && payment.some((one) => one.state === 'pending' || one.state === 'none'
        // A hold that lapsed on work that is booked and not yet paid for is asked for again.
        || (one.state === 'released' && ['scheduled', 'in_motion', 'reported_done'].includes(status))),
      confirm: ['scheduled', 'in_motion', 'reported_done', 'needs_attention'].includes(status) && !dispatch.completion_proof?.decision?.begun,
      attention: ['scheduled', 'changed', 'in_motion', 'reported_done'].includes(status),
    },
  };
}

/** An invited business's view, before or after it quotes: never who, never where, never the dispatch's status. */
function forInvited(dispatch, invite, context, { distance = null, offer = null } = {}) {
  const state = inviteState(invite);
  const open = ['routing', 'offers_ready'].includes(dispatch.status) && !dispatch.accepted_fulfiller_id;
  return {
    ...base(dispatch, 'invited', scope.forViewer(dispatch.scope_packet, 'business', photosIn(context, dispatch.scope_packet?.photo_file_ids))),
    // Its own invite's time, never the dispatch's: that one moves when another business quotes.
    updated_at: iso(invite.responded_at || invite.sent_at),
    // A person asked for a favor or paid help: what is offered, and that saying yes takes it. On the invite too, as
    // the list's card carries it, so a helper who opens the request from a notification reads the amount there.
    invite: { ...inviteDTO(invite, zoneFor(dispatch)), ...(offer || {}) },
    ...(distance ? { distance_miles: distance.miles, distance_text: distance.text } : {}),
    ...(offer || {}),
    ...(crewDayOf(dispatch) ? { crew_day: crewDayOf(dispatch) } : {}),
    actions: {
      ...NO_ACTIONS,
      quote: open && invite.candidate_type === 'business' && ['sent', 'quoted'].includes(state),
      accept: open && invite.candidate_type === 'person' && state === 'sent',
      decline: open && state === 'sent',
    },
  };
}

/** A business whose invite was released or ran out: its invite's state and the category. */
function forReleased(dispatch, invite) {
  return {
    id: dispatch.id,
    viewer_role: 'released',
    dispatch_kind: dispatch.dispatch_kind,
    route_mode: routeModeFor(dispatch, 'released'),
    license_required: Boolean(dispatch.license_required),
    area_label: dispatch.area_label || null,
    scope: scope.forViewer(dispatch.scope_packet, 'closed'),
    created_at: iso(dispatch.created_at),
    updated_at: iso(invite.responded_at || invite.sent_at),
    invite: inviteDTO(invite.status === 'sent' || invite.status === 'quoted' ? { ...invite, status: 'expired' } : invite, zoneFor(dispatch)),
    actions: { ...NO_ACTIONS },
  };
}

/** The accepted business's view. */
function forFulfiller(dispatch, invite, context, { distance = null, supportUrl = null, roomId = null, payment = null, moneyGone = false } = {}) {
  const status = dispatch.status;
  const customer = BOOKED.includes(status) ? context.customers?.get(key(dispatch.origin_user_id)) : null;
  // A paid dispatch's address and note open only while its card hold stands or its money is taken (D2-INV-2).
  const home = context.visible.has(dispatch.id) && addressOpenFor(dispatch) && !moneyGone
    ? context.homes.get(key(dispatch.home_id)) : null;
  return {
    ...base(dispatch, 'fulfiller', scope.forViewer(dispatch.scope_packet, 'business', photosIn(context, dispatch.scope_packet?.photo_file_ids))),
    status,
    status_text: fulfillerText(dispatch),
    scheduled_window: windowOf(dispatch.scheduled_start_at, dispatch.scheduled_end_at, null, zoneFor(dispatch)),
    price_cents: dispatch.price_cents || 0,
    price_text: dispatch.price_cents ? money(dispatch.price_cents) : null,
    deposit_cents: dispatch.deposit_cents || 0,
    deposit_text: dispatch.deposit_cents ? money(dispatch.deposit_cents) : null,
    linked_quote_id: dispatch.linked_quote_id || null,
    room_id: roomId,
    completion_proof: proofOf(dispatch, context),
    attention: status === 'needs_attention' ? { opened_at: iso(dispatch.updated_at), support_url: supportUrl } : null,
    confirm_note: afterDone.waitWords(dispatch),
    support_note: require('./problems').noteFor(dispatch, 'payee'),
    ...(payment ? { payment } : {}),
    ...(crewDayOf(dispatch) ? { crew_day: crewDayOf(dispatch) } : {}),
    invite: inviteDTO(invite, zoneFor(dispatch)),
    // What any business sees of a customer, once the job is theirs for certain.
    ...(customer ? { customer: { id: dispatch.origin_user_id, name: customer.short || customer.first, avatar_url: null } } : {}),
    ...(distance ? { distance_miles: distance.miles, distance_text: distance.text } : {}),
    ...(home ? { address: addressOf(home), access: accessOf(dispatch, noteOpenFor(dispatch)) } : {}),
    actions: {
      ...NO_ACTIONS,
      cancel: ['scheduled', 'changed', 'in_motion'].includes(status),
      attention: ['scheduled', 'changed', 'in_motion', 'reported_done'].includes(status),
      mark_in_motion: status === 'scheduled',
      report_done: ['scheduled', 'in_motion'].includes(status),
      // Their own money, given back in full while it hasn't been paid out (the dispatch rail only).
      refund: Array.isArray(payment) && ['confirmed', 'recorded'].includes(status) && payment.some((one) => ['captured', 'frozen'].includes(one.state) && one.paid_out === false),
    },
  };
}

/** One row of a business's open invites (its Quotes tab). */
function inviteCard(dispatch, invite, { distance = null, offer = null, homeCount = null } = {}) {
  const packet = scope.forViewer(dispatch.scope_packet, 'business');
  return {
    ...inviteDTO(invite, zoneFor(dispatch)),
    category: packet.category,
    category_label: packet.category_label,
    summary: packet.summary,
    area_label: dispatch.area_label || null,
    distance_text: distance?.text || null,
    urgency: packet.urgency,
    preferred_window: packet.preferred_window,
    photo_count: (dispatch.scope_packet?.photo_file_ids || []).length,
    license_required: Boolean(dispatch.license_required),
    ...(offer || {}),
    ...(crewDayOf(dispatch) ? { crew_day: { ...crewDayOf(dispatch), ...(homeCount ? { home_count: homeCount } : {}) } } : {}),
    deep_link: invite.candidate_type === 'person' ? `/app/dispatch/${dispatch.id}` : `/app/businesses/${invite.candidate_id}/dispatch/${dispatch.id}`,
  };
}

// ── Distances and badges, read where a view needs them ───────

// A business never reads a distance measured from the home's own point: by moving its pin and reading again it could
// find where each half-mile band ends and place the home. Every distance a candidate can read is measured from the
// centre of the home's cell on a fixed grid about a mile wide: the same cell every time for that home (a random
// offset would average out over many reads).
const CELL_MILES = 1;
const MILES_PER_DEGREE = 69.0;

/** The centre of the fixed grid cell a point falls in. */
function coarsePoint(point) {
  const latStep = CELL_MILES / MILES_PER_DEGREE;
  const latitude = (Math.floor(point.latitude / latStep) + 0.5) * latStep;
  // The cell's width in degrees is fixed by its own row, so a cell is about a mile wide at any latitude.
  const lonStep = CELL_MILES / (MILES_PER_DEGREE * Math.max(0.2, Math.cos((latitude * Math.PI) / 180)));
  const longitude = (Math.floor(point.longitude / lonStep) + 0.5) * lonStep;
  return { latitude, longitude };
}

/**
 * About how far each of these candidates is from each dispatch's home, as a candidate may read it (from the home's
 * coarse cell, never its point): Map `${dispatchId}|${businessId}` → { miles, text }.
 */
async function distancesFor(pairs) {
  const out = new Map();
  const homeIds = [...new Set(pairs.map((pair) => pair.dispatch.home_id).filter(Boolean))];
  const businessIds = [...new Set(pairs.map((pair) => pair.businessId).filter(Boolean))];
  if (!homeIds.length || !businessIds.length) return out;
  try {
    const [homes, places] = await Promise.all([
      supabaseAdmin.from('Home').select('id, location, map_center_lat, map_center_lng').in('id', homeIds),
      supabaseAdmin.from('BusinessLocation').select('business_user_id, location, location_type, is_primary, is_customer_facing, show_exact_location').in('business_user_id', businessIds).eq('is_active', true),
    ]);
    if (homes.error || places.error) throw homes.error || places.error;
    const pointOf = (row) => {
      const point = parsePostGISPoint(row.location);
      if (point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude)) return point;
      return row.map_center_lat != null && row.map_center_lng != null ? { latitude: Number(row.map_center_lat), longitude: Number(row.map_center_lng) } : null;
    };
    const homePoints = new Map(homes.data.map((row) => {
      const point = pointOf(row);
      return [key(row.id), point ? coarsePoint(point) : null];
    }));
    // A business is measured from its nearest place, as the search that found it did: the places that count there (SQL business_branch_shown).
    const counts = (row) => row.is_primary || (row.location_type === 'mailing_only' ? row.show_exact_location === true : row.location_type !== 'warehouse' || row.is_customer_facing === true);
    const placePoints = new Map(businessIds.filter((id) => places.data.some((row) => key(row.business_user_id) === key(id))).map((id) => [key(id), []]));
    for (const row of places.data) if (counts(row)) placePoints.get(key(row.business_user_id)).push(pointOf(row));
    // A person who was asked (a favor, paid help) is measured from their own home, as a business is from its place.
    const people = businessIds.filter((id) => !placePoints.has(key(id)));
    if (people.length) {
      const lived = await supabaseAdmin.from('HomeOccupancy').select('user_id, home:home_id(location, map_center_lat, map_center_lng)').in('user_id', people).eq('is_active', true).or(notEndedYet());
      if (lived.error) throw lived.error;
      for (const row of lived.data) if (row.home && !placePoints.has(key(row.user_id))) placePoints.set(key(row.user_id), [pointOf(row.home)]);
    }
    for (const { dispatch, businessId } of pairs) {
      const a = homePoints.get(key(dispatch.home_id));
      const points = (placePoints.get(key(businessId)) || []).filter(Boolean);
      if (!a || !points.length) continue;
      const rad = (deg) => (deg * Math.PI) / 180;
      const far = (b) => Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
      out.set(`${key(dispatch.id)}|${key(businessId)}`, candidates.distanceOf(2 * 6371000 * Math.asin(Math.sqrt(Math.min(...points.map(far))))));
    }
  } catch (err) {
    logger.warn('dispatch.distance_unread', { error: err.message });
  }
  return out;
}

/** Fills the licence badge of the businesses whose quotes a requester is comparing. */
async function loadLicences(context, invites, dispatches = []) {
  // The badge is about the job in hand: a licence in force for that dispatch's kind of work.
  const categoryOf = new Map(dispatches.map((row) => [key(row.id), row.scope_packet?.category || null]));
  const wanted = new Map();
  for (const invite of invites) {
    if (!['quoted', 'accepted'].includes(invite.status) || invite.candidate_type !== 'business') continue;
    const category = categoryOf.get(key(invite.dispatch_id)) || null;
    wanted.set(licenceKey(invite.candidate_id, category), [invite.candidate_id, category]);
  }
  const entries = [...wanted.entries()];
  const read = await Promise.all(entries.map(([, [id, category]]) => candidates.licenceOf(id, category)));
  entries.forEach(([cacheKey], index) => context.licences.set(cacheKey, read[index].active));
}
const licenceKey = (businessId, category) => `${key(businessId)}|${category || ''}`;

/** What a person asked for a favor or paid help reads of the offer: the pool, and for paid help the amount and their part. */
function offerOf(dispatch, priced = null) {
  const pool = dispatch.route_mode === 'favor' ? 'favor' : dispatch.route_mode === 'individual_paid' ? 'paid' : null;
  if (!pool) return null;
  if (pool === 'favor') return { pool };
  return {
    pool, offer_cents: dispatch.price_cents, offer_text: money(dispatch.price_cents),
    ...(priced ? { what_you_get_text: `You get ${money(priced.payee_gets_cents)}` } : {}),
  };
}

module.exports = {
  offerOf, personName,
  load, loadLicences, distancesFor, forRequester, forInvited, forReleased, forFulfiller, inviteCard, inviteDTO, inviteState,
  addressOpenFor, noteOpenFor, businessRef, coarsePoint,
};
