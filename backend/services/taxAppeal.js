'use strict';

/**
 * "Tax appeal" (founder, December 26, 2026): one page, on the web, iPhone and Android, for whether the county values a home too
 * high and what its owner can do about it. The side menu and Place open it. It is of use in every county, free, with or without a
 * county record: when to file, what the county has on file, how to do it. Where the county is switched on it says how the value
 * compares with similar homes, and only where that helps an owner does it offer the packet (services/appealPacket.js).
 *
 * The page is a list of cards in the server's own words, which the apps draw as they come, in this order and nothing added, so
 * a new state or a better sentence needs no app release:
 *
 *   { id, title, chip: { tone, text }, lead, rows: [{ id, label, value }], points: [..], steps: [..], notes: [..], source, actions: [..] }
 *
 *   points   what is in it, a dot each     steps   what to do, numbered     source   where the figures are from
 *
 * An action is { id, kind, label, style: 'primary' | 'plain' }, and by kind:
 *   link            `url`, an https page
 *   open            `screen`: money (Place's Money signals) or home_record (Your home's record), of `home_id`
 *   add_home        the way to add a home
 *   confirm_owner   the way to confirm they own `home_id`          claim_status   where their claim on it stands
 *   remind          `date`, `title`, `detail`: an entry for the person's own calendar; nothing is sent to us
 *   own_date        they type the date on their own notice, from `min` to `max`; the page is asked again with `notice_date`
 *   buy             `price`: Stripe's page for the packet (POST /api/homes/:id/appeal-packet/checkout, with the page's `notice_date`)
 *   download        `value_year`, `file_name`: GET /api/homes/:id/appeal-packet/pdf?value_year=
 * An app leaves out a kind it doesn't know.
 *
 * The rules of the packet hold here too: facts from the county's record and the state's own page, never "you should appeal", never
 * a saving promised. "See if you could save" is as far as the button goes, since for most homes the answer is no.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const place = require('./placeIntelligenceService');
const { homesOf } = require('./goTo');
const appealPacket = require('./appealPacket');
const similarHomes = require('./propertyRecords/similarHomes');
const homeRecords = require('./propertyRecords/homeRecord');
const countyPages = require('./countyPages');
const { stateCode } = require('./propertyRecords/addressKey');
const { appealForState, filingDate, nextAppealDeadline, todayIn50States } = require('../data/appealPrograms');
const { programForState } = require('../data/homesteadPrograms');

const TITLE = 'Tax appeal';
const TAGLINE = 'See if you could save on your property tax';
const GUIDE_URL = 'https://pantopus.com/guides/how-to-appeal-a-property-tax-value';
const NOTE = 'Information, not tax or legal advice. You file any appeal yourself. Pantopus does not file for you or represent you.';
const HOMES = 10;
const COUNTY_PAGE_WAIT_MS = 900;
const WAIT_MS = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;
const REMIND_DAYS_BEFORE = 14;
const SOON_DAYS = 60;

const RECORD_COLUMNS = 'id, address, address2, city, state, zipcode, niche_data, map_center_lat, map_center_lng, address_id';

const failure = (message, status, code) => Object.assign(new Error(message), { status, code });
const longDay = (iso) => homeRecords.dateLabel(iso);
const plusDays = (iso, days) => new Date(Date.parse(iso) + days * DAY_MS).toISOString().slice(0, 10);
const daysUntil = (iso, today) => Math.round((Date.parse(iso) - Date.parse(today)) / DAY_MS);
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const count = (n) => Math.round(n).toLocaleString('en-US');
const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;

const card = ({ id, title, chip = null, lead = null, rows = [], points = [], steps = [], notes = [], source = null, actions = [] }) => ({
  id, title, chip, lead, points, steps, notes: notes.filter(Boolean), source, actions: actions.filter(Boolean),
  rows: rows.filter(([, value]) => value).map(([label, value], index) => ({ id: `${id}_${index}`, label, value })),
});
const action = (kind, label, more = {}) => ({ id: more.id || kind, kind, label, style: 'plain', ...more });
const link = (label, url, id) => action('link', label, { url, id });

// ─── Where they stand ──────────────────────────────────────────────────────

/** Before anything can be compared: no home yet, not theirs to question, or not confirmed as theirs. */
function standingCard({ home, viewer, access, claimant, teaser }) {
  if (!home) {
    return card({
      id: 'add_home', title: 'Start with your home',
      lead: 'Add your home and this page shows your state\'s own date and rules, and what your county has on file where we have its records.',
      actions: [action('add_home', 'Add your home', { style: 'primary' })],
    });
  }
  if (viewer.role === 'renter') {
    return card({
      id: 'renter', title: 'This one is for the home\'s owner',
      lead: 'You rent this home, so the value notice goes to its owner, who can ask for a review. The steps below are free, if you want to share them.',
    });
  }
  if (viewer.ownership === 'pending' || claimant) {
    return card({
      id: 'claim', title: 'We\'re checking that this home is yours', chip: { tone: 'neutral', text: 'In review' },
      lead: `${teaser ? `${teaser} ` : ''}The county's figures open here once your ownership is confirmed. Everything below is ready to use now.`,
      actions: [action('claim_status', 'See where it stands', { home_id: home.id })],
    });
  }
  return card({
    id: 'confirm', title: access.hasAccess ? 'Do you own this home?' : 'See what the county has on your home',
    lead: `${teaser ? `${teaser} ` : ''}Confirm that you own it, and this page shows what your county has on file and, where we can, how its value compares with similar homes on your street.`,
    actions: [action('confirm_owner', 'Confirm you own it', { style: 'primary', home_id: home.id })],
  });
}

