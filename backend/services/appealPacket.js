/**
 * The Home Money Check's appeal packet: a short PDF an owner files with themselves in charge. It puts the county's own
 * figures for their home in one place, beside similar homes (propertyRecords/similarHomes.js), with how their state says a
 * value is reviewed (data/appealPrograms.js), the steps, and a worksheet for the homes they look up.
 *
 * What it rests on is what the state's own boards go by (`evidence` in the appeal table):
 *   - county_values (Texas): the county's values of similar homes on the street, a ground of their own there;
 *   - sales (Washington): the three closest sales of similar homes nearby, on the lines of the county's own worksheet, with a
 *     statement to copy and the petition item by item (services/appealWorksheet.js). Only in a county whose forms were read
 *     (`filing` in the appeal table), from a release that keeps a worksheet's lines;
 *   - a state whose pages don't say gets no packet.
 *
 * Honesty rules:
 *   - facts from the county's record and the state's own page only: never "you should appeal", never a saving;
 *   - Pantopus does not file for anyone or act for them, and the packet says so on every page;
 *   - the PDF lists the similar homes by parcel number, living area, year built and county value, because a review
 *     board asks for specific homes and these are the county's public record (the founder's decision of November 10,
 *     2026). A home that sold is there with its street address, price and features too, because the county's worksheet asks for
 *     them (the founder's decision of December 26, 2026). Never an owner's name, and never on a screen: the page and the card keep
 *     to the count, the typical figure and the range, and for sales to how many there are and how far the county's value is
 *     from their typical price;
 *   - the owner's own home is named in full (address, parcel number): it is their document about their home.
 *
 * Who gets it: the Home's confirmed owner, in a county on the switch file's `appeal_packet` list (router.js), in a state whose own
 * pages say what its boards go by. Where they go by the county's values, a home the county values above similar homes. Where they go by
 * sales, a home whose sales are evidence enough (similarHomes.js `strongEvidence`), whatever its street says, since those boards don't
 * count that (the founder's decision of December 26, 2026). The rest would be paying for too little, or for evidence against themselves. Off everywhere until the founder switches a county on. Every word a person reads is in this file, Tax appeal's
 * (services/taxAppeal.js) and the appeal table, for one read by a lawyer.
 *
 * When: only while its value can still be questioned. Once the state's printed date for that value has passed, it is sold only
 * to an owner whose own notice gives a later date, which they type in; otherwise they would be paying for last year's evidence.
 *
 * It costs PRICE_CENTS, once for a Home and a county value year, paid on the web through Stripe Checkout (the founder's
 * decision of November 10, 2026). A purchase is a row in "AppealPacketPurchase", written only after Stripe itself says
 * the session was paid (`confirm`), so the owner can download the packet again. The row keeps the packet's own figures
 * (`keep`), so what was bought stays the same, and stays there, when the county's next file comes or the county is switched
 * off. Since the worksheet those figures hold the sold homes' street addresses, which the note in the migration that made the column
 * (20261229030000) still says they never do: the table is the server's alone, and only the PDF shows them. A refund or dispute takes it away. Paying twice for one packet gives the second payment back by itself.
 * It is sold only where this server's Stripe key is a live one, or a test one on a server that says it is a sandbox
 * (APPEAL_PACKET_SANDBOX=true): a production server still on Stripe's test mode sells nothing.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { checkHomePermission } = require('../utils/homePermissions');
const homeRecords = require('./propertyRecords/homeRecord');
const reader = require('./propertyRecords/reader');
const { addressSuppressed, parcelSuppressed } = require('./propertyRecords/suppressions');
const similarHomes = require('./propertyRecords/similarHomes');
const worksheet = require('./appealWorksheet');
const { paper, MUTED, FAINT } = require('./appealPdf');
const router = require('./propertyRecords/router');
const { stateCode } = require('./propertyRecords/addressKey');
const { appealFor, filingDate, todayIn50States, CHECKED_AT } = require('../data/appealPrograms');
const logger = require('../utils/logger');

const HOME_COLUMNS = 'id, address, address2, city, state, zipcode, niche_data';
// How long the packet's own page and PDF wait for the index. The money page's card waits no longer than any card.
const OWN_WAIT_MS = 5000;
const STATE_NAMES = { FL: 'Florida', TX: 'Texas', WA: 'Washington' };
const PRICE_CENTS = 2900;
const CURRENCY = 'usd';
const PRICE_LABEL = `$${PRICE_CENTS / 100}`;
// The apps that may open the payment page, by their stores' rules for the United States (read December 26, 2026). Apple's
// guideline 3.1.1(a) allows a link there without an entitlement. Google asks for enrollment in its external content links
// program, its own screen before the link and a report of each sale, so Android has no way to buy until that is built.
const SELLS_ON = new Set(['web', 'ios']);
// The founder's rule of December 26, 2026, said before anybody pays: on the page and beside Stripe's own Pay button. A second payment for
// a packet they already hold isn't a sale, and still goes back by itself (`confirm`).
const NO_REFUNDS = 'Sales are final: no refunds after you pay.';
// How long an unpaid payment page stays open: Stripe's shortest, so an old tab can't pay a second time days later.
const CHECKOUT_MINUTES = 31;

const stripe = () => require('../stripe/getStripeClient').getStripeClient();
const sandbox = () => process.env.APPEAL_PACKET_SANDBOX === 'true';
/** Whether this server can take the payment: a live key, or a test key on a server that says it is a sandbox. */
const canSell = () => new RegExp(sandbox() ? '^(sk|rk)_test_' : '^(sk|rk)_live_').test(process.env.STRIPE_SECRET_KEY || '');
const failure = (message, status = 503, code = 'APPEAL_PACKET_UNAVAILABLE') => Object.assign(new Error(message), { status, code });

