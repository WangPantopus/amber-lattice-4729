// What a seller can confirm about an item, for each kind of thing (docs/product/deal-agent/07-items-contract.md, section 3). Only these rows
// can ever say that something is so: a description, a photo and a model can suggest an answer, and the seller's tap makes it a fact.
//
//   key        never changes once released: it is stored on listings, questions and searches
//   type       yes_no, count (a whole number) or size (inches: w, d, h)
//   label      the row's name; `yes` and `no` its answer, as everyone reads it
//   question   what the seller is asked, and what someone who wants to know taps
//   sees       "Anyone who can see this listing will see that {the legs come off}."
//   confirmed  "The seller confirmed that {the legs are removable}."
//   want       the answer a buyer looks for, and what their search calls it
//   says       words in a title or a description that suggest an answer; a suggestion is never a fact
//   drawback   the answer people who have made an offer should hear of, when it is new
const yesNo = (key, label, question, { yes, no }, { sees, confirmed, want, drawback = null, says = null, denies = null }) => ({ key, type: 'yes_no', label, question, yes, no, sees, confirmed, want, drawback, says, denies });
const count = (key, label, question, { min, max, unit, units, want, says }) => ({ key, type: 'count', label, question, min, max, unit, units, want: { label: want }, says });

const SIZE = { key: 'size', type: 'size', label: 'Size', question: 'How wide, deep and tall is it, in inches?', want: { label: 'At most' }, max: 240 };
const PETS = yesNo('pets', 'Pets', 'Has it been in a home with pets?', { yes: 'Has been around pets', no: 'From a pet-free home' }, {
  sees: { yes: 'it has been around pets', no: 'it comes from a pet-free home' }, confirmed: { yes: 'it has been around pets', no: 'it comes from a pet-free home' },
  want: { answer: 'no', label: 'Pet-free home' }, drawback: 'yes', says: /\b(?:pet|cat|dog)s? (?:hair|scratch)/i, denies: /\bpet[- ]free\b|\bno pets\b/i,
});
const SMOKE = yesNo('smoke', 'Smoke', 'Has it been in a home where people smoke?', { yes: 'Has been around smoke', no: 'From a smoke-free home' }, {
  sees: { yes: 'it has been around smoke', no: 'it comes from a smoke-free home' }, confirmed: { yes: 'it has been around smoke', no: 'it comes from a smoke-free home' },
  want: { answer: 'no', label: 'Smoke-free home' }, drawback: 'yes', denies: /\bsmoke[- ]free\b|\bnon[- ]?smok/i,
});
const WORKING = yesNo('working', 'Working', 'Does everything on it work?', { yes: 'Everything works', no: 'Not everything works' }, {
  sees: { yes: 'everything works', no: 'not everything works' }, confirmed: { yes: 'everything works', no: 'not everything works' },
  want: { answer: 'yes', label: 'Working' }, drawback: 'no', says: /\bworks (?:great|well|perfectly|fine)\b|\bfully working\b|\bworking condition\b/i, denies: /\bnot working\b|\bdoesn[’']t work\b|\bbroken\b|\bfor parts\b/i,
});
const COMPLETE = yesNo('complete', 'Parts', 'Is every part there?', { yes: 'Every part is there', no: 'Something is missing' }, {
  sees: { yes: 'every part is there', no: 'something is missing' }, confirmed: { yes: 'every part is there', no: 'something is missing' },
  want: { answer: 'yes', label: 'Complete' }, drawback: 'no', denies: /\bmissing\b/i,
});
const TWO_PEOPLE = yesNo('two_people', 'Lifting', 'Does it take two people to lift?', { yes: 'Takes two people to lift', no: 'One person can lift it' }, {
  sees: { yes: 'it takes two people to lift', no: 'one person can lift it' }, confirmed: { yes: 'it takes two people to lift', no: 'one person can lift it' },
  want: { answer: 'no', label: 'One person can lift it' }, says: /\b(?:two|2) people to (?:lift|carry|move)\b|\bheavy\b/i,
});
const apart = (noun) => yesNo('comes_apart', 'Taking apart', `Does the ${noun} come apart?`, { yes: 'Comes apart', no: 'Stays in one piece' }, {
  sees: { yes: 'it comes apart', no: 'it stays in one piece' }, confirmed: { yes: 'it comes apart', no: 'it stays in one piece' },
  want: { answer: 'yes', label: 'Comes apart' }, drawback: null, says: /\bcomes apart\b|\bdisassembl|\btaken apart\b/i,
});
const included = (key, thing, label, says, { many = false } = {}) => yesNo(key, label, `${many ? 'Do' : 'Does'} ${thing} come with it?`, { yes: `${label} included`, no: `No ${label.toLowerCase()}` }, {
  sees: { yes: `${thing} ${many ? 'come' : 'comes'} with it`, no: `${thing} ${many ? 'don’t' : 'doesn’t'} come with it` }, confirmed: { yes: `${thing} ${many ? 'come' : 'comes'} with it`, no: `${thing} ${many ? 'don’t' : 'doesn’t'} come with it` },
  want: { answer: 'yes', label: `With ${label.toLowerCase()}` }, drawback: 'no', says,
});

const REMOVABLE_LEGS = yesNo('removable_legs', 'Legs', 'Can the sofa legs come off?', { yes: 'The legs come off', no: 'The legs stay on' }, {
  sees: { yes: 'the legs come off', no: 'the legs stay on' }, confirmed: { yes: 'the legs are removable', no: 'the legs don’t come off' },
  want: { answer: 'yes', label: 'Removable legs' }, drawback: 'no', says: /\bremovable legs\b|\blegs (?:come off|are removable|unscrew)\b/i,
});
const ELECTRIC = yesNo('electric', 'Lift', 'Does it go up and down by motor?', { yes: 'Electric lift', no: 'No motor' }, {
  sees: { yes: 'it has an electric lift', no: 'it has no motor' }, confirmed: { yes: 'the lift is electric', no: 'it has no motor' },
  want: { answer: 'yes', label: 'Electric' }, drawback: 'no', says: /\belectric\b|\bmotori[sz]ed\b/i, denies: /\bmanual\b|\bhand crank\b/i,
});
const SEATS = count('seats', 'Seats', 'How many people can sit on it?', { min: 1, max: 12, unit: 'seat', units: 'seats', want: 'Seats at least', says: /\b(one|two|three|four|five|six|seven|eight|[1-9]|1[0-2])[- ](?:seat|person|cushion)/i });

// `noun` is how a sentence calls it, `big` that someone has to load it, `is` the words that name it in a title.
const KINDS = {
  sofa: { category: 'furniture', noun: 'sofa', label: 'Sofa', big: true, is: /\bsofas?\b|\bcouch(?:es)?\b|\bloveseat|\bsectional|\bfuton/i, facts: [REMOVABLE_LEGS, SEATS, SIZE, PETS, SMOKE, TWO_PEOPLE] },
  desk: { category: 'furniture', noun: 'desk', label: 'Desk', big: true, is: /\bdesks?\b/i, facts: [ELECTRIC, WORKING, SIZE, apart('desk'), SMOKE, TWO_PEOPLE] },
  table: { category: 'furniture', noun: 'table', label: 'Table', big: true, is: /\btables?\b|\bnightstand/i, facts: [SEATS, SIZE, apart('table'), SMOKE, TWO_PEOPLE] },
  chair: { category: 'furniture', noun: 'chair', label: 'Chair', big: false, is: /\bchairs?\b|\bstools?\b|\brecliner|\barmchair/i, facts: [WORKING, SIZE, PETS, SMOKE] },
  bed: { category: 'furniture', noun: 'bed', label: 'Bed', big: true, is: /\bbed ?frames?\b|\bbeds?\b|\bmattress|\bheadboard|\bbunk/i, facts: [apart('bed'), SIZE, PETS, SMOKE, TWO_PEOPLE] },
  storage: { category: 'furniture', noun: 'piece', label: 'Dresser or shelves', big: true, is: /\bdressers?\b|\bshel(?:f|ves|ving)\b|\bbookcase|\bcabinet|\bwardrobe|\barmoire|\bchest of drawers/i, facts: [apart('piece'), SIZE, SMOKE, TWO_PEOPLE] },
  other_furniture: { category: 'furniture', noun: 'piece', label: 'Other furniture', big: true, facts: [SIZE, PETS, SMOKE, TWO_PEOPLE] },
  fridge: { category: 'appliances', noun: 'fridge', label: 'Fridge or freezer', big: true, is: /\bfridge|\brefrigerator|\bfreezer/i, facts: [WORKING, SIZE, SMOKE, TWO_PEOPLE] },
  laundry: { category: 'appliances', noun: 'machine', label: 'Washer or dryer', big: true, is: /\bwasher|\bdryer|\bwashing machine/i, facts: [WORKING, SIZE, included('hoses', 'the hose and cord', 'Hose and cord', /\bhoses?\b/i, { many: true }), TWO_PEOPLE] },
  other_appliance: { category: 'appliances', noun: 'appliance', label: 'Other appliance', big: false, facts: [WORKING, COMPLETE, SIZE] },
  tv: { category: 'electronics', noun: 'TV', label: 'TV', big: false, is: /\btvs?\b|\btelevision/i, facts: [WORKING, count('inches', 'Screen', 'How many inches is the screen?', { min: 10, max: 120, unit: 'inch', units: 'inches', want: 'Screen at least', says: /\b(\d{2,3})(?:[- ]?(?:in\b|inch|["”]))/i }), included('remote', 'the remote', 'Remote', /\bremote\b/i)] },
  computer: { category: 'electronics', noun: 'computer', label: 'Computer', big: false, is: /\blaptops?\b|\bmacbook|\bcomputers?\b|\bchromebook|\btablet|\bipad/i, facts: [WORKING, included('charger', 'the charger', 'Charger', /\bcharger\b/i)] },
  phone: { category: 'electronics', noun: 'phone', label: 'Phone', big: false, is: /\biphone|\bphones?\b|\bpixel\b|\bgalaxy\b/i, facts: [WORKING, yesNo('unlocked', 'Carrier', 'Is it unlocked for any carrier?', { yes: 'Unlocked', no: 'Locked to a carrier' }, {
    sees: { yes: 'it is unlocked', no: 'it is locked to a carrier' }, confirmed: { yes: 'it is unlocked', no: 'it is locked to a carrier' }, want: { answer: 'yes', label: 'Unlocked' }, drawback: 'no', says: /\bunlocked\b/i,
  }), included('charger', 'the charger', 'Charger', /\bcharger\b/i)] },
  other_electronics: { category: 'electronics', noun: 'item', label: 'Other electronics', big: false, facts: [WORKING, COMPLETE] },
  stroller: { category: 'kids_baby', noun: 'stroller', label: 'Stroller', big: false, is: /\bstroller|\bpram\b/i, facts: [WORKING, COMPLETE, PETS, SMOKE] },
  crib: { category: 'kids_baby', noun: 'crib', label: 'Crib', big: true, is: /\bcribs?\b|\bbassinet/i, facts: [COMPLETE, apart('crib'), SIZE, PETS, SMOKE] },
  other_kids: { category: 'kids_baby', noun: 'item', label: 'Other things for kids', big: false, facts: [COMPLETE, PETS, SMOKE] },
  bike: { category: 'sports_outdoors', noun: 'bike', label: 'Bike', big: false, is: /\bbikes?\b|\bbicycle/i, facts: [WORKING, { ...ELECTRIC, question: 'Does it have a motor?', label: 'Motor', yes: 'Electric', no: 'No motor', sees: { yes: 'it is electric', no: 'it has no motor' }, confirmed: { yes: 'it is electric', no: 'it has no motor' } }, included('lock', 'a lock', 'Lock', /\block\b/i)] },
  other_sports: { category: 'sports_outdoors', noun: 'item', label: 'Other sports gear', big: false, facts: [WORKING, COMPLETE, SIZE] },
  mower: { category: 'home_garden', noun: 'mower', label: 'Mower', big: true, is: /\bmowers?\b/i, facts: [WORKING, { ...ELECTRIC, question: 'Is it electric?', label: 'Power', yes: 'Electric', no: 'Not electric', sees: { yes: 'it is electric', no: 'it isn’t electric' }, confirmed: { yes: 'it is electric', no: 'it isn’t electric' }, drawback: null }, COMPLETE] },
  other_garden: { category: 'home_garden', noun: 'item', label: 'Other home and garden', big: false, facts: [WORKING, COMPLETE, SIZE] },
  power_tool: { category: 'tools', noun: 'tool', label: 'Power tool', big: false, is: /\bdrill|\bsaws?\b|\bsander|\brouter\b|\bgrinder|\bnailer|\bcompressor/i, facts: [WORKING, included('battery', 'the battery and charger', 'Battery and charger', /\bbatter(?:y|ies)\b/i, { many: true }), COMPLETE] },
  other_tool: { category: 'tools', noun: 'tool', label: 'Other tool', big: false, facts: [WORKING, COMPLETE] },
};

const factsOf = (kind) => KINDS[kind]?.facts || [];
const factOf = (kind, key) => factsOf(kind).find((fact) => fact.key === key) || null;
/** The kinds a category has, the one that fits anything last. A category without any has no list: its items stay as they are today. */
const kindsIn = (category) => Object.entries(KINDS).filter(([, kind]) => kind.category === category).map(([key]) => key);
const lastSaid = (text, category) => Object.entries(KINDS).filter(([, kind]) => kind.is && (!category || kind.category === category))
  .map(([key, kind]) => ({ key, at: Math.max(-1, ...[...text.matchAll(new RegExp(kind.is.source, 'gi'))].map((found) => found.index)) })).filter((one) => one.at >= 0)
  .sort((a, b) => b.at - a.at)[0]?.key || null;
/**
 * The kind these words name, or null: "Three-seat sofa" is a sofa. The last word that fits names it ("sofa table" is a table), and what
 * comes after "with" or a comma only describes it.
 */
function kindFrom(text, category = null) {
  const whole = String(text || '').slice(0, 5000);
  return lastSaid(whole.split(/\bwith\b|\bfor\b|\band\b|[,(\n]/i)[0], category) || lastSaid(whole, category);
}

/**
 * The kind somebody means who isn't there to correct it, a search or a listing whose seller chose none: only when these words end with it.
 * "Standing desk" is a desk; a "TV stand", a "phone case" and a "desk lamp" are none of these kinds.
 */
function kindMeant(text, category = null) {
  const head = String(text || '').slice(0, 300).split(/\bwith\b|\bfor\b|\band\b|[,(\n·–—]|\s-\s/i)[0].replace(/[\s\d"”.!]+$/, '');
  const kind = lastSaid(head, category);
  if (!kind) return null;
  const found = [...head.matchAll(new RegExp(KINDS[kind].is.source, 'gi'))].pop();
  // What is left of the word itself: "desks", "bookcase".
  return /^\w*$/.test(head.slice(found.index + found[0].length)) ? kind : null;
}

module.exports = { KINDS, factsOf, factOf, kindsIn, kindFrom, kindMeant };
