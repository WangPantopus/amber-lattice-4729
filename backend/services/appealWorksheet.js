'use strict';

/**
 * The appeal packet where a state's boards go by sales (services/appealPacket.js sells it): the three closest sales beside the owner's
 * home on the lines of the county's own worksheet, a statement the owner can copy, and what the petition asks about their home. Every
 * word of it is here, for one read by a lawyer.
 *
 * Honesty rules, beside appealPacket.js's own:
 *   - facts from the county's file only (propertyRecords/similarHomes.js `sold`, with `list`). A line the file doesn't have, a view,
 *     waterfront or a remodel, is left blank, shaded, for the owner to fill in: never guessed;
 *   - differences are shown, never priced: the county says adjustments should be made and gives no method, so those boxes are the
 *     owner's too;
 *   - the sales come in the order of how alike they are, which the price has no part in, and those that came next are listed as well;
 *   - each sale has its street address (the founder's decision of December 26, 2026), because the worksheet asks for it. Never an
 *     owner's name, and never on a screen;
 *   - the statement says what sold for how much. It doesn't say what the value should be.
 *
 * The petition is Washington's own (REV 64 0075), and the worksheet's lines are Clark County's (data/appealPrograms.js `filing`). Another
 * county's form has to be read before a packet is sold there.
 */

const { gradesApart, MIN_SALES } = require('./propertyRecords/similarHomes');
const { dateLabel } = require('./propertyRecords/homeRecord');
const { paper, INK, MUTED, FAINT, RULE, SHADE } = require('./appealPdf');

const PETITION = 'Taxpayer Petition for Review of Real Property Valuation Determination (REV 64 0075)';
const LATE_EVIDENCE = '21 business days before the hearing';

const positive = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const count = (n) => Math.round(n).toLocaleString('en-US');
const NUMBERS = ['No', 'One', 'Two', 'Three'];
const several = (n) => NUMBERS[n] || String(n);
const lower = (words) => words.charAt(0).toLowerCase() + words.slice(1);
const listed = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ─── The county's words, read plainly ──────────────────────────────────────

const COUNTY_WORDS = { LEANTO: 'lean-to', MACHSHED: 'machine shed', LOAFSHED: 'loafing shed' };
/** "FAIR PLUS" as "Fair plus". */
const sentence = (text) => {
  const words = String(text || '').trim().replace(/[A-Z]+/g, (word) => COUNTY_WORDS[word] || word).toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const KEPT_CAPITALS = /^(N|S|E|W|NE|NW|SE|SW|[A-Z]?\d+[A-Z]?)$/;
/** An address on record as people write it: "1809 NE 5TH ST, CAMAS, WA 98607" as "1809 NE 5th St" and "Camas, WA 98607". */
function addressLines(text) {
  const [street, city, ...rest] = String(text || '').split(',').map((part) => part.trim()).filter(Boolean);
  const name = (part) => (part || '').split(' ').map((word) => {
    if (/^\d+(ST|ND|RD|TH)$/.test(word)) return word.toLowerCase();
    return KEPT_CAPITALS.test(word) ? word : word.charAt(0) + word.slice(1).toLowerCase();
  }).join(' ');
  return [name(street), [name(city), ...rest].filter(Boolean).join(', ')].filter(Boolean);
}
const streetOf = (sale) => addressLines(sale.address_on_record)[0] || `Account ${sale.parcel_number}`;

const bathsOf = ({ full_baths: full, three_quarter_baths: three, half_baths: half }) => [
  positive(full) && `${full} full`, positive(three) && `${three} three-quarter`, positive(half) && `${half} half`,
].filter(Boolean).join(', ');
const garageOf = (home) => [
  home.garage && `${sentence(home.garage)}${positive(home.garage_sqft) ? `, ${count(home.garage_sqft)} sq ft` : ''}`,
  positive(home.carport_sqft) && `Carport, ${count(home.carport_sqft)} sq ft`,
].filter(Boolean).join('; ');
const storiesOf = ({ stories, style }) => {
  const words = sentence(style).replace(/ \(([^)]*)\)/, ', $1');
  if (/^\d/.test(words)) return words;
  return stories ? `${stories}${words ? ` (${lower(words)})` : ''}` : words;
};
const finishedOf = (home) => positive(home.basement_finished_sqft) || 0;
const unfinishedOf = (home) => Math.max((positive(home.basement_sqft) || 0) - finishedOf(home), 0);
const basementOf = (home) => [
  finishedOf(home) && `${count(finishedOf(home))} finished`, unfinishedOf(home) && `${count(unfinishedOf(home))} unfinished`,
].filter(Boolean).join(', ');
const othersOf = (home) => [home.other_structures && sentence(home.other_structures), home.pool && 'Pool'].filter(Boolean).join('; ');