const positive = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const money = (n) => (positive(n) ? `$${Math.round(n).toLocaleString('en-US')}` : null);
const count = (n) => (positive(n) ? Math.round(n).toLocaleString('en-US') : null);
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const longDay = (iso) => homeRecords.dateLabel(String(iso || '').slice(0, 10));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether the packet rests on what similar homes sold for, rather than on the county's values of them. */
const restsOnSales = ({ appeal }) => appeal.evidence.goes_by === 'sales';

/**
 * Until when the county's value in a packet can be questioned: the state's printed date for that value, or the later one on the
 * owner's own notice (`noticeDate`), which counts only while it is ahead, within a year of the printed one.
 * @returns {{ by: string|null, own: boolean, passed: boolean }}
 */
function filingOf({ appeal, found }, noticeDate, now = new Date()) {
  const by = filingDate(appeal, Number.parseInt(String(found.value_date || '').slice(0, 4), 10));
  if (!by) return { by: null, own: false, passed: false };
  const today = todayIn50States(now);
  const nextYear = `${Number(by.slice(0, 4)) + 1}${by.slice(4)}`;
  if (DAY.test(noticeDate || '') && !Number.isNaN(Date.parse(noticeDate)) && noticeDate >= today && noticeDate > by && noticeDate < nextYear) return { by: noticeDate, own: true, passed: false };
  return { by, own: false, passed: by < today };
}

/** A comparison with when its value can be questioned, for a home that has no packet (services/taxAppeal.js). */
function withFiling(packet, state, fips, noticeDate) {
  const appeal = packet.appeal || appealFor(state, fips);
  return { ...packet, appeal, filing: filingOf({ appeal, found: packet.found }, noticeDate) };
}

/** Where a county taxes a home on less than its market value (Texas's homestead cap), a lower market value above that changes nothing. */
const taxedLower = ({ copy, found, state }) => state === 'TX' && found.basis === 'market_value'
  && positive(copy.facts?.assessed_value) && copy.facts.assessed_value < found.yours && copy.facts.assessed_value <= found.at_typical;

/**
 * What a packet would hold for this Home, or why there is none. A packet that could be made but isn't offered, because its
 * figures wouldn't help an owner, comes back whole with `ok: false`.
 * @param {object} home  The Home's row (HOME_COLUMNS)
 * @param {object} [options]
 * @param {boolean} [options.list]    also the similar homes and sales themselves, to print the PDF
 * @param {number} [options.waitMs]   how long to wait for the index
 * @param {object} [options.copy]     the Home's county record, when the caller has just read it
 * @param {string} [options.noticeDate]  the date to file by on the owner's own notice, YYYY-MM-DD
 * @returns {Promise<{ ok: true, home, copy, found, appeal, state, filing } | { ok: false, reason: string, found?: object }>}
 */
async function facts(home, { list = false, waitMs, copy: read, noticeDate } = {}) {
  const copy = read || (home ? await homeRecords.liveCopy(home) : null);
  if (!copy || !router.appealPacketFor(copy.jurisdiction)) return { ok: false, reason: 'off' };
  const state = stateCode(home.state);
  const appeal = appealFor(state, copy.jurisdiction);
  if (!appeal?.evidence) return { ok: false, reason: 'no_state' };
  const packet = { ok: true, home, copy, appeal, state };
  packet.found = await similarHomes.forHome(home, copy, { list, sales: restsOnSales(packet), waitMs });
  if (!packet.found) return { ok: false, reason: 'no_comparison' };
  packet.filing = filingOf(packet, noticeDate);
  if (restsOnSales(packet) && !packet.found.sales) return { ...packet, ok: false, reason: 'no_sales' };
  // No worksheet to follow, or an older release whose sales don't have its lines.
  if (restsOnSales(packet) && !(appeal.filing && packet.found.sales.close)) return { ...packet, ok: false, reason: 'no_worksheet' };
  if (!restsOnSales(packet) && packet.found.stance !== 'above') return { ...packet, ok: false, reason: 'not_above' };
  if (restsOnSales(packet) && !packet.found.sales.points_lower) return { ...packet, ok: false, reason: 'sales_not_lower' };
  if (taxedLower(packet)) return { ...packet, ok: false, reason: 'taxed_lower' };
  return packet;
}

/** Whether there is enough to print: a state that goes by sales has none without them. */
const printable = (packet) => Boolean(packet.found && (!restsOnSales(packet) || packet.found.sales));

/** Someone who bought the packet for this county value year keeps it when a later file's figures would no longer offer it. */
async function keptIfBought(packet, userId) {
  return !packet.ok && packet.found && printable(packet) && await purchased(packet, userId) ? { ...packet, ok: true } : packet;
}

/**
 * The packet for one person asking about one Home: only its confirmed owner gets past `not_owner`.
 * @returns {Promise<{ ok: true, ... } | { ok: false, reason: string }>}  `reason`: not_owner, or one of facts' own
 */
