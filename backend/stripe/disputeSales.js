'use strict';

/**
 * What a bank is told about a disputed sale that has a record of its own: a shop order, a gift card, a Marketplace item, a
 * request, a Crew Day visit and a mail campaign (disputeService.js has tasks, plans, invoices, bookings and packages).
 *
 * Each answers { product, day, title, record, missing, guest, policy }: lines for the bank, and in `missing` what we don't
 * have or what speaks against us, for staff alone. What somebody wrote in their own words is never a plain line: it is marked with
 * `told`, and stays out until staff pick it (disputeService.buildEvidence). A fact is written only when a record has it. Nobody else's details, no address, no note
 * about getting in, no contact and no internal note is read here, so none can be sent.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { scrub } = require('../services/dispatch/scope');
const { FALLBACK_TIME_ZONE } = require('../services/mailDelivery');
const { capturedFeeCents } = require('./gigPaymentProof');

/** For staff: "$12.00". The bank reads the currency's own letters. */
const money = (cents) => require('../services/businessMoney/shared').money(cents);
const usd = (cents) => `USD ${(Number(cents || 0) / 100).toFixed(2)}`;
/** "2026-12-03 18:15 UTC": one clock for every time that a bank compares. */
const at = (value) => `${new Date(value).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const dayOf = (value, timeZone = FALLBACK_TIME_ZONE) => new Date(value).toLocaleDateString('en-CA', { timeZone: timeZone || FALLBACK_TIME_ZONE });
/** Somebody's own words, without addresses, phone numbers, emails and codes. */
const words = (text, max = 300) => scrub(text, max);
const present = (lines) => lines.filter(Boolean);
/** Somebody's own words: `id` names them for staff's pick, `about` says to staff what they are, and `line` is what the bank would read. Nothing when empty. */
const told = (id, about, text, line, max = 300) => (words(text, max) ? { told: id, about, line: line(words(text, max)) } : null);

async function read(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`Unable to load dispute ${what}: ${error.message}`);
  return data;
}

/** A business by its name. Somebody who sells for themselves stays "another member": their name isn't the bank's to have. */
const sellerName = (user) => (user?.account_type === 'business' ? user.name || user.username || 'the business' : 'another Pantopus member');
const readSeller = (id) => (id ? read(supabaseAdmin.from('User').select('id, name, username, account_type').eq('id', id).maybeSingle(), 'seller') : null);

/** What the card was charged. A late-cancel or no-show fee takes a part of the hold: null while nothing says how much. Pure. */
const chargedCents = (payment) => (payment.metadata?.gig_fee && payment.payment_type !== 'tip' ? capturedFeeCents(payment) : payment.amount_total);

/** Lines with a price for each: a count of 1 isn't said. */
const itemLine = (name, quantity, cents) => `${words(name, 120) || 'Item'}${Number(quantity) > 1 ? ` x${Number(quantity)}` : ''}: ${usd(cents)}`;

async function order(payment) {
  const row = await read(supabaseAdmin.from('BusinessOrder')
    .select('id, order_number, business_user_id, customer_user_id, guest_email, guest_name, fulfillment_mode, status, subtotal_cents, discount_cents, tax_cents, tip_cents, total_cents, gift_card_applied_cents, fulfillment_fee_cents, item_charges_cents, placed_at, accepted_at, ready_at, completed_at, closed_at, scheduled_for_at, pickup_window_end_at, pickup_proof, handed_over_by_user_id, address_cleared_at, delivery, delivery_proof')
    .eq('id', payment.metadata.order_id).maybeSingle(), 'order');
  if (!row) return null;
  const [items, seller] = await Promise.all([
    read(supabaseAdmin.from('BusinessOrderItem').select('name_snapshot, quantity, line_total_cents').eq('order_id', row.id).limit(40), 'order items'),
    readSeller(row.business_user_id),
  ]);
  const way = { pickup: 'pickup at the shop', curbside: 'pickup at the shop, brought to the car', local_delivery: 'local delivery', shipping: 'shipping' }[row.fulfillment_mode] || null;
  const brought = ['local_delivery', 'shipping'].includes(row.fulfillment_mode);
  const pickedUp = !brought && require('../services/businessCommerce/orderTender').wasPickedUp(row);
  const delivered = brought && row.delivery?.state === 'done' && row.delivery.done_at ? row.delivery : null;
  const proof = brought ? require('../services/businessCommerce/deliveryProof').outline(row) : null;
  const over = ['cancelled', 'declined', 'expired'].includes(row.status);
  return {
    product: [
      `Order ${row.order_number} from ${sellerName(seller)}${way ? `, for ${way}` : ''}.`,
      ...(items || []).map((item) => itemLine(item.name_snapshot, item.quantity, item.line_total_cents)),
      present([`Items ${usd(row.subtotal_cents)}`, row.discount_cents > 0 && `discount ${usd(row.discount_cents)}`, row.fulfillment_fee_cents > 0 && `delivery ${usd(row.fulfillment_fee_cents)}`,
        row.item_charges_cents > 0 && `large items ${usd(row.item_charges_cents)}`, row.tax_cents > 0 && `sales tax ${usd(row.tax_cents)}`,
        row.tip_cents > 0 && `tip chosen by the customer ${usd(row.tip_cents)}`]).join(', ') + `; total ${usd(row.total_cents)}.`,
      ...(row.gift_card_applied_cents > 0 ? [`A gift card paid ${usd(row.gift_card_applied_cents)} of it, and the disputed card paid ${usd(payment.amount_total)}.`] : []),
    ],
    day: delivered ? dayOf(delivered.done_at) : pickedUp && row.completed_at ? dayOf(row.completed_at) : null,
    title: 'ORDER RECORD',
    record: present([
      row.placed_at && `Ordered by the ${row.customer_user_id ? 'signed-in customer' : 'customer, as a guest who gave a name and an email address'}: ${at(row.placed_at)}`,
      row.accepted_at && `Accepted by the shop: ${at(row.accepted_at)}`,
      row.scheduled_for_at && `Time the customer chose: ${at(row.scheduled_for_at)}${row.pickup_window_end_at ? ` to ${at(row.pickup_window_end_at)}` : ''}`,
      row.ready_at && `Ready: ${at(row.ready_at)}`,
      pickedUp && row.completed_at && `Picked up: ${at(row.completed_at)}, ${row.pickup_proof === 'code' ? "shown by the customer's own pickup code" : 'recorded by the shop as it handed the order over'}`,
      delivered?.left_at && `Left the shop: ${at(delivered.left_at)}`,
      delivered && `${{ handed: 'Handed over', at_door: 'Left at the door', collected: 'Collected by the customer at the shop' }[delivered.how] || 'Delivered'}: ${at(delivered.done_at)}`,
      delivered && proof && `The shop took a photo of the delivery: ${at(proof.taken_at || proof.at)}${proof.near === 'at_address' ? ', at the delivery address' : ''}`,
      over && row.closed_at && `The order ended without a sale (${row.status === 'cancelled' ? 'canceled' : row.status}): ${at(row.closed_at)}`,
    ]),
    missing: present([
      !items?.length && 'The list of items.',
      over ? `This order is ${row.status === 'cancelled' ? 'canceled' : row.status}. Check whether the customer should simply have their money.` : !row.accepted_at && 'The shop never said yes to this order.',
      !over && !brought && !pickedUp && (row.pickup_proof === 'unconfirmed' || row.status === 'completed' ? 'Nobody confirmed that the order was picked up. It was closed by the clock.' : 'The order is not picked up.'),
      !over && !brought && pickedUp && row.pickup_proof !== 'code' && "The customer's pickup code. Only the shop says that the order was picked up.",
      !over && brought && !delivered && 'A record that the order arrived.',
      delivered && !proof && 'A photo of the delivery.',
      delivered && proof && proof.near !== 'at_address' && 'Proof that the photo was taken at the delivery address.',
    ]),
    guest: row.customer_user_id ? null : { name: row.guest_name, email: row.guest_email },
  };
}

async function giftCard(payment) {
  const card = await read(supabaseAdmin.from('BusinessGiftCard').select('id, business_user_id, purchaser_user_id, initial_cents, balance_cents, status, claimed_at, created_at, code_send_started_at')
    .eq('id', payment.metadata.gift_card_id).maybeSingle(), 'gift card');
  if (!card) return null;
  const [moves, seller] = await Promise.all([
    read(supabaseAdmin.from('BusinessGiftCardLedger').select('entry_kind, amount_cents, balance_after_cents, order_id, created_at').eq('gift_card_id', card.id).order('created_at').limit(200), 'gift card uses'),
    readSeller(card.business_user_id),
  ]);
  // A hold takes the money, and its order's capture says that it stays taken. One that was let go again was never spent.
  const used = (moves || []).filter((move) => move.entry_kind === 'capture').map((capture) => ({
    at: capture.created_at,
    cents: -(moves.filter((move) => move.order_id && move.order_id === capture.order_id && ['hold', 'release', 'refund_credit'].includes(move.entry_kind)).reduce((sum, move) => sum + move.amount_cents, 0)),
  })).filter((use) => use.cents > 0);
  const spent = used.reduce((sum, use) => sum + use.cents, 0);
  return {
    product: [`A gift card of ${usd(card.initial_cents)} for ${sellerName(seller)}, bought online.`],
    day: dayOf(card.created_at),
    title: 'GIFT CARD RECORD',
    record: present([
      `Made for the ${card.purchaser_user_id ? 'signed-in ' : ''}buyer: ${at(card.created_at)}`,
      card.code_send_started_at && `Sent to the person the buyer chose: ${at(card.code_send_started_at)}`,
      card.claimed_at && `Added to an account by the person who got it: ${at(card.claimed_at)}`,
      ...used.slice(0, 20).map((use) => `Used for an order: ${at(use.at)}, ${usd(use.cents)}`),
      `Left on the card: ${usd(card.balance_cents)}`,
    ]),
    missing: present([
      !card.code_send_started_at && !card.claimed_at && 'A record that the card was sent.',
      !card.claimed_at && !spent && 'Nobody has used this card or added it to an account.',
      card.status === 'voided' && 'This card was canceled. Check whether the buyer has their money back.',
    ]),
  };
}

const HANDOFF = { pickup: 'pickup', delivery: 'delivery by the seller' };
async function item(payment) {
  const meta = payment.metadata;
  const [offer, listing] = await Promise.all([
    meta.offer_id ? read(supabaseAdmin.from('ListingOffer').select('id, amount, terms, status, created_at, responded_at, completed_at, handover').eq('id', meta.offer_id).maybeSingle(), 'offer') : null,
    meta.listing_id ? read(supabaseAdmin.from('Listing').select('title, condition').eq('id', meta.listing_id).maybeSingle(), 'listing') : null,
  ]);
  if (!offer && !listing) return null;
  const hand = offer?.handover || {};
  const window = offer?.terms?.window;
  const given = meta.buyer_confirmed_at || null;
  return {
    product: present([
      `A used or new item bought from another Pantopus member: "${words(listing?.title || 'Item', 160)}"${listing?.condition ? `, condition "${String(listing.condition).replace(/_/g, ' ')}"` : ''}.`,
      offer && `Price agreed by the buyer and the seller: ${usd(offer.terms?.total_cents ?? Math.round(Number(offer.amount) * 100))}${offer.terms?.delivery_cents > 0 ? `, with ${usd(offer.terms.delivery_cents)} for delivery` : ''}.`,
    ]),
    day: given ? dayOf(given, window?.zone) : null,
    title: 'SALE RECORD',
    record: present([
      offer && `Offer made: ${at(offer.created_at)}`,
      offer?.responded_at && `Agreed: ${at(offer.responded_at)}`,
      HANDOFF[offer?.terms?.handoff] && `How it changes hands: ${HANDOFF[offer.terms.handoff]}`,
      window?.start && `Time agreed for it: ${at(window.start)}${window.end ? ` to ${at(window.end)}` : ''}`,
      hand.handed_over_at && `The seller said that the item was handed over: ${at(hand.handed_over_at)}`,
      given && `The buyer confirmed ${meta.buyer_confirmed_via === 'code' ? 'by giving the seller their own code' : 'in the app'} that they have the item and agreed to the charge of ${usd(meta.buyer_confirmed_cents ?? payment.amount_total)}: ${at(given)}`,
    ]),
    missing: present([
      !listing && 'The listing. It was deleted.',
      !offer && 'The offer that both agreed to.',
      !given && "The buyer's own word that they have the item.",
      hand.problem && 'Somebody told us that something was wrong with this handover. Look at it under "Handovers" before you answer.',
      window && !window.start && !window.end && 'The time agreed for the handover.',
    ]),
  };
}

const ROUTE = { item_sale: 'An item bought', item_rent: 'An item rented', item_borrow: 'An item borrowed', business_quote: 'Work', direct_rebook: 'Work', individual_paid: 'Work' };
async function request(payment) {
  const row = await read(supabaseAdmin.from('Dispatch').select('id, route_mode, status, scope_packet, price_cents, deposit_cents, scheduled_start_at, scheduled_end_at, completion_proof, confirmed_at, closed_at, created_at')
    .eq('id', payment.metadata.dispatch_id).maybeSingle(), 'request');
  if (!row) return null;
  const packet = row.scope_packet || {};
  const proof = row.completion_proof || {};
  const deposit = payment.metadata.role === 'deposit';
  const seller = await readSeller(payment.payee_id);
  // Silence counts as a yes after a last reminder (services/dispatch/afterDone.js) or a day after an item was handed off: then the clock confirmed it, not the customer.
  const byClock = Boolean(row.confirmed_at) && (proof.received?.by === 'system' || (Boolean(proof.last_told_at) && Date.parse(row.confirmed_at) >= Date.parse(proof.confirm_at)));
  return {
    product: present([
      `${ROUTE[row.route_mode] || 'A request'} through Pantopus, from ${sellerName(seller)}${packet.category_label ? ` (${words(packet.category_label, 60)})` : ''}.`,
      // An item has a title, as in a list. A request for help is told in the customer's own words.
      packet.item_specs?.title ? `What was asked for: "${words(packet.item_specs.title, 300)}"` : told('request', 'What the customer asked for, in their words', packet.summary, (text) => `What was asked for: "${text}"`),
      deposit ? `This payment is the deposit: ${usd(payment.amount_total)}.` : `Price agreed: ${usd(payment.amount_total)}.`,
    ]),
    day: row.scheduled_start_at ? dayOf(row.scheduled_start_at, packet.tz) : null,
    title: 'REQUEST RECORD',
    record: present([
      `Asked for by the signed-in customer: ${at(row.created_at)}`,
      row.scheduled_start_at && `Time agreed: ${at(row.scheduled_start_at)}${row.scheduled_end_at ? ` to ${at(row.scheduled_end_at)}` : ''}`,
      proof.received?.at && proof.received.by !== 'system' && `The item was received: ${at(proof.received.at)}`,
      proof.reported_at && `Reported done: ${at(proof.reported_at)}`,
      told('request_note', 'The note with the finished work', proof.notes, (text) => `Note with it: "${text}"`),
      Array.isArray(proof.media_file_ids) && proof.media_file_ids.length > 0 && `${proof.media_file_ids.length} photo(s) came with it.`,
      row.confirmed_at && (byClock ? `Counted as done because the customer reported nothing in the time they were given: ${at(row.confirmed_at)}` : `Confirmed: ${at(row.confirmed_at)}`),
    ]),
    missing: present([
      !row.scheduled_start_at && 'An agreed time.',
      !proof.reported_at && !proof.received?.at && 'A record that it was done or handed over.',
      (!row.confirmed_at || byClock) && "The customer's own confirmation.",
      proof.problem && proof.problem.kind !== 'dispute' && 'Somebody said that something was wrong with it. Look at it under "Handovers" before you answer.',
      ['cancelled', 'refunded'].includes(row.status) && 'This request was canceled or refunded. Check whether the customer should simply have their money.',
      deposit && 'Why the deposit was kept.',
    ]),
  };
}

/** One home's visit on a Crew Day: what its household chose and agreed to, and what the crew recorded. Never the home's address or how to get in. */
async function crewVisit(payment, bookingId) {
  const row = await read(supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id, household_user_id, contact_name, contact_email, line_items, price_cents, tax_cents, consent_text, consent_at, service_date, window_start, window_end, status, started_at, done_at, done_note, household_confirmed_at, photo_paths, paid_at, problem_status, problem_opened_at, created_at')
    .eq('id', bookingId).maybeSingle(), 'Crew Day visit');
  if (!row) return null;
  const day = await read(supabaseAdmin.from('CrewDay').select('business_user_id, title, service, timezone').eq('id', row.crew_day_id).maybeSingle(), 'Crew Day');
  const seller = await readSeller(day?.business_user_id);
  const photos = (row.photo_paths || []).length;
  const clock = (time) => String(time || '').slice(0, 5);
  return {
    product: present([
      `Work at the customer's home by ${sellerName(seller)}, booked on a Crew Day: "${words(day?.title || day?.service || 'Home service', 120)}".`,
      ...(row.line_items || []).slice(0, 20).map((line) => itemLine(line.label, 1, line.price_cents)),
      row.price_cents != null && `Price agreed: ${usd(row.price_cents)}${row.tax_cents > 0 ? `, plus sales tax ${usd(row.tax_cents)}` : ''}.`,
    ]),
    day: row.done_at ? dayOf(row.done_at, day?.timezone) : row.service_date,
    title: 'VISIT RECORD',
    record: present([
      `Booked by the ${row.household_user_id ? 'signed-in customer' : 'customer, as a guest who confirmed their email address'}: ${at(row.created_at)}`,
      row.consent_at && row.consent_text && `What the customer agreed to on ${at(row.consent_at)}: "${words(row.consent_text, 600)}"`,
      row.service_date && `Visit planned: ${row.service_date}${row.window_start ? `, ${clock(row.window_start)} to ${clock(row.window_end)} local time` : ''}`,
      row.started_at && `Work started: ${at(row.started_at)}`,
      row.done_at && `Work recorded as done: ${at(row.done_at)}`,
      told('crew_note', "The crew's note to the customer", row.done_note, (text) => `The crew's note to the customer: "${text}"`),
      photos > 0 && `${photos} photo(s) of the finished work were shown to the customer.`,
      row.household_confirmed_at && `The customer confirmed the work: ${at(row.household_confirmed_at)}`,
      row.paid_at && `Card charged: ${at(row.paid_at)}`,
    ]),
    missing: present([
      !row.consent_text && 'The words that the customer agreed to.',
      !row.done_at && 'A record that the work was done.',
      row.done_at && !photos && 'A photo of the finished work.',
      !row.household_confirmed_at && `The customer's own confirmation.${row.paid_at ? ' The card was charged when the time to object had passed.' : ''}`,
      row.problem_opened_at && `The customer reported a problem with this visit${row.problem_status === 'open' ? ', and it is still open' : ''}. Read it before you answer.`,
    ]),
    guest: row.household_user_id ? null : { name: row.contact_name, email: row.contact_email },
  };
}

