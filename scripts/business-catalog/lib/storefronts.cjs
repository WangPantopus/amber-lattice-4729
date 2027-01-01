'use strict';
// Which public permits put a storefront on the map (docs/product/business-catalog-v2/04-build-plan-and-step-specs.md Step 5).
//
// A permit here is one row of a government list: a food inspection, a liquor licence, a SNAP store, a bank branch. It
// makes a pin only when no listing already shows the place and all of this holds:
//
//   1. The list and the type of permit are allowed (backend/config/publicRecordSources.js#pinFor, asked by
//      sources/registries.cjs).
//   2. It isn't a person, a PO box, an apartment, or a place that isn't open to everyone or isn't at the address: a
//      school, a church, a club, a caterer, a food truck, a counter inside another shop, a locker at a self storage.
//   3. The address is on record in the state's address registry, or the list gives a point in the address's own ZIP.
//      An inspection older than SEEN_DAYS doesn't count: the place may have closed.
//   4. The address is a place of business: the registry has it as commercial or mixed. Where the registry doesn't say,
//      other storefronts have to show it: one listed at the address, or as many beside it as the type of permit asks for
//      (`permit_proof`: one for a supermarket or a convenience store, two for most; for a licence some people hold at
//      home only what is at the address itself counts, and the registry's word needs another storefront beside it). A
//      single salon, trainer or other kind many people run from home shows nothing (OFTEN_AT_HOME). An address the
//      registry has as residential never makes a pin.
//   5. No Pantopus home is at the address. The build can't see homes, so the server looks each one up by the
//      `permit_key` written here and hides the pin (backend/services/businessMap/exclusions.js).
//
// A listing's address can be hidden only because of a guess: an official record of the same business gives an address
// with no suite, floor or building in it, or a PO box, so it may be run from home. A permit for a storefront at that very
// address that passes the same five checks shows it after all, with a `permit_key` for check 5. A contractor's or a
// person's own licence, or a kind of business that works from home, is no guess: nothing here shows those.
//
// A state without its registry file gets no pins from permits. A pinned row takes its name, address, point, kind and
// registry record from the permit itself, never from another record of the same business, which may hold its owner's
// home address. Prints counts only, never a name or an address.

const fs = require('node:fs');
const path = require('node:path');
const { rowsOf, literal } = require('./duck.cjs');
const { lines } = require('./lines.cjs');
const { metresSql, sameRoadSql, NEAR_ZIP_M, BLOCK_NUMBERS, OFF_BLOCK_POINT_M } = require('./validateAddresses.cjs');
const { compactKey, sameHouse, unitKey, permitKey } = require('../../../backend/services/propertyRecords/compactKey');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { groupOf } = require('../../../backend/services/businessCatalog/groups');
const { homeLike, looksLikePersonName } = require('../../../backend/services/publicRecords/normalize');
const { namesAgree } = require('../../../backend/utils/businessTieRule');
const { nameWords } = require('../../../backend/utils/businessNameMatch');

// A list's own point and the registry's for one address can't be further apart than this.
const POINTS_AGREE_M = 1000;
// Nor can its own point be further than this from the street, where the registry has the street but not the number.
const NEAR_STREET_M = 500;
// How far a listing of the same shop can be from its permit, and how near other storefronts have to be to show an
// address is a place of business.
const SAME_SHOP_M = 400;
const NEARBY_M = 60;
// How many other storefront addresses, by what the type of permit asks for.
const NEARBY_STOREFRONTS = { one_nearby: 1, nearby: 2 };
const AT_ADDRESS_M = 100;
const SEEN_DAYS = 400;
// So many differently named permits of one list at one address, none of them listed, is an employer's cafeteria or a
// kitchen that only delivers.
const SHARED_KITCHEN = 4;
// An address with so many businesses is a mall, a row of shops or an office building with shops.
const SEVERAL = 3;
// How many of the licensed people the build reads have to share a name's first or last word before it counts as one of
// theirs: about 20 and 3 in the 850,000 of Washington and Oregon.
const GIVEN_NAME_SHARE = 2.4e-5;
const FAMILY_NAME_SHARE = 3.5e-6;

// Of the permits one place has, the one whose name and date the card shows: a bank's own list, then an inspection.
const SOURCE_ORDER = ['fdic_banks', 'ncua_cu', 'clark_food', 'king_health', 'moco_food', 'boston_food', 'pgh_food',
  'nyc_food', 'chicago_food', 'ny_food_service', 'fairfax_food', 'louisville_food', 'fl_dbpr_hr', 'ny_food_retail', 'de_food', 'chicago_biz', 'usda_snap',
  'wa_lcb_liquor', 'or_olcc_liquor', 'co_liquor', 'tx_mixed_bev',
  'ny_liquor', 'dc_alcohol', 'mo_liquor', 'ca_abc', 'longbeach_biz', 'tx_sales_tax'];
const orderOf = (source) => (SOURCE_ORDER.includes(source) ? SOURCE_ORDER.indexOf(source) : SOURCE_ORDER.length);

// ---------------------------------------------------------------- 2. what isn't a storefront