// ─── The comparison ────────────────────────────────────────────────────────

const CHIPS = { above: 'warning', near: 'neutral', below: 'success' };
const WHY_NO_PACKET = {
  no_sales: 'Boards in this state go by recent sales, and we found none of homes like yours nearby. So we don\'t sell a packet for this home.',
  sales_not_lower: 'Boards in this state go by recent sales, and homes like yours nearby sold for about the county\'s value or more. A packet would argue against you, so we don\'t sell one for this home.',
  taxed_lower: 'Your county already taxes this home on less than what similar homes come to, so a lower market value might not change your bill. We don\'t sell a packet for this home.',
};

/** How the county's value of a confirmed owner's home compares, or that it can't be said here. */
function comparisonCard(packet, found, copy) {
  if (!found) {
    return card({
      id: 'comparison', title: 'Is the county\'s value too high?', chip: { tone: 'neutral', text: 'No comparison yet' },
      lead: 'We can\'t set your county\'s value beside similar homes here yet. You can still check it yourself: the steps below are free.',
    });
  }
  const above = found.stance === 'above';
  const state = packet.state || found.state;
  const countyValues = appealForState(state)?.evidence?.goes_by === 'county_values';
  const how = found.stance === 'near' ? 'about the same as' : `${Math.abs(found.pct)}% ${found.stance}`;
  return card({
    id: 'comparison', title: above ? 'The county values your home above similar homes' : 'The county\'s value isn\'t high beside similar homes',
    chip: { tone: CHIPS[found.stance], text: found.stance === 'near' ? 'Within 5%' : `${Math.abs(found.pct)}% ${found.stance}` },
    lead: `Per square foot, the county's ${found.value_year ? `${found.value_year} ` : ''}value for your home is ${how} similar homes on your street.`,
    rows: [
      ...similarHomes.rows(found).map(({ label, value }) => [label, value]),
      ...(above && countyValues ? [['The county\'s value of your home', money(found.yours)], [appealPacket.AT_TYPICAL, money(found.at_typical)]] : []),
    ],
    notes: [
      `Similar homes are houses on your street, within 25% of your home's living area${found.lots ? ', 50% of its lot size' : ''} and 15 years of its age.`,
      above ? appealForState(state)?.evidence?.note : null,
      above ? WHY_NO_PACKET[packet.reason] : 'A mistake in the county\'s record can still be a reason to ask. Check it below.',
      above && countyValues && packet.reason !== 'taxed_lower' ? appealPacket.CAP_NOTE.replace('the last figure above', 'that last figure') : null,
    ],
    source: homeRecords.provenanceOf(copy).label,
  });
}

// ─── The packet ────────────────────────────────────────────────────────────