async function forOwner(homeId, userId, options) {
  if (!await ownsIt(homeId, userId)) return { ok: false, reason: 'not_owner' };
  return keptIfBought(await facts(await homeRow(homeId), { waitMs: OWN_WAIT_MS, ...options }), userId);
}

async function ownsIt(homeId, userId) {
  const access = await checkHomePermission(homeId, userId, 'home.view');
  return Boolean(access.hasAccess && access.isOwner);
}

async function homeRow(homeId) {
  const { data: home, error } = await supabaseAdmin.from('Home').select(HOME_COLUMNS).eq('id', homeId).maybeSingle();
  if (error) throw new Error(`Home read failed: ${error.message}`);
  return home;
}

// ─── Buying it ─────────────────────────────────────────────────────────────

/** The county value year a packet is for: a new year's value is a new packet. */
const valueYearOf = (packet) => (Number.isInteger(packet.found.value_year) ? packet.found.value_year : 0);

/** Whether this person has bought this Home's packet for its current value year, and still holds it. */
async function purchased(packet, userId) {
  const { data, error } = await supabaseAdmin.from('AppealPacketPurchase').select('id')
    .eq('home_id', packet.home.id).eq('user_id', userId).eq('value_year', valueYearOf(packet)).eq('revoked', false).limit(1);
  if (error) throw failure('The purchase could not be checked. Please retry.');
  return Boolean(data && data.length);
}

/** The packets this person holds for a Home, the newest value year first: one a year. */
async function purchasesOf(homeId, userId) {
  const { data, error } = await supabaseAdmin.from('AppealPacketPurchase').select('id, home_id, value_year, packet, created_at')
    .eq('home_id', homeId).eq('user_id', userId).eq('revoked', false).order('value_year', { ascending: false }).order('created_at', { ascending: true }).limit(50);
  if (error) throw failure('The purchase could not be checked. Please retry.');
  return [...new Map((data || []).reverse().map((row) => [row.value_year, row])).values()].reverse();
}

/** Where Stripe sends the buyer back: the page itself on the web, and from an app a page that opens the app again, with no sign-in. */
function returnPages(homeId, surface) {
  const origin = String(process.env.FRONTEND_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
  if (surface !== 'web') return { success: `${origin}/tax-appeal/back?home=${homeId}`, cancel: `${origin}/tax-appeal/back?home=${homeId}&cancelled=1` };
  const page = `${origin}/app/tax-appeal?home=${homeId}`;
  return { success: `${page}&packet_session={CHECKOUT_SESSION_ID}`, cancel: `${page}&packet_cancelled=1` };
}

/**
 * A Stripe Checkout page for the packet. `requestId` makes a double tap one session. `reference` is that session, for an app to
 * confirm with when the buyer comes back to it.
 * @param {object} [options]
 * @param {string} [options.surface]  web, ios or android
 * @param {string} [options.email]    the buyer's own, so Stripe can send them its receipt
 * @returns {Promise<{ url: string, reference: string }>}
 */
async function checkout(packet, userId, requestId, { surface = 'web', email = null } = {}) {
  if (!canSell()) throw failure('The packet is not on sale yet.', 503, 'APPEAL_PACKET_NOT_ON_SALE');
  if (!SELLS_ON.has(surface)) throw failure('The packet can\'t be bought in this app.', 403, 'APPEAL_PACKET_NOT_IN_APP');
  if (await purchased(packet, userId)) throw failure('You already have this packet.', 409, 'APPEAL_PACKET_OWNED');
  if (packet.filing.passed) throw failure(`The date to question this value was ${longDay(packet.filing.by)}.`, 409, 'APPEAL_PACKET_DATE_PASSED');
  const pages = returnPages(packet.home.id, surface);
  const metadata = {
    appeal_packet_user: userId, appeal_packet_home: packet.home.id, appeal_packet_year: String(valueYearOf(packet)),
    ...(packet.filing.by ? { appeal_packet_by: packet.filing.by } : {}),
  };
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    client_reference_id: userId,
    metadata,
    payment_intent_data: { metadata, ...(email ? { receipt_email: email } : {}) },
    ...(email ? { customer_email: email } : {}),
    expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: CURRENCY,
        unit_amount: PRICE_CENTS,
        product_data: { name: PRODUCT, description: restsOnSales(packet) ? SALES_CHECKOUT_DESCRIPTION : CHECKOUT_DESCRIPTION },
      },
    }],
    custom_text: { submit: { message: NO_REFUNDS } },
    success_url: pages.success,
    cancel_url: pages.cancel,
  }, { idempotencyKey: `appeal-packet:${userId}:${requestId}` });
  if (session.livemode === sandbox()) throw failure('The packet is not on sale yet.', 503, 'APPEAL_PACKET_NOT_ON_SALE');
  return { url: session.url, reference: session.id };
}

/**
 * Record a purchase once Stripe itself says the session was paid, for the person and Home it was made for. Safe to
 * call again: the same session is one row. A refunded or disputed payment marks the row revoked.
 * @param {string} reference  The Checkout Session id
 * @param {string|null} userId  Who is asking; null for Stripe's own events, which name the buyer themselves
 * @returns {Promise<{ home_id: string, user_id: string, revoked: boolean, duplicate: boolean }>}  `duplicate`: they had this
 *   packet already, so this payment was given back
 */
