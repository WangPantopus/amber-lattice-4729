'use strict';

/**
 * The category table and the regulated-trade firewall of Real-World Dispatch (Stage 2, D2-INV-1).
 *
 * This file is the only source of `license_required`. It is a fixed table and a word scan: never a model's judgment.
 * One rule, in `licenseRequiredFor`:
 *
 *  A. Words (what the requester typed, or the summary that will be sent) that name a regulated trade (plumbing,
 *     electrical, HVAC, roofing, structural construction, tree felling, gas and fire systems: each trade's own word
 *     list, and REGULATED_WORDS) mean `license_required = true`. Nothing lowers that: not a category the requester
 *     picks, not a category a model suggests, not the app calling the request an item. Such words are a request for
 *     work whatever the app said, and are classified as one.
 *  B. Where the words name no regulated trade, the category may come from the words, from the requester's pick or
 *     from a model's suggestion, and `license_required` is the table's for that category. Work on a home that fits
 *     no category (`home_other`) is treated as regulated.
 *  C. Where the category came from is kept with the request (`category_source`: rules | model | requester). A person
 *     (Pool A, Pool B) is only ever eligible when the source is `rules` or `requester`, the category is on the
 *     pool's allow-list (PAID_HELP_CATEGORIES is the spec's list of what a person may be paid for) and A holds.
 */

const GROUPS = { regulated: 'Licensed trades', home: 'Home services', personal: 'Everyday help', favor: 'Small favors', buying: 'Buying', other: 'Other' };