/** A packet they bought: the download, and what to do with it. */
function boughtCard(row, { homeId, state, found }) {
  const kept = row.packet;
  const by = kept?.file_by;
  const sales = kept?.found?.sales || found?.sales;
  const goesBySales = appealForState(kept?.state || state)?.evidence?.goes_by === 'sales';
  return card({
    id: `packet_${row.value_year}`, title: `Your packet${row.value_year ? ` for the ${row.value_year} value` : ''}`, chip: { tone: 'success', text: 'Yours' },
    lead: `It's ready to download, as often as you like.${by ? ` File by ${longDay(by)}, or the date on your own notice if it's later.` : ''}`,
    steps: goesBySales && sales ? appealPacket.SALES_STEPS({ sales }) : appealPacket.STEPS,
    actions: [action('download', 'Download the packet (PDF)', {
      style: 'primary', home_id: homeId, value_year: row.value_year,
      file_name: `pantopus-property-value-review-packet${row.value_year ? `-${row.value_year}` : ''}.pdf`,
    })],
  });
}

/** The packet for sale, or why it isn't today. Null where there is none for this home. */
function packetCard(packet, { surface, today }) {
  if (!packet.ok) return null;
  const words = appealPacket.summary(packet);
  const year = appealPacket.valueYearOf(packet);
  const { filing } = packet;
  if (filing.passed) {
    const next = nextAppealDeadline(packet.state);
    return card({
      id: 'packet_closed', title: `The date to question the ${year} value has passed`, chip: { tone: 'neutral', text: 'Closed for now' },
      lead: `It was ${longDay(filing.by)}, unless your own notice from the county gives a later date. We don't sell a packet you couldn't use.`,
      notes: [next ? `The next date is ${longDay(next.date)}. When your county's new value reaches us and it's above similar homes again, we'll send you a notification.` : null],
      actions: appealPacket.SELLS_ON.has(surface) && appealPacket.canSell()
        ? [action('own_date', 'My notice gives a later date', { min: today, max: plusDays(filingDate(packet.appeal, year + 1), -1) })] : [],
    });
  }
  const sells = appealPacket.SELLS_ON.has(surface);
  return card({
    id: 'packet', title: words.title, chip: filing.by ? { tone: daysUntil(filing.by, today) <= SOON_DAYS ? 'warning' : 'neutral', text: `File by ${longDay(filing.by).replace(/, \d{4}$/, '')}` } : null,
    lead: 'Everything to file it yourself, in one PDF:',
    points: words.contents,
    rows: appealPacket.restsOnSales(packet) ? words.rows.map(({ label, value }) => [label, value]) : [],
    notes: [
      sells ? words.covers : 'The packet can\'t be bought in this app.',
      sells && !appealPacket.canSell() ? `It isn't on sale yet. It will cost ${words.price.label}.` : null,
      'Whether to ask for a review is your decision. A board can lower a value, keep it or raise it.',
    ],
    actions: sells && appealPacket.canSell() ? [action('buy', `Get the packet · ${words.price.label}`, { style: 'primary', home_id: packet.home.id, price: words.price })] : [],
  });
}

// ─── For everybody ─────────────────────────────────────────────────────────

/** When to file, in the state's own words, with a reminder for the person's own calendar. */
function deadlineCard(state, today) {
  const appeal = appealForState(state);
  if (!appeal) {
    return card({
      id: 'deadline', title: 'When to file',
      lead: 'The date to file by is printed on the value notice your county or town sends you. Open it as soon as it comes: the time to file is short, and it usually counts from the day the notice was sent.',
    });
  }
  const next = nextAppealDeadline(state);
  const left = next ? daysUntil(next.date, today) : null;
  const remindOn = next && [REMIND_DAYS_BEFORE, 2].map((days) => plusDays(next.date, -days)).find((day) => day > today);
  return card({
    id: 'deadline', title: next ? `Next date to file: ${longDay(next.date)}` : 'When to file',
    chip: next && left <= SOON_DAYS ? { tone: 'warning', text: left <= 0 ? 'Today' : `${left} ${left === 1 ? 'day' : 'days'} left` } : null,
    lead: appeal.note,
    notes: ['The date on your own notice is the one that counts.'],
    actions: [
      remindOn ? action('remind', `Remind me on ${longDay(remindOn).replace(/, \d{4}$/, '')}`, {
        date: remindOn, title: `Property tax: look at your county's value, by ${longDay(next.date)}`, detail: `${appeal.note} ${appeal.source.url}`,
      }) : null,
      link(appeal.source.name, appeal.source.url, 'official'),
    ],
  });
}