async function confirm(reference, userId = null) {
  if (typeof reference !== 'string' || !/^cs_[A-Za-z0-9_]{10,200}$/.test(reference)) throw failure('That is not a purchase.', 400, 'APPEAL_PACKET_BAD_REFERENCE');
  const session = await stripe().checkout.sessions.retrieve(reference, { expand: ['payment_intent.latest_charge'] }).catch((err) => {
    // Stripe doesn't know the session: not a purchase, rather than a fault to retry.
    if (err && err.code === 'resource_missing') throw failure('That is not a purchase.', 400, 'APPEAL_PACKET_BAD_REFERENCE');
    throw err;
  });
  const meta = session.metadata || {};
  const buyer = meta.appeal_packet_user;
  if (!buyer || !meta.appeal_packet_home || (userId && buyer !== userId) || session.mode !== 'payment' || session.currency !== CURRENCY
    || session.amount_total !== PRICE_CENTS || session.livemode === sandbox()) {
    throw failure('This purchase does not belong to this account.', 403, 'APPEAL_PACKET_NOT_YOURS');
  }
  if (session.payment_status !== 'paid') throw failure('Payment is still pending.', 409, 'APPEAL_PACKET_PENDING');
  const charge = session.payment_intent && session.payment_intent.latest_charge;
  if (!charge || typeof charge === 'string') throw failure('The purchase could not be checked. Please retry.');
  let revoked = Boolean(charge.disputed) || charge.amount_refunded > 0;
  const row = {
    user_id: buyer, home_id: meta.appeal_packet_home, value_year: Number.parseInt(meta.appeal_packet_year, 10) || 0,
    provider: 'stripe', reference, amount_cents: PRICE_CENTS, currency: CURRENCY,
  };
  const { error: insertError } = await supabaseAdmin.from('AppealPacketPurchase').upsert(row, { onConflict: 'provider,reference', ignoreDuplicates: true });
  if (insertError) throw failure('The purchase could not be saved. Please retry.');
  const saved = await purchaseRow(reference);
  const duplicate = !charge.disputed && await heldBefore(saved);
  if (duplicate && !revoked) {
    // Two payment pages open at once, both paid: the first is the packet, and this one goes back to the card.
    await stripe().refunds.create({ payment_intent: session.payment_intent.id, reason: 'duplicate' }, { idempotencyKey: `appeal-packet-duplicate:${reference}` });
    revoked = true;
  }
  // Only ever towards revoked: a refund is not undone by asking again.
  const change = revoked ? { revoked: true, checked_at: new Date().toISOString() } : { checked_at: new Date().toISOString() };
  const { error: updateError } = await supabaseAdmin.from('AppealPacketPurchase').update(change).eq('provider', 'stripe').eq('reference', reference);
  if (updateError) throw failure('The purchase could not be saved. Please retry.');
  if (!revoked && !saved.revoked && !saved.packet) {
    // The payment stands whatever happens here: one not kept now is kept at the download.
    await keep(saved, { noticeDate: meta.appeal_packet_by }).catch((err) => logger.warn('appealPacket: the packet was not kept yet', { error: err.message }));
  }
  return { home_id: row.home_id, user_id: buyer, revoked: revoked || saved.revoked, duplicate };
}

async function purchaseRow(reference) {
  const { data, error } = await supabaseAdmin.from('AppealPacketPurchase').select('id, home_id, user_id, value_year, packet, revoked, created_at')
    .eq('provider', 'stripe').eq('reference', reference).maybeSingle();
  if (error || !data) throw failure('The purchase could not be checked. Please retry.');
  return data;
}

/** Whether the same person already held this packet when a payment for it was saved. The earliest one stays, so two at once never both go back. */
async function heldBefore(row) {
  const { data, error } = await supabaseAdmin.from('AppealPacketPurchase').select('id, created_at')
    .eq('home_id', row.home_id).eq('user_id', row.user_id).eq('value_year', row.value_year).eq('revoked', false).neq('id', row.id);
  if (error) throw failure('The purchase could not be checked. Please retry.');
  return (data || []).some((other) => other.created_at < row.created_at || (other.created_at === row.created_at && other.id < row.id));
}

// What a kept packet needs to be printed again: the figures it was sold with, never more of the record than the PDF prints.
const KEPT_COPY = ['match', 'reason', 'jurisdiction', 'publisher', 'dataset', 'as_of', 'method', 'title', 'notice', 'past_date'];
const KEPT_FACTS = ['parcel_number', 'address_on_record', 'county', 'value_year', 'market_value', 'market_land_value', 'market_building_value',
  'taxable_value', 'assessed_value', 'living_sqft', 'usable_sqft', 'lot_acres', 'lot_sqft', 'year_built'];
const only = (object, names) => Object.fromEntries(names.filter((name) => object?.[name] !== undefined).map((name) => [name, object[name]]));

/** Keeps a purchase's figures on its row, while the county's file still is the one it was sold from. The packet, or null when it no longer is. */
async function keep(row, { noticeDate } = {}) {
  const packet = await facts(await homeRow(row.home_id), { list: true, waitMs: OWN_WAIT_MS });
  if (!printable(packet) || valueYearOf(packet) !== row.value_year) return null;
  const { home, copy, found, state } = packet;
  const kept = {
    v: 1, state, found, home: only(home, ['address', 'address2', 'city', 'state', 'zipcode']),
    copy: { ...only(copy, KEPT_COPY), facts: only(copy.facts, KEPT_FACTS) },
    file_by: DAY.test(noticeDate || '') ? noticeDate : packet.filing.by,
  };
  const { error } = await supabaseAdmin.from('AppealPacketPurchase').update({ packet: kept }).eq('id', row.id).is('packet', null);
  if (error) throw failure('The packet could not be saved. Please retry.');
  return fromKept(kept);
}

