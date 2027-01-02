// ============================================================
// DISPUTE SERVICE
// Builds what a bank is told about a disputed payment, from the records of its sale: who agreed to what and when, what was
// done or delivered, and what was refunded. It sends nothing: staff read it and send it (services/disputeDesk.js).
//
// A fact that no record has is left out and listed in `missing`, for staff. What people wrote in their own words (messages, notes, a
// description) can say who is ill at home or where the key is, and no filter finds that. So all of it stays out: staff read it in `extra` and
// pick what helps, one by one. Names of things (a task's title, an item, a service) and the terms somebody agreed to are facts of the sale.
// Everything written goes without addresses, phone numbers, emails and codes. Shop orders, gift cards, items, requests, Crew Day visits and mail campaigns are in disputeSales.js.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const sales = require('./disputeSales');
const { serviceNameOf } = require('../services/scheduling/bookingPlace');

const { usd, at, dayOf, words, told } = sales;

/**
 * The chat room a payment's conversation happened in. A task's room is retired when its
 * worker changes, so the task's current room can belong to a later worker: prefer the room
 * recorded when this payment was accepted, then the newest room of the task that its payee
 * is in (current or retired), then the task's current room.
 * Returns { data: { id } | null, error }.
 */
async function findPaymentChatRoom(payment) {
  const { data: acceptance, error: acceptanceError } = await supabaseAdmin
    .from('GigPaymentAcceptance')
    .select('room_id')
    .eq('payment_id', payment.id)
    .not('room_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (acceptanceError) return { data: null, error: acceptanceError };
  if (acceptance?.room_id) return { data: { id: acceptance.room_id }, error: null };

  if (payment.payee_id) {
    const { data: rooms, error: roomsError } = await supabaseAdmin
      .from('ChatRoom')
      .select('id')
      .eq('gig_id', payment.gig_id)
      .in('type', ['gig', 'group'])
      .order('created_at', { ascending: false });
    if (roomsError) return { data: null, error: roomsError };
    const roomIds = (rooms || []).map((r) => r.id);
    if (roomIds.length > 0) {
      const { data: memberships, error: membershipError } = await supabaseAdmin
        .from('ChatParticipant')
        .select('room_id')
        .eq('user_id', payment.payee_id)
        .in('room_id', roomIds);
      if (membershipError) return { data: null, error: membershipError };
      const payeeRooms = new Set((memberships || []).map((m) => m.room_id));
      const newest = roomIds.find((id) => payeeRooms.has(id));
      if (newest) return { data: { id: newest }, error: null };
    }
  }

  return supabaseAdmin
    .from('ChatRoom')
    .select('id')
    .eq('gig_id', payment.gig_id)
    .eq('type', 'gig')
    .maybeSingle();
}

/**
 * A plan's evidence for a disputed plan payment (Plans for the holidays, contract 11.4): when the guest joined and by
 * which way in, the check and who started it, and when it was paid. Not the plan's chat: everybody in the plan writes there, also
 * about each other, and nothing marks a message as between this guest and the business. Null for any other payment.
 */
async function gatherPlanEvidence(payment) {
  if (payment.payment_type !== 'plan_payment' || !payment.metadata?.plan_id) return null;
  const planId = payment.metadata.plan_id;
  const [{ data: plan }, { data: request }, { data: check }] = await Promise.all([
    supabaseAdmin.from('Plan').select('post_id, business_user_id, post:Post!inner(title, event_date, event_end_date)').eq('post_id', planId).maybeSingle(),
    payment.metadata.request_id
      ? supabaseAdmin.from('PlanRequest').select('id, created_at, decided_at, way_in, status, party_size, kids_count, checked_in_at, guest_name, guest_email').eq('id', payment.metadata.request_id).maybeSingle()
      : { data: null },
    payment.metadata.check_id
      ? supabaseAdmin.from('BusinessInvoice').select('id, created_at, paid_at, started_by, guest_name, guest_email, subtotal_cents, discount_cents, tip_cents, total_cents').eq('id', payment.metadata.check_id).maybeSingle()
      : { data: null },
  ]);
  if (!plan) return null;
  return { plan, request, check };
}

/**
 * A business sale's own record for a disputed payment (Wave A): an invoice, pay-link or counter payment (what was
 * asked for, the tax and tip, when it was sent and paid, the task it came from), a booking (when, what, its status and
 * cancellation terms), or a session package (the pack, and the sessions used and when). Null for anything else.
 */
async function gatherBusinessEvidence(payment) {
  const businessId = payment.metadata?.business_user_id || payment.payee_id;
  const { data: business } = businessId
    ? await supabaseAdmin.from('User').select('id, name, username, account_type').eq('id', businessId).maybeSingle() : { data: null };
  if (payment.metadata?.type === 'invoice_payment' && payment.metadata?.invoice_id) {
    const { data: invoice, error } = await supabaseAdmin.from('BusinessInvoice')
      .select('id, line_items, subtotal_cents, tax_cents, tip_cents, total_cents, refunded_cents, status, way_in, memo, due_date, created_at, paid_at, gig_id, plan_post_id, crew_day_link_id, guest_token_hash, guest_name, guest_email')
      .eq('id', payment.metadata.invoice_id).maybeSingle();
    if (error) throw new Error(`Unable to load dispute invoice: ${error.message}`);
    if (!invoice || invoice.plan_post_id) return null;
    const leadId = payment.metadata?.lead_gig_id || invoice.gig_id;
    const { data: lead } = leadId
      ? await supabaseAdmin.from('Gig').select('id, title, status, owner_confirmed_at, confirmed_by_time, worker_completed_at').eq('id', leadId).maybeSingle()
      : { data: null };
    const kind = invoice.crew_day_link_id ? 'crew_day' : { counter_qr: 'counter', pay_link: 'pay_link' }[invoice.way_in] || 'invoice';
    return { kind, business, invoice, lead };
  }
  if (payment.payment_type === 'booking_payment' && (payment.booking_id || payment.metadata?.booking_id)) {
    const { data: booking, error } = await supabaseAdmin.from('Booking')
      .select('id, start_at, end_at, status, created_at, created_via, policy_snapshot, event_type_id, invitee_user_id, invitee_name, invitee_email')
      .eq('id', payment.booking_id || payment.metadata.booking_id).maybeSingle();
    if (error) throw new Error(`Unable to load dispute booking: ${error.message}`);
    if (!booking) return null;
    const { data: eventType } = booking.event_type_id
      ? await supabaseAdmin.from('EventType').select('name').eq('id', booking.event_type_id).maybeSingle() : { data: null };
    return { kind: 'booking', business, booking, eventType };
  }
  if (payment.payment_type === 'package_payment') {
    const { data: credit, error } = await supabaseAdmin.from('PackageCredit')
      .select('id, total, remaining, purchased_at, package_id').eq('payment_id', payment.id).maybeSingle();
    if (error) throw new Error(`Unable to load dispute package: ${error.message}`);
    if (!credit) return null;
    const [{ data: pkg }, { data: used }] = await Promise.all([
      supabaseAdmin.from('BookingPackage').select('name, sessions_count').eq('id', credit.package_id).maybeSingle(),
      supabaseAdmin.from('Booking').select('start_at, status').eq('package_credit_id', credit.id).order('start_at').limit(50),
    ]);
    return { kind: 'package', business, credit, pkg, used: used || [] };
  }
  return null;
}

/**
 * What we gave back on a payment, each refund with its day, and what the customer's bank sent back of it again
 * (services/returnedRefunds.js): that part never reached them. By the receipts of the refunds: Payment.refunded_amount also has what a
 * bank took in a dispute that was lost before.
 */
async function refundsOf(payment) {
  if (!(payment.refunded_amount > 0)) return { made: [], total: 0, sentBack: 0 };
  const receipts = await sales.read(supabaseAdmin.from('PaymentRefundReceipt').select('amount_cents, provider_created_at').eq('payment_id', payment.id)
    .eq('status', 'succeeded').order('provider_created_at').limit(1000), 'refunds') || [];
  const returnedRefunds = require('../services/returnedRefunds');
  const returned = (await returnedRefunds.ofPayments([payment])).get(payment.id) || null;
  const refunded = receipts.reduce((sum, one) => sum + one.amount_cents, 0);
  const total = returnedRefunds.reachedOf({ ...payment, refunded_amount: refunded }, returned);
  return { made: receipts, total, sentBack: Math.max(0, refunded - total) };
}

/**
 * Gather all evidence for a disputed payment.
 *
 * @param {object} payment - the whole "Payment" row
 * @returns {object} Compiled evidence bundle
 */
async function gatherEvidence(payment) {
  const gigId = payment.gig_id;

  // Parallel fetches for related data
  const [gigResult, bidResult, payerResult, reviewResult, chatResult] = await Promise.all([
    // Gig with completion proof
    gigId
      ? supabaseAdmin
          .from('Gig')
          .select(`
            id, title, description, status, price, accepted_by, payment_id, engagement_mode,
            created_at, accepted_at, started_at,
            worker_completed_at, owner_confirmed_at,
            confirmed_by_time, completion_problem_at,
            completion_note, completion_photos, completion_checklist,
            owner_confirmation_note, owner_satisfaction,
            scheduled_start, cancelled_at
          `)
          .eq('id', gigId)
          .maybeSingle()
      : { data: null },

    // Accepted bid
    gigId && payment.payee_id
      ? supabaseAdmin
          .from('GigBid')
          .select('id, user_id, bid_amount, message, status, created_at')
          .eq('gig_id', gigId)
          .eq('status', 'accepted')
          .eq('user_id', payment.payee_id)
          .maybeSingle()
      : { data: null },

    // Payer (requester) info
    payment.payer_id ? supabaseAdmin
      .from('User')
      .select('id, username, name, email, created_at')
      .eq('id', payment.payer_id)
      .maybeSingle() : { data: null },

    // The payer's own review of the person this payment went to: nobody else's, and of nobody else
    gigId && payment.payer_id && payment.payee_id
      ? supabaseAdmin
          .from('Review')
          .select('id, rating, comment, created_at')
          .eq('gig_id', gigId)
          .eq('reviewer_id', payment.payer_id)
          .eq('reviewee_id', payment.payee_id)
          .limit(1)
          .maybeSingle()
      : { data: null },

    // Chat messages (last 50 between the parties in this payment's conversation)
    gigId && payment.payer_id ? findPaymentChatRoom(payment) : { data: null },
  ]);

  for (const [record, result] of Object.entries({
    gig: gigResult, bid: bidResult, payer: payerResult,
    review: reviewResult, chat: chatResult,
  })) {
    if (result.error) throw new Error(`Unable to load dispute ${record}: ${result.error.message}`);
  }

  const gig = gigResult.data;
  const bid = bidResult.data;
  const payer = payerResult.data;
  const review = reviewResult.data;

  // Fetch chat messages if chat room exists
  let chatMessages = [];
  if (chatResult.data?.id) {
    const { data: messages, error: messagesError } = await supabaseAdmin
      .from('ChatMessage')
      .select('id, user_id, message, created_at')
      .eq('room_id', chatResult.data.id)
      .eq('deleted', false)
      .eq('type', 'text')
      .in('user_id', [payment.payer_id, payment.payee_id].filter(Boolean))
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(50);
    if (messagesError) throw new Error(`Unable to load dispute messages: ${messagesError.message}`);
    chatMessages = (messages || []).reverse();
  }

  // A plan payment's own record (B2 to B6): the plan, the guest's place, the check.
  const planEvidence = await gatherPlanEvidence(payment);
  if (planEvidence) chatMessages = [];
  // A shop order, a gift card, an item, a request or a Crew Day visit.
  const sale = planEvidence ? null : await sales.saleOf(payment);
  // An invoice, pay-link, counter payment, booking or package's own record (Wave A).
  const businessEvidence = planEvidence || sale ? null : await gatherBusinessEvidence(payment);

  return {
    payment,
    gig,
    bid,
    payer,
    review,
    chatMessages,
    plan: planEvidence,
    business: businessEvidence,
    sale,
    refunds: await refundsOf(payment),
  };
}

/** A task's own record. Its steps are this payment's only while the person who was paid is the one who did it: a task can change hands. */
function taskRecord({ payment, gig, bid, review, chatMessages }) {
  const fee = sales.kindOf(payment) === 'Task fee';
  const tip = payment.payment_type === 'tip';
  const theirs = gig.payment_id === payment.id || (Boolean(gig.accepted_by) && gig.accepted_by === payment.payee_id);
  const own = theirs ? gig : {};
  const agreed = bid ? Math.round(Number(bid.bid_amount) * 100) : null;
  const charged = sales.chargedCents(payment);
  const meta = payment.metadata || {};
  // How it was agreed: a task at a set price is taken by the helper, and Pantopus can book one for the customer by their own rules.
  const taken = meta.instant_accept_v1 === true || (gig.engagement_mode === 'instant_accept' && !bid);
  const agreedHow = taken ? 'Taken by the helper, at the price that the customer had set'
    : meta.was_automatic || meta.agent_attempt_id ? 'Booked by Pantopus for the customer, by the rules that the customer had set' : 'Offer accepted by the customer';
  const photos = (own.completion_photos || []).length;
  const list = Array.isArray(own.completion_checklist) ? own.completion_checklist : [];
  return {
    product: [
      `Service: "${words(gig.title, 200)}"`,
      told('description', 'The description of the task', gig.description, (text) => `Description: ${text}`, 500),
      fee ? `This payment is the fee for a task that was canceled${charged == null ? '.' : `: ${usd(charged)}`}` : tip ? `This payment is a tip chosen by the customer: ${usd(payment.amount_total)}`
        : agreed != null ? `Agreed price: ${usd(agreed)}` : null,
    ].filter(Boolean),
    day: own.started_at || own.scheduled_start ? dayOf(own.started_at || own.scheduled_start) : null,
    title: 'TASK RECORD',
    record: [
      bid && `Offer made: ${at(bid.created_at)}`,
      told('offer', 'What the helper wrote with their offer', bid?.message, (text) => `Words with the offer: "${text}"`, 200),
      own.accepted_at && `${agreedHow}: ${at(own.accepted_at)}`,
      own.started_at && `Work started: ${at(own.started_at)}`,
      own.worker_completed_at && `Work marked as done: ${at(own.worker_completed_at)}`,
      told('done_note', "The helper's note with the finished work", own.completion_note, (text) => `The helper's note with it: "${text}"`, 500),
      photos > 0 && `${photos} photo(s) of the work were given to the customer.`,
      list.length > 0 && `Checklist: ${list.filter((item) => item.done).length} of ${list.length} done.`,
      // The clock confirms a task that nobody answered (jobs/confirmByTime.js): that isn't the customer's word.
      own.owner_confirmed_at && (own.confirmed_by_time ? `Counted as confirmed because the customer reported nothing in the time they were given: ${at(own.owner_confirmed_at)}`
        : `Confirmed by the customer: ${at(own.owner_confirmed_at)}`),
      told('confirm_note', "The customer's note when they confirmed", own.owner_confirmation_note, (text) => `The customer's note: "${text}"`, 500),
      own.owner_satisfaction && `The customer's rating of the work: ${own.owner_satisfaction} of 5`,
      fee && own.cancelled_at && `Canceled: ${at(own.cancelled_at)}`,
      theirs && review && `The customer's review: ${review.rating} of 5 stars`,
      theirs && told('review', "The words of the customer's review", review?.comment, (text) => `Words of that review: "${text}"`),
    ].filter(Boolean),
    missing: [
      !theirs && 'The steps of the work. Somebody else did this task later.',
      theirs && !fee && !tip && agreed == null && 'The price that both agreed to.',
      theirs && !fee && !own.worker_completed_at && 'A record that the work was done.',
      theirs && !fee && !photos && !own.completion_note && 'A photo or a note of the finished work.',
      theirs && !fee && (!own.owner_confirmed_at || own.confirmed_by_time) && "The customer's own confirmation.",
      theirs && own.completion_problem_at && 'The customer reported a problem with the work. Read it before you answer.',
      theirs && fee && !own.cancelled_at && 'When the task was canceled.',
      charged == null && 'How much the card was charged for the fee.',
      !chatMessages.length && 'Messages between the two.',
    ].filter(Boolean),
  };
}

/** A plan payment (Plans for the holidays, contract 11.4). */
function planRecord({ payment, plan: { plan, request, check } }) {
  return {
    product: [
      `In-person plan: "${words(plan.post.title, 200)}"`,
      check ? `Bill at the place: ${usd(check.subtotal_cents)}${check.discount_cents ? `, deal ${usd(check.discount_cents)} off` : ''}${check.tip_cents ? `, tip ${usd(check.tip_cents)}` : ''}`
        : `A spot at the plan, ${usd(payment.amount_total)}`,
    ],
    day: dayOf(plan.post.event_date),
    title: 'PLAN RECORD',
    record: [
      `Plan starts: ${at(plan.post.event_date)}`,
      request && `Guest joined: ${at(request.created_at)}`,
      request?.decided_at && `Guest was in from: ${at(request.decided_at)}`,
      request && `Guest's place now: ${request.status === 'cancelled' ? 'canceled' : request.status}, party of ${(request.party_size || 1) + (request.kids_count || 0)}`,
      request?.checked_in_at && `Guest checked in: ${at(request.checked_in_at)}`,
      check && `Check made: ${at(check.created_at)}, started by ${check.started_by === 'guest' ? 'the guest' : 'the business'}`,
      check?.paid_at && `Check paid: ${at(check.paid_at)}, total ${usd(check.total_cents)}`,
    ].filter(Boolean),
    missing: [
      !request && !check && "The guest's place at the plan.",
      !check && !request?.checked_in_at && 'A record that the guest came.',
      "The guest's messages. The plan's chat is read and written by everybody in the plan, so nothing of it is sent.",
    ].filter(Boolean),
    guest: payment.payer_id ? null : { name: request?.guest_name || check?.guest_name, email: request?.guest_email || check?.guest_email },
  };
}

/** A business sale (Wave A): an invoice, pay-link, counter payment, booking or package. */
function businessRecord({ payment, business: b }) {
  const seller = sales.sellerName(b.business);
  if (b.invoice) {
    const inv = b.invoice;
    const guest = Boolean(inv.guest_token_hash) || !payment.payer_id;
    const customer = guest ? 'customer, who gave an email address for the receipt' : 'signed-in customer';
    const how = { invoice: 'an invoice sent to the customer by name', pay_link: 'a payment link the business sent', counter: "the business's counter, paid in person by the customer",
      crew_day: "the payment link for the business's Crew Day on a street, opened and paid by the customer" }[b.kind];
    const people = ['person_request', 'person_pay'].includes(inv.way_in);
    const items = (Array.isArray(inv.line_items) ? inv.line_items : []).slice(0, 20);
    const confirmed = b.lead?.owner_confirmed_at && !b.lead.confirmed_by_time;
    return {
      product: [
        people ? 'A payment from one Pantopus member to another.' : `In-person goods or services from ${seller}, paid through ${how}.`,
        ...items.map((item) => `${words(item?.description, 120) || 'Item'} x${Number(item?.quantity || 1)}: ${usd(Number(item?.amount_cents || 0) * Number(item?.quantity || 1))}`),
        `Subtotal ${usd(inv.subtotal_cents)}${inv.tax_cents ? `, sales tax ${usd(inv.tax_cents)}` : ''}${inv.tip_cents ? `, tip chosen by the customer ${usd(inv.tip_cents)}` : ''}; total paid ${usd(inv.total_cents)}.`,
      ],
      day: inv.paid_at ? dayOf(inv.paid_at) : null,
      title: 'PAYMENT REQUEST RECORD',
      record: [
        `Request made: ${at(inv.created_at)}${inv.due_date ? `, due ${String(inv.due_date).slice(0, 10)}` : ''}`,
        inv.paid_at && `Paid by the ${customer}: ${at(inv.paid_at)}`,
        told('memo', 'The note on the payment request', inv.memo, (text) => `Note on the request: "${text}"`),
        b.lead && `From the task "${words(b.lead.title, 200)}"${confirmed ? `. The customer confirmed the work: ${at(b.lead.owner_confirmed_at)}` : ''}`,
      ].filter(Boolean),
      missing: [
        !items.length && 'The list of what was sold.',
        !confirmed && 'Proof that the customer got the goods or the work. Ask the business for a signed paper or a photo.',
      ].filter(Boolean),
      guest: guest ? { name: inv.guest_name, email: inv.guest_email } : null,
    };
  }
  if (b.booking) {
    const bk = b.booking;
    const policy = bk.policy_snapshot || {};
    const terms = policy.refund_policy ? `Cancellation terms shown at booking: refund policy "${policy.refund_policy}", free cancellation until ${policy.cancellation_window_min || 0} minutes before the start` : null;
    const guest = !bk.invitee_user_id;
    return {
      product: [`In-person appointment with ${seller}: "${words(serviceNameOf(bk, b.eventType), 120) || 'Appointment'}", ${usd(payment.amount_total)}.`],
      day: dayOf(bk.start_at),
      title: 'BOOKING RECORD',
      record: [
        `Booked: ${at(bk.created_at)} (${bk.created_via === 'in_app' ? 'in the Pantopus app' : "through the business's booking link"}) by the ${guest ? 'customer, as a guest who gave a name and an email address' : 'signed-in customer'}`,
        // "Completed" isn't said: every appointment whose time is over becomes that by itself (jobs/bookingReminders.js).
        `Appointment: ${at(bk.start_at)} to ${at(bk.end_at)}${{ cancelled: '. It was canceled', declined: '. The business declined it', no_show: '. The business said that the customer did not come' }[bk.status] || ''}`,
        terms,
      ].filter(Boolean),
      policy: terms,
      missing: [
        bk.status === 'cancelled' || bk.status === 'declined' ? 'This booking was canceled. Check whether the customer should simply have their money.'
          : bk.status !== 'no_show' && 'Proof that the customer came. Ask the business.',
        !terms && 'The cancellation terms that the customer saw.',
      ].filter(Boolean),
      guest: guest ? { name: bk.invitee_name, email: bk.invitee_email } : null,
    };
  }
  const used = b.used.filter((x) => ['confirmed', 'completed'].includes(x.status));
  return {
    product: [`A pack of ${b.credit.total} in-person sessions with ${seller}: "${words(b.pkg?.name, 120) || 'Sessions'}", ${usd(payment.amount_total)}.`],
    day: dayOf(b.credit.purchased_at),
    title: 'SESSION PACKAGE RECORD',
    record: [
      `Bought by the ${payment.payer_id ? 'signed-in customer' : 'customer'}: ${at(b.credit.purchased_at)}`,
      `Sessions: ${b.credit.total} in the pack, ${b.credit.remaining} unused`,
      used.length > 0 && `Sessions booked with it: ${used.map((x) => at(x.start_at)).join(', ')}`,
    ].filter(Boolean),
    missing: [!used.length && 'Nobody booked a session with this pack.'].filter(Boolean),
  };
}

/** The sale behind the bundle, as { product, day, title, record, missing, guest, policy }. */
function recordOf(bundle) {
  if (bundle.sale) return bundle.sale;
  if (bundle.plan) return planRecord(bundle);
  if (bundle.business) return businessRecord(bundle);
  if (bundle.gig) return taskRecord(bundle);
  const about = { 'Support Train gift': 'A money gift through a Support Train on Pantopus', Tip: 'A tip chosen by the customer' }[sales.kindOf(bundle.payment)];
  return {
    product: [`${about || 'A payment on Pantopus'}: ${usd(bundle.payment.amount_total)}.`],
    title: 'PAYMENT RECORD', record: [],
    missing: [about ? 'Any more about it. We keep no other record of this kind.' : 'What was bought. The sale this payment belongs to was not found.'],
  };
}

/**
 * The bundle in the fields that Stripe takes, in `missing` what we don't have, and in `extra` what people wrote, which goes only when its id is in
 * `include`: [{ id, about, text }], the text as the bank would read it. Both for staff. `picked`: those of `include` that are there. Pure.
 */
function buildEvidence(bundle, include = []) {
  const { payment, payer, chatMessages = [], refunds } = bundle;
  const sale = recordOf(bundle);
  const charged = sales.chargedCents(payment);
  const extra = [];
  const picks = (lines) => lines.flatMap((one) => {
    if (typeof one === 'string') return [one];
    extra.push({ id: one.told, about: one.about, text: one.line });
    return include.includes(one.told) ? [one.line] : [];
  });
  const evidence = { product_description: picks(sale.product).join('\n').slice(0, 3000) };
  if (sale.day) evidence.service_date = sale.day;
  if (sale.policy) evidence.cancellation_policy_disclosure = sale.policy;
  const name = payer ? payer.name || payer.username : sale.guest?.name;
  const email = payer ? payer.email : sale.guest?.email;
  if (name) evidence.customer_name = name;
  if (email) evidence.customer_email_address = email;

  const text = [
    `Number at Pantopus: ${payment.id}`,
    payer && `The customer's account was made: ${at(payer.created_at)}`,
    `Payment started: ${at(payment.created_at)}`,
    payment.captured_at && `Card charged: ${at(payment.captured_at)}${charged == null ? '' : `, ${usd(charged)}`}`,
  ].filter(Boolean);
  // Each part has its own room, so that long notes can't crowd out the conversation. Stripe's file fields need files: these are words.
  const record = picks(sale.record);
  if (record.length) text.push('', sale.title, record.join('\n').slice(0, 6000));
  if (refunds?.total > 0) {
    text.push('', 'REFUNDS ALREADY MADE', ...(refunds.sentBack === 0 ? refunds.made.filter((one) => one.provider_created_at).map((one) => `${at(one.provider_created_at)}: ${usd(one.amount_cents)}`) : []),
      `Refunded in all: ${usd(refunds.total)}${charged == null ? '' : ` of ${usd(charged)}`}`);
  }
  const messages = picks(chatMessages.map((msg) => told(`message:${msg.id}`, 'Message', msg.message,
    (line) => `[${msg.created_at ? at(msg.created_at) : 'no time'}] ${msg.user_id === payment.payer_id ? 'Customer' : 'Seller'}: ${line}`, 200)).filter(Boolean));
  if (messages.length) text.push('', 'MESSAGES', ...messages);
  evidence.uncategorized_text = text.join('\n').slice(0, 20000);

  const missing = [
    ...sale.missing,
    !email && `The customer's ${name ? '' : 'name and '}email address.`,
    refunds?.sentBack > 0 && `${sales.money(refunds.sentBack)} of a refund was sent back by the customer's bank and never reached them. It is not counted as refunded.`,
    refunds?.total > 0 && charged != null && refunds.total >= charged && 'All of this payment was already refunded. That alone is the answer to the bank.',
  ].filter(Boolean);
  return { evidence, missing, extra, picked: extra.map((one) => one.id).filter((id) => include.includes(id)) };
}

/** A mail campaign's charge has no "Payment" row: its own record, in the same fields. */
async function campaignEvidence(campaign, include) {
  const sale = await sales.campaign(campaign);
  return buildEvidence({
    payment: { id: campaign.id, created_at: campaign.funded_at || campaign.created_at, captured_at: null, amount_total: 0 },
    payer: sale.person, sale, chatMessages: [], refunds: null,
  }, include);
}

const paymentEvidence = async (payment, include) => buildEvidence(await gatherEvidence(payment), include);

module.exports = { paymentEvidence, campaignEvidence };