// ─── The worksheet's lines ─────────────────────────────────────────────────

const SAME = 'Same';
const more = (n, unit, [bigger, smaller]) => (n ? `${count(Math.abs(n))}${unit} ${n > 0 ? bigger : smaller}` : SAME);
const sized = (one, own, unit) => (positive(one) && positive(own) ? more(Math.round(one) - Math.round(own), unit, ['larger', 'smaller']) : null);

function grades(sale, own) {
  const apart = gradesApart(sale.quality, own.quality);
  return apart === null ? null : apart ? `${many(Math.abs(apart), 'grade')} ${apart > 0 ? 'higher' : 'lower'}` : SAME;
}

function rooms(sale, own, name, word) {
  const apart = (sale[name] || 0) - (own[name] || 0);
  return apart ? `${many(Math.abs(apart), word)} ${apart > 0 ? 'more' : 'fewer'}` : null;
}

function baths(sale, own) {
  if (!bathsOf(sale) || !bathsOf(own)) return null;
  return [rooms(sale, own, 'full_baths', 'full bath'), rooms(sale, own, 'three_quarter_baths', 'three-quarter bath'), rooms(sale, own, 'half_baths', 'half bath')]
    .filter(Boolean).join(', ') || SAME;
}

function basements(sale, own) {
  const [finished, unfinished] = [finishedOf(sale) - finishedOf(own), unfinishedOf(sale) - unfinishedOf(own)];
  return [finished && more(finished, '', ['more finished', 'less finished']), unfinished && more(unfinished, '', ['more unfinished', 'less unfinished'])].filter(Boolean).join(', ') || SAME;
}

function garages(sale, own) {
  if (!garageOf(own)) return garageOf(sale) ? 'None on this home' : SAME;
  if (!garageOf(sale)) return 'This home has one';
  const size = more(Math.round(sale.garage_sqft || 0) - Math.round(own.garage_sqft || 0), ' sq ft', ['larger', 'smaller']);
  return size === SAME && sale.garage !== own.garage ? 'Another kind' : size;
}

/** How long before or after the day the value is for a home sold, in words: boards give the most weight to the sales closest to it. */
function whenSold(date, valueDate) {
  const days = Math.round((Date.parse(date) - Date.parse(valueDate)) / 86400000);
  const months = Math.round(Math.abs(days) / 30.4);
  const long = months ? many(months, 'month') : many(Math.abs(days), 'day');
  return days ? `${long} ${days < 0 ? 'before' : 'after'} ${dateLabel(valueDate).replace(/, \d{4}$/, '')}` : 'On the day itself';
}

/**
 * The lines, in the county's order and by its names: [name, what a home has there, how a sale differs from this home, rule].
 * `none` is what an empty box says where the county lists a part only when a home has it; any other empty box is the owner's to fill in.
 */