/** A kept packet, in the shape `pdf` prints. */
function fromKept(kept) {
  const appeal = appealFor(kept.state, kept.copy.jurisdiction);
  return { ok: true, home: kept.home, copy: kept.copy, found: kept.found, state: kept.state, appeal, filing: { by: kept.file_by || null, own: false, passed: false } };
}

/** A home whose record was taken down since, by its parcel number or its address, is left out of a packet printed again. */
async function withoutTakenDown(packet) {
  const fips = packet.copy.jurisdiction;
  const suppressions = await reader.suppressions(fips).catch(() => { throw failure('The packet could not be made. Please retry.'); });
  const shown = (homes) => (homes || []).filter((home) => !parcelSuppressed(suppressions, fips, home.parcel_number) && !addressSuppressed(suppressions, fips, home.at));
  const { found } = packet;
  return { ...packet, found: { ...found, list: shown(found.list), ...(found.sales ? { sales: { ...found.sales, list: shown(found.sales.list) } } : {}) } };
}

/**
 * A bought packet's PDF, for the Home's owner who bought it: as it was sold, whatever the county's file says now.
 * @param {number|null} valueYear  Which one; the newest without it
 * @returns {Promise<{ file: Buffer, name: string } | null>}  null: they don't hold one
 */
async function pdfFor(homeId, userId, valueYear = null) {
  if (!await ownsIt(homeId, userId)) return null;
  const rows = await purchasesOf(homeId, userId);
  const row = valueYear === null ? rows[0] : rows.find((one) => one.value_year === valueYear);
  if (!row) return null;
  const packet = row.packet ? await withoutTakenDown(fromKept(row.packet)) : await keep(row);
  if (!packet) throw failure('The packet could not be made. Please retry.');
  return { file: await pdf(packet), name: fileName(row.value_year) };
}

/**
 * Stripe says a charge was refunded or disputed (stripe/stripeWebhooks.js): when it paid for a packet, check that
 * purchase again. True when the charge was a packet's, so the other handlers leave it alone.
 */
async function stripeChargeChanged(object, connectedAccount) {
  if (connectedAccount) return false; // Packets are platform charges, never Connect charges.
  let paymentIntent = object.payment_intent;
  if (!paymentIntent && object.charge) {
    const charge = await stripe().charges.retrieve(typeof object.charge === 'string' ? object.charge : object.charge.id);
    paymentIntent = charge.payment_intent;
  }
  if (!paymentIntent) return false;
  const intent = await stripe().paymentIntents.retrieve(typeof paymentIntent === 'string' ? paymentIntent : paymentIntent.id);
  if (!intent.metadata || !intent.metadata.appeal_packet_home) return false;
  const sessions = await stripe().checkout.sessions.list({ payment_intent: intent.id, limit: 1 });
  if (!sessions.data[0]) throw failure('The purchase could not be checked.');
  await confirm(sessions.data[0].id);
  return true;
}

/**
 * Stripe's refund.failed: the buyer's bank sent back the refund of a packet. The packet went when it was refunded and stays gone
 * (`confirm`), so the buyer has neither: the admins hear of it. True when the refund was a packet's.
 */
async function stripeRefundFailed(refund, connectedAccount) {
  const paymentIntent = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id;
  if (connectedAccount || !paymentIntent) return false;
  const { metadata } = await stripe().paymentIntents.retrieve(paymentIntent);
  if (!metadata?.appeal_packet_home) return false;
  const told = await require('./adminAlerts').notifyOwnRefundSentBack({
    refundId: refund.id, cents: refund.amount, forWhat: 'a property value review packet',
    stands: 'The packet was taken back when it was refunded, and it stays gone. So the buyer has neither the money nor the packet, and its page offers to sell it to them again.',
    ids: [['Buyer in Pantopus', metadata.appeal_packet_user], ['Home', metadata.appeal_packet_home]],
  });
  if (!told) require('../utils/logger').error('The admins were not told of a returned refund of a packet', { refundId: refund.id });
  return true;
}

// ─── The words ─────────────────────────────────────────────────────────────

// On screens and at the payment page. The PDF keeps the plainer name, since a board may read it.
const PRODUCT = 'Tax appeal packet';
const TITLE = 'Property value review packet';
const fileName = (valueYear) => `pantopus-tax-appeal-packet${valueYear ? `-${valueYear}` : ''}.pdf`;
const CHECKOUT_DESCRIPTION = 'A PDF for one home and one county value year, to file yourself: the home in the county\'s records, similar homes on its street, and how the state reviews a value. Information, not tax or legal advice. Pantopus does not file for you.';
const SALES_CHECKOUT_DESCRIPTION = 'A PDF for one home and one county value year, to file yourself: three recent sales beside the home on the lines of the county\'s own worksheet, a statement to copy, and what the petition asks. Information, not tax or legal advice. Pantopus does not file for you.';
const NOT_ADVICE = 'Information, not tax or legal advice. You file any petition yourself; Pantopus does not file for you or represent you.';

const FOOTER = 'Pantopus · Information, not tax or legal advice. You file it yourself; Pantopus does not represent you.';

