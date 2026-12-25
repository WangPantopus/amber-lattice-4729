/**
 * The Home Money Check's appeal packet: a short PDF an owner files with themselves in charge. It puts the county's own
 * figures for their home in one place, beside similar homes (propertyRecords/similarHomes.js), with how their state says a
 * value is reviewed (data/appealPrograms.js), the steps, and a worksheet for the homes they look up.
 *
 * What it rests on is what the state's own boards go by (`evidence` in the appeal table):
 *   - county_values (Texas): the county's values of similar homes on the street, a ground of their own there;
 *   - sales (Washington): what similar homes nearby sold for, closest to the day the county's value is for. The county's
 *     values of other homes come last, on a page of their own, as background the boards don't count;
 *   - a state whose pages don't say gets no packet.
 *
 * Honesty rules:
 *   - facts from the county's record and the state's own page only: never "you should appeal", never a saving;
 *   - Pantopus does not file for anyone or act for them, and the packet says so on every page;
 *   - the PDF lists the similar homes by parcel number, living area, year built and county value, because a review
 *     board asks for specific homes and these are the county's public record (the founder's decision of November 10,
 *     2026), and in Washington the ones that sold by parcel number, sale date and price as well. Never a street address
 *     or an owner's name, and never on a screen: the page and the card keep to the count, the typical figure and the
 *     range, and for sales to how many there are and how far the county's value is from their typical price;
 *   - the owner's own home is named in full (address, parcel number): it is their document about their home.
 *
 * Who gets it: the Home's confirmed owner, in a county on the switch file's `appeal_packet` list (router.js), for a
 * home the county values above similar homes, in a state whose own pages say what its boards go by. Where they go by sales,
 * only a home with at least three of them, that point to a lower value: the rest would be paying for evidence against
 * themselves. Off everywhere until the founder switches a county on. Every word a person reads is in this file and the
 * appeal table, for one read by a lawyer.
 *
 * It costs PRICE_CENTS, once for a Home and a county value year, paid on the web through Stripe Checkout (the founder's
 * decision of November 10, 2026). A purchase is a row in "AppealPacketPurchase", written only after Stripe itself says
 * the session was paid (`confirm`), so the owner can download the packet again. A refund or dispute takes it away.
 * It is sold only where this server's Stripe key is a live one, or a test one on a server that says it is a sandbox
 * (APPEAL_PACKET_SANDBOX=true): a production server still on Stripe's test mode sells nothing.
 */

const PDFDocument = require('pdfkit');
const supabaseAdmin = require('../config/supabaseAdmin');
const { checkHomePermission } = require('../utils/homePermissions');
const homeRecords = require('./propertyRecords/homeRecord');
const similarHomes = require('./propertyRecords/similarHomes');
const router = require('./propertyRecords/router');
const { stateCode } = require('./propertyRecords/addressKey');
const { appealForState, CHECKED_AT } = require('../data/appealPrograms');

const HOME_COLUMNS = 'id, address, address2, city, state, zipcode, niche_data';
// How long the packet's own page and PDF wait for the index. The money page's card waits no longer than any card.
const OWN_WAIT_MS = 5000;
const STATE_NAMES = { FL: 'Florida', TX: 'Texas', WA: 'Washington' };
const PRICE_CENTS = 2900;
const CURRENCY = 'usd';
const PRICE_LABEL = `$${PRICE_CENTS / 100}`;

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

/** Whether the packet rests on what similar homes sold for, rather than on the county's values of them. */
const restsOnSales = ({ appeal }) => appeal.evidence.goes_by === 'sales';

/**
 * What a packet would hold for this Home, or why there is none. A packet that could be made but isn't offered, because its
 * figures wouldn't help an owner, comes back whole with `ok: false`.
 * @param {object} home  The Home's row (HOME_COLUMNS)
 * @param {object} [options]
 * @param {boolean} [options.list]    also the similar homes and sales themselves, to print the PDF
 * @param {number} [options.waitMs]   how long to wait for the index
 * @returns {Promise<{ ok: true, home, copy, found, appeal, state } | { ok: false, reason: string, found?: object }>}
 */