const LINES = [
  ['Account # (property ID)', (home) => home.parcel_number],
  ['Address', (home) => addressLines(home.address_on_record).join('\n')],
  ['Sale price', (home) => (positive(home.price) ? money(home.price) : null), null, { own: 'If bought in the last 5 years' }],
  'VALUE ADJUSTMENTS',
  ['Sales date', (home) => (home.sale_date ? dateLabel(home.sale_date) : null), (sale, own, { valueDate }) => whenSold(sale.sale_date, valueDate)],
  ['Land: lot size (sq ft)', (home) => (positive(home.lot_sqft) ? count(home.lot_sqft) : null), (sale, own) => sized(sale.lot_sqft, own.lot_sqft, '')],
  ['Land: lot size (acreage)', (home) => (positive(home.lot_acres) ? String(home.lot_acres) : null)],
  ['Zoning', (home) => home.zoning, (sale, own) => (sale.zoning && own.zoning ? (sale.zoning === own.zoning ? SAME : 'Another zone') : null)],
  ['View', () => null],
  ['Waterfront frontage (feet)', () => null],
  ['Year house built / remodeled', (home) => (home.year_built ? `${home.year_built} / ______` : null),
    (sale, own) => (sale.year_built === own.year_built ? SAME : `${many(Math.abs(sale.year_built - own.year_built), 'year')} ${sale.year_built > own.year_built ? 'newer' : 'older'}`), { part: true }],
  ['Construction quality grade', (home) => sentence(home.quality), grades],
  ['Condition', (home) => sentence(home.condition), (sale, own) => (sale.condition === own.condition ? SAME : 'Another condition')],
  ['Number of stories', storiesOf, (sale, own) => (sale.stories === own.stories ? (sale.style === own.style ? SAME : 'Another style') : null)],
  ['Living area sq ft, excluding basement', (home) => count(home.size_sqft), (sale, own) => sized(sale.size_sqft, own.size_sqft, '')],
  ['Basement sq ft, finished / unfinished', basementOf, basements, { none: 'None listed' }],
  ['Bedrooms (how many)', (home) => (positive(home.bedrooms) ? String(home.bedrooms) : null), (sale, own) => (positive(sale.bedrooms) && positive(own.bedrooms) ? rooms(sale, own, 'bedrooms', 'bedroom') || SAME : null)],
  ['Bathrooms (how many)', bathsOf, baths],
  ['Garage (type, size)', garageOf, garages, { none: 'None listed' }],
  ['Other buildings', othersOf, (sale, own) => (othersOf(sale) === othersOf(own) ? SAME : othersOf(sale) && othersOf(own) ? 'Not the same' : othersOf(sale) ? 'None on this home' : 'This home has some'), { none: 'None listed' }],
];
const BAND = LINES.findIndex((line) => typeof line === 'string');
const FINAL = 'FINAL ADJUSTED VALUE';
const LEGEND = 'The small words in a box say how that home differs from the subject property. "None listed" means the county\'s records list none. The owner fills in the shaded boxes, which the county\'s records don\'t have, the second year (a remodel), the ADJUST boxes and the last line. No dollar amount has been put on a difference.';

