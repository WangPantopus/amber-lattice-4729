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
 * `tagline` is null once the page has an answer of its own. A card is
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
 * a saving promised, and what a home is set beside is what its state's boards count. "See if you could save" is as far as the button goes, since for most homes the answer is no.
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
const { appealForState, appealFor, filingDate, nextAppealDeadline, todayIn50States } = require('../data/appealPrograms');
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
const STATE_NAMES = { TX: 'Texas', WA: 'Washington' };
const longDay = (iso) => homeRecords.dateLabel(iso);
const dayAndMonth = (iso) => longDay(iso).replace(/, \d{4}$/, '');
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

/** What draws an owner on to confirm: a line about their own home, by what their state's boards count. */
async function teaserFor(home, state) {
  if (appealForState(state)?.evidence?.goes_by === 'sales') return `${STATE_NAMES[state]}'s boards go by recent sales.`;
  return place.similarHomesTeaser(async () => ({ data: home }));
}

/** Before anything can be compared: no home yet, not theirs to question, or not confirmed as theirs. */
function standingCard({ home, viewer, access, inReview, living, teaser }) {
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
      lead: 'We have you as renting this home. The value notice goes to its owner, who can ask for a review. The steps below are free, if you want to share them.',
      actions: [action('confirm_owner', 'I own this home', { home_id: home.id })],
    });
  }
  if (inReview) {
    return card({
      id: 'claim', title: 'We\'re checking that this home is yours', chip: { tone: 'neutral', text: 'In review' },
      lead: `${teaser ? `${teaser} ` : ''}The county's figures open here once your ownership is confirmed. Everything below is ready to use now.`,
      actions: [action('claim_status', 'See where it stands', { home_id: home.id })],
    });
  }
  return card({
    id: 'confirm', title: access.hasAccess || living ? 'Do you own this home?' : 'See what the county has on your home',
    lead: `${teaser ? `${teaser} ` : ''}Confirm that you own it, and this page shows what your county has on file and, where we can, how its value compares with similar homes on your street.`,
    // Only a residency claim is open. It never makes them the owner; it goes on beside this one, and may be waiting for them.
    notes: [living && 'Your claim that you live here is separate. It doesn\'t confirm that you own the home.'],
    actions: [
      action('confirm_owner', 'Confirm you own it', { style: 'primary', home_id: home.id }),
      living && action('claim_status', 'See your residency claim', { id: 'residency_status', home_id: home.id }),
    ],
  });
}

// ─── The comparison ────────────────────────────────────────────────────────

const CHIPS = { above: 'warning', near: 'neutral', below: 'success' };
const howFar = (pct) => (Math.abs(pct) <= 5 ? 'about the same as' : `${Math.abs(pct)}% ${pct > 0 ? 'above' : 'below'}`);
const whatNow = (filing) => (filing?.by && !filing.passed ? ` To ask for a review: check the county's record, gather similar homes, and file by ${longDay(filing.by)}.` : '');

const closeness = ({ lots }) => `close to yours in living area (within 25%)${lots ? ', lot size (within 50%)' : ''} and age (within 15 years)`;
/** The same for the sales, which have to be closer (propertyRecords/similarHomes.js `closeTo`) where the county's release says enough about them. */
const saleCloseness = (found) => (found.sales.close
  ? `close to yours in living area (within 15%)${found.lots ? ', lot size (within 50%)' : ''}, age (within 10 years) and quality, in the same condition and with as many stories`
  : closeness(found));
// Why a home whose county value is above what similar homes sold for gets no packet: what is missing, never that they have no case.
const NOT_ENOUGH = 'The three sales most like your home aren\'t strong enough evidence by themselves, so we don\'t sell a packet for this home. The steps below are free.';