async function facts(home, { list = false, waitMs } = {}) {
  const copy = home ? await homeRecords.liveCopy(home) : null;
  if (!copy || !router.appealPacketFor(copy.jurisdiction)) return { ok: false, reason: 'off' };
  const state = stateCode(home.state);
  const appeal = appealForState(state);
  if (!appeal?.evidence) return { ok: false, reason: 'no_state' };
  const packet = { ok: true, home, copy, appeal, state };
  packet.found = await similarHomes.forHome(home, copy, { list, sales: restsOnSales(packet), waitMs });
  if (!packet.found) return { ok: false, reason: 'no_comparison' };
  if (restsOnSales(packet) && !packet.found.sales) return { ok: false, reason: 'no_sales' };
  if (packet.found.stance !== 'above') return { ...packet, ok: false, reason: 'not_above' };
  if (restsOnSales(packet) && !packet.found.sales.points_lower) return { ...packet, ok: false, reason: 'sales_not_lower' };
  return packet;
}

/** Someone who bought the packet for this county value year keeps it when a later file's figures would no longer offer it. */
async function keptIfBought(packet, userId) {
  return !packet.ok && packet.found && await purchased(packet, userId) ? { ...packet, ok: true } : packet;
}

/**
 * The packet for one person asking about one Home: only its confirmed owner gets past `not_owner`.
 * @returns {Promise<{ ok: true, ... } | { ok: false, reason: string }>}  `reason`: not_owner, or one of facts' own
 */
async function forOwner(homeId, userId, options) {
  const access = await checkHomePermission(homeId, userId, 'home.view');
  if (!access.hasAccess || !access.isOwner) return { ok: false, reason: 'not_owner' };
  const { data: home, error } = await supabaseAdmin.from('Home').select(HOME_COLUMNS).eq('id', homeId).maybeSingle();
  if (error) throw new Error(`Home read failed: ${error.message}`);
  return keptIfBought(await facts(home, { waitMs: OWN_WAIT_MS, ...options }), userId);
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

/**
 * A Stripe Checkout page for the packet. `requestId` makes a double tap one session.
 * @returns {Promise<{ url: string }>}
 */
async function checkout(packet, userId, requestId) {
  if (!canSell()) throw failure('The packet is not on sale yet.', 503, 'APPEAL_PACKET_NOT_ON_SALE');
  if (await purchased(packet, userId)) throw failure('You already have this packet.', 409, 'APPEAL_PACKET_OWNED');
  const origin = String(process.env.FRONTEND_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
  const page = `${origin}/app/homes/${packet.home.id}/appeal-packet`;
  const metadata = { appeal_packet_user: userId, appeal_packet_home: packet.home.id, appeal_packet_year: String(valueYearOf(packet)) };
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    client_reference_id: userId,
    metadata,
    payment_intent_data: { metadata },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: CURRENCY,
        unit_amount: PRICE_CENTS,
        product_data: { name: TITLE, description: restsOnSales(packet) ? SALES_CHECKOUT_DESCRIPTION : CHECKOUT_DESCRIPTION },
      },
    }],
    success_url: `${page}?packet_session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${page}?packet_cancelled=1`,
  }, { idempotencyKey: `appeal-packet:${userId}:${requestId}` });
  if (session.livemode === sandbox()) throw failure('The packet is not on sale yet.', 503, 'APPEAL_PACKET_NOT_ON_SALE');
  return { url: session.url };
}