/** The worksheet, on a page of its own. */
function drawWorksheet(pen, { sales, filing, source }) {
  const { doc } = pen;
  const own = sales.own || {};
  const three = closestOf(sales);
  doc.addPage({ size: 'LETTER', margin: 36 });
  const left = 36;
  const width = doc.page.width - 72;
  doc.font('Helvetica-Bold').fontSize(13).fillColor(INK).text('Part 1. Comparable property sales', left, 34, { width });
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(`On the lines of ${filing.worksheet}, in its order. ${source}.`, left, doc.y + 2, { width });

  let y = doc.y + 6;
  let x = left;
  for (const [name, value, wide] of [['CASE #:', '', 150], ['NAME:', '', 260], ['APPEAL YEAR:', sales.value_date.slice(0, 4), width - 410]]) {
    doc.rect(x, y, wide - 6, 20).lineWidth(0.8).strokeColor(MUTED).stroke();
    doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text(name, x + 6, y + 6.5, { lineBreak: false });
    if (value) doc.font('Helvetica').fontSize(9).text(value, x + 76, y + 6, { lineBreak: false });
    x += wide;
  }
  y += 27;

  // The name of the line, this home, then each sale's box and the owner's own for a dollar amount.
  const columns = [94, 92];
  const each = (width - 94 - 92) / MIN_SALES;
  for (let index = 0; index < MIN_SALES; index += 1) columns.push(each - 36, 36);
  const at = columns.map((_, index) => left + columns.slice(0, index).reduce((sum, one) => sum + one, 0));
  const write = (words, column, top, { font = 'Helvetica', size = 8.5, color = INK, span = 1 } = {}) => {
    const room = columns.slice(column, column + span).reduce((sum, one) => sum + one, 0) - 8;
    doc.font(font).fontSize(size).fillColor(color).text(words, at[column] + 4, top, { width: room, lineGap: 0.5 });
    return doc.y;
  };
  const tall = (words, { column, span = 1 }, size, font = 'Helvetica') => {
    const room = columns.slice(column, column + span).reduce((sum, one) => sum + one, 0) - 8;
    return words ? doc.font(font).fontSize(size).heightOfString(words, { width: room, lineGap: 0.5 }) : 0;
  };
  const rule = (top, weight = 0.5) => doc.moveTo(left, top).lineTo(left + width, top).lineWidth(weight).strokeColor(weight > 0.5 ? MUTED : RULE).stroke();
  const shade = (column, top, high) => doc.rect(at[column], top + 0.5, columns[column], high - 0.5).fillColor(SHADE).fill();

  const start = y;
  rule(y, 1);
  write('SUBJECT PROPERTY', 1, y + 5, { font: 'Helvetica-Bold', size: 8 });
  for (let index = 0; index < MIN_SALES; index += 1) write(`SALE #${index + 1}`, 2 + index * 2, y + 5, { font: 'Helvetica-Bold', size: 8, span: 2 });
  y += 19;
  rule(y);

  // Every box of a line first, so its height is known. Long words (a farm's buildings, a long street) get smaller type until all of
  // it fits on the page; the room left over is shared out.
  const boxesOf = (line, place) => {
    const [name, has, differs, { none = null, own: hint = null } = {}] = line;
    return { name, boxes: [own, ...three].map((home, index) => {
      const value = has(home) || none;
      const difference = index && value && differs ? differs(home, own, { valueDate: sales.value_date }) : null;
      // Above the band a sale has one box, as on the county's form; below it, one for the feature and one for the owner's amount.
      return { value, note: difference || (!value && !index ? hint : null), same: difference === SAME, column: index ? index * 2 : 1, span: index && place < BAND ? 2 : 1 };
    }) };
  };
  const rows = LINES.map((line, place) => (typeof line === 'string' ? { band: line } : boxesOf(line, place)));
  const last = 24;
  const legend = doc.font('Helvetica').fontSize(7.5).heightOfString(LEGEND, { width, lineGap: 1 });
  const room = doc.page.height - 50 - legend - 8 - last - y;
  let size = 8.5;
  for (;; size -= 0.25) {
    for (const row of rows) {
      row.high = row.band ? 17 : 7 + Math.max(tall(row.name, { column: 0 }, Math.min(size, 8), 'Helvetica-Bold'), ...row.boxes.map((box) => tall(box.value, box, size) + tall(box.note, box, size - 1.5)));
    }
    if (size <= 5.5 || rows.reduce((sum, row) => sum + row.high, 0) <= room) break;
  }
  const spare = Math.min(Math.max(room - rows.reduce((sum, row) => sum + row.high, 0), 0) / rows.length, 7);
  for (const row of rows) {
    const high = row.high + spare;
    if (row.band) {
      write(row.band, 0, y + 3, { font: 'Helvetica-Bold', size: 7 });
      write('DESCRIPTION', 1, y + 5, { font: 'Helvetica-Bold', size: 7 });
      for (let index = 0; index < MIN_SALES; index += 1) {
        write('DESCRIPTION', 2 + index * 2, y + 5, { font: 'Helvetica-Bold', size: 7 });
        write('ADJUST', 3 + index * 2, y + 5, { font: 'Helvetica-Bold', size: 7 });
      }
    } else {
      write(row.name, 0, y + 4, { font: 'Helvetica-Bold', size: Math.min(size, 8) });
      for (const box of row.boxes) {
        if (!box.value) shade(box.column, y, high);
        const after = box.value ? write(box.value, box.column, y + 4, { span: box.span, size }) : y + 4;
        if (box.note) write(box.note, box.column, after, { size: size - 1.5, color: box.same ? FAINT : MUTED });
      }
    }
    y += high;
    rule(y);
  }
  write(FINAL, 0, y + 4, { font: 'Helvetica-Bold', size: 8 });
  y += last;
  rule(y, 1);
  for (let column = 0; column <= columns.length; column += 1) {
    const edge = column === columns.length ? left + width : at[column];
    // A sale's two boxes are one above the band that names them, and on the last line, as on the county's form.
    const adjust = column > 2 && column % 2 === 1;
    const band = start + 19 + rows.slice(0, BAND).reduce((sum, row) => sum + row.high + spare, 0);
    doc.moveTo(edge, adjust ? band : start).lineTo(edge, adjust ? y - last : y).lineWidth(adjust ? 0.5 : 1).strokeColor(adjust ? RULE : MUTED).stroke();
  }
  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(LEGEND, left, y + 5, { width, lineGap: 1 });
}

// ─── The statement ─────────────────────────────────────────────────────────