// Who keeps the value: an appraisal district in Texas, the assessor elsewhere.
const officeIn = (state) => (state === 'TX' ? 'the appraisal district' : 'the assessor\'s office');

/** What the county has on file for a confirmed owner's home: a mistake in it is a reason of its own. */
function recordCard(home, copy, page) {
  const facts = copy?.facts || {};
  const baths = [positive(facts.full_baths) && `${facts.full_baths} full`, positive(facts.half_baths) && `${facts.half_baths} half`].filter(Boolean).join(', ');
  const rows = [
    [`${facts.value_year ? `${facts.value_year} ` : ''}market value`, positive(facts.market_value) && money(facts.market_value)],
    ['Assessed value', positive(facts.assessed_value) && facts.assessed_value !== facts.market_value && money(facts.assessed_value)],
    ['Living area', positive(facts.living_sqft) && `${count(facts.living_sqft)} sq ft`],
    ['Lot', positive(facts.lot_sqft) ? `${count(facts.lot_sqft)} sq ft` : positive(facts.lot_acres) && `${facts.lot_acres} acres`],
    ['Year built', Number.isInteger(facts.year_built) && String(facts.year_built)],
    ['Bedrooms', positive(facts.bedrooms) && String(facts.bedrooms)],
    ['Bathrooms', baths],
  ].map(([label, value]) => [label.charAt(0).toUpperCase() + label.slice(1), value]);
  const known = rows.some(([, value]) => value);
  if (!known && !page) return null;
  return card({
    id: 'record', title: known ? 'Is the county\'s record right?' : 'Check the county\'s record',
    lead: `The value rests on what the county thinks your home is. If the size, age, rooms or lot is wrong, tell ${officeIn(stateCode(home.state))}: a wrong record is a reason of its own to ask for a review.`,
    rows,
    source: known ? homeRecords.provenanceOf(copy).label : null,
    actions: [known ? action('open', 'See the whole record', { id: 'home_record', screen: 'home_record', home_id: home.id }) : null, page ? link(page.label, page.url, 'county_page') : null],
  });
}

const WHAT_TO_LOOK_UP = {
  county_values: 'Look up three to five homes like yours on your street, on the appraisal district\'s own site, and write down each one\'s account number, size, age and value.',
  sales: 'Look up three to five homes like yours nearby that sold close to January 1, on the county\'s own site, and write down each one\'s parcel number, sale date, price, size and age.',
};

/** The steps, free, for doing it without a packet. */
function howCard(state) {
  const appeal = appealForState(state);
  return card({
    id: 'how', title: 'How to do it yourself, free',
    steps: [
      'Find the value notice your county sent, and the date it was sent. The date printed on it is your deadline.',
      'Check the county\'s record of your home: its size, age, rooms and lot.',
      WHAT_TO_LOOK_UP[appeal?.evidence?.goes_by] || 'Look up three to five homes like yours nearby that sold recently, and write down each one\'s address, sale date, price, size and age.',
      `Call ${officeIn(state)} first. A mistake is often settled there. File on time anyway, to keep your right to a review.`,
      'Get the official form, say what you think your home is worth and why, and file it before the date. Keep a copy of everything.',
    ],
    actions: [link('Read the full guide', GUIDE_URL, 'guide')],
  });
}

/** An exemption lowers the bill without a hearing; the state's own program, never whether this home has it. */
function exemptionCard(state, home, viewer) {
  const program = programForState(state);
  if (!program.curated) return null;
  return card({
    id: 'exemptions', title: 'Also worth a look: exemptions',
    lead: `${program.label}. ${program.note}`,
    actions: [
      home && viewer.role === 'owner' ? action('open', 'Check exemptions for your home', { id: 'money', screen: 'money', home_id: home.id }) : null,
      program.source_url ? link(program.source_name, program.source_url, 'exemption_source') : null,
    ],
  });
}

// ─── The page ──────────────────────────────────────────────────────────────

async function homeRow(homeId) {
  const { data, error } = await supabaseAdmin.from('Home').select(RECORD_COLUMNS).eq('id', homeId).maybeSingle();
  if (error) throw new Error(`Home read failed: ${error.message}`);
  return data;
}