// `words`: what a request says. `business`: what a business's categories, licence type or name say.
// `log`: the home record's own category for the job (HomeMaintenanceLog.category), for the write-back.
const TRADES = [
  { key: 'plumbing', label: 'Plumbing', group: 'regulated', licenseRequired: true, log: 'plumbing',
    words: /\b(plumb\w*|pipes?|leak(s|ing|y)?|drip(s|ping)?|drain(s|ing)?|clog\w*|faucets?|toilets?|spigots?|hose bibb?|shower ?(head|valve)s?|sewer|septic|garbage disposal|sump pump|water (line|main|pressure|heater|softener)|no hot water|re-?pipe|backflow)\b/i,
    business: /plumb|drain|sewer|septic|rooter|backflow/i },
  { key: 'electrical', label: 'Electrical', group: 'regulated', licenseRequired: true, log: 'electrical',
    words: /\b(electric\w*|wiring|re-?wir\w*|wire (a|an|the|up|in|my|our|new|some)\b[\w ]{0,24}|gfci|fuse ?box|junction box|outlets?|breakers?|circuits?|(sub)?panel|light (fixture|switch)\w*|ceiling fan|ev charger|generator hook\w*|knob and tube)\b/i,
    business: /electric/i },
  { key: 'hvac', label: 'Heating & cooling', group: 'regulated', licenseRequired: true, log: 'hvac',
    words: /\b(hvac|furnace|heat pump|air condition\w*|a\/?c (unit|repair|install\w*|isn'?t|is not|not (cool|work|blow)\w*|stopped|won'?t|broke\w*|is (out|down|broken|dead|leaking))|ductwork|ducts?|mini[- ]split|thermostat|boiler|heater (repair|install\w*))\b/i,
    business: /hvac|heating|cooling|air condition|furnace|refrigeration|mechanical/i },
  { key: 'roofing', label: 'Roofing', group: 'regulated', licenseRequired: true, log: 'roof',
    words: /\b(roof\w*|re-?roof\w*|shingles?|flashing|skylight (leak|install\w*))\b/i,
    business: /roof/i },
  { key: 'structural', label: 'Construction & remodeling', group: 'regulated', licenseRequired: true, log: 'generic',
    words: /\b(structural|load[- ]bearing|foundation|framing|addition|remodel\w*|renovat\w*|build (a|an|the|my|our) (deck|garage|shed|addition|wall|adu)|retaining wall|demolition|tear down (a|the) wall|remove (a|the) wall|general contractor|drywall (install\w*|replace\w*)|concrete (slab|pour\w*|driveway)|seismic)\b/i,
    business: /general contractor|construction|remodel|renovat|builder|framing|foundation|concrete|carpent|drywall|mason/i },
  { key: 'tree_removal', label: 'Tree removal', group: 'regulated', licenseRequired: true, log: 'landscape',
    words: /\b(tree (removal|felling|cutting|service)|(cut|take|chop|bring) down (a|an|the|my|our|this|that|some|two|three|\d+) ?(?![\w ]{0,20}christmas)[\w ]{0,20}trees?|remove (a|an|the|my|our|this|that) ?[\w ]{0,20}tree|fell (a|the|my|our) tree|stump (grinding|removal)|dead tree|tree (fell|is leaning|leaning))\b/i,
    business: /tree|arbor/i },
  { key: 'gas_fire', label: 'Gas & fire systems', group: 'regulated', licenseRequired: true, log: 'safety',
    words: /\b(gas (line|leak|pipe|piping|meter|fireplace|appliance|range|stove|dryer|furnace|smell)|smell (of )?gas|propane (line|tank)|fire (sprinkler|alarm|suppression)\w*|sprinkler system inspection|chimney (liner|repair|rebuild)|wood stove install\w*)\b/i,
    business: /gas (fitting|piping|line)|fire (protection|sprinkler|alarm|suppression)|chimney/i },

  { key: 'gutters', label: 'Gutters', group: 'home', licenseRequired: false, log: 'gutter',
    words: /\b(gutters?|downspouts?|gutter (clean\w*|guard\w*|repair\w*))\b/i,
    business: /gutter/i },
  { key: 'cleaning', label: 'Cleaning', group: 'home', licenseRequired: false, log: 'cleaning',
    words: /\b(clean\w*|maid|housekeep\w*|deep clean|move[- ]out clean\w*|carpet (clean\w*|shampoo\w*)|window (clean\w*|wash\w*)|wash (the|my|our) windows)\b/i,
    business: /clean|maid|housekeep|janitor/i },
  { key: 'landscaping', label: 'Lawn & landscaping', group: 'home', licenseRequired: false, log: 'landscape',
    words: /\b(landscap\w*|lawn\w*|mow\w*|yard (work|clean\w*|care)|hedges?|shrubs?|mulch\w*|weed\w*|leaf (removal|blowing|clean\w*|pick\w*)|(rak\w*|blow\w*|bag\w*|clear\w*) (up )?(the |my |our )?leaves|sod|irrigation|sprinkler (repair|head)s?|garden(ing|er)?|prun\w*|trim (the|my|our) (hedge|bush|shrub|tree)\w*)\b/i,
    business: /landscap|lawn|garden|yard|irrigation|nursery/i },
  { key: 'handyman', label: 'Handyman', group: 'home', licenseRequired: false, log: 'generic',
    words: /\b(handyman|handy ?(man|person)|odd jobs?|small repairs?|fix (a|an|the|my|our) (door|drawer|shelf|cabinet|gate|fence board|squeak\w*)|(hang|mount|put up|take down) (up )?([\w-]+ ){0,3}(tv|shelf|shelves|pictures?|mirrors?|curtains?|blinds?|christmas (lights|decorations|tree))|assembl\w*|put together (a|an|the|my|our|some)|caulk\w*|patch (a|the) (hole|drywall))\b/i,
    business: /handy|home repair|maintenance|property maintenance/i },
  { key: 'painting', label: 'Painting', group: 'home', licenseRequired: false, log: 'painting',
    words: /\b(paint\w*|stain (the|my|our) (deck|fence)|wallpaper\w*)\b/i,
    business: /paint|wallcover/i },
  { key: 'appliance_repair', label: 'Appliance repair', group: 'home', licenseRequired: false, log: 'appliance',
    words: /\b(appliance\w*|dishwasher|washer|dryer|washing machine|refrigerator|fridge|freezer|oven|stove|range hood|microwave|ice maker)\b/i,
    business: /appliance/i },
  { key: 'flooring', label: 'Flooring', group: 'home', licenseRequired: false, log: 'generic',
    words: /\b(floor\w*|hardwood|laminate|vinyl plank|tile (install\w*|repair\w*|floor)|carpet (install\w*|replace\w*)|refinish\w* (the |my |our )?floors?)\b/i,
    business: /floor|tile|carpet/i },
  { key: 'windows_doors', label: 'Windows & doors', group: 'home', licenseRequired: false, log: 'generic',
    words: /\b(window (repair|replace\w*|install\w*|screen)s?|broken window|door (repair|replace\w*|install\w*)|sliding door|screen door|weather ?strip\w*)\b/i,
    business: /window|door|glass|glazing/i },
  { key: 'fencing', label: 'Fencing', group: 'home', licenseRequired: false, log: 'generic',
    words: /\b(fenc\w*|gate (repair|install\w*))\b/i,
    business: /fenc/i },
  { key: 'pressure_washing', label: 'Pressure washing', group: 'home', licenseRequired: false, log: 'cleaning',
    words: /\b(pressure wash\w*|power wash\w*|soft wash\w*|wash (the|my|our) (driveway|siding|deck|patio))\b/i,
    business: /pressure wash|power wash|soft wash/i },
  { key: 'junk_removal', label: 'Junk removal', group: 'home', licenseRequired: false, log: 'generic',
    words: /\b(junk|haul\w* away|haul off|debris removal|dump run|get rid of (an |a |my |our |the |some )?(old )?(couch|sofa|mattress|furniture|appliance|junk|stuff))\b/i,
    business: /junk|hauling|haul|debris|dump/i },
  { key: 'moving', label: 'Moving', group: 'home', licenseRequired: false, log: 'generic',
    words: /\b(movers?|moving (company|truck|help|day)|help (me |us )?mov(e|ing)|(mov(e|ing)|carry(ing)?|lift(ing)?) (a|an|my|our|the|some) (heavy )?(couch|sofa|piano|fridge|furniture|boxes|bed|dresser|table|desk|mattress|tv)|load (a|the|my) (truck|u-?haul)|pack(ing)? (up )?((my|our|the|some) )?(boxes|house|apartment|kitchen))\b/i,
    business: /mover|moving|relocation/i },
  { key: 'pest_control', label: 'Pest control', group: 'home', licenseRequired: false, log: 'pest',
    words: /\b(pest\w*|exterminat\w*|termites?|ants|wasps?|hornets?|rodents?|mice|rats?|bed ?bugs?|roaches|cockroach\w*|moles?|yellow ?jackets?)\b/i,
    business: /pest|exterminat|termite/i },
  { key: 'locksmith', label: 'Locksmith', group: 'home', licenseRequired: false, log: 'safety',
    words: /\b(locksmith|locked out|re-?key\w*|change (the|my|our) locks?|deadbolt|lock (install\w*|repair\w*|replace\w*))\b/i,
    business: /lock/i },
  { key: 'garage_door', label: 'Garage doors', group: 'home', licenseRequired: false, log: 'generic',
    words: /\b(garage door\w*|garage opener|garage spring)\b/i,
    business: /garage door|overhead door/i },

  { key: 'pet_care', label: 'Pet care', group: 'personal', licenseRequired: false, log: null,
    words: /\b(pet ?sit\w*|dog ?(walk\w*|sit\w*)|cat ?sit\w*|walk (my|our|the) dogs?|feed (my|our|the) (cat|dog|pets?)s?|pet care|watch (my|our) (dog|cat|pets?)s?)\b/i,
    business: /pet (sit|care|board)|dog (walk|daycare|board)|kennel|grooming/i },
  { key: 'tutoring', label: 'Tutoring', group: 'personal', licenseRequired: false, log: null,
    words: /\b(tutor\w*|homework help|(math|reading|spanish|piano|guitar|sat|act) (lessons?|help|prep))\b/i,
    business: /tutor|learning center|music lesson|test prep/i },
  { key: 'yard_snow', label: 'Yard & snow help', group: 'personal', licenseRequired: false, log: 'landscape',
    words: /\b(shovel\w*|snow (removal|blow\w*|clear\w*|plow\w*)|clear (the|my|our) (driveway|walk|sidewalk)|de-?ic\w*)\b/i,
    business: /snow (removal|plow)|plowing/i },
  { key: 'house_watching', label: 'House watching', group: 'personal', licenseRequired: false, log: null,
    words: /\b(house[- ]?(sit\w*|watch\w*)|watch (my|our|the) house|water (my|our|the) plants|collect (my|our|the) mail|check on (my|our|the) (house|home|place))\b/i,
    business: /house ?sit|home watch|property watch/i },
  { key: 'errands', label: 'Errands', group: 'personal', licenseRequired: false, log: null,
    words: /\b(errands?|pick ?up (my|our|a|the|some) (prescription|dry cleaning|groceries|package|order)s?|grocery (run|pickup|shopping)|drop off (a|my|our|the) (package|donation)s?|wait in line)\b/i,
    business: /errand|concierge|courier|delivery service/i },
  { key: 'tech_setup', label: 'Tech setup', group: 'personal', licenseRequired: false, log: null,
    words: /\b(tech (support|help|setup)|set ?up (my|our|a|the) (wifi|wi-fi|router|printer|computer|laptop|tv|smart \w+|phone|tablet)|computer (help|repair|setup)|wifi (problem|issue|setup|isn'?t)|printer (won'?t|setup|problem))\b/i,
    business: /computer|it (support|service)|tech support|electronics repair/i },

  // Small favors and lending, always $0 (Pool A, Sub-Wave 2B): the spec's list. Before the everyday-help words that
  // overlap them, so "water my plants while I'm away" is a favor and "house-sit for two weeks" is not.
  { key: 'lend_tool', label: 'Borrow a tool', group: 'favor', licenseRequired: false, log: null,
    words: /\b(borrow (a|an|the|your|some)? ?[\w ]{0,24}|lend (me|us) (a|an|your|some) (?!hand\b)[\w ]{1,24}|(anyone|someone|anybody) (have|has|got) (a|an|some) [\w ]{1,24} (i|we) (can|could|might) (borrow|use))\b/i, business: null },
  { key: 'package_pickup', label: 'Bring in a package', group: 'favor', licenseRequired: false, log: null,
    words: /\b((grab|bring in|take in|hold|pick up|keep) (my|our|a|the) (package|parcel|delivery|box)e?s?( (from|off) (the|my|our) (porch|step|door)\w*)?|package (is|was|got|will be) (delivered|left|sitting))\b/i, business: null },
  { key: 'plant_watering', label: 'Water plants', group: 'favor', licenseRequired: false, log: null,
    words: /\b(water (my|our|the|some|a few) (house ?)?(plants?|garden|tomatoes|flowers|planters?))\b/i, business: null },
  { key: 'pet_check', label: 'Quick pet check', group: 'favor', licenseRequired: false, log: null,
    words: /\b((check|look) in on (my|our|the) (cat|dog|pet|rabbit|fish|bird)s?|let (my|our|the) dogs? out|quick pet check|feed (my|our|the) (cat|fish|rabbit|bird)s? (once|tonight|tomorrow|this (evening|morning|afternoon)))\b/i, business: null },
  { key: 'car_jump', label: 'Jump-start a car', group: 'favor', licenseRequired: false, log: null,
    words: /\b(jump[- ]?start|jumper cables|dead (car )?battery|car won'?t start|(give|need) (me |us )?a jump)\b/i, business: null },

  { key: 'buy_item', label: 'Something to buy', group: 'buying', licenseRequired: false, log: null, words: null, business: null },
  // Work on a home that fits nothing above: unclear, so treated as regulated (Pool C only).
  { key: 'home_other', label: 'Home project', group: 'other', licenseRequired: true, log: 'generic', words: null,
    business: /general contractor|construction|remodel|handy|home (repair|improvement|service)/i },
];

const BY_KEY = new Map(TRADES.map((trade) => [trade.key, trade]));

// The only categories a person may do for free (Pool A): the spec's list. Never work a licence covers.
const FAVOR_CATEGORIES = Object.freeze(['lend_tool', 'package_pickup', 'plant_watering', 'pet_check', 'car_jump']);
// The only categories a person may be paid for (Pool B): the spec's list. `moving` is its "moving help".
const PAID_HELP_CATEGORIES = Object.freeze(['pet_care', 'tutoring', 'moving', 'yard_snow', 'house_watching', 'errands', 'tech_setup']);

// Regulated work named in a request of any category. Each entry pairs the trade it belongs to (null for general
// regulated work of no single trade, like "needs a permit") with its pattern.
const REGULATED_PATTERNS = [
  ['electrical', /\b(re-?wir\w*|wiring|wire (a|an|the|up|in|my|our|new|some)\b[\w ]{0,24}|gfci|fuse ?box|junction box|(sub)?panel|breaker box|new circuit|add (a|an) (outlet|circuit)|install (a|an|the|new) (outlet|circuit|light fixture|ceiling fan|ev charger)|hard-?wire\w*|knob and tube)\b/i],
  ['gas_fire', /\b(gas (line|leak|pipe|piping|meter|valve)|smell (of )?gas|propane line|fire (sprinkler|alarm|suppression)\w*)\b/i],
  ['plumbing', /\b(water heater|sewer (line|main)|main (water )?line|re-?pipe|repip\w*|septic (tank|system)|move (a|the) (drain|toilet|sink))\b/i],
  ['hvac', /\b(boiler|furnace|heat pump|air condition\w* (install\w*|replace\w*)|refrigerant|ductwork|mini[- ]split)\b/i],
  ['structural', /\b(load[- ]bearing|structural|foundation (repair|crack)\w*|remove (a|the) wall|tear down (a|the) wall|build (a|an) addition|framing|seismic)\b/i],
  ['roofing', /\b(re-?roof\w*|roof (repair|replace\w*|leak\w*|install\w*)|replace (the |my |our )?shingles)\b/i],
  ['tree_removal', /\b(tree (removal|felling)|(cut|take|chop|bring) down (a|an|the|my|our|this|that|\d+) ?(?![\w ]{0,20}christmas)[\w ]{0,20}trees?|fell (a|the|my|our) tree|stump grinding)\b/i],
  [null, /\b(needs? (a )?permits?|pull (a |the )?permits?|licensed (and|&) (bonded|insured)|asbestos|lead paint (removal|abatement)|mold remediation)\b/i],
];
const REGULATED_WORDS = REGULATED_PATTERNS.map(([, pattern]) => pattern);

// Someone who wants to buy a thing, not have a job done.
const BUY_WORDS = /\b(buy|purchase|order (a|an|some|the|two|\d+)|where (can|do) i (get|buy|find)|looking (to buy|for (a|an|some) (new|used|good|cheap)?)|shop for|pick up (a|an|some) (new )?|need to get (a|an|some) (new )?)\b/i;
const SERVICE_WORDS = /\b(fix|repair|install|replace|clean|service|inspect|remove|build|paint|mow|trim|haul|unclog|quote|estimate|someone to|somebody to|come (out|by|over)|help (me|us) (with|move))\b/i;

const view = (trade) => ({ key: trade.key, label: trade.label, group: trade.group, group_label: GROUPS[trade.group], license_required: trade.licenseRequired });

/** Every category, for a picker. Clients show these labels and never keep their own list. */
const categories = () => TRADES.map(view);
const tradeOf = (key) => BY_KEY.get(String(key || '')) || null;

const REGULATED_TRADES = TRADES.filter((trade) => trade.licenseRequired && trade.words);

/** Whether these words name regulated work, whatever the category: a regulated trade's own words, or REGULATED_WORDS. */
const namesRegulatedWork = (...texts) => texts.some((text) => {
  const words = String(text || '');
  return REGULATED_WORDS.some((pattern) => pattern.test(words)) || REGULATED_TRADES.some((trade) => trade.words.test(words));
});

// A named trade cannot establish authority for other work in the same request.
// Preserve these matches even alongside a trade with a known licence key.
const needsOtherLicenseReview = (words) => REGULATED_PATTERNS.some(([key, pattern]) => !key && pattern.test(words));

/**
 * The regulated trades these words name (empty when they name none, or only regulated work of no one trade, like
 * "needs a permit"). A request is never re-filed under a kind of work its own words don't support.
 */
const regulatedTradesNamed = (...texts) => {
  const keys = new Set();
  for (const text of texts) {
    const words = String(text || '');
    for (const trade of REGULATED_TRADES) if (trade.words.test(words)) keys.add(trade.key);
    for (const [key, pattern] of REGULATED_PATTERNS) if (key && pattern.test(words)) keys.add(key);
  }
  return [...keys];
};

/** The regulated trades whose own work these words name: the narrower half of `regulatedTradesNamed`, without the fixtures. */
const regulatedWorkNamed = (...texts) => REGULATED_PATTERNS
  .filter(([key, pattern]) => key && texts.some((text) => pattern.test(String(text || ''))))
  .map(([key]) => key);

/**
 * Every trade a business must hold a licence for to take this request: the kind of work it is filed under, and each
 * regulated trade its words or summary name. "Rewire the panel and replace the water heater" needs both.
 */
const tradesToLicense = (categoryKey, ...texts) => [...new Set([categoryKey, ...regulatedTradesNamed(...texts)].filter(Boolean))];

/**
 * `license_required` for a category and every wording of the request (what was typed, what will be sent): rule A,
 * then the table. The one place it is decided. An unknown key is work on a home that fits nothing (regulated).
 */
function licenseRequiredFor(categoryKey, ...texts) {
  if (namesRegulatedWork(...texts)) return true;
  const trade = tradeOf(categoryKey) || BY_KEY.get('home_other');
  return trade.key === 'buy_item' ? false : trade.licenseRequired;
}

/**
 * What a request is, from its words alone (works with no model): service or item, its category, whether a licence
 * is required. `asked` is the kind the app said (`service` | `item` | null); `suggested` a category key a model
 * offered, used only when the words here matched none and named no regulated work.
 * @returns {{ dispatchKind: 'service'|'item', category: string, categoryLabel: string, licenseRequired: boolean,
 *   confidence: 'high'|'low', source: 'rules'|'model', buying: boolean }}
 */
function classify(prompt, { asked = null, suggested = null } = {}) {
  const text = String(prompt || '');
  const hits = TRADES.filter((trade) => trade.words && trade.words.test(text));
  const regulated = namesRegulatedWork(text);
  const namedRegulated = regulatedTradesNamed(text);
  // A regulated trade named beside a plain one wins: "clean the gutters and fix the roof leak" is a roofing job.
  // "Clean up" is also how yard work and washing a driveway are asked for ("lawn mowing and leaf cleanup"): where
  // the words would be filed as cleaning and speak at least as much of one of those, it is that. Nothing else moves.
  const said = (hit) => (text.match(new RegExp(hit.words.source, 'gi')) || []).length;
  let plain = hits.find((hit) => hit.group !== 'favor' && !hit.licenseRequired) || hits[0] || null;
  if (plain?.key === 'cleaning') {
    const outdoors = hits.find((hit) => ['landscaping', 'pressure_washing'].includes(hit.key) && said(hit) >= said(plain));
    if (outdoors) plain = outdoors;
  }
  let trade = hits.find((hit) => hit.licenseRequired) || (namedRegulated.length ? BY_KEY.get(namedRegulated[0]) : null)
    || hits.find((hit) => hit.group === 'favor') || plain || null;
  let source = 'rules';
  // The app may say which it is; unsaid, wanting to buy a thing shows in the words, and only where no trade does.
  // Words that name regulated work are a request for work whatever the app said (rule A).
  const buying = !regulated && (asked === 'item' || (asked !== 'service' && !trade && BUY_WORDS.test(text) && !SERVICE_WORDS.test(text)));
  if (buying) trade = BY_KEY.get('buy_item');
  if (!trade && !regulated && suggested && BY_KEY.has(suggested) && suggested !== 'buy_item') {
    trade = BY_KEY.get(suggested);
    source = 'model';
  }
  const confidence = trade && source === 'rules' && (hits.length === 1 || trade.key === 'buy_item') ? 'high' : 'low';
  if (!trade) trade = BY_KEY.get('home_other');
  return {
    dispatchKind: trade.key === 'buy_item' ? 'item' : 'service',
    category: trade.key,
    categoryLabel: trade.label,
    licenseRequired: licenseRequiredFor(trade.key, text),
    confidence,
    source,
    buying: trade.key === 'buy_item',
  };
}

/** Whether a business's own words (categories, licence types, name) say it does this trade. */
function businessDoes(categoryKey, texts) {
  const trade = tradeOf(categoryKey);
  if (!trade?.business) return false;
  // A category kept as a key ("pressure_washing", "home-services") reads as its words.
  return (texts || []).some((text) => trade.business.test(String(text || '').replace(/[_-]+/g, ' ')));
}

// Cleaning covers many trades. A household request should not use the broad
// trade keyword alone to pick a shop, even when its category is just "cleaning".
const HOUSE_CLEANING = /\b(?:maids?|housekeep(?:ing|ers?)?|(?:residential(?: (?:and|&) commercial)?|house(?:hold)?|home|apartment|condo|move in|move out) ?clean(?:s|ing|ers?)?)\b/i;
const ROOMS = /\b(?:kitchens?|bathrooms?|bedrooms?|(?:living |dining |selected |specific )?rooms?)\b(?! (?:windows?|carpets?|ducts?))/i;
const SPECIALTY = /\b(?:dry clean\w*|carpets?|upholstery|gutters?|windows?|ducts?|pools?|chimneys?|office|industrial|commercial|janitorial|laundry|vehicles?|cars?|solar|pressure washing)\b/i;
const PRODUCTS = /\b(?:clean(?:ing|er)? (?:supplies|products?|equipment|energy)|supply store)\b/i;

function cleaningWords(text) {
  return String(text || '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function asksForHouseCleaning(prompt) {
  const text = cleaningWords(prompt);
  if (HOUSE_CLEANING.test(text)) return true;
  // "Clean the kitchen, skip windows" and "window cleaning in the kitchen"
  // describe different jobs. Keep the latter on the usual specialty path.
  const room = text.search(ROOMS);
  const specialty = text.search(SPECIALTY);
  if (specialty >= 0) return room >= 0 && room < specialty;
  if (PRODUCTS.test(text)) return false;
  if (room >= 0) return true;
  return /\b(?:homes?|houses?|apartments?|condos?|weekly|biweekly|fortnightly|recurring|every other week)\b/i.test(text);
}

function offersHouseCleaning(texts) {
  const fields = texts.map(cleaningWords);
  if (fields.some((text) => HOUSE_CLEANING.test(text) && !PRODUCTS.test(text))) return true;
  // Keep general cleaners unless their listing points to a different line of work.
  return !fields.some((text) => SPECIALTY.test(text) || PRODUCTS.test(text))
    && fields.some((text) => /\b(?:cleaning|cleaners?)(?: services?)?(?:,? (?:llc|inc\.?))?$/i.test(text));
}

module.exports = {
  TRADES, FAVOR_CATEGORIES, PAID_HELP_CATEGORIES, categories, tradeOf, classify, licenseRequiredFor, namesRegulatedWork, needsOtherLicenseReview, regulatedTradesNamed, regulatedWorkNamed,
  tradesToLicense,
  businessDoes, asksForHouseCleaning, offersHouseCleaning,
};