// Always: a school, church, club, care home, public building, caterer or home, whatever else the name says.
const NEVER = {
  school: /\b(schools|(high|middle|elementary|grade|public|day|cooking|church) school|school (district|dist|kitchen|cafe|cafeteria|lunch)|elem(entary)?|middle schl|jr\.? high|junior high|high schl|k-?8|pre-?schools?|pre-?k|kindergarten|kinder ?care|head ?start|e\.?c\.?e\.?a\.?p|montessori|students?|early learning|learning (center|centre|tree)|child(ren'?s)? (care|center|development)|childcare|child ?hood|day ?care|y\.?m\.?c\.?a|y\.?w\.?c\.?a|boys?\s*(&|and)\s*girls?|p\.?t\.?[as]\.?|boosters?|youth|dormitory|dining (hall|commons))\b/i,
  worship: /\b(church(es)?(?!')|parish|ministr(y|ies)|synagogue|mosque|masjid|gurdwara|islamic|lutheran|baptist|catholic|methodist|presbyterian|episcopal|pentecostal|adventist|assembly of god|christian (center|fellowship)|congregation(al)?|salvation army|gospel|diocese|monastery|worship)\b/i,
  club: /\b(elks|moose lodge|eagles (club|lodge|aerie)|f\.?o\.?e\.?|b\.?p\.?o\.?e\.?|v\.?f\.?w\.?|american legion|legion post|veterans|post\s*#?\s*\d+|odd ?fellows|masonic|freemasons?|kiwanis|lions club|knights of|sons of|daughters of|fraternal|union hall|yacht club|country club|swim club|athletic club|gun club|rod (&|and) gun|social club|women'?s( university)? club|garden club|members only|association|society|foundation)\b/i,
  care: /\b(hospital|medical center|health ?care|nursing|rehab(ilitation)?|assisted living|retirement|seniors?|elder ?care|elderly|memory care|adult (day|family)|hospice|convalescent|care center|independent living|rescue mission|transitional|treatment|recovery (center|house|program)|food (bank|pantry|pantries)|meals on wheels|soup kitchen)\b/i,
  institution: /\b(jail|correction(s|al)?|prison|detention|sheriff|police|fire (station|dep(ar)?t(ment)?|district|hall)|city of|county of|town of|state of|u\.?s\.? (army|navy|air force|coast guard)|naval|army|air force base|national guard|community (center|centre|hall|kitchen|college)|civic|municipal|parks? (&|and) rec(reation)?|parks? dep(ar)?t|fair ?grounds?|county fair|ball ?field|little league|amphitheat(er|re)|convention|expo|visitors?'? (info(rmation)? )?cent(er|re)|library|state park|campground|concessions?|snack ?shacks?|pool (hall|house)?$)\b/i,
  away: /\b(mobile(?! home)|food ?carts?|food ?trucks?|trailers?|push ?cart|vending|commissary|commercial kitchen|shared kitchen|incubator|ghost kitchen|cloud kitchen|virtual|delivery only|(?<!sprouts )farmers'? market|farm ?stand|fruit ?stand|events?|festival|pop-?up|temporary|seasonal|demonstrations?|demos?|sampling|distribut(ion|ors?|ing)|manufactur(ing|er)|processing|packing|co-?packers?|logistics|headquarters|corporate|administrat(ion|ive)|cafeteria|employees?|staff|break ?room|micro ?market|production|avanti markets?|via airlift|canteen|sodexo|aramark|compass group|bon app[eé]tit|eurest|lone star markets?|(home|main|district|regional) office|(building|bldg)\.? ?([a-z]|\d+)|\d+(st|nd|rd|th)[- ]floor|(level|floor) \d+|gopuff|duffl)\b/i,
  // Counters in a supermarket and shelves in an office, by their operator, and employers' own cafeterias.
  inside_another_place: /\b(snowfox|hissho|genji sushi|afc sushi|advanced fresh concepts|ace sushi|kikka|fujisan|zenshi|in ?reach|grab ?(n|and|&|'n'?) ?go|avenue c|(family fresh|sushi avenue)( sushi)?|boeing|space ?x|snowflake|microsoft|google|facebook|blue origin|paccar|expedia|amazon(?!'?s? ?(fresh|go)\b)|project [a-z]+$)\b/i,
  home: /\b(apartments?|apts?|condo(s|miniums?)?|townhomes?|h\.o\.a\.?|hoa$|homeowners?|residence(?!s? inn)|residential|mobile home|r\.?v\.? (park|resort)|bed\s*(&|and|n'?)\s*breakfast|guest ?house|home ?based|cottage (food|kitchen)|private (chef|residence|event))\b/i,
};
// Unless the name also says it is a shop, a restaurant or a hotel: "Stadium Thriftway", "Chapel Pub", "Orchards Market".
const PERHAPS = {
  school: /\b(school|academy|college|university|campus|camp)\b/i,
  worship: /\b(chapel|cathedral|temple|fellowship)\b/i,
  club: /\b(moose|eagles|grange|rotary|club)\b/i,
  care: /\b(shelter|clinic)\b/i,
  institution: /\b(stadium|arena|ball ?park|museum|zoo|snack bar|pool|port of|airport)\b/i,
  away: /\b(cater(ing|ers?)?|carts?|trucks?|wagon|kiosk|farms?|ranch|orchards?|booth|stand|route|wholesale|imports?|exports?|warehouse|storage)\b/i,
  home: /\b(manor|clubhouse|b\s*&\s*b)\b/i,
};
const SHOP = /\b(super ?markets?|markets?|mercado|mercantile|country store|grocer(y|ies|s)?|(food|mini|quick|kwik) ?-?mart|mart|foods?|thriftway|outlet|pharmacy|liquors?|bottle ?shop|truck ?stop|truck plaza|chevron|shell|texaco|arco|76|conoco|restaurante?|cafe|café|coffee|pizza|pizzeria|taqueria|grill|bistro|diner|tavern|pub|saloon|lounge|bar|brewpub|brewing|brewery|deli|bakery|pastries|billiards|drive-?in|bbq|barbecue|chicken|burgers?|sushi|teriyaki|hot ?pot|noodles?|hotel|motel|inn|suites|theat(er|re)|costco|bj'?s|bank|credit union)\b/i;

/** Why a name isn't a storefront's, or null. */
function nameProblem(name) {
  // "Union Cafe @ Amazon", "Sushi @ Safeway": a counter inside another place, which is listed itself or not open to all.
  if (/@/.test(name)) return 'inside_another_place';
  // "42nd St", "Main Street": an address, not a name.
  if (/^([nsew]{1,2}\.? )?[\p{L}\d]+ (st|street|ave?|avenue|rd|road|blvd|hwy|highway|way|dr|drive|ln|lane)\.?$/iu.test(name.trim())) return 'no_name';
  for (const [why, words] of Object.entries(NEVER)) if (words.test(name)) return why;
  if (SHOP.test(name)) return null;
  for (const [why, words] of Object.entries(PERHAPS)) if (words.test(name)) return why;
  return null;
}

/**
 * Is this a person's name rather than a shop's? Tested against the names of the licensed people the build itself reads:
 * a first name and a family name many of them have, either way round. `people`: { given: Set, family: Set }.
 */
function isPersonName(name, people) {
  if (/^[\p{L}'-]+,\s*[\p{L}'-]+(\s+\p{L}\.?)?$/u.test(name.trim())) return true;
  if (!looksLikePersonName(name)) return false;
  const words = name.normalize('NFKD').replace(/\p{M}+/gu, '').toUpperCase().split(/[^A-Z'-]+/).filter((word) => word.length > 1);
  if (words.length < 2 || words.length > 3) return false;
  const [first, last] = [words[0], words[words.length - 1]];
  return (people.given.has(first) && people.family.has(last)) || (people.given.has(last) && people.family.has(first));
}

// ---------------------------------------------------------------- the name, street and kind a pin shows

// Words that say what a shop is or sells, not which one it is.
const GENERIC = new Set(('restaurant restaurants cafe coffee espresso bar grill grille market mart store shop shoppe deli pizza pizzeria kitchen '
  + 'house food foods express and of at la el los las de del the sports bbq barbecue mexican chinese thai vietnamese japanese korean indian '
  + 'american italian sushi pho teriyaki taqueria tacos taco burger burgers grocery groceries liquor liquors wine wines spirits beer ale '
  + 'tavern pub lounge saloon brewing brewery brewpub company co convenience gas station fuel mini quick stop super supermarket family north '
  + 'south east west northwest northeast southwest southeast nw ne sw se center centre plaza town city village downtown main street avenue '
  + 'road hwy highway original new old great best good fresh golden royal happy lucky international world super big little bank branch credit '
  + 'union federal community first national bakery donuts donut ice cream tea house corner fine dining eatery bistro diner steak steakhouse '
  + 'seafood chicken noodle noodles hotel inn motel suites wash car garden asian cuisine cocina mercado carniceria panaderia tienda travel '
  + 'pharmacy drug drugs number with your our you all day night time place room spot lake river mountain valley creek hill park bay point '
  + 'halal kosher smoke smokes vape tobacco juice juices smoothie soup dessert desserts creamery wellness nutrition mexicana mexicano mexico '
  + 'enterprises enterprise group holdings investments services service management ventures partners hospitality corporation incorporated').split(' '));

const PLACES = new Set(('washington oregon colorado texas maryland massachusetts pennsylvania pdx seattle portland denver boston pittsburgh '
  + 'county central metro').split(' '));

const COMPANY = /[\s,]+(l\.?l\.?c|l\.?l\.?p|p\.?l\.?l\.?c|inc|incorporated|corp|corporation|ltd|limited|l\.?p|s\.?p\.?c|p\.?b\.?c)\.?(?=\s*(\(.*\))?$)/i;
const SMALL_WORDS = new Set(['and', 'of', 'the', 'at', 'in', 'on', 'by', 'for', 'to', 'de', 'del', 'la', 'las', 'los', 'el', 'y', 'n']);
const SHORT_WORDS = new Set(['mr', 'mrs', 'ms', 'dr', 'st', 'jr', 'sr', 'ft', 'mt', 'pkwy', 'blvd', 'hwy', 'rd', 'ln']);

/** "o'hare" and "mcdonald's" as "O'Hare" and "McDonald's". */
const capitalised = (lower) => lower.replace(/(?<![\p{L}\d'’])\p{L}/gu, (letter) => letter.toUpperCase())
  .replace(/^(Mc|O['’])(\p{L})/u, (_, start, letter) => `${start}${letter.toUpperCase()}`);

/** One word of an all-capitals or all-lowercase name: "McDonald's", "BBQ", "7th". */
function wordCase(word, first, next = '') {
  const lower = word.toLowerCase();
  const letters = lower.replace(/[^a-z]/g, '');
  if (/^\d+(st|nd|rd|th)$/.test(lower)) return lower;
  // "Grill n Chill", but "Pacific N W".
  if (!first && SMALL_WORDS.has(lower) && !(lower.length === 1 && next.length === 1)) return lower;
  if (/^[ivx]{2,4}$/.test(lower)) return lower.toUpperCase();
  // No vowel: initials ("QFC", "TJ's"), except the short forms people write small.
  if (letters && letters.length <= 4 && !/[aeiouy]/.test(letters.replace(/s$/, '')) && !SHORT_WORDS.has(letters)) {
    return lower.replace(/^[a-z]+/, (initials) => initials.toUpperCase());
  }
  return capitalised(lower);
}

/** The shop's name as its sign has it: no store number, no "LLC", not in capitals. */
function displayName(name, source) {
  let text = String(name).replace(/\s+/g, ' ').trim();
  text = text.replace(/^.*?[\s(]d\/?b\/?a[:.]?\s+(.{3,}?)\)?$/i, '$1').replace(/^(.{3,}),\s*the$/i, 'The $1');
  text = text.replace(/(?<=\S)\s*[-,]?\s*#\s*[a-z]?\d[\w-]*/gi, '').replace(/\s+(store|str|no\.?|unit|location)\s*\d[\d-]*[a-z]?$/i, '')
    .replace(/\s+n\/a$/i, '');
  // SNAP writes the store's number after its name ("Walgreens 07700", "nomnom P62141", "Center Market 29"); elsewhere it
  // may be the name's: "Bar 1859" stays, as do "Grant Road 76" and "PBB 36".
  const plainer = text.replace(source === 'usda_snap' ? /\s+[a-z]{0,3}-?\d{3,}[a-z]?$/i : /\s+\d{4,}[a-z]?$/i, '');
  if (nameWords(plainer).some((word) => !GENERIC.has(word))) text = plainer;
  const chain = source === 'usda_snap' ? text.replace(/(\s+(?!(7|11|24|66|76|99)$)\d{1,2}){1,2}$/, '') : text;
  if (SHOP.test(chain) || nameWords(chain).filter((word) => !GENERIC.has(word)).length >= 2) text = chain;
  for (let i = 0; i < 2; i += 1) text = text.replace(COMPANY, '');
  text = text.replace(/[\s,.;:/&-]+$/, '').trim();
  if (text.length < 2) return null;
  // The readers have turned capitals into Title Case already, so "Bbq" and "Qfc" are put right here too.
  const plain = text === text.toUpperCase() || text === text.toLowerCase() || text.split(' ').every((word) => !/\p{L}/u.test(word) || /^[^\p{L}]*\p{Lu}[^\p{Lu}]*$/u.test(word));
  return plain ? text.split(' ').map((word, i, words) => wordCase(word, i === 0, words[i + 1])).join(' ') : text;
}

const DIRECTION = /^(n|s|e|w|ne|nw|se|sw),?$/i;

/** "1178 MT SAINT HELENS WAY NE", "11 NW 12th AV STE 104" and "700 15th St Sw, 17-44" as people write them. */
function displayStreet(street) {
  const words = String(street).replace(/\s+/g, ' ').replace(/\s+,/g, ',').replace(/#\s+/g, '#')
    .replace(/,\s*#?(?=[a-z]?-?\d*[a-z]?(-\d+)?$)/i, ' #').trim().split(' ');
  return words.map((word, i) => {
    if (DIRECTION.test(word)) return word.toUpperCase();
    if (/^\d+(st|nd|rd|th)[.,]?$/i.test(word)) return word.toLowerCase();
    if (/\d/.test(word) || (word !== word.toUpperCase() && word !== word.toLowerCase())) return word;
    // The unit after "Ste" stays as written ("Ste B").
    if (i > 0 && word.replace(/\W/g, '').length <= 1) return word;
    return capitalised(word.toLowerCase());
  }).join(' ');
}

/** The first address of a line that names two: "5917 & 5919 SE 82ND AVE", "308 SE H ST & 314 SE H ST". */
const firstAddress = (street) => String(street || '').replace(/^(\d+[a-z]?(?: [nsew]{1,2})? [^&/]*[a-z][^&/]*?)\s*[&/]\s*\d+ .*$/i, '$1')
  .replace(/^(\d+)(?:\s*(?:&|\/|,|-|\band\b)?\s*(?:\d+|[a-z]\b(?=\s*(?:&|\/)))(?=\s*(?:&|\/|,|\s)))*\s*(?:&|\/)\s*(?:\d+|[a-z])(?=\s)/i, '$1');

// What a name says about the kind of shop, for permits whose type doesn't.
const EATING = [
  ['beauty_salon', /\b(nails?|hair|(?<!wine )salon|barber ?(shop)?)\b/i],
  ['hotel', /\b(hotel|motel|suites|marriott|hilton|hyatt|sheraton|westin|(residence|hampton|holiday|comfort|fairfield|days|quality|hilton garden|la quinta) inn|best western|red lion|super 8)\b/i],
  ['pizza_restaurant', /\b(pizz(a|eria)s?|papa (murphy|john)'?s|domino'?s|little caesars)\b/i],
  ['coffee_shop', /\b(coffee|caff[eè]|espresso|coffeehouse|roasters?|roastery|starbucks|dutch bros)\b/i],
  ['donut_shop', /\b(donuts?|doughnuts?)\b/i],
  ['bakery', /\b(bakery|bakeshop|bake shop|bakehouse|patisserie|panaderia|bagels?|cupcakes?)\b/i],
  ['ice_cream_shop', /\b(ice cream|gelato|creamery|frozen yogurt|froyo|baskin robbins)\b/i],
  ['bubble_tea_shop', /\b(boba|bubble tea|tea house|teahouse)\b/i],
  ['japanese_restaurant', /\b(sushi|hand ?rolls?|ramen|teriyaki|izakaya|japanese|hibachi|udon)\b/i],
  ['mexican_restaurant', /\b(taqueria|tacos?|mexican|mexicana|cantina|burritos?|birria|taco bell)\b/i],
  ['vietnamese_restaurant', /\b(pho|vietnamese|banh mi)\b/i],
  ['thai_restaurant', /\bthai\b/i],
  ['chinese_restaurant', /\b(chinese|szechuan|sichuan|dim sum|wok|panda express)\b/i],
  ['indian_restaurant', /\b(indian?|tandoori|curry house|masala|biryani)\b/i],
  ['barbecue_restaurant', /\b(bbq|barbe(c|q)ue|smokehouse)\b/i],
  ['sandwich_shop', /\b(subway|sandwich(es)?|jimmy john'?s|jersey mike'?s|subs)\b/i],
  ['winery', /\b(winery|wineries|vineyards?|vintners?|cellars|tasting room|(?<!\band )wines)\b/i],
  ['brewpub', /\b(brewpub|brewing|brewery|brewhouse|taproom|tap house|taphouse|alehouse)\b/i],
  ['restaurant', /\b(restaurants?|restaurante?|grill|grille|bistro|diner|eatery|steak ?house|burgers?|noodles?|kitchen|trattoria|ristorante|brasserie|chophouse|seafood|chicken|wings|poke|gyros?|kebabs?|shawarma|mcdonald'?s|burger king|wendy'?s|denny'?s|applebee'?s)\b/i],
  ['cafe', /\bcaf(e|é)s?(?!\p{L})/iu],
  // Salons that serve wine, and a dessert bar or a salad bar isn't a bar.
  ['bar', /\b((?<!\b(dessert|juice|smoothie|salad|snack|noodle|oyster|tea|candy|milk|raw|yogurt|waffle|energy|protein|nutrition|a[cç]a[ií]|matcha|crepe|cereal|soup|toast|slider|cookie|fit|roll) )bar|pub|tavern|saloon|lounge|ale|cocktails?)\b/i],
];
const SELLING = [
  ['liquor_store', /\b(liquors?|bottle ?(shop|shoppe|works)?|wines?|spirits|beer|beverages?|cellars?)\b/i],
  ['pharmacy', /\b(pharmacy|drugs?|walgreens|rite aid|cvs|bartell)\b/i],
  ['gas_station', /\b(shell|chevron|texaco|arco|conoco|exxon|mobil|76|sinclair|valero|gas|fuel|petro|truck ?stop|gasoline|travel (center|plaza))\b/i],
  ['convenience_store', /\b(mini ?-?mart|food ?mart|quick|kwik|quik|convenience|7-?\s?eleven|circle k|am\/?pm|plaid pantry|jacksons?|corner store|express|stop)\b/i],
  ['discount_store', /\b(dollar|grocery outlet|big lots|99 cents?|five below)\b/i],
  ['grocery_store', /\b(grocer(y|ies|s)?|supermarket|foods?|market|mercado|marketplace|mart|bodega|carniceria|produce|co-?op)\b/i],
  ['department_store', /\b(target|walmart|fred meyer|costco|kohl'?s|macy'?s)\b/i],
];
const SELLS = new Set(['grocery_store', 'convenience_store', 'store', 'liquor_store', 'gas_station', 'supermarket', 'specialty_food_store',
  'department_store', 'discount_store', 'pharmacy', 'butcher_shop']);
const SERVES = new Set(['food_and_drink', 'restaurant_or_bar', 'restaurant', 'snack_bar', 'bar', 'fast_food_restaurant']);

/** The kind a card shows: the permit's own, made plainer by the name when the permit's says little. */
function kindOf(category, name) {
  const said = (kinds) => kinds.find(([, words]) => words.test(name))?.[0];
  if (category === 'store') return said(SELLING) || said(EATING) || category;
  if (category === 'specialty_food_store') return said(EATING.slice(2, 8)) || category;
  if (['grocery_store', 'convenience_store'].includes(category) && /\b(fuel (center|station)|gas station)\b/i.test(name)) return 'gas_station';
  if (category === 'grocery_store' && /\bpapa murphy|take ?(and|n|&|'n'?) ?bake\b/i.test(name)) return 'pizza_restaurant';
  // An inspector's "bakery" is any place that bakes, "Woods Coffee" too, and a "meat market" any grocery with a counter.
  if (category === 'bakery') return said(EATING) || category;
  if (category === 'butcher_shop') return /\b(butcher|meats?|carniceria|sausage|seafood|fish)\b/i.test(name) ? category : said(EATING) || said(SELLING) || category;
  if (category !== 'food_and_drink' && category !== 'restaurant_or_bar') return category;
  return said(EATING) || (category === 'food_and_drink' && said(SELLING)) || category;
}

// ---------------------------------------------------------------- the same shop under another spelling

/** The words of a name that say which shop it is: not what it sells, not where it is, not a number. */
const tellingWords = (name, towns) => nameWords(name).filter((word) => word.length >= 3 && !GENERIC.has(word) && !PLACES.has(word)
  && !towns.has(word) && !/^\d+$/.test(word));

/**
 * The words a listing's name is looked up by: the telling ones, or all of a name that has none ("The Main Place"), and a
 * number it starts with ("The 649" is "The 649 Taphouse & Bottle Shop").
 */
const firstWords = (name, city) => {
  const [words, telling] = [nameWords(name), tellingWords(name, new Set(nameWords(city)))];
  return [...(telling.length ? telling : words.filter((word) => word.length >= 3)), ...words.slice(0, 1).filter((word) => /^\d{2,}$/.test(word))];
};

const squashed = (name) => nameWords(name).join('').replace(/[^\p{L}\p{N}]/gu, '');
const initials = (name) => nameWords(name).map((word) => word[0]).join('');
/** The letters a name begins with: "kgf" of "K G F Indian Cuisine" and of "KGF". */
const lettersOf = (name) => (/^((\p{L}[\s.&]+){2,}\p{L}|\p{Lu}{3,5})(?!\p{L})/u.exec(String(name).trim())?.[0] || '').replace(/[^\p{L}]/gu, '').toLowerCase();

/** Two words one letter apart ("burgerville", "burgervile"), one's plural, or with one long beginning ("phonomenon"). */
function nearlySame(a, b) {
  if (a === b) return true;
  if (a.length >= 8 && b.length >= 8 && a.slice(0, 7) === b.slice(0, 7)) return true;
  if (Math.min(a.length, b.length) >= 4 && (a === `${b}s` || b === `${a}s`)) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 6 || Math.abs(a.length - b.length) > 1 || (a[0] !== b[0] && shorter < 8)) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  const [restA, restB] = [a.slice(i), b.slice(i)];
  return restA.slice(1) === restB.slice(1) || restA.slice(1) === restB || restA === restB.slice(1);
}

/** How well two names fit one shop: 2 the same name in other words, 1 something telling in common, 0 neither. */
function nameFit(a, b) {
  const towns = new Set([a.city, b.city].flatMap((city) => nameWords(city)));
  const [mine, words, myLetters] = [squashed(a.name), tellingWords(a.name, towns), lettersOf(a.name)];
  let best = 0;
  for (const name of [b.name, b.brand]) {
    // Some brands list their branches by the town's name alone.
    if (!name || nameWords(name).every((word) => towns.has(word))) continue;
    const [theirs, others, theirLetters] = [squashed(name), tellingWords(name, towns), lettersOf(name)];
    const [short, long] = mine.length <= theirs.length ? [mine, theirs] : [theirs, mine];
    if (mine === theirs || (short.length >= 5 && long.startsWith(short))) return 2;
    // "Crabpot Restaurant" and "The Crab Pot Bellevue".
    if (words.length && others.length && (namesAgree(a.name, name) || nearlySame(words.join(''), others.join('')))) return 2;
    // "Cafe An Clair" and "The Cafe"; "Kings Great Food" and "K G F"; "64 Oz" and "64 Taphouse".
    if (namesAgree(a.name, name) || (theirLetters && initials(a.name).startsWith(theirLetters)) || (myLetters && initials(name).startsWith(myLetters))
      || (/^\d{2,}$/.test(nameWords(a.name)[0]) && nameWords(a.name)[0] === nameWords(name)[0])) best = 1;
    const shared = words.filter((word) => others.some((other) => nearlySame(word, other))).length;
    if (shared >= 2 && shared === Math.min(words.length, others.length)) return 2;
    if (shared) best = 1;
  }
  return best;
}

const UNIT = /(?:\b(?:suite|ste|unit|space|spc|sp|bldg|building|room|rm|floor|fl)\b\.?\s*#?\s*|#\s*|,\s*(?=[a-z]?-?\d+[a-z]?\s*$))([a-z0-9][a-z0-9 -]*)$/i;

/** The unit of a written street line, letters and digits only; '' when it names none. */
function unitOf(street, state, zipcode) {
  const text = String(street || '').trim();
  return unitKey(parse(text, '', { state, zip: zipcode })?.unit || (UNIT.exec(text) || [])[1]);
}

const BANKING = /bank|credit_union/;
const FUEL = /gas|fuel|convenience/;
// Shops no grocery or liquor licence is for.
const OTHER_GOODS = /electronics|computer|phone|cloth|shoe|jewel|furniture|mattress|book|hardware|sporting|pet_|eyewear|optic|flower|florist|carpet|fabric|craft|toy|bicycle|music|thrift|pawn|appliance|cosmetic|beauty/;

// What a place serves, for telling two at one address apart. A restaurant that only says so is of no family.
const FAMILIES = Object.entries({
  coffee: /coffee|cafe|tea_|tea$|bakery|donut|bagel|dessert|ice_cream|yogurt|juice|smoothie|cupcake|candy|chocolate/,
  mexican: /mexican|taco|burrito|latin|salvador|tex_mex/, pizza: /pizza|italian/, burger: /burger|hot_dog/, sandwich: /sandwich|deli/,
  asian: /japanese|sushi|ramen|chinese|thai|vietnam|korean|asian|noodle|poke|hawaiian|filipino|dim_sum|dumpling|malaysian|indonesian|taiwan/,
  indian: /indian|pakistani|nepal|himalayan/, african: /african|ethiopian/, mediterranean: /mediterranean|greek|middle_eastern|halal|falafel|turkish|lebanese/,
  barbecue: /barbecue|smokehouse/, seafood: /seafood|fish/, bar: /bar$|bar_|pub$|tavern|brew|beer|lounge|winery|wine|distill|cocktail/,
});
const familyOf = (category) => FAMILIES.find(([, kinds]) => kinds.test(String(category || '')))?.[0];
// A machine or a counter inside somebody else's shop: its listing says nothing about whether the shop itself is listed.
const INSIDE_A_SHOP = /\b(coinstar|coin ?cloud|coinme|coinflip|bitcoin|athena|rockitcoin|libertyx|redbox|dvdxpress|western union|money ?gram|ria money|ecoatm|atms?|blue rhino|amerigas|(tank|propane) exchange|(amazon|ups|fedex|usps|dhl)( \w+)? (hub|locker|lockers|counter|access point|drop ?box|drop ?off|ship ?center|onsite)|air ?serv|primo water|glacier water|key ?me|minutekey|rug doctor|electrify america|ev ?go|chargepoint|tesla|supercharger|blink charging|krispy krunchy|champs chicken|chester'?s (chicken|fried)|hunt brothers)\b/i;

/**
 * Is this listing the permit's shop? By its name anywhere near; or by one telling word in it ("Fall City Grocery" and
 * "Fall City Market"), at the permit's own number or, when its kind fits, next to it. Leans to yes: a missing pin costs
 * less than a second one.
 */
function isListing(permit, listing, named) {
  const fit = nameFit(permit, listing);
  const beside = listing.m == null || listing.m <= AT_ADDRESS_M || listing.house_num === permit.house_num;
  if (fit === 2) {
    // A chain's other branch down the road: it has its own permit in the same list, at its own number.
    const otherBranch = !beside && listing.house_num && listing.house_num !== permit.house_num
      && named?.some((other) => other.source === permit.source && other.house_num === listing.house_num);
    return !otherBranch;
  }
  return fit === 1 && beside && (listing.house_num === permit.house_num || couldBeSame({ ...permit, unit: '' }, listing));
}

// A company's name instead of its shop's: "Giri's Concepts", "JMF Restaurant", "R & D Issaquah".
const COMPANY_LIKE = /\b(concepts?|group|enterprises?|ventures?|management|operations?|holdings?|investments?|partners|hospitality|retail store|petroleum|oil|stations?|energy|products|services?|properties|brands|corp|inc|llc)\b|^\p{Lu}{2,4}( \p{Lu}?\p{Ll}+)?$|^\p{L} (&|and) \p{L}\b/iu;

/** Could this listing at the permit's own address be the permit's shop under another name? */
function couldBeSame(permit, listing) {
  if (permit.unit && listing.unit && permit.unit !== listing.unit) return false;
  if (BANKING.test(permit.category)) return BANKING.test(String(listing.category || ''));
  const { group } = listing;
  const category = String(listing.category || '');
  if (SELLS.has(permit.category)) {
    // A grocery's or a liquor store's permit isn't the taqueria's next door; a deli may be the same shop.
    if (['food_drink', 'coffee'].includes(group)) return !familyOf(category) || familyOf(category) === 'sandwich';
    return ['groceries', 'other', 'health'].includes(group) || (group === 'auto' && FUEL.test(category)) || (group === 'shops' && !OTHER_GOODS.test(category));
  }
  if (['food_drink', 'coffee', 'groceries', 'other'].includes(group) || (group === 'auto' && FUEL.test(category))) return true;
  // A theatre's, a gym's or a department store's own bar.
  return !permit.unit && (group === 'fitness' || group === 'shops');
}

/**
 * Is this listing at the permit's address another business, though its kind would fit? Its own name has its own permit in
 * the same list, it serves something else, or the permit names a unit of a building with several businesses. One shop
 * after another in the same spot looks like that too, so where only one listing would fit it has to serve something else.
 */
function isAnother(permit, listing, { named, rivals, businesses }) {
  if (COMPANY_LIKE.test(permit.name)) return false;
  const [mine, theirs] = [familyOf(permit.category), familyOf(listing.category)];
  const differ = mine && theirs ? mine !== theirs : SELLS.has(permit.category) !== ['groceries', 'shops', 'auto'].includes(listing.group);
  const itsOwn = named?.some((other) => other.source === permit.source && nameFit(permit, other) < 2);
  if (itsOwn && (differ || rivals >= 2) && !SELLS.has(permit.category)) return true;
  if (businesses < SEVERAL) return false;
  return (mine && theirs && differ) || Boolean(permit.unit && !SELLS.has(permit.category));
}

// Kinds of listing that show their address is a place people visit. Trades, offices and childcare are often at home.
const VISITED = new Set(['food_drink', 'coffee', 'groceries', 'shops', 'auto', 'beauty', 'health', 'fitness', 'pets']);

// Of those, the kinds many people run from home: one alone doesn't show that its address is a place of business.
const OFTEN_AT_HOME = /(?<!tanning_)salon|barber|beauty|cosmet|makeup|hair|nail|lash|skin|tattoo|massage|spa$|groom|pet_(sit|train|board|care|breed)|kennel|trainer|yoga|therap|counsel|psych|acupunct|chiropract|naturopath|midwi|nutrition|wellness|detailing|towing/;

// A listing of one of these says its address is lived in, or not open to everyone.
const NOT_FOR_VISITORS = new RegExp(['retire', 'assisted_living', 'nursing', 'senior_citizen', 'hospice', 'apartment', 'condominium', 'housing',
  'mobile_home', 'rv_park', 'campground', 'holiday_rental', 'cottage', 'bed_and_breakfast', 'farm$', 'school', 'day_care', 'child_care',
  'college_university', 'campus', 'hospital$', 'religious_organization', 'church', 'jail', 'military', 'shelter', 'corporate'].join('|'));
// One of these at the address: the shops there are past an airport's gate, or kitchens that rent by the hour.
const BEHIND_A_DOOR = (listing) => /^air(port|line)s?$/.test(listing.category) || /\b(commissary|kitchen (space|rental)|(shared|ghost|cloud|commercial) ?kitchens?)\b/i.test(listing.name || '');
// A licence at a self storage is for a locker, unless shops are there too.
const RENTS_LOCKERS = (listing) => /storage/.test(listing.category) || /\bstorage\b/i.test(listing.name || '');

// ---------------------------------------------------------------- the build step

const readRows = async function* readRows(file) {
  for await (const line of lines(fs.createReadStream(file))) if (line) yield JSON.parse(line);
};

const writeRows = (file, rows) => fs.writeFileSync(file, rows.length ? `${rows.map((row) => JSON.stringify(row)).join('\n')}\n` : '');

/** Checks 3 and 4 for one state's permits, against its registry file: a point and a land use for each, or why not. */
const placeSql = (registryFile, permitsFile) => {
  const toOwn = (lat, lng) => metresSql('c.own_lat', 'c.own_lng', lat, lng);
  return `
    CREATE TEMP TABLE cand AS SELECT *, split_part(street_norm, '|', 2) AS street_name
      FROM read_json(${literal(permitsFile)}, format='newline_delimited', columns={
        rid: 'BIGINT', problem: 'VARCHAR', shop_name: 'VARCHAR', kind: 'VARCHAR', unit: 'VARCHAR', squash: 'VARCHAR', words: 'VARCHAR[]',
        zip5: 'VARCHAR', house_num: 'VARCHAR', street_norm: 'VARCHAR', own_lat: 'DOUBLE', own_lng: 'DOUBLE'});
    CREATE TEMP TABLE nad AS SELECT zip5, house_num, street_norm, split_part(street_norm, '|', 2) AS street_name, lat, lng, quality,
        "use" AS land_use
      FROM read_parquet(${literal(registryFile)}) WHERE zip5 IN (SELECT DISTINCT zip5 FROM cand);
    INSERT INTO permit_places BY NAME
      WITH zips AS (
        SELECT zip5, quantile_cont(lat, 0.01) AS south, quantile_cont(lat, 0.99) AS north,
          quantile_cont(lng, 0.01) AS west, quantile_cont(lng, 0.99) AS east FROM nad GROUP BY zip5
      ),
      own AS (
        SELECT c.rid, coalesce(${toOwn('greatest(z.south, least(z.north, c.own_lat))', 'greatest(z.west, least(z.east, c.own_lng))')} <= ${NEAR_ZIP_M}, FALSE) AS in_zip
        FROM cand c LEFT JOIN zips z USING (zip5)
      ),
      possible AS (
        SELECT c.rid, n.lat, n.lng, n.quality, n.land_use, n.street_norm = c.street_norm AS written_alike, ${toOwn('n.lat', 'n.lng')} AS from_own_m
        FROM cand c JOIN nad n ON n.zip5 = c.zip5 AND n.house_num = c.house_num AND ${sameRoadSql('n', 'c')}
      ),
      picked AS (
        SELECT *, count(*) OVER (PARTITION BY rid) AS choices,
          bool_or(land_use = 'residential') OVER (PARTITION BY rid) AS any_home,
          bool_or(land_use IN ('commercial', 'mixed')) OVER (PARTITION BY rid) AS any_business
        FROM possible
        QUALIFY row_number() OVER (PARTITION BY rid ORDER BY written_alike DESC, from_own_m NULLS LAST, lat, lng) = 1
      ),
      -- The registry has a few points in the wrong place: far from every near number on the same street.
      block AS (
        SELECT p.rid, count(*) AS numbers, min(${metresSql('p.lat', 'p.lng', 'n.lat', 'n.lng')}) AS point_m
        FROM picked p JOIN cand c USING (rid) JOIN nad n ON n.zip5 = c.zip5 AND n.house_num <> c.house_num AND ${sameRoadSql('n', 'c')}
          AND abs(try_cast(n.house_num AS BIGINT) - try_cast(c.house_num AS BIGINT)) <= ${BLOCK_NUMBERS}
        GROUP BY p.rid
      ),
      street AS (
        SELECT c.rid, min(${toOwn('n.lat', 'n.lng')}) AS street_m
        FROM cand c JOIN nad n ON n.zip5 = c.zip5 AND ${sameRoadSql('n', 'c')} GROUP BY c.rid
      ),
      judged AS (
        SELECT c.*, t.street_m, p.lat AS reg_lat, p.lng AS reg_lng, p.from_own_m, p.any_home, p.any_business, o.in_zip,
          p.rid IS NOT NULL AND p.quality <> 'geocoded' AND (p.written_alike OR p.choices = 1)
            AND NOT coalesce(b.numbers >= 3 AND b.point_m > ${OFF_BLOCK_POINT_M}, FALSE) AS on_record
        FROM cand c JOIN own o USING (rid) LEFT JOIN picked p USING (rid) LEFT JOIN block b USING (rid) LEFT JOIN street t USING (rid)
      )
      SELECT rid, shop_name, kind, unit, squash, words, zip5, house_num, street_norm, on_record,
        CASE WHEN any_business THEN 'business' WHEN any_home THEN 'residential' ELSE 'unknown' END AS land_use,
        CASE WHEN on_record THEN reg_lat WHEN in_zip THEN own_lat END AS lat,
        CASE WHEN on_record THEN reg_lng WHEN in_zip THEN own_lng END AS lng,
        CASE WHEN problem IS NOT NULL THEN problem
             WHEN any_home AND NOT any_business THEN 'residential'
             WHEN on_record AND in_zip AND from_own_m > ${POINTS_AGREE_M} THEN 'points_disagree'
             WHEN NOT on_record AND street_m > ${NEAR_STREET_M} THEN 'points_disagree'
             WHEN NOT on_record AND NOT in_zip THEN 'address_not_on_record' END AS problem
      FROM judged;
    DROP TABLE nad; DROP TABLE cand;`;
};

// Cells at least as wide as SAME_SHOP_M everywhere but the far north of Alaska: a shop's listing is in its permit's
// cell or one beside it.
const CELL_LAT = 250;
const CELL_LNG = 150;
const cellSql = (lat, lng) => `CAST(floor(${lat} * ${CELL_LAT}) AS INTEGER) AS cy, CAST(floor(${lng} * ${CELL_LNG}) AS INTEGER) AS cx`;

/** Every listing in a cell a permit reaches, or at a permit's own number and ZIP: read from `shown` once, for all states. */
const spotsSql = `
    CREATE TABLE here AS SELECT * FROM candidates WHERE problem IS NULL;
    CREATE TABLE reach AS SELECT rid, cy + dy AS cy, cx + dx AS cx
      FROM (SELECT rid, ${cellSql('lat', 'lng')} FROM here), (VALUES (-1), (0), (1)) a(dy), (VALUES (-1), (0), (1)) b(dx);
    CREATE TABLE spots AS
      WITH listings AS (
        SELECT s.g, s.name, s.brand, s.category_code, s.street_raw AS street, s.city, s.state, s.zipcode AS zip5, s.lat_raw AS lat, s.lng_raw AS lng,
          coalesce(s.open_status, 'open') <> 'closed' AS live, s.home_like,
          s.home_like_guessed AS guessed, regexp_extract(coalesce(s.street_raw, ''), '^\\s*0*(\\d+)', 1) AS house_num, ${cellSql('s.lat_raw', 's.lng_raw')}
        FROM shown s WHERE s.has_place_listing
      ),
      near AS (
        SELECT l.* FROM listings l SEMI JOIN (SELECT DISTINCT cy, cx FROM reach) r ON r.cy = l.cy AND r.cx = l.cx
        UNION
        SELECT l.* FROM listings l SEMI JOIN (SELECT DISTINCT zip5, house_num FROM here) h ON h.zip5 = l.zip5 AND h.house_num = l.house_num
      )
      SELECT n.*, coalesce(k.grp, 'other') AS grp, lower(regexp_replace(regexp_replace(strip_accents(n.name), '^the\\s+', '', 'i'), '[^A-Za-z0-9]', '', 'g')) AS squash,
        list_filter(string_split_regex(lower(strip_accents(regexp_replace(n.name, '[.''’]', '', 'g'))), '[^a-z0-9]+'), lambda w: length(w) >= 3 OR regexp_full_match(w, '\\d\\d')) AS words
      -- A cash machine, a church or a school is never on the map: it can't be the shop's listing.
      FROM near n LEFT JOIN kinds k ON k.code = n.category_code WHERE n.category_code IS NULL OR k.grp IS NOT NULL;`;

/** One state's permits still in, with the listings that could be the same shop and how many visited places are beside them. */
const besideSql = (state, pairsFile, permitsFile, namedFile) => `
    CREATE TEMP TABLE mine AS SELECT * FROM here WHERE state = ${literal(state)};
    CREATE TEMP TABLE beside AS SELECT * FROM (
        SELECT p.rid, s.g, ${metresSql('p.lat', 'p.lng', 's.lat', 's.lng')} AS m
        FROM mine p JOIN reach r USING (rid) JOIN spots s ON s.cy = r.cy AND s.cx = r.cx
      ) WHERE m <= ${SAME_SHOP_M}
      UNION
      -- A listing at the same number in the same ZIP whose pin is somewhere else, or missing.
      SELECT p.rid, s.g, ${metresSql('p.lat', 'p.lng', 's.lat', 's.lng')}
        FROM mine p JOIN spots s ON s.zip5 = p.zip5 AND s.house_num = p.house_num;
    COPY (
      SELECT b.rid, s.g, s.name, s.brand, s.category_code AS category, s.grp AS "group", s.street, s.house_num, s.city, s.zip5, s.live, s.home_like, s.guessed, round(b.m) AS m
      FROM beside b JOIN mine p USING (rid) JOIN spots s ON s.g = b.g
      WHERE s.house_num = p.house_num OR left(s.squash, 4) = left(p.squash, 4) OR list_has_any(s.words, p.words)
        OR jaro_winkler_similarity(s.squash, p.squash) >= 0.88
      ORDER BY b.rid, b.m, s.name, s.g
    ) TO ${literal(pairsFile)} (FORMAT JSON);
    COPY (
      SELECT p.rid, p.g, p.listed, p.source, p.source_id, p.shop_name AS name, p.kind AS category, p.permit_proof AS proof, p.unit, p.street, p.city, p.zip5,
        p.house_num, p.street_norm, p.lat, p.lng, p.land_use, p.on_record,
        -- By address, so one yard with five businesses on it doesn't make its neighbour a place of business.
        count(DISTINCT nullif(s.house_num, '')) FILTER (WHERE b.m <= ${NEARBY_M} AND s.live AND NOT s.home_like AND list_contains([${[...VISITED].map(literal).join(', ')}], s.grp)) AS storefronts
      FROM mine p LEFT JOIN beside b USING (rid) LEFT JOIN spots s ON s.g = b.g
      GROUP BY ALL ORDER BY p.rid
    ) TO ${literal(permitsFile)} (FORMAT JSON);
    COPY (SELECT n.* FROM named n SEMI JOIN beside b USING (g) ORDER BY ALL) TO ${literal(namedFile)} (FORMAT JSON);`;

/** Check 4: is the permit's address shown to be a place of business? */
function isBusinessAddress(permit, atAddress) {
  if (permit.proof === 'permit') return true;
  // A registry has a farm or a workshop with a house on it as commercial too, so for a licence some people hold at home
  // there has to be another storefront as well.
  if (permit.land_use === 'business' && (permit.proof !== 'same_address' || permit.storefronts)) return true;
  if (permit.proof === 'land_use') return false;
  const live = atAddress.filter((listing) => listing.live && !listing.home_like);
  const shops = live.filter((listing) => VISITED.has(listing.group) && !NOT_FOR_VISITORS.test(listing.category));
  const shopThere = shops.length >= 2 || shops.some((listing) => !OFTEN_AT_HOME.test(listing.category));
  if (permit.proof === 'same_address' || live.some((listing) => NOT_FOR_VISITORS.test(listing.category))) return shopThere;
  return shopThere || permit.storefronts >= NEARBY_STOREFRONTS[permit.proof];
}

const metres = (a, b) => {
  const rad = Math.PI / 180;
  return 6371000 * Math.hypot((b.lat - a.lat) * rad, (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad));
};

/** One pin per place: the permits several lists hold for one shop fold into the first list's (SOURCE_ORDER). */
function onePerPlace(permits) {
  const sorted = [...permits].sort((a, b) => orderOf(a.source) - orderOf(b.source) || (a.source_id < b.source_id ? -1 : 1));
  const kept = new Map();
  const cells = new Map();
  const cellOf = (point, dy = 0, dx = 0) => `${Math.floor(point.lat * CELL_LAT) + dy}|${Math.floor(point.lng * CELL_LNG) + dx}`;
  for (const permit of sorted) {
    const beside = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].flatMap((dx) => cells.get(cellOf(permit, dy, dx)) || []));
    const twin = kept.get(permit.g) || beside.find((other) => metres(permit, other) <= SAME_SHOP_M
      && (nameFit(permit, other) === 2 || (nameFit(permit, other) === 1 && metres(permit, other) <= AT_ADDRESS_M) || (sameHouse(permit, other) && couldBeSame(permit, { ...other, group: groupOf([other.category]) }))));
    if (twin) {
      // "Food and drink" from the inspection, "Bar" from the liquor licence.
      if (SERVES.has(permit.category) && ['food_and_drink', 'restaurant_or_bar'].includes(twin.category) && permit.category !== 'food_and_drink') {
        twin.category = permit.category;
      }
      continue;
    }
    kept.set(permit.g, permit);
    const cell = cellOf(permit);
    if (!cells.has(cell)) cells.set(cell, []);
    cells.get(cell).push(permit);
  }
  return [...kept.values()];
}

/** The columns of a pinned row that come from the permit, as SQL over `s` (table shown) and `p` (the pin and its permit). */
const FROM_PERMIT = {
  name: 'p.shop_name', brand: 'NULL', source: 'p.source', category_code: 'p.pin_kind', categories: '[p.pin_kind]',
  street: 'p.pin_street', street_raw: 'p.pin_street', city: 'p.city', state: 'p.state', zipcode: 'p.zip5',
  lat: 'p.lat', lng: 'p.lng', lat_raw: 'p.lat', lng_raw: 'p.lng', home_like: 'FALSE', address_status: "CASE WHEN p.on_record THEN 'verified' END",
  owned_website: 'p.website', any_website: 'p.website', website_domain: 'p.website_domain', source_date: 'p.source_date',
  reg_source: 'p.source', reg_source_id: 'p.source_id', reg_kind: 'p.reg_kind', reg_status: 'p.reg_status', reg_since: 'p.reg_since',
  reg_licence: 'p.reg_licence', reg_identifiers_json: 'p.reg_identifiers_json', reg_facts_json: 'p.reg_facts_json',
};

/** What a listing shown after all gets back: its own address and point. */
const ITS_OWN = { street: 's.street_raw', lat: 's.lat_raw', lng: 's.lng_raw', home_like: 'FALSE', address_status: 's.address_status_raw' };

/**
 * The step's parts, in the order build.cjs runs them:
 *   keep()       once `rows` is loaded: sets aside the allowed permits, and reads the names people have.
 *   place()      for each state while its registry file is here (validateRowAddresses): checks 2 and 3.
 *   groups()     while `ties` is still there: which business each permit is part of.
 *   onlyPeople() once `grouped` is made: the listings that are a person's name and nothing else, as `only_people`.
 *   pin()        once `shown` is made: check 4 and the listings beside it, then the pins themselves, on `shown`.
 */
function storefrontPins({ run, workDir, log }) {
  const dir = path.join(workDir, 'storefronts');
  const file = (name) => path.join(dir, name);
  const people = { given: new Set(), family: new Set() };
  let states = 0;

  async function keep() {
    fs.mkdirSync(dir, { recursive: true });
    await run(`
      CREATE TABLE permits AS SELECT rid, source, source_id, name, street, city, state, zip5, website, website_domain, source_date,
          reg_kind, reg_status, reg_since, reg_licence, reg_identifiers_json, reg_facts_json, permit_category, permit_proof, permit_lat, permit_lng
        FROM rows WHERE permit_category IS NOT NULL AND NOT is_individual AND state IS NOT NULL AND zip5 IS NOT NULL AND street IS NOT NULL
          AND source_date >= current_date - ${SEEN_DAYS};
      CREATE TABLE permit_places (rid BIGINT, shop_name VARCHAR, kind VARCHAR, unit VARCHAR, squash VARCHAR, words VARCHAR[], zip5 VARCHAR,
        house_num VARCHAR, street_norm VARCHAR, on_record BOOLEAN, land_use VARCHAR, lat DOUBLE, lng DOUBLE, problem VARCHAR);
      COPY (
        WITH people AS (SELECT upper(strip_accents(name)) AS name FROM rows WHERE is_individual),
          firsts AS (SELECT regexp_extract(name, '^([A-Z''-]{2,})\\s', 1) AS word, count(*) AS n FROM people GROUP BY 1),
          lasts AS (SELECT regexp_extract(name, '\\s([A-Z''-]{2,})$', 1) AS word, count(*) AS n FROM people GROUP BY 1)
        SELECT 'given' AS part, word FROM firsts WHERE word <> '' AND n >= (SELECT greatest(3, count(*) * ${GIVEN_NAME_SHARE}) FROM people)
        UNION ALL
        SELECT 'family', word FROM lasts WHERE word <> '' AND n >= (SELECT greatest(3, count(*) * ${FAMILY_NAME_SHARE}) FROM people)
      ) TO ${literal(file('people.ndjson'))} (FORMAT JSON);
    `, { threads: 2 });
    for await (const { part, word } of readRows(file('people.ndjson'))) people[part].add(word);
  }

  async function place(state, registryFile) {
    // Without the names people have, a person's name can't be told from a shop's: no pins at all.
    if (!people.given.size || !people.family.size) return;
    await run(`COPY (SELECT rid, source, name, street, city, zip5, permit_category AS category, permit_lat AS own_lat, permit_lng AS own_lng
      FROM permits WHERE state = ${literal(state)} ORDER BY rid) TO ${literal(file('raw.ndjson'))} (FORMAT JSON);`);
    const read = [];
    for await (const row of readRows(file('raw.ndjson'))) {
      const name = displayName(row.name, row.source);
      const key = compactKey(firstAddress(row.street), row.zip5, state);
      const noStreet = !key || homeLike({ address: row.street, kind: 'liquor_licence' }) || /various|locations?\b|mobile/i.test(row.street);
      const problem = name ? nameProblem(row.name) || (isPersonName(name, people) && 'person') || (noStreet && 'not_a_street_address') || null : 'no_name';
      read.push({
        rid: row.rid, problem, ...(problem ? {} : {
          shop_name: name, kind: kindOf(row.category, name), unit: unitOf(row.street, state, row.zip5), squash: squashed(name),
          words: firstWords(name, row.city), ...key, own_lat: row.own_lat, own_lng: row.own_lng,
        }),
      });
    }
    if (!read.length) return;
    states += 1;
    writeRows(file('norm.ndjson'), read);
    await run(placeSql(registryFile, file('norm.ndjson')), { threads: 2 });
  }

  const groups = () => run('CREATE TABLE permit_groups AS SELECT p.rid, coalesce(t.g, p.rid) AS g FROM permits p LEFT JOIN ties t USING (rid);');

  /**
   * Listings that are a person's name and nothing else: no kind, brand, phone, opening hours, store page or website of
   * their own, at most a page on Facebook or the like. Nothing says there is a shop, and the street on such a page is
   * often the person's home, so step 5 shows none and gives them no pin (07-data-design.md, 8.3).
   */
  async function onlyPeople() {
    await run(`COPY (SELECT g, name FROM grouped WHERE has_place_listing AND category_code IS NULL AND coalesce(len(categories), 0) = 0
        AND brand IS NULL AND place_phone_e164 IS NULL AND website_domain IS NULL AND hours_json IS NULL AND store_url IS NULL
      ) TO ${literal(file('bare.ndjson'))} (FORMAT JSON);`);
    const found = [];
    for await (const { g, name } of readRows(file('bare.ndjson'))) if (isPersonName(name, people)) found.push({ listing: g });
    writeRows(file('only-people.ndjson'), found);
    await run(`CREATE TABLE only_people AS SELECT * FROM read_json(${literal(file('only-people.ndjson'))}, format='newline_delimited',
      columns={listing: 'BIGINT'});`);
    log(`listings that are only a person's name, shown with no street and no pin: ${found.length}`);
  }

  async function pin() {
    await run(`
      CREATE TABLE candidates AS SELECT g.g, s.has_place_listing AS listed, p.*, l.* EXCLUDE (rid, zip5)
        FROM permits p JOIN permit_places l USING (rid) JOIN permit_groups g USING (rid) JOIN shown s USING (g)
        WHERE s.not_commercial_kind IS NULL AND s.open_status IS DISTINCT FROM 'closed'
          AND CASE WHEN s.has_place_listing THEN s.home_like_guessed ELSE NOT s.is_individual END;
      CREATE TABLE named AS SELECT DISTINCT g.g, p.source, p.name, regexp_extract(p.street, '^\\s*0*(\\d+)', 1) AS house_num FROM permits p JOIN permit_groups g USING (rid) JOIN shown s USING (g)
        WHERE s.has_place_listing;
      DROP TABLE permits; DROP TABLE permit_places; DROP TABLE permit_groups;
      COPY (SELECT DISTINCT category_code AS code FROM shown WHERE has_place_listing AND category_code IS NOT NULL) TO ${literal(file('codes.ndjson'))} (FORMAT JSON);
    `);
    const kinds = [];
    for await (const { code } of readRows(file('codes.ndjson'))) kinds.push({ code, grp: groupOf([code]) });
    writeRows(file('kinds.ndjson'), kinds);
    await run(`CREATE TABLE kinds AS SELECT * FROM read_json(${literal(file('kinds.ndjson'))}, format='newline_delimited', columns={code: 'VARCHAR', grp: 'VARCHAR'});
      ${spotsSql}`, { threads: 2 });

    const report = { states, unlisted_permits: 0, pinned: 0, by_source: {}, refused: {}, listings_shown: 0 };
    for (const row of rowsOf(await run("SELECT coalesce(problem, '') AS problem, count(*) AS n FROM candidates WHERE NOT listed GROUP BY 1 ORDER BY 1"))) {
      report.unlisted_permits += row.n;
      if (row.problem) report.refused[row.problem] = row.n;
    }
    const refuse = (why, n = 1) => { report.refused[why] = (report.refused[why] || 0) + n; };
    const pins = [];
    const proved = new Map(); // a listing's group -> the key of its address
    for (const { state } of rowsOf(await run('SELECT DISTINCT state FROM here ORDER BY state'))) {
      await run(besideSql(state, file('pairs.ndjson'), file('permits.ndjson'), file('named.ndjson')), { threads: 2 });
      const listings = new Map();
      for await (const { rid, ...listing } of readRows(file('pairs.ndjson'))) {
        if (INSIDE_A_SHOP.test(listing.name || '')) continue;
        if (!listings.has(rid)) listings.set(rid, []);
        listings.get(rid).push({ ...listing, unit: unitOf(listing.street, state, listing.zip5) });
      }
      // The permits that carry a listing's own name: the ones the build joined to it, and the ones found here.
      const namedBy = new Map();
      const name = (g, permit) => namedBy.set(g, [...(namedBy.get(g) || []), permit]);
      for await (const { g, ...permit } of readRows(file('named.ndjson'))) name(g, permit);
      const unlisted = [];
      const kitchens = new Map();
      const houseOf = (permit) => [permit.source, permit.zip5, permit.house_num, permit.street_norm].join('|');
      const forGuessed = [];
      for await (const permit of readRows(file('permits.ndjson'))) {
        const near = listings.get(permit.rid) || [];
        const same = near.filter((listing) => (permit.listed ? listing.g === permit.g : isListing(permit, listing, namedBy.get(listing.g))));
        for (const listing of same) if (listing.guessed) forGuessed.push([permit, listing]);
        if (permit.listed) continue;
        for (const listing of same) name(listing.g, permit);
        if (same.length) { refuse('already_listed'); continue; }
        unlisted.push(permit);
        kitchens.set(houseOf(permit), (kitchens.get(houseOf(permit)) || new Set()).add(squashed(permit.name)));
      }
      /** What is listed at a permit's address, and why the address shows no storefront of its own, if it doesn't. */
      const lookAround = (permit) => {
        const atAddress = (listings.get(permit.rid) || [])
          .map((listing) => ({ ...listing, key: compactKey(listing.street, listing.zip5 || permit.zip5, state) }))
          .filter(({ key, m }) => sameHouse(permit, key) || (key?.house_num === permit.house_num && m != null && m <= AT_ADDRESS_M));
        const live = atAddress.filter((listing) => listing.live && !listing.home_like);
        const businesses = live.filter((listing) => VISITED.has(listing.group)).length;
        const inside = live.some(BEHIND_A_DOOR) || (businesses < SEVERAL && live.some(RENTS_LOCKERS));
        const shared = (kitchens.get(houseOf(permit))?.size || 0) >= SHARED_KITCHEN;
        return { atAddress, businesses, problem: (inside && 'inside_another_place') || (shared && 'shared_kitchen') || null };
      };
      for (const [permit, listing] of forGuessed) {
        const key = compactKey(listing.street, listing.zip5, state);
        if (proved.has(listing.g) || !key || !sameHouse(permit, key)) continue;
        const { atAddress, problem } = lookAround(permit);
        if (problem || !isBusinessAddress(permit, atAddress)) continue;
        proved.set(listing.g, permitKey({ ...key, unit: listing.unit }));
        report.listings_shown += 1;
      }
      const passed = [];
      for (const permit of unlisted) {
        const { atAddress, businesses, problem } = lookAround(permit);
        const fitting = atAddress.filter((listing) => listing.live && couldBeSame(permit, listing));
        const rivals = fitting.filter((listing, i) => !fitting.slice(0, i).some((other) => nameFit(listing, other))).length;
        const stillFits = fitting.filter((listing) => (permit.unit && listing.unit === permit.unit)
          || !isAnother(permit, listing, { named: namedBy.get(listing.g), rivals, businesses }));
        if (problem) refuse(problem);
        else if (stillFits.length) refuse('may_be_listed');
        else if (!isBusinessAddress(permit, atAddress)) refuse('not_shown_commercial');
        else passed.push(permit);
      }
      const kept = onePerPlace(passed);
      if (passed.length > kept.length) refuse('same_place_as_another', passed.length - kept.length);
      for (const permit of kept) {
        report.by_source[permit.source] = (report.by_source[permit.source] || 0) + 1;
        pins.push({ rid: permit.rid, pin_kind: permit.category, pin_street: displayStreet(permit.street), permit_key: permitKey(permit) });
      }
    }
    report.pinned = pins.length;
    writeRows(file('pins.ndjson'), pins);
    writeRows(file('proved.ndjson'), [...proved].map(([g, key]) => ({ g, permit_key: key })));
    await run(`
      CREATE TABLE pins AS SELECT c.* REPLACE (coalesce(c.city, (SELECT mode(s.city) FROM shown s
          WHERE s.has_place_listing AND s.state = c.state AND s.zipcode = c.zip5 AND s.city <> upper(s.city))) AS city), p.* EXCLUDE (rid)
        FROM candidates c JOIN read_json(${literal(file('pins.ndjson'))}, format='newline_delimited',
        columns={rid: 'BIGINT', pin_kind: 'VARCHAR', pin_street: 'VARCHAR', permit_key: 'VARCHAR'}) p USING (rid);
      CREATE TABLE shown_with_pins AS SELECT s.* REPLACE (
          ${Object.entries(FROM_PERMIT).map(([column, sql]) => `CASE WHEN p.g IS NOT NULL THEN ${sql}${
    ITS_OWN[column] ? ` WHEN v.g IS NOT NULL THEN ${ITS_OWN[column]}` : ''} ELSE s.${column} END AS ${column}`).join(',\n          ')}
        ), coalesce(p.permit_key, v.permit_key) AS permit_key
        FROM shown s LEFT JOIN pins p USING (g) LEFT JOIN read_json(${literal(file('proved.ndjson'))}, format='newline_delimited',
          columns={g: 'BIGINT', permit_key: 'VARCHAR'}) v USING (g);
      DROP TABLE shown; ALTER TABLE shown_with_pins RENAME TO shown;
      DROP TABLE pins; DROP TABLE candidates; DROP TABLE named; DROP TABLE kinds; DROP TABLE here; DROP TABLE reach; DROP TABLE spots;
    `, { threads: 2 });
    fs.rmSync(dir, { recursive: true, force: true });
    log(`storefronts from permits: ${JSON.stringify(report)}`);
    return report;
  }

  return { keep, place, groups, onlyPeople, pin };
}

module.exports = { storefrontPins, nameProblem, isPersonName, displayName, displayStreet, firstAddress, kindOf, nameFit };