const YOUR_DECISION = 'Whether to ask for a review is your decision. You file any petition yourself. Pantopus does not file for you or represent you, and this is information, not tax or legal advice.';
const whatThisIs = (packet, stateName) => (restsOnSales(packet)
  ? `This packet puts recent sales of homes like yours in one place, with the county's own figures for your home and how ${stateName} says a value is reviewed. ${YOUR_DECISION}`
  : `This packet puts the county's own figures for your home in one place, beside similar homes on your street, with how ${stateName} says a value is reviewed. ${YOUR_DECISION}`);

// Texas, where the county's values of similar homes are the evidence.
const STEPS = [
  'Find the notice of value the county sent you. The deadline printed on your own notice is the one that counts.',
  'Get the form from the official page named in part 3, or from your appraisal district.',
  'Check part 1 against your notice. If the county has your home\'s size, age or features wrong, say so on the form: a wrong record is its own reason for a review.',
  'Look up the homes in part 5 on your appraisal district\'s public site by parcel number (it calls it the account number), and check each figure before you rely on it. Boards usually ask for specific homes. Add others like yours in the blank rows.',
  'File the form with the board named in part 3 before the deadline, with a copy of this packet if it helps. Keep a copy of everything you file.',
];

// For sales, up to HOMES_INTRO: the words of a packet from before the worksheet (services/appealWorksheet.js), kept so one bought then
// prints as it was. From Washington's appeal page and petition form (data/appealPrograms.js), which ask for each sale's
// address and lot size too, and for evidence 21 business days before the hearing.
const SALES_STEPS = (found) => [
  STEPS[0],
  'Get the form from the first official page named in part 3, or from your county\'s Board of Equalization. If you bought your home in the last five years, it asks for the price and the date.',
  STEPS[2],
  'Look up each sale in part 2 on your county assessor\'s public site by parcel number. Check the price and the date, and write down the address and the lot size: the form asks for them. Leave out any home that isn\'t really like yours, and add others in the blank rows.',
  `Say what makes each home better or worse than yours, such as its size, its condition or a view, and what that is worth. The board decides what your home would have sold for on ${longDay(found.sales.value_date)}.`,
  'File the form with the board named in part 3 before the deadline, with parts 1 and 2 if they help, and send the assessor a copy. You can add evidence until 21 business days before the hearing. Keep a copy of everything you file.',
];

// How the sales were picked (similarHomes.js `sold`, and scripts/property-index/lib/release.cjs comparableSale), since a board may ask.
const SALES_INTRO = ({ found }) => [
  `The county's ${found.value_year} value is for ${longDay(found.sales.value_date)}, and boards give the most weight to sales close to that day. Each home below sold within a year of it, the closest first. Each is in the neighborhood the county values your home in (${found.sales.neighborhood}), within 25% of its living area${found.lots ? ', 50% of its lot size' : ''} and 15 years of its age.`,
  'The county marks sales it doesn\'t take as market value, such as one between family. None of these is marked, and each was of that home alone. Prices under half or over four times the county\'s value of the home sold are left out. The blank rows are for sales you add yourself.',
];
const SALES_COLUMNS = ['Parcel number', 'Sale date', 'Sale price', 'Living area (sq ft)', 'Year built', 'Price per sq ft'];
const SALES_NOTE = 'The prices are as recorded. They are not adjusted for the day of the sale, or for what makes a home better or worse than yours. Bigger homes usually sell for less per square foot.';
const BOARD_CAN = 'A board can lower a value, keep it or raise it.';
const BACKGROUND = 'This page is for you, not for the board: leave it out of what you file.';

// Texas: the value taxed can be held below the market value, and then a lower market value may change nothing this year.
const CAP_NOTE = 'If your home has a homestead exemption, your notice may show a lower appraised value beside the market value. Tax goes by the lower one. If it is already under the last figure above, a lower market value might not change this year\'s bill.';

const HOMES_INTRO = (found, listed) => `The ${found.homes} similar homes on your street that part 2 was worked out from, as the county's record has them${listed < found.homes ? ` (${listed} of them have a parcel number on record)` : ''}. The blank rows are for homes you add yourself.`;
const HOMES_COLUMNS = ['Parcel number', 'Living area (sq ft)', 'Year built', 'County value', 'Value per sq ft'];
const BLANK_ROWS = 3;

/** The steps that go with a packet, in its own words: a kept one from before the worksheet keeps the steps it was sold with. */
function stepsOf({ sales, appeal }) {
  if (!sales) return STEPS;
  return sales.close && appeal?.filing ? worksheet.steps({ sales, filing: appeal.filing }) : SALES_STEPS({ sales });
}

/** By when to file, and whose date that is. Null where the state's page prints none. */
function fileByWords({ appeal, filing }) {
  if (!filing?.by) return null;
  return filing.by === filingDate(appeal, Number(filing.by.slice(0, 4)))
    ? `${longDay(filing.by)}, the date the state gives, unless your own notice from the county gives a later one.`
    : `${longDay(filing.by)}, the date you gave from your own notice.`;
}