/** The Home's county record, looked up now if it was never read: the side menu can open this before Place ever did. */
async function recordOf(home) {
  try {
    return (await homeRecords.forHome(home))?.copy || null;
  } catch (err) {
    logger.warn('taxAppeal: the county record could not be read', { error: err.message });
    return null;
  }
}

const addressOf = (home) => [home.address, home.address2].map((part) => String(part || '').trim()).filter(Boolean).join(' ');

async function withoutHome(homes) {
  return { title: TITLE, tagline: TAGLINE, home: null, homes, cards: [standingCard({}), howCard(null), deadlineCard(null, todayIn50States())], note: NOTE };
}

/**
 * @param {object} params
 * @param {string} params.userId
 * @param {string|null} [params.homeId]  Which home; their default one without it
 * @param {string|null} [params.noticeDate]  The date to file by on the owner's own notice, YYYY-MM-DD
 * @param {'web'|'ios'|'android'} [params.surface]  Which app asks
 * @returns {Promise<object>}
 */
async function page({ userId, homeId = null, noticeDate = null, surface = 'web' }) {
  const mine = await homesOf(userId, HOMES);
  const homes = mine.map(({ id, name }) => ({ id, name }));
  // Their default home; when that one is closed to them for now (frozen, handed over), the next that isn't.
  let reader = null;
  let chosen = null;
  for (const id of homeId ? [homeId] : mine.map((one) => one.id)) {
    reader = await place.readAccess(id, userId);
    chosen = id;
    if (reader) break;
  }
  if (!reader && !homeId) return withoutHome(homes);
  const [home, pending] = reader ? await Promise.all([homeRow(chosen), place.hasPendingOwnership(chosen, userId)]) : [];
  if (!home) throw failure('This home isn\'t yours to open.', 403, 'TAX_APPEAL_NOT_YOURS');
  const { access, claimant } = reader;
  const confirmed = Boolean(access.hasAccess && access.isOwner);
  const viewer = place.resolveViewer(access, null, !confirmed && pending);
  const state = stateCode(home.state);
  const today = todayIn50States();
  const shared = [deadlineCard(state, today), howCard(state), exemptionCard(state, home, viewer)];
  const answer = (cards) => {
    // A date that is close comes first, whatever else there is to say.
    const soon = (one) => one.id === 'deadline' && one.chip?.tone === 'warning';
    const said = cards.filter(Boolean);
    return {
      title: TITLE, tagline: TAGLINE, home: { id: home.id, address: addressOf(home) }, homes, cards: [...said.filter(soon), ...said.filter((one) => !soon(one))], note: NOTE,
    };
  };

  if (!confirmed) {
    // One true line about how it compares, never a figure, and only to somebody who may turn out to own it.
    const teaser = viewer.role === 'renter' || viewer.role === 'nonresident' ? null : await place.similarHomesTeaser(async () => ({ data: home }));
    return answer([standingCard({ home, viewer, access, claimant, teaser }), ...shared]);
  }

  const copy = await recordOf(home);
  const [packet, bought, found, page_] = await Promise.all([
    appealPacket.facts(home, { copy, waitMs: WAIT_MS, noticeDate }),
    appealPacket.purchasesOf(home.id, userId),
    copy ? similarHomes.forHome(home, copy, { waitMs: WAIT_MS }) : null,
    countyPage(home, copy),
  ]);
  // Read as one: the comparison that the packet was made from, where there is one.
  const compared = packet.found || found;
  const holdsThisYear = packet.ok && bought.some((row) => row.value_year === appealPacket.valueYearOf(packet));
  const cards = [
    comparisonCard(packet, compared, copy),
    ...bought.map((row) => boughtCard(row, { homeId: home.id, state, found: packet.found })),
    holdsThisYear ? null : packetCard(packet, { surface, today }),
    recordCard(home, copy, page_),
    ...shared.filter((one) => one && !(one.id === 'how' && bought.length)),
  ];
  return answer(cards);
}

/** The county's own page for the home, when we know it and it answers in time. */
async function countyPage(home, copy) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), COUNTY_PAGE_WAIT_MS); });
  const found = await Promise.race([countyPages.forHome({ copy, home: { ...home, location: { latitude: home.map_center_lat, longitude: home.map_center_lng } } }).catch(() => null), late]);
  clearTimeout(timer);
  return found?.url && String(found.url).startsWith('https://') ? found : null;
}

module.exports = { page, TITLE, TAGLINE };