/** Beside the county's own values of similar homes on the street: what counts in Texas, and background elsewhere. */
function streetCard({ found, copy, packet, counts }) {
  const above = found.stance === 'above';
  return card({
    id: 'comparison', title: above ? 'The county values your home above similar homes' : 'The county\'s value isn\'t high beside similar homes',
    chip: { tone: CHIPS[found.stance], text: found.stance === 'near' ? 'Within 5%' : `${Math.abs(found.pct)}% ${found.stance}` },
    lead: `Per square foot, the county's ${found.value_year ? `${found.value_year} ` : ''}value for your home is ${howFar(found.pct)} similar homes on your street.${above ? whatNow(packet.filing) : ''}`,
    rows: [
      ...similarHomes.rows(found).map(({ label, value }) => [label, value]),
      ...(above && counts ? [['The county\'s value of your home', money(found.yours)], [appealPacket.AT_TYPICAL, money(found.at_typical)]] : []),
    ],
    notes: [
      `Similar homes are houses on your street, ${closeness(found)}.`,
      above ? packet.appeal?.evidence?.note : 'A mistake in the county\'s record can still be a reason to ask. Check it below.',
      packet.reason === 'taxed_lower' ? 'Your county already taxes this home on less than what similar homes come to, so a lower market value might not change your bill. We don\'t sell a packet for this home.' : null,
    ],
    source: homeRecords.provenanceOf(copy).label,
  });
}

/** Beside what similar homes sold for: what counts in Washington. Never a sale's price on a screen, only how many and how far. */
function salesCard({ found, copy, packet, stateName }) {
  const { sales } = found;
  const near = longDay(sales?.value_date || found.value_date);
  const street = found.homes ? `Beside ${found.homes} similar homes on your street, the county's value is ${howFar(found.pct)} their typical value. ${stateName}'s boards don't count that.` : null;
  const base = { id: 'comparison', source: homeRecords.provenanceOf(copy).label };
  if (!sales?.enough) {
    const how = sales ? `only ${sales.homes === 1 ? 'one' : sales.homes}` : 'none';
    return card({
      ...base, title: 'Too few recent sales to say', chip: { tone: 'neutral', text: 'No clear answer' },
      lead: `${stateName}'s boards go by what similar homes sold for, and we found ${how} like yours nearby within a year of ${near}. You can look further on the county's site: the steps are below, free.`,
      notes: [street],
    });
  }
  const rows = [
    ['The county\'s value of your home', money(found.yours)],
    ['The same, per square foot', money(found.yours_per_sqft)],
    [`Similar homes nearby that sold within a year of ${near}`, String(sales.homes)],
    ['The county\'s value, beside their typical price per square foot', Math.abs(sales.pct) <= 5 ? 'About the same' : `${Math.abs(sales.pct)}% ${sales.pct > 0 ? 'above' : 'below'}`],
  ];
  const picked = `Similar homes are houses in the same assessment area as yours, ${saleCloseness(found)}.`;
  if (sales.own_sale_at_value) {
    return card({
      ...base, title: 'Your own purchase backs the county\'s value', chip: { tone: 'neutral', text: 'In line' },
      lead: `Your home itself sold for the county's value or more within a year of ${near}. A board is likely to weigh that more than any other sale.`,
      rows, notes: [picked],
    });
  }
  if (sales.pct <= 5) {
    return card({
      ...base, title: 'Recent sales don\'t say the county\'s value is too high', chip: { tone: CHIPS[sales.pct < -5 ? 'below' : 'near'], text: sales.pct < -5 ? 'Below recent sales' : 'In line with sales' },
      lead: `Per square foot, the county's ${found.value_year} value for your home is ${howFar(sales.pct)} the typical price of ${sales.homes} similar homes nearby that sold within a year of ${near}. A board can raise a value as well as lower it.`,
      rows, notes: [picked, street, 'A mistake in the county\'s record can still be a reason to ask. Check it below.'],
    });
  }
  return card({
    ...base, title: 'The county\'s value is above what similar homes sold for', chip: { tone: 'warning', text: `${sales.pct}% above recent sales` },
    lead: `Per square foot, the county's ${found.value_year} value for your home is ${sales.pct}% above the typical price of ${sales.homes} similar homes nearby that sold within a year of ${near}. ${stateName}'s boards go by sales like these.${whatNow(packet.filing)}`,
    rows, notes: [picked, street, packet.reason === 'sales_not_lower' ? NOT_ENOUGH : null],
  });
}