/** A mail campaign: what the business paid for, and what was delivered and read for it. Only counts: never who got it. */
async function campaign(row) {
  const [budget, seller] = await Promise.all([
    require('../services/campaignMoney/metrics').budgetOf(row),
    readSeller(row.business_user_id),
  ]);
  const ledger = await require('../services/campaignMoney/shared').ledgerRows(row.id, ['unspent_refunded']);
  const unused = budget.funded_cents - budget.spent_cents - budget.refunded_cents;
  const buyer = row.created_by_user_id || row.business_user_id;
  const account = await read(supabaseAdmin.from('User').select('name, username, email, created_at, account_type').eq('id', buyer).maybeSingle(), 'campaign buyer');
  return {
    product: [
      `A mail campaign on Pantopus, bought by ${sellerName(seller)}: "${words(row.name, 120)}".`,
      `Paid in advance: ${usd(budget.funded_cents)}, for up to ${budget.total_reads} readers at ${usd(budget.price_per_read_cents)} for each one who opens it.`,
    ],
    day: row.funded_at ? dayOf(row.funded_at) : null,
    title: 'CAMPAIGN RECORD',
    record: present([
      row.funded_at && `Paid: ${at(row.funded_at)}`,
      row.starts_at && `Start chosen by the business: ${at(row.starts_at)}`,
      row.delivered_count > 0 && `Delivered to ${row.delivered_count} mailboxes`,
      budget.billed_reads > 0 && `Opened and paid for: ${budget.billed_reads} readers, ${usd(budget.spent_cents)}`,
      ...ledger.map((entry) => `Refunded to the business, not used: ${usd(entry.amount_cents)}, ${at(entry.created_at)}`),
    ]),
    missing: present([
      !(row.delivered_count > 0) && 'A record that the campaign was delivered.',
      !budget.billed_reads && 'Nobody opened it.',
      unused > 0 && `${money(unused)} of the money is not used. Check whether that part should simply go back.`,
    ]),
    person: account?.account_type === 'business' ? null : account,
    guest: { name: seller?.name || null },
  };
}