/**
 * Record a purchase once Stripe itself says the session was paid, for the person and Home it was made for. Safe to
 * call again: the same session is one row. A refunded or disputed payment marks the row revoked.
 * @param {string} reference  The Checkout Session id
 * @param {string|null} userId  Who is asking; null for Stripe's own events, which name the buyer themselves
 * @returns {Promise<{ home_id: string, user_id: string, revoked: boolean }>}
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
  const revoked = Boolean(charge.disputed) || charge.amount_refunded > 0;
  const row = {
    user_id: buyer, home_id: meta.appeal_packet_home, value_year: Number.parseInt(meta.appeal_packet_year, 10) || 0,
    provider: 'stripe', reference, amount_cents: PRICE_CENTS, currency: CURRENCY,
  };
  const { error: insertError } = await supabaseAdmin.from('AppealPacketPurchase').upsert(row, { onConflict: 'provider,reference', ignoreDuplicates: true });
  if (insertError) throw failure('The purchase could not be saved. Please retry.');
  // Only ever towards revoked: a refund is not undone by asking again.
  const change = revoked ? { revoked: true, checked_at: new Date().toISOString() } : { checked_at: new Date().toISOString() };
  const { error: updateError } = await supabaseAdmin.from('AppealPacketPurchase').update(change).eq('provider', 'stripe').eq('reference', reference);
  if (updateError) throw failure('The purchase could not be saved. Please retry.');
  return { home_id: row.home_id, user_id: buyer, revoked };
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

const TITLE = 'Property value review packet';
const CHECKOUT_DESCRIPTION = 'A PDF for one home and one county value year, to file yourself: the home in the county\'s records, similar homes on its street, and how the state reviews a value. Information, not tax or legal advice. Pantopus does not file for you.';
const SALES_CHECKOUT_DESCRIPTION = 'A PDF for one home and one county value year, to file yourself: the home in the county\'s records, recent sales of similar homes nearby, and how the state reviews a value. Information, not tax or legal advice. Pantopus does not file for you.';
const NOT_ADVICE = 'Information, not tax or legal advice. You file any petition yourself; Pantopus does not file for you or represent you.';

const FOOTER = 'Pantopus · Information, not tax or legal advice. You file it yourself; Pantopus does not represent you.';

const YOUR_DECISION = 'Whether to ask for a review is your decision. You file any petition yourself. Pantopus does not file for you or represent you, and this is information, not tax or legal advice.';
const whatThisIs = (packet, stateName) => (restsOnSales(packet)
  ? `This packet puts recent sales of homes like yours in one place, with the county's own figures for your home and how ${stateName} says a value is reviewed. ${YOUR_DECISION}`
  : `This packet puts the county's own figures for your home in one place, beside similar homes on your street, with how ${stateName} says a value is reviewed. ${YOUR_DECISION}`);

const STEPS = [
  'Find the notice of value the county sent you. The deadline printed on your own notice is the one that counts.',
  'Get the form from the official page named in part 3, or from your county assessor.',
  'Check part 1 against your notice. If the county has your home\'s size, age or features wrong, say so on the form: a wrong record is its own reason for a review.',
  'Look up the homes in part 5 on your county assessor\'s public site by parcel number, and check each figure before you rely on it. Boards usually ask for specific homes. Add others like yours in the blank rows.',
  'File the form with the board named in part 3 before the deadline, with a copy of this packet if it helps. Keep a copy of everything you file.',
];

// Where boards go by sales. From Washington's appeal page and petition form (data/appealPrograms.js), which ask for each sale's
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

const HOMES_INTRO = (found, listed) => `The ${found.homes} similar homes on your street that part 2 was worked out from, as the county's record has them${listed < found.homes ? ` (${listed} of them have a parcel number on record)` : ''}. The blank rows are for homes you add yourself.`;
const HOMES_COLUMNS = ['Parcel number', 'Living area (sq ft)', 'Year built', 'County value', 'Value per sq ft'];
const BLANK_ROWS = 3;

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
    title: TITLE,
    lead: whatThisIs(packet, stateName),
    contents: sales ? [
      'Your home in the county\'s records',
      'Recent sales of similar homes nearby, by parcel number, with room to add your own',
      `How ${stateName} reviews a value, with the state's official pages`,
      'The steps to file it yourself',
      'As background, the county\'s values of similar homes on your street, which boards don\'t count',
    ] : [
      'Your home in the county\'s records',
      'How its value compares with similar homes on your street',
      `How ${stateName} reviews a value, with the state's official page`,
      'The steps to file it yourself',
      'The similar homes, by parcel number, with room to add your own',
    ],
    rows: (sales ? salesOnScreen(packet.found) : comparisonRows(packet.found)).map(([label, value], index) => ({ id: `row_${index}`, label, value })),
    source: homeRecords.provenanceOf(packet.copy).label,
    note: NOT_ADVICE,
    file_name: 'pantopus-property-value-review-packet.pdf',
    price: { amount_cents: PRICE_CENTS, currency: CURRENCY, label: PRICE_LABEL },
    covers: `One payment covers this home's packet for the county's ${valueYearOf(packet) || 'current'} value. You can download it again from this page.`,
    // Whether this server takes the payment yet (a live Stripe key); the caller adds `purchased`.
    on_sale: canSell(),
  };
}

/**
 * The money page's card for it (`money_cards`), for the Home's confirmed owner: what it is and the one way in, on the web.
 * Null where there is no packet.
 */