/** How the county's value of a confirmed owner's home compares, by what their state's boards count; or that it can't be said here. */
function comparisonCard(packet, found, copy, state) {
  if (!found) {
    return card({
      id: 'comparison', title: 'Is the county\'s value too high?', chip: { tone: 'neutral', text: 'No comparison yet' },
      lead: 'We can\'t set your county\'s value beside similar homes here yet. You can still check it yourself: the steps below are free.',
    });
  }
  const goesBy = appealForState(state)?.evidence?.goes_by;
  if (goesBy === 'sales') return salesCard({ found, copy, packet, stateName: STATE_NAMES[state] || 'Your state' });
  return streetCard({ found, copy, packet, counts: goesBy === 'county_values' });
}

// ─── The packet ────────────────────────────────────────────────────────────

/** When to file with a bought packet: the date they gave from their notice, or the state's. */
function fileBy(kept) {
  if (!kept?.file_by) return '';
  return ownDateOf(kept) ? ` File by ${longDay(kept.file_by)}, the date you gave from your notice.` : ` File by ${longDay(kept.file_by)}, or the date on your own notice if it's later.`;
}

/** The date an owner gave when they bought a packet, or null when it was the state's own. */
function ownDateOf(kept) {
  if (!kept?.file_by) return null;
  return kept.file_by === filingDate(appealForState(kept.state), Number(kept.file_by.slice(0, 4))) ? null : kept.file_by;
}

/** A packet they bought, first on the page: the download, then what to do with it. */
function boughtCards(row, { homeId, state, fips, found }) {
  const kept = row.packet;
  const sales = kept?.found?.sales || found?.sales;
  const goesBySales = appealForState(kept?.state || state)?.evidence?.goes_by === 'sales';
  const year = row.value_year ? ` for the ${row.value_year} value` : '';
  return [
    card({
      id: `packet_${row.value_year}`, title: `Your packet${year}`, chip: { tone: 'success', text: 'Yours' },
      lead: `Ready to download, as often as you like.${fileBy(kept)}`,
      actions: [action('download', 'Download the packet (PDF)', { style: 'primary', home_id: homeId, value_year: row.value_year, file_name: appealPacket.fileName(row.value_year) })],
    }),
    card({
      id: `packet_steps_${row.value_year}`, title: 'What to do with it', lead: 'The parts named here are the packet\'s own.',
      steps: appealPacket.stepsOf({ sales: goesBySales ? sales : null, appeal: appealFor(kept?.state || state, kept?.copy?.jurisdiction || fips) }),
    }),
  ];
}

/** The packet for sale: what is in it that the free steps leave to them, what isn't, and what to look at before paying. Null where there is none. */
function packetCard(packet, { surface }) {
  if (!packet.ok || packet.filing.passed) return null;
  const { found, filing } = packet;
  const words = appealPacket.summary(packet);
  const year = appealPacket.valueYearOf(packet);
  const sales = appealPacket.restsOnSales(packet);
  const sells = appealPacket.SELLS_ON.has(surface);
  return card({
    id: 'packet', title: words.title, chip: filing.by ? { tone: daysUntil(filing.by, todayIn50States()) <= SOON_DAYS ? 'warning' : 'neutral', text: `File by ${dayAndMonth(filing.by)}` } : null,
    lead: sales
      ? `${words.lead.split('. ')[0]}. That is step 3 below, done for you.`
      : `The packet is a PDF that lists the ${found.homes} similar homes, each with its parcel number, size, year built and county value. That is step 3 below, done for you.`,
    points: sales ? words.contents : [
      'What those homes come to for a home your size: one number to weigh when the form asks what you think yours is worth',
      'Your home as the county\'s records have it',
      'The steps, the date and the official pages, to follow as you file',
    ],
    notes: [
      sales ? 'A view, waterfront and a remodel aren\'t in the county\'s file: those boxes are left for you to fill in. No dollar amount is put on a difference.' : null,
      sales ? 'The official forms aren\'t in it, only links to them. You file it yourself.' : 'The official form isn\'t in it. You file it yourself.',
      sales ? 'The board starts from the county\'s value being right, so it is for you to show that it isn\'t. It can lower a value, keep it or raise it. Whether to ask is your decision.'
        : `Do you have a homestead exemption? Look at the appraised value on your notice. If it is already under ${money(found.at_typical)}, a lower market value might not change this year's bill. Whether to ask is your decision.`,
      sells ? `One payment, for this home and the county's ${year || 'current'} value. ${appealPacket.NO_REFUNDS}` : 'The packet can\'t be bought in this app.',
      sells && !appealPacket.canSell() ? `It isn't on sale yet. It will cost ${words.price.label}.` : null,
    ],
    actions: sells && appealPacket.canSell() ? [action('buy', `Get the packet · ${words.price.label}`, { style: 'primary', home_id: packet.home.id, price: words.price })] : [],
  });
}