/** The record of the sale behind a payment, or null when this module knows none (disputeService.js then reads its own). */
async function saleOf(payment) {
  const meta = payment.metadata || {};
  if (payment.gig_id) return null;
  if (meta.type === 'catalog_order' && meta.order_id) return order(payment);
  if (meta.type === 'gift_card' && meta.gift_card_id) return giftCard(payment);
  if (meta.type === 'listing_offer_checkout') return item(payment);
  if (meta.type === 'dispatch' && meta.dispatch_id) return request(payment);
  if (meta.type === 'invoice_payment' && meta.crew_day_booking_id) return crewVisit(payment, meta.crew_day_booking_id);
  return null;
}

const INVOICE = { counter_qr: 'Counter payment', pay_link: 'Payment link', person_request: 'Payment between people', person_pay: 'Payment between people' };
/** What was sold, in two or three words, for staff. Pure. */
function kindOf(payment) {
  const meta = payment.metadata || {};
  if (payment.payment_type === 'tip') return 'Tip';
  if (payment.payment_type === 'cancellation_fee' || (payment.gig_id && meta.gig_fee)) return 'Task fee';
  if (payment.gig_id) return 'Task';
  if (meta.type === 'invoice_payment') return meta.crew_day_booking_id ? 'Crew Day visit' : meta.crew_day_link_id ? 'Crew Day payment link' : INVOICE[meta.way_in] || 'Invoice';
  if (payment.payment_type === 'booking_payment') return 'Booking';
  if (payment.payment_type === 'package_payment') return 'Session package';
  if (payment.payment_type === 'plan_payment') return { plan_check: 'Plan bill', plan_tip: 'Plan tip' }[meta.type] || 'Plan spot';
  if (meta.type === 'dispatch') return meta.role === 'deposit' ? 'Deposit' : meta.item_sale === 'true' ? 'Item from a request' : 'Request';
  return { catalog_order: 'Shop order', gift_card: 'Gift card', listing_offer_checkout: 'Marketplace item', support_train_gift_fund: 'Support Train gift' }[meta.type] || 'Payment';
}

module.exports = { saleOf, campaign, kindOf, chargedCents, sellerName, money, usd, at, dayOf, words, told, read };