/** The address as the owner writes it: their own home, in full. */
function addressOf(home) {
  const street = [text(home.address), text(home.address2)].filter(Boolean).join(' ');
  const place = [text(home.city), [text(home.state), text(home.zipcode)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [street, place].filter(Boolean).join(', ');
}

/** Part 1's rows: the county's record of this home. A fact the record lacks is left out, not guessed. */
function recordRows({ copy, found }) {
  const f = copy.facts || {};
  const year = f.value_year ? `${f.value_year} ` : '';
  const acres = positive(f.lot_acres) ? `${f.lot_acres} acres` : null;
  const lot = positive(f.lot_sqft) ? `${count(f.lot_sqft)} sq ft${acres ? ` (${acres})` : ''}` : acres;
  return [
    ['Parcel number', text(f.parcel_number)],
    ['Address on the county record', text(f.address_on_record)],
    ['County', text(f.county)],
    [`${year}market value`, money(f.market_value)],
    ['Land', money(f.market_land_value)],
    ['Buildings', money(f.market_building_value)],
    ['Taxable value', money(f.taxable_value)],
    ['Assessed value', money(f.assessed_value)],
    ['Living area', positive(f.living_sqft) ? `${count(f.living_sqft)} sq ft` : null],
    ['Lot', lot],
    ['Year built', Number.isInteger(f.year_built) ? String(f.year_built) : null],
    ['Value per square foot of living area', money(found.yours_per_sqft)],
  ].filter(([, value]) => value);
}

/** "12% above", "3% below": how far a figure is from the typical one it is set beside. */
const apart = (pct) => (pct ? `${Math.abs(pct)}% ${pct > 0 ? 'above' : 'below'}` : 'The same');

/** The county's values of similar homes: the card's own rows, and the difference. */
function comparisonRows(found) {
  return [
    ...similarHomes.rows(found).map((row) => [row.label, row.value]),
    ['Difference from the typical similar home', apart(found.pct)],
  ];
}

/** What the typical figure comes to for this home, beside the county's value: the number a form asks an owner for. */
function atTypicalRows({ yours, at_typical: figure }, words) {
  return positive(yours) && positive(figure) ? [['The county\'s value of your home', money(yours)], [words, money(figure)]] : [];
}
const AT_TYPICAL = 'Your home at the typical value per square foot';
const AT_TYPICAL_PRICE = 'Your home at their typical price per square foot';
const AT_TYPICAL_NOTE = 'The form asks what you think your home is worth. The last figure is arithmetic, one number to weigh, not an appraisal: it doesn\'t count what makes your home better or worse than these.';

/** What similar homes sold for, for the PDF. */
function salesRows({ sales, yours_per_sqft: yours }) {
  return [
    ['The county\'s value of your home, per square foot', money(yours)],
    ['Typical price of these sales, per square foot', money(sales.typical_per_sqft)],
    ['Their range', `${money(sales.low_per_sqft)} – ${money(sales.high_per_sqft)}`],
    ['The county\'s value, beside their typical price', apart(sales.pct)],
  ];
}

/** The same for a screen, which gets no sale's price: how many there are, and how far the county's value is from them. */
function salesOnScreen({ sales, yours_per_sqft: yours }) {
  return [
    ['The county\'s value of this home, per square foot', money(yours)],
    [`Similar homes nearby that sold within a year of ${longDay(sales.value_date)}`, String(sales.homes)],
    ['The county\'s value, beside their typical price per square foot', apart(sales.pct)],
  ];
}

/** What the packet holds, in words for a screen: the same parts the PDF prints. */
function summary(packet) {
  const stateName = STATE_NAMES[packet.state] || packet.state;
  const sales = restsOnSales(packet);
  return {
    available: true,
    title: PRODUCT,
    lead: sales ? worksheet.lead(packet.appeal, YOUR_DECISION) : whatThisIs(packet, stateName),
    contents: sales ? worksheet.inside({ sales: packet.found.sales, appeal: packet.appeal, stateName }) : [
      'Your home in the county\'s records',
      'How its value compares with similar homes on your street',
      `How ${stateName} reviews a value, with the state's official page`,
      'The steps to file it yourself',
      'The similar homes, by parcel number, with room to add your own',
    ],
    rows: (sales ? salesOnScreen(packet.found) : comparisonRows(packet.found)).map(([label, value], index) => ({ id: `row_${index}`, label, value })),
    source: homeRecords.provenanceOf(packet.copy).label,
    note: NOT_ADVICE,
    file_name: fileName(valueYearOf(packet)),
    price: { amount_cents: PRICE_CENTS, currency: CURRENCY, label: PRICE_LABEL },
    covers: `One payment covers this home's packet for the county's ${valueYearOf(packet) || 'current'} value. You can download it again from this page.`,
    // Whether this server takes the payment yet (a live Stripe key) for a value that can still be questioned; the caller adds `purchased`.
    on_sale: canSell() && !packet.filing.passed,
  };
}

/**
 * The money page's card for it (`money_cards`), for the Home's confirmed owner: what it is and the one way in, on the web. The
 * apps that have Tax appeal (services/taxAppeal.js) show their own way in and leave this out; it is for the builds before.
 * Null where there is no packet, or none that can still be bought.
 * @param {string|null} url  Null for an app that may not link to a way to buy (SELLS_ON)
 */
async function card(home, url, userId) {
  const packet = await keptIfBought(await facts(home), userId);
  if (!packet.ok || ((packet.filing.passed || !url) && !await purchased(packet, userId))) return null;
  const stateName = STATE_NAMES[packet.state] || packet.state;
  return {
    id: 'appeal_packet',
    title: PRODUCT,
    chip: null,
    lead: restsOnSales(packet)
      ? `A document to file yourself: the three recent sales most like your home on the lines of ${packet.appeal.filing.worksheet}, a statement you can copy, and how ${stateName} reviews a value.`
      : `A document to file yourself: your home in the county's records, how its value compares with similar homes on your street, and how ${stateName} reviews a value.`,
    rows: [],
    notes: [...(url ? [`It costs ${PRICE_LABEL}, paid on the web.`] : []), 'Pantopus does not file for you or represent you. This is information, not tax or legal advice.'],
    source: null,
    action: url ? { label: 'Get the packet on the web', url } : null,
  };
}

// ─── The PDF ───────────────────────────────────────────────────────────────

/**
 * @param {object} packet  What `facts` or `forOwner` returned with ok: true
 * @param {object} [options]
 * @param {Date} [options.now]
 * @returns {Promise<Buffer>}
 */
function pdf(packet, { now = new Date() } = {}) {
  const { home, copy, found, appeal, state, filing } = packet;
  const stateName = STATE_NAMES[state] || state;
  const sales = restsOnSales(packet);
  const prepared = longDay(now.toISOString());
  const source = homeRecords.provenanceOf(copy).label;
  const fileBy = fileByWords(packet);
  if (sales && found.sales.close) {
    return worksheet.print({ sales: found.sales, found, appeal, stateName, address: addressOf(home), prepared, source, fileBy, title: TITLE, footer: FOOTER, decision: YOUR_DECISION });
  }
  // Texas; and, for sales, a packet bought before the worksheet was in it, printed again as it was sold.
  const pen = paper({ title: TITLE, subject: sales ? 'County value beside recent sales of similar homes' : 'County value beside similar homes', footer: FOOTER });
  const { newPage, heading, para, table, together, grid, numbered, official } = pen;
  const blankRows = (columns) => Array.from({ length: BLANK_ROWS }, () => columns.map(() => ''));
  pen.cover({ prepared, address: addressOf(home) });
  para(whatThisIs(packet, stateName), { color: MUTED, size: 10 });

  heading('1. Your home in the county\'s records');
  table(recordRows(packet));
  para(source, { color: FAINT, size: 9 });

  if (sales) {
    const { list } = found.sales;
    together(list.length + BLANK_ROWS, 280);
    heading('2. Recent sales of similar homes');
    for (const words of SALES_INTRO(packet)) para(words, { color: MUTED, size: 10 });
    grid(SALES_COLUMNS, [
      ...list.map((sale) => [sale.parcel_number || '', longDay(sale.sale_date), money(sale.price), count(sale.size_sqft), String(sale.year_built), money(sale.per_sqft)]),
      ...blankRows(SALES_COLUMNS),
    ]);
    table([...salesRows(found), ...atTypicalRows({ yours: found.yours, at_typical: found.sales.at_typical }, AT_TYPICAL_PRICE)]);
    para(SALES_NOTE, { color: MUTED, size: 10 });
    para(AT_TYPICAL_NOTE, { color: MUTED, size: 10 });
    // Parts 1 and 2 are what an owner may file; the rest is for them, on pages of its own.
    newPage();
  } else {
    heading('2. Beside similar homes on your street');
    table([...comparisonRows(found), ...atTypicalRows(found, AT_TYPICAL)]);
    para(similarHomes.note(found), { color: MUTED, size: 10 });
    para(AT_TYPICAL_NOTE, { color: MUTED, size: 10 });
    para(CAP_NOTE, { color: MUTED, size: 10 });
  }

  if (filing?.by) {
    heading('File by');
    para(fileBy);
  }

  heading(`3. How ${stateName} reviews a value`);
  para(appeal.note);
  if (sales) para(`${appeal.evidence.note} ${BOARD_CAN}`);
  official('Official page', appeal.source);
  if (sales) official('What boards go by', appeal.evidence.source);
  para(`Read from ${sales ? 'those pages' : 'that page'} on ${longDay(appeal.read || CHECKED_AT)}. Rules and dates change: the deadline on your own notice from the county is the one that counts.`, { color: FAINT, size: 9 });

  heading('4. Filing it yourself');
  numbered(sales ? SALES_STEPS(found) : STEPS);

  const listed = (found.list || []).filter((one) => one.parcel_number)
    .map((one) => [one.parcel_number, count(one.size_sqft), String(one.year_built), money(one.value), money(one.per_sqft)]);
  if (sales) {
    newPage();
    heading('5. Background: the county\'s values of similar homes on your street');
    para(BACKGROUND);
    table(comparisonRows(found));
    para(similarHomes.note(found), { color: MUTED, size: 10 });
    grid(HOMES_COLUMNS, listed);
  } else {
    together(listed.length + BLANK_ROWS, 110);
    heading('5. Similar homes on your street');
    para(HOMES_INTRO(found, listed.length), { color: MUTED, size: 10 });
    grid(HOMES_COLUMNS, [...listed, ...blankRows(HOMES_COLUMNS)]);
  }
  return pen.finish();
}

module.exports = { forOwner, facts, withFiling, summary, card, pdf, pdfFor, purchased, purchasesOf, checkout, confirm, SELLS_ON, NO_REFUNDS, stepsOf, AT_TYPICAL, restsOnSales, valueYearOf, fileName, stripeChargeChanged, stripeRefundFailed, canSell, recordRows, comparisonRows, TITLE, PRICE_CENTS };