// ─── For everybody ─────────────────────────────────────────────────────────

/** An entry for the person's own calendar two weeks before a date, or two days before one that is close; null when it is too late for either. */
function reminder(appeal, next, today) {
  const day = next && [REMIND_DAYS_BEFORE, 2].map((days) => plusDays(next.date, -days)).find((one) => one > today);
  return day ? action('remind', `Remind me on ${dayAndMonth(day)}`, {
    date: day, title: `Property tax: look at your county's value, by ${longDay(next.date)}`, detail: `${appeal.note} ${appeal.source.url}`,
  }) : null;
}

/** Whether we will tell them next year, by the same rule as the yearly notice (services/propertyTaxWatch.js). */
function againNote(found, appeal) {
  if (appeal.evidence?.goes_by === 'sales') return found?.sales?.points_lower ? 'When the county\'s new value reaches us and is above recent sales again, we\'ll send you a notification.' : null;
  return found?.stance === 'above' ? 'When the county\'s new value reaches us and is above similar homes on your street again, we\'ll send you a notification.' : null;
}

/**
 * When to file, in the state's own words (or the county's, where it gives more time), with a reminder. When the date for the value the
 * county has now is behind them, it says so first, and an owner whose own notice gives a later one says it here.
 */
function deadlineCard({ state, fips, today, packet, renter = false, surface }) {
  const appeal = appealFor(state, fips);
  const whose = renter ? 'the owner\'s' : 'your own';
  if (!appeal) {
    return card({
      id: 'deadline', title: 'When to file',
      lead: `The last day to file is on the value notice the county or town sends${renter ? ' the owner' : ' you'}. Open it as soon as it comes: the time to file is short, and it usually counts from the day the notice was sent.`,
    });
  }
  const official = link(appeal.source.name, appeal.source.url, 'official');
  if (packet?.filing?.own) {
    // The date on their own notice is still ahead: that one counts, not next year's.
    const own = { date: packet.filing.by };
    const days = daysUntil(own.date, today);
    return card({
      id: 'deadline', title: `Your date to file: ${longDay(own.date)}`,
      chip: { tone: days <= SOON_DAYS ? 'warning' : 'neutral', text: days <= 0 ? 'Today' : `${days} ${days === 1 ? 'day' : 'days'} left` },
      lead: 'This is the date you gave from your notice.', notes: [appeal.note],
      actions: [reminder(appeal, own, today), official],
    });
  }
  const next = nextAppealDeadline(state);
  const passed = packet?.filing?.passed ? packet.filing.by : null;
  if (passed) {
    const year = appealPacket.valueYearOf(packet);
    const opensPacket = packet.ok && appealPacket.SELLS_ON.has(surface) && appealPacket.canSell();
    return card({
      id: 'deadline', title: `${longDay(passed)} has passed`, chip: { tone: 'neutral', text: `Next: ${longDay(next.date)}` },
      lead: `That was the date for the ${year} value, unless your own notice gives a later one.${appeal.notice_days ? ` If your notice was mailed less than ${appeal.notice_days} days ago, you can still file.` : ''} Otherwise the next date is ${longDay(next.date)}, for the county's new value.`,
      notes: [appeal.note, againNote(packet.found, appeal)],
      actions: [
        reminder(appeal, next, today),
        opensPacket ? action('own_date', 'My notice gives a later date', { min: today, max: plusDays(filingDate(appeal, year + 1), -1) }) : null,
        official,
      ],
    });
  }
  const left = next ? daysUntil(next.date, today) : null;
  return card({
    id: 'deadline', title: next ? `Next date to file: ${longDay(next.date)}` : 'When to file',
    chip: next && left <= SOON_DAYS ? { tone: 'warning', text: left <= 0 ? 'Today' : `${left} ${left === 1 ? 'day' : 'days'} left` } : null,
    lead: appeal.note,
    notes: [`The last day on ${whose} notice is the one that counts.`],
    actions: [renter ? null : reminder(appeal, next, today), official],
  });
}