async function card(home, url, userId) {
  const packet = await keptIfBought(await facts(home), userId);
  if (!packet.ok) return null;
  const stateName = STATE_NAMES[packet.state] || packet.state;
  return {
    id: 'appeal_packet',
    title: 'Appeal packet',
    chip: null,
    lead: restsOnSales(packet)
      ? `A document to file yourself: recent sales of ${packet.found.sales.homes} homes like yours nearby, your home in the county's records, and how ${stateName} reviews a value.`
      : `A document to file yourself: your home in the county's records, how its value compares with similar homes on your street, and how ${stateName} reviews a value.`,
    rows: [],
    notes: [`It costs ${PRICE_LABEL}, paid on the web.`, 'Pantopus does not file for you or represent you. This is information, not tax or legal advice.'],
    source: null,
    action: { label: 'Get the packet on the web', url },
  };
}

// ─── The PDF ───────────────────────────────────────────────────────────────

const INK = '#111827';
const MUTED = '#4B5563';
const FAINT = '#6B7280';
const BRAND = '#0B5C8A';
const RULE = '#D1D5DB';
const PAGE = { size: 'LETTER', margin: 60 };
const ROW_HEIGHT = 22;

/**
 * @param {object} packet  What `facts` or `forOwner` returned with ok: true
 * @param {object} [options]
 * @param {Date} [options.now]
 * @returns {Promise<Buffer>}
 */