const alike = (found) => `size, ${found.lots ? 'lot, ' : ''}age, quality and condition`;

/** The sales the packet rests on: three, or fewer in one printed again after a home was taken down at someone's request. */
const closestOf = (sales) => sales.list.filter((sale) => sale.closest);
const homesLikeMine = (three) => (three.length === 1 ? 'One home like mine' : `${several(three.length)} homes like mine each`);

/** For the petition's item 4, which has three lines and asks for specific reasons. */
function shortStatement({ sales, found }) {
  const three = closestOf(sales);
  const one = three.length === 1;
  return `${homesLikeMine(three)} sold for less than the Assessor's value of ${money(found.yours)}: for ${listed(three.map(({ price }) => money(price)))}, within a year of ${dateLabel(sales.value_date)}. By the Assessor's records ${one ? 'it is' : 'they are'} in my assessment area and close to mine in ${alike(found)}. The attached worksheet sets ${one ? 'it beside mine' : 'them side by side'}.`;
}

/** The same in full, for a separate sheet. */
function longStatement({ sales, found, address }) {
  const three = closestOf(sales);
  const { own } = sales;
  const scaled = three.map((sale) => sale.scaled).sort((a, b) => a - b);
  const size = count(own.size_sqft);
  return [
    `I ask the Board to review the value of account ${own.parcel_number || '________'}, ${address}, as of ${dateLabel(sales.value_date)}. The Assessor's value is ${money(found.yours)}. That is ${money(found.yours_per_sqft)} per square foot of its ${size} square feet of living area.`,
    `${homesLikeMine(three)} sold within a year of that day for less than the Assessor's value of mine:`,
    three.map((sale, index) => `${index + 1}. ${streetOf(sale)}, account ${sale.parcel_number || '________'}: sold ${dateLabel(sale.sale_date)} for ${money(sale.price)}, which is ${money(sale.per_sqft)} per square foot.`).join('\n'),
    `By the Assessor's records, each is in the same assessment area as my home (${sentenceName(sales.neighborhood)}), within 15% of its living area${found.lots ? ', 50% of its lot size' : ''} and 10 years of its age, within one grade of its construction quality, and in the same condition. The county's file doesn't mark any of them as other than a market sale. At their prices per square foot, a home of ${size} square feet comes to ${three.length === 1 ? money(scaled[0]) : `between ${money(scaled[0])} and ${money(scaled[scaled.length - 1])}`}.`,
    'The attached worksheet shows how each home differs from mine.',
  ].join('\n\n');
}

const sentenceName = (name) => String(name || '').trim();

// ─── The petition, item by item ────────────────────────────────────────────

const KINDS = { mobile_home: 'Mobile home', townhouse: 'Townhouse', house: 'House' };