// Who keeps the value: an appraisal district in Texas, the assessor elsewhere.
const officeIn = (state) => (state === 'TX' ? 'the appraisal district' : 'the assessor\'s office');

/** What the county has on file for a confirmed owner's home: a mistake in it is a reason of its own. */
function recordCard(home, copy, page) {
  const facts = copy?.facts || {};
  const baths = [positive(facts.full_baths) && `${facts.full_baths} full`, positive(facts.half_baths) && `${facts.half_baths} half`].filter(Boolean).join(', ');
  const rows = [
    [facts.value_year ? `${facts.value_year} market value` : 'Market value', positive(facts.market_value) && money(facts.market_value)],
    ['Assessed value', positive(facts.assessed_value) && facts.assessed_value !== facts.market_value && money(facts.assessed_value)],
    ['Living area', positive(facts.living_sqft) && `${count(facts.living_sqft)} sq ft`],
    ['Lot', positive(facts.lot_sqft) ? `${count(facts.lot_sqft)} sq ft` : positive(facts.lot_acres) && `${facts.lot_acres} acres`],
    ['Year built', Number.isInteger(facts.year_built) && String(facts.year_built)],
    ['Bedrooms', positive(facts.bedrooms) && String(facts.bedrooms)],
    ['Bathrooms', baths],
  ];
  const known = rows.some(([, value]) => value);
  if (!known && !page) return null;
  return card({
    id: 'record', title: known ? 'Is the county\'s record right?' : 'Check the county\'s record',
    lead: `The county works out your value from facts like these. If the size, age, rooms or lot is wrong, tell ${officeIn(stateCode(home.state))}: that is a reason of its own to ask for a review.`,
    rows,
    source: known ? homeRecords.provenanceOf(copy).label : null,
    actions: [known ? action('open', 'See the whole record', { id: 'home_record', screen: 'home_record', home_id: home.id }) : null, page ? link(page.label, page.url, 'county_page') : null],
  });
}

const WHAT_TO_LOOK_UP = {
  county_values: 'Look up three to five homes like yours on your street, on the appraisal district\'s own site, and write down each one\'s account number, size, year built and value.',
  sales: 'Look up three to five homes like yours nearby that sold close to January 1, on the county\'s own site, and write down each one\'s address, parcel number, sale date, price, size and lot.',
};

/** The steps, free, for doing it without a packet. */
function howCard(state, fips) {
  const appeal = appealFor(state, fips);
  return card({
    id: 'how', title: 'How to do it yourself, free',
    steps: [
      appeal?.notice_days
        ? `Find the value notice from your county. It isn't your tax bill. Look on it for the last day to appeal, or count ${appeal.notice_days} days from the day it was mailed${state === 'WA' && appeal.notice_days === 30 ? ' (some counties give 60)' : ''}.`
        : 'Find the paper your county or town sent with your home\'s value on it. In some places that is the tax bill. Look on it for the last day to appeal.',
      'Check the county\'s record of your home: its size, age, rooms and lot.',
      WHAT_TO_LOOK_UP[appeal?.evidence?.goes_by] || 'Look up three to five homes like yours nearby that sold recently, and write down each one\'s address, sale date, price, size and year built.',
      `Call ${officeIn(state)} first. A mistake is often settled there. File on time anyway, to keep your right to a review.`,
      `Get the official form, say what you think your home is worth and why, and file it before the date. Keep a copy of everything.${appeal?.evidence?.goes_by === 'sales' ? ' A board can lower a value, keep it or raise it.' : ''}`,
    ],
    actions: [link('Read the full guide', GUIDE_URL, 'guide')],
  });
}