function pdf(packet, { now = new Date() } = {}) {
  const { home, copy, found, appeal, state } = packet;
  const stateName = STATE_NAMES[state] || state;
  const sales = restsOnSales(packet);
  const prepared = longDay(now.toISOString());
  const source = homeRecords.provenanceOf(copy).label;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ ...PAGE, bufferPages: true, info: { Title: TITLE, Author: 'Pantopus', Subject: sales ? 'County value beside recent sales of similar homes' : 'County value beside similar homes' } });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;

    const heading = (words) => {
      if (doc.y > doc.page.height - 190) doc.addPage();
      doc.moveDown(1.1);
      doc.font('Helvetica-Bold').fontSize(13).fillColor(INK).text(words, left, doc.y, { width });
      doc.moveDown(0.35);
    };
    const para = (words, { color = INK, size = 10.5 } = {}) => {
      doc.font('Helvetica').fontSize(size).fillColor(color).text(words, left, doc.y, { width, lineGap: 2.5 });
      doc.moveDown(0.5);
    };
    const table = (rows) => {
      for (const [label, value] of rows) {
        const top = doc.y;
        doc.font('Helvetica').fontSize(10.5).fillColor(MUTED).text(label, left, top, { width: width * 0.58 });
        const after = doc.y;
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(value, left + width * 0.6, top, { width: width * 0.4, align: 'right' });
        doc.y = Math.max(after, doc.y) + 4;
        doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.5).strokeColor(RULE).stroke();
        doc.y += 5;
      }
      doc.moveDown(0.3);
    };
    const newPage = () => { doc.addPage(); doc.y = doc.page.margins.top - 14; };
    /** A heading, its words (`words` points high) and a whole grid of `rows` stay together: on a new page when this one hasn't the room. */
    const together = (rows, words) => { if (doc.y > doc.page.height - 60 - (rows + 1) * ROW_HEIGHT - words) newPage(); };
    const grid = (columns, lines) => {
      const cell = width / columns.length;
      const top = doc.y + 4;
      columns.forEach((name, index) => {
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text(name, left + index * cell + 4, top + 7, { width: cell - 8, lineBreak: false });
      });
      lines.forEach((line, row) => {
        line.forEach((value, index) => {
          doc.font('Helvetica').fontSize(9.5).fillColor(INK).text(value, left + index * cell + 4, top + (row + 1) * ROW_HEIGHT + 6, { width: cell - 8, lineBreak: false });
        });
      });
      for (let row = 0; row <= lines.length + 1; row += 1) {
        doc.moveTo(left, top + row * ROW_HEIGHT).lineTo(left + width, top + row * ROW_HEIGHT).lineWidth(0.6).strokeColor(RULE).stroke();
      }
      for (let column = 0; column <= columns.length; column += 1) {
        doc.moveTo(left + column * cell, top).lineTo(left + column * cell, top + (lines.length + 1) * ROW_HEIGHT).lineWidth(0.6).strokeColor(RULE).stroke();
      }
      doc.y = top + (lines.length + 1) * ROW_HEIGHT + 12;
    };
    const blankRows = (columns) => Array.from({ length: BLANK_ROWS }, () => columns.map(() => ''));
    const official = (words, { name, url }) => {
      doc.font('Helvetica').fontSize(10.5).fillColor(INK).text(`${words}: ${name}`, left, doc.y, { width });
      doc.font('Helvetica').fontSize(10.5).fillColor(BRAND).text(url, left, doc.y + 1, { width, link: url, underline: true });
      doc.moveDown(0.5);
    };

    doc.font('Helvetica-Bold').fontSize(16).fillColor(BRAND).text('Pantopus', left, 56);
    doc.font('Helvetica-Bold').fontSize(20).fillColor(INK).text(TITLE, left, 84, { width });
    doc.font('Helvetica').fontSize(10.5).fillColor(MUTED).text(`Prepared ${prepared} for the owner of`, left, doc.y + 6, { width });
    doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(addressOf(home), left, doc.y + 2, { width });
    doc.moveDown(0.8);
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
      table(salesRows(found));
      para(SALES_NOTE, { color: MUTED, size: 10 });
      // Parts 1 and 2 are what an owner may file; the rest is for them, on pages of its own.
      newPage();
    } else {
      heading('2. Beside similar homes on your street');
      table(comparisonRows(found));
      para(similarHomes.note(found), { color: MUTED, size: 10 });
    }

    heading(`3. How ${stateName} reviews a value`);
    para(appeal.note);
    if (sales) para(`${appeal.evidence.note} ${BOARD_CAN}`);
    official('Official page', appeal.source);
    if (sales) official('What boards go by', appeal.evidence.source);
    para(`Read from ${sales ? 'those pages' : 'that page'} on ${longDay(CHECKED_AT)}. Rules and dates change: the deadline on your own notice from the county is the one that counts.`, { color: FAINT, size: 9 });

    heading('4. Filing it yourself');
    (sales ? SALES_STEPS(found) : STEPS).forEach((step, index) => {
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(`${index + 1}.`, left, doc.y, { width: 16, continued: false });
      doc.moveUp();
      doc.font('Helvetica').fontSize(10.5).fillColor(INK).text(step, left + 18, doc.y, { width: width - 18, lineGap: 2.5 });
      doc.moveDown(0.35);
    });

    const listed = (found.list || []).filter((home) => home.parcel_number)
      .map((home) => [home.parcel_number, count(home.size_sqft), String(home.year_built), money(home.value), money(home.per_sqft)]);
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

    const pages = doc.bufferedPageRange();
    for (let index = 0; index < pages.count; index += 1) {
      doc.switchToPage(pages.start + index);
      // Below the bottom margin, so the footer never starts a page of its own.
      const bottom = doc.page.height - 44;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor(FAINT)
        .text(FOOTER, left, bottom, { width: width - 60, lineBreak: false })
        .text(`Page ${index + 1} of ${pages.count}`, left, bottom, { width, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}

module.exports = { forOwner, facts, summary, card, pdf, purchased, checkout, confirm, stripeChargeChanged, stripeRefundFailed, canSell, recordRows, comparisonRows, TITLE, PRICE_CENTS };