function describe(own) {
  const stories = storiesOf(own).replace(/^(\d+)(?= \(|$)/, (_, n) => many(Number(n), 'floor'));
  return [
    `${KINDS[own.kind] || 'House'}${own.year_built ? ` built in ${own.year_built}` : ''}`, stories, `${count(own.size_sqft)} sq ft of living area`,
    basementOf(own) && `basement of ${basementOf(own)} sq ft`, positive(own.bedrooms) && many(own.bedrooms, 'bedroom'), bathsOf(own) && `baths: ${bathsOf(own)}`,
    garageOf(own) && `garage: ${lower(garageOf(own))}`, othersOf(own) && `also: ${lower(othersOf(own))}`,
  ].filter(Boolean).join('; ');
}

function petitionRows({ sales, found }) {
  const { own } = sales;
  const year = Number(sales.value_date.slice(0, 4));
  const yours = 'Yours to answer: it isn\'t in the county\'s records.';
  return [
    ['The petition\'s item', 'From the county\'s records, or what to think about'],
    ['Top: the years', `Assessment roll for ${year}, for taxes payable in ${year + 1}.`],
    ['1. Account number', own.parcel_number || yours],
    ['3(a). The assessor\'s value', [positive(own.land_value) && `Land ${money(own.land_value)}`, positive(own.building_value) && `improvements and buildings ${money(own.building_value)}`, `total ${money(found.yours)}`].filter(Boolean).join(', ') + '. Check it against your notice.'],
    ['3(b). Your estimate', 'Yours to decide. Part 2 has what the sales come to for a home your size. An appraisal, or bids for repairs it needs, can say more.'],
    ['4. Specific reasons', 'The statement in part 3, as far as you agree with it.'],
    ['7(a). Address', addressLines(own.address_on_record).join(', ') || yours],
    ['7(b). Lot size (acres)', positive(own.lot_acres) ? String(own.lot_acres) : yours],
    ['7(c). Zoning', own.zoning || yours],
    ['7(d). Description', `${describe(own)}.`],
    ['7(e), 7(f). View, waterfront', yours],
    ['8. Purchase price', own.price ? `${money(own.price)} on ${dateLabel(own.sale_date)}, the last market sale on record. Fill it in only if you bought the home then.` : 'Fill it in if you bought the home in the last five years.'],
    ['9, 10. Remodeled? Appraised?', 'Yours to answer.'],
    ['11. More evidence', `Check the first box if you may add photos, bids or sales later. They count until ${LATE_EVIDENCE}, and the assessor needs a copy too.`],
    ['Sign and date', `You certify that it is true, so check every line first. If you file after July 1, attach a copy of your Notice of Value.`],
  ];
}

// ─── The steps ─────────────────────────────────────────────────────────────

const steps = ({ sales, filing }) => [
  'Find the Notice of Value the county sent you. The deadline on your own notice is the one that counts.',
  `Read your home's column in part 1. If the county has its size, age, rooms or lot wrong, say so on the petition: a wrong record is a reason of its own.`,
  `Look up the three sales by account number at ${filing.look_up.url}. Check the price, the date and the features, and leave out a home that isn't really like yours.`,
  'Fill in the shaded boxes of part 1: view, waterfront, and any remodel you know of. If you know what a difference is worth, put it in the ADJUST box, with how you know.',
  `Fill in the petition with parts 3 and 4, sign it, and add part 1, or the same lines on the county's own worksheet. File it ${filing.hand_in}. Paper copies go without staples.`,
  `Send anything you add later to the board and to the assessor, no later than ${LATE_EVIDENCE}. Photos, and bids for repairs your home needs, are evidence too. Keep a copy of everything.`,
  `The hearing is about what your home would have sold for on ${dateLabel(sales.value_date)}. The board starts from the assessor's value being right, so it is for you to show otherwise. Pay your tax bill on time meanwhile.`,
];

// ─── The whole packet ──────────────────────────────────────────────────────

const CONTENTS = [
  ['Part', 'What it is', 'What to do with it'],
  ['1', 'The sales worksheet, filled in', 'Fill in the shaded boxes, then file it'],
  ['2', 'What the three sales come to', 'For you, to decide your own estimate'],
  ['3', 'A statement for your petition', 'Copy what you agree with'],
  ['4', 'The petition, item by item', 'Copy it onto the form, once checked'],
  ['5, 6', 'How a value is reviewed, and the steps', 'For you'],
  ['7', 'The other close sales, and how these were chosen', 'For you, if you are asked'],
];

/** What it is, in a sentence, for its first page and for a screen. */
const lead = ({ filing }, decision) => `This packet sets the three closest recent sales beside your home on the lines of ${filing.worksheet}, with a statement you can copy and what the petition asks about your home. ${decision}`;

/** The same parts, for a screen before anybody pays: what is in it, in their order. */
function inside({ sales, appeal, stateName }) {
  const rest = sales.homes - MIN_SALES;
  return [
    `The three closest sales beside your home, on the lines of ${appeal.filing.worksheet}: address, account number, date, price and the features the county has on record, with how each differs from yours`,
    'What the three come to for a home your size: figures to weigh when the petition asks what you think yours is worth',
    'A statement you can copy into the petition, from the same facts',
    'The petition, item by item, with what the county has on record for your home',
    `How ${stateName} reviews a value, the steps, and links to the official forms`,
    `${rest > 0 ? `The next ${rest === 1 ? 'closest sale' : `${rest} closest sales`}, and how` : 'How'} the sales were chosen`,
  ];
}

function chosen({ sales, found }) {
  return [
    `We looked at the sales in your assessment area (${sentenceName(sales.neighborhood)}) within a year of ${dateLabel(sales.value_date)}: of one home alone, not marked by the county as other than a market sale, and at a price between half and four times the county's value of the home sold.`,
    `We kept homes of the same kind within 15% of your living area${found.lots ? ', 50% of your lot size' : ''}, 10 years of your home's age, one grade of its quality and one bathroom, in the same condition, with the same number of stories, and with a basement only if yours has one.`,
    'They are in order of how alike they are on those lines, on bedrooms, garage, other buildings and subdivision, and of how near the sale is to that day. The price had no part in the order. The features are the ones on record now, which can differ from those on the day of the sale.',
  ];
}

/** @returns {Promise<Buffer>} */
function print({ sales, found, appeal, stateName, address, prepared, source, fileBy, title, footer, decision }) {
  const { filing } = appeal;
  const three = closestOf(sales);
  const others = sales.list.filter((sale) => !sale.closest);
  const pen = paper({ title, subject: 'Recent sales beside one home, on the lines of the county\'s worksheet', footer });
  const { heading, para, lines, box, numbered, official, newPage } = pen;

  pen.cover({ prepared, address });
  para(lead(appeal, decision), { color: MUTED, size: 10 });
  if (fileBy) { heading('File by'); para(fileBy); }
  heading('What is in it');
  lines([0.1, 0.5, 0.4], CONTENTS);
  heading('The official forms');
  for (const form of filing.forms) official('', form);
  para(source, { color: FAINT, size: 9 });

  drawWorksheet(pen, { sales, filing, source });

  newPage();
  heading('Part 2. What the three sales come to');
  lines([0.3, 0.19, 0.15, 0.15, 0.21], [
    ['Home', 'Date', 'Price', 'Per sq ft', `For ${count(sales.own.size_sqft)} sq ft`],
    ...three.map((sale) => [streetOf(sale), dateLabel(sale.sale_date), money(sale.price), money(sale.per_sqft), money(sale.scaled)]),
    ['The county\'s value of your home', dateLabel(sales.value_date), money(found.yours), money(found.yours_per_sqft), money(found.yours)],
  ]);
  para('The last column is each home\'s price per square foot, for a home the size of yours. It is arithmetic, not an appraisal: it doesn\'t count what makes one home better or worse than another. Bigger homes usually sell for less per square foot. The prices are as recorded, not adjusted for the day of the sale.', { color: MUTED, size: 9.5 });

  heading('Part 3. A statement for your petition');
  para('Change anything that isn\'t right: you certify what you file. This one is short enough for item 4:', { color: MUTED, size: 10 });
  if (three.length) {
    box(shortStatement({ sales, found }));
    para('This one is for a separate sheet:', { color: MUTED, size: 10 });
    box(longStatement({ sales, found, address }), { size: 9.5 });
  } else {
    box('The sales this packet rested on can\'t be shown any more, so there is nothing to state from them.');
  }

  newPage();
  heading('Part 4. The petition, item by item');
  para(`${PETITION}. The items not named here are about you.`, { color: MUTED, size: 10 });
  lines([0.27, 0.73], petitionRows({ sales, found }));

  newPage();
  heading(`Part 5. How ${stateName} reviews a value`);
  para(appeal.note);
  para(`${appeal.evidence.note} A board can lower a value, keep it or raise it.`);
  official('Official page', appeal.source);
  official('What boards go by', appeal.evidence.source);
  para(`Read from those pages on ${dateLabel(appeal.read)}. Rules and dates change: the deadline on your own notice from the county is the one that counts.`, { color: FAINT, size: 9 });
  heading('Part 6. Filing it yourself');
  numbered(steps({ sales, filing }));

  newPage();
  heading('Part 7. The other close sales, and how these were chosen');
  if (others.length) {
    para('These came next. The county can bring them up, so look at them before you file. Any of them can be evidence too.', { size: 10 });
    lines([0.27, 0.15, 0.17, 0.13, 0.09, 0.08, 0.11], [
      ['Home', 'Account', 'Date', 'Price', 'Sq ft', 'Built', 'Per sq ft'],
      ...others.map((sale) => [streetOf(sale), sale.parcel_number || '', dateLabel(sale.sale_date), money(sale.price), count(sale.size_sqft), String(sale.year_built), money(sale.per_sqft)]),
    ], { size: 9 });
  } else {
    para('No other sale was as close to your home as these three.', { size: 10 });
  }
  for (const words of chosen({ sales, found })) para(words, { size: 10 });
  return pen.finish();
}

module.exports = { print, steps, lead, inside };