/** An exemption lowers the bill without a hearing; the state's own program, never whether this home has it. */
function exemptionCard(state, home, viewer) {
  const program = programForState(state);
  if (!program.curated || viewer.role === 'renter') return null;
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
  return { title: TITLE, tagline: TAGLINE, home: null, homes, cards: [standingCard({}), howCard(null), deadlineCard({ state: null })], note: NOTE };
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
  const answer = (cards, tagline = TAGLINE) => ({
    title: TITLE, tagline, home: { id: home.id, address: addressOf(home) }, homes, cards: cards.filter(Boolean), note: NOTE,
  });
  // A date that is close, or has gone, comes before anything else there is to say.
  const first = (one) => one.chip?.tone === 'warning' || one.title.endsWith('has passed');

  if (!confirmed) {
    const renter = viewer.role === 'renter';
    // One true line about how it compares, never a figure, and only to whom Place shows it: an owner on their way to being confirmed.
    const teaser = viewer.role === 'owner' && !claimant ? await teaserFor(home, state) : null;
    // Which county it is in, for its own date: nothing of the record itself is shown here.
    const fips = (await recordOf(home))?.jurisdiction;
    const deadline = deadlineCard({ state, fips, today, renter, surface });
    // Adding a home as its owner leaves a pending owner row, which stays when the claim made with it is over: only an open ownership
    // claim is being checked. When the claims can't be read, what Place says stands.
    const open = await place.openClaims(home.id, userId).catch(() => null);
    const inReview = open ? open.ownership : viewer.ownership === 'pending';
    const living = !inReview && (open ? open.residency : claimant);
    const standing = standingCard({ home, viewer, access, inReview, living, teaser });
    return answer([...(first(deadline) && !renter ? [deadline, standing] : [standing, deadline]), howCard(state, fips), exemptionCard(state, home, viewer)], renter ? null : TAGLINE);
  }

  const copy = await recordOf(home);
  const goesBySales = appealForState(state)?.evidence?.goes_by === 'sales';
  const [packet, bought, found, countyLink] = await Promise.all([
    appealPacket.facts(home, { copy, waitMs: WAIT_MS, noticeDate }),
    appealPacket.purchasesOf(home.id, userId),
    copy ? similarHomes.forHome(home, copy, { waitMs: WAIT_MS, sales: goesBySales }) : null,
    countyPage(home, copy),
  ]);
  // One comparison: the packet's own where there is one, else the same figures without it.
  const compared = packet.found || found;
  const holdsThisYear = packet.ok && bought.some((row) => row.value_year === appealPacket.valueYearOf(packet));
  // Which value a printed date belongs to is known where the boards' own rules were read; elsewhere the next date is all there is to say.
  const dated = compared && appealForState(state)?.evidence;
  // The date from their own notice: typed just now, or given with the packet they bought for this value.
  const given = noticeDate || ownDateOf(bought.find((row) => row.value_year === compared?.value_year)?.packet);
  const deadline = deadlineCard({ state, fips: copy?.jurisdiction, today, packet: dated ? appealPacket.withFiling({ ...packet, found: compared }, state, copy.jurisdiction, given) : null, surface });
  // With the answer on the page, the line that asked them in says nothing more.
  return answer([
    ...bought.flatMap((row) => boughtCards(row, { homeId: home.id, state, fips: copy?.jurisdiction, found: compared })),
    first(deadline) && !bought.length ? deadline : null,
    comparisonCard(packet, compared, copy, state),
    holdsThisYear ? null : packetCard(packet, { surface }),
    recordCard(home, copy, countyLink),
    first(deadline) && !bought.length ? null : deadline,
    bought.length ? null : howCard(state, copy?.jurisdiction),
    exemptionCard(state, home, viewer),
  ], compared || bought.length ? null : TAGLINE);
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
