'use strict';

/**
 * How typed words are read when someone looks for a business: one set of rules for the suggestions (suggest.js), the
 * business map's list (search.js), the OpenStreetMap layer (osmFallback.js), the businesses on Pantopus
 * (businessDiscovery/textSearch.js) and Pulse, so the same words find the same places everywhere.
 *
 * A search is a list of terms and every one must be found. A term is a list of forms and any one of them will do: the
 * word itself with its usual endings ("painters" finds Painter and Painting), words that mean the same ("bbq" finds
 * Barbecue, "tacos" finds Mexican) and a street word's other spelling ("St" finds Street, "NE" finds Northeast).
 *
 * Forms are looked for in folded text with a space at each end: 'barbecu' is the start of a word and 'pho ' a whole
 * one. A short word is only ever a whole word, because its longer look-alikes are something else: near Vancouver "pho"
 * as a start was 24 noodle shops among 236 photographers, and "car" found carpets and care homes.
 *
 * Pure: no database and no file, so the reading threads (readsWorker.js) use it too.
 */

const { fold } = require('../businessCatalog/format');

const MAX_TERMS = 6;
const MAX_FORMS = 14;
// As much of a typed text as is read. A longer one is no name and no kind, and every word of it is work.
const MOST_TYPED = 100;

// Longer words that begin like these are something else ("Parker", "Washington", "Portland", "Bankruptcy").
const WHOLE = new Set(['bank', 'bell', 'book', 'camp', 'card', 'care', 'cart', 'cell', 'cook', 'deli', 'east', 'fair',
  'farm', 'hand', 'hard', 'home', 'jack', 'john', 'king', 'land', 'main', 'mark', 'mart', 'mill', 'north', 'pain',
  'park', 'poke', 'port', 'pump', 'rest', 'sand', 'seat', 'shop', 'sign', 'south', 'star', 'taco', 'wash', 'well',
  'west']);

/**
 * Kinds of business said in different words. Each word or phrase in a row finds all the others in it. '*' ends the
 * start of a word; anything else is whole.
 */
const KINDS = [
  // Food and drink
  ['bbq', 'barbecue', 'barbeque', 'bar b q', 'bar b que', 'smokehouse'],
  ['coffee', 'cafe', 'caffe', 'espresso', 'coffeehouse'],
  // A cuisine is linked as its restaurants: "Japanese Auto Repair" isn't sushi.
  ['taco', 'taqueria', 'mexican restaurant', 'texmex restaurant', 'burrito*'],
  ['sushi', 'sashimi', 'japanese restaurant'],
  ['pho', 'vietnamese restaurant', 'banh mi'],
  ['dim sum', 'szechuan', 'sichuan', 'cantonese', 'chinese restaurant'],
  ['curry', 'tandoori', 'indian restaurant'],
  ['gyro*', 'greek restaurant', 'mediterranean restaurant'],
  ['falafel', 'shawarma', 'kebab*', 'mediterranean restaurant', 'middle eastern restaurant', 'lebanese restaurant'],
  ['pasta', 'trattoria', 'ristorante', 'italian restaurant'],
  ['pizza', 'pizzeria*', 'pizzaria*'],
  ['burger*', 'hamburger*', 'cheeseburger*'],
  ['ice cream', 'gelato', 'creamery', 'frozen yogurt', 'froyo'],
  ['donut*', 'doughnut*'],
  ['bakery', 'bakeries', 'bakehouse', 'patisserie', 'pastry', 'pastries', 'bread'],
  ['seafood', 'fish and chips', 'oyster*', 'crab'],
  ['steak*', 'chophouse'],
  ['vegan', 'vegetarian', 'plant based'],
  ['smoothie*', 'juice*', 'acai'],
  ['boba', 'bubble tea', 'milk tea'],
  ['liquor', 'spirits', 'beer wine', 'wine and spirits'],
  ['candy', 'candies', 'chocolat*', 'confection*', 'sweets'],
  ['food truck', 'food cart'],
  ['supermarket', 'grocery', 'groceries', 'grocer*'],
  ['minimart', 'mini mart', 'convenience', 'corner store'],
  ['butcher*', 'meats', 'meat market'],
  // Health
  ['vet', 'vets', 'veterinar*', 'animal hospital', 'animal clinic', 'pet clinic'],
  ['dentist', 'dental', 'dentistry'],
  ['orthodontist', 'orthodontic*'],
  ['urgent care', 'walk in clinic', 'immediate care'],
  ['optometrist', 'optometry', 'eye doctor', 'eye care', 'optician*', 'optical', 'eyewear', 'eyeglasses', 'vision'],
  ['pharmacy', 'pharmacies', 'drugstore', 'drug store', 'chemist', 'apothecary'],
  ['counselor', 'counseling', 'counselling', 'therapist', 'psychotherap*', 'mental health'],
  ['chiropractor', 'chiropractic'],
  ['pediatrician', 'pediatric*'],
  ['obgyn', 'ob gyn', 'obstetric*', 'gynecolog*', 'womens health'],
  ['massage*', 'bodywork'],
  ['acupunctur*'],
  ['nutritionist', 'nutrition*', 'dietitian'],
  ['nursing home', 'assisted living', 'senior living', 'retirement home', 'memory care'],
  ['hearing aid*', 'audiolog*'],
  // Beauty
  ['nail', 'nails', 'manicure*', 'pedicure*'],
  ['spa', 'medspa', 'day spa'],
  ['facial', 'facials', 'esthetic*', 'aesthetic*', 'skin care', 'skincare'],
  ['waxing', 'wax', 'hair removal'],
  ['lash', 'lashes', 'eyelash*'],
  ['brow', 'brows', 'eyebrow*', 'microblading'],
  ['makeup', 'cosmetics'],
  // Home
  ['electrician', 'electrical', 'electric'],
  ['handyman', 'handy man', 'home repair', 'home repairs'],
  ['maid*', 'housekeep*', 'house cleaning', 'home cleaning', 'cleaning service*'],
  ['mover', 'movers', 'moving'],
  ['hvac', 'heating', 'air conditioning', 'furnace*'],
  ['landscap*', 'lawn', 'lawn care', 'lawn mowing', 'yard work', 'yard care', 'gardener*'],
  ['exterminator*', 'pest control', 'pest'],
  ['arborist*', 'tree service', 'tree care', 'tree removal'],
  ['contractor*', 'construction', 'builder*'],
  ['remodel*', 'renovation*'],
  ['carpenter*', 'carpentry', 'woodwork*'],
  ['flooring', 'floors', 'carpet*', 'hardwood'],
  ['fence*', 'fencing'],
  ['concrete', 'masonry', 'cement'],
  ['junk removal', 'hauling', 'junk'],
  ['garbage', 'trash', 'waste', 'refuse'],
  ['laundromat*', 'laundry', 'wash and fold'],
  ['dry cleaner*', 'dry cleaning', 'dry clean'],
  ['tailor*', 'alteration*', 'seamstress', 'sewing'],
  // Cars
  ['mechanic', 'mechanics', 'auto repair', 'car repair', 'automotive repair', 'auto service', 'automotive service'],
  ['car', 'cars', 'auto*'],
  ['body shop', 'auto body', 'autobody', 'collision'],
  ['oil change', 'oil change*', 'quick lube', 'lube'],
  ['car wash', 'carwash', 'auto detail*', 'car detail*'],
  ['gas station', 'gas stations', 'gasoline', 'fueling station', 'fuel station'],
  ['ev charging', 'ev charger', 'ev station', 'charging station', 'electric car charging'],
  ['tow', 'towing', 'tow truck', 'roadside'],
  ['motorcycle*', 'motorbike*', 'powersports'],
  // Shops
  ['clothes', 'clothing', 'apparel', 'fashion', 'boutique*'],
  ['shoe*', 'footwear', 'sneaker*'],
  ['jewelry', 'jewel*', 'jewellery'],
  ['bookstore*', 'book store', 'bookshop*', 'bookseller*', 'books'],
  ['thrift*', 'second hand', 'secondhand', 'consignment', 'used clothing'],
  ['antique*', 'vintage'],
  ['florist*', 'flower*', 'floral'],
  ['toy', 'toys'],
  ['cell phone', 'mobile phone', 'phone store', 'phone shop', 'wireless', 'cellular'],
  ['hardware', 'home improvement', 'lumber'],
  ['garden center', 'garden centre', 'nursery', 'plant nursery', 'plants'],
  ['bike*', 'bicycle*', 'cycles', 'cycling'],
  ['gun', 'guns', 'firearm*', 'ammo'],
  ['dispensary', 'dispensaries', 'cannabis', 'marijuana', 'weed'],
  ['vape*', 'vapor', 'smoke shop', 'tobacco'],
  ['gift', 'gifts', 'souvenir*'],
  ['craft', 'crafts', 'hobby'],
  // Pets
  ['kennel*', 'pet boarding', 'dog boarding'],
  // Offices and services
  ['lawyer*', 'attorney*', 'law', 'legal'],
  ['accountant*', 'accounting', 'cpa', 'bookkeep*', 'tax service', 'tax preparation'],
  ['tax', 'taxes', 'tax service', 'accountant*', 'cpa'],
  ['realtor*', 'real estate', 'realty'],
  ['shipping', 'courier', 'ups store', 'fedex'],
  ['copies', 'copy', 'printing', 'print'],
  ['bank', 'banks', 'credit union'],
  // Kids, fitness, stays, going out
  ['daycare*', 'day care', 'childcare', 'child care', 'preschool*'],
  ['babysitter*', 'babysitting', 'nanny', 'nannies'],
  ['gym', 'gyms', 'fitness', 'health club'],
  ['karate', 'martial art*', 'taekwondo', 'jiu jitsu', 'judo', 'kung fu'],
  ['swim', 'swimming', 'pool', 'aquatic*'],
  ['hotel*', 'motel*', 'inn', 'lodging'],
  ['camping', 'campground*', 'campsite*', 'rv park'],
  ['movie', 'movies', 'cinema*', 'movie theater', 'movie theatre'],
  ['theater*', 'theatre*'],
  ['concert*', 'live music', 'music venue'],
  ['funeral*', 'mortuary', 'cremation*'],
];

/** Names said another way, and street words with their other spelling, read like KINDS. */
const SPELLINGS = [
  ['711', '7 11', '7 eleven', 'seven eleven'],
  ['att', 'at and t'],
  ['in and out', 'in n out'],
  ['bofa', 'bank of america'],
  ['hr block', 'h and r block'],
  ['aw', 'a and w'],
  ['dq', 'dairy queen'],
  ['kfc', 'kentucky fried chicken'],
  ['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four'], ['5', 'five'],
  ['6', 'six'], ['7', 'seven'], ['8', 'eight'], ['9', 'nine'], ['10', 'ten'],
  ['1st', '1 st', 'first'], ['2nd', '2 nd', 'second'], ['3rd', '3 rd', 'third'], ['4th', '4 th', 'fourth'],
  ['5th', '5 th', 'fifth'], ['6th', '6 th', 'sixth'], ['7th', '7 th', 'seventh'], ['8th', '8 th', 'eighth'],
  ['9th', '9 th', 'ninth'], ['10th', '10 th', 'tenth'],
  ['ave', 'avenue', 'av'],
  ['blvd', 'boulevard'],
  ['rd', 'road'],
  ['ln', 'lane'],
  ['ct', 'court'],
  ['cir', 'circle'],
  ['pkwy', 'parkway'],
  ['hwy', 'highway'],
  ['sq', 'square'],
  ['plz', 'plaza'],
  ['ter', 'terrace'],
  ['mt', 'mount'],
  ['ft', 'fort'],
  ['ctr', 'center', 'centre'],
  ['n', 'north'], ['s', 'south'], ['e', 'east'], ['w', 'west'],
  ['ne', 'northeast'], ['nw', 'northwest'], ['se', 'southeast'], ['sw', 'southwest'],
];

/** Words that also find others, which don't find them back: a barber cuts hair, but not every salon is a barber. */
const ALSO = {
  st: ['street', 'saint'],
  street: ['st'],
  saint: ['st'],
  dr: ['drive', 'doctor'],
  drive: ['dr'],
  mexican: ['taqueria', 'burrito*'],
  japanese: ['sushi', 'sashimi', 'ramen'],
  vietnamese: ['pho', 'banh mi'],
  chinese: ['dim sum', 'szechuan', 'sichuan', 'cantonese'],
  indian: ['tandoori'],
  greek: ['gyro*'],
  italian: ['pasta', 'trattoria', 'ristorante'],
  mediterranean: ['falafel', 'shawarma', 'gyro*', 'kebab*'],
  gas: ['gasoline'],
  ramen: ['noodle*'],
  noodles: ['ramen', 'pho', 'noodle*'],
  noodle: ['ramen', 'pho'],
  sandwich: ['deli', 'delicatessen', 'subs', 'hoagie*'],
  deli: ['delicatessen', 'sandwich*'],
  cake: ['cupcake*', 'bakery', 'bakeries'],
  breakfast: ['brunch', 'diner', 'pancake*', 'waffle*'],
  brunch: ['breakfast'],
  tea: ['teahouse', 'boba'],
  bar: ['pub', 'pubs', 'tavern', 'saloon', 'taproom', 'lounge', 'gastropub', 'brewpub'],
  pub: ['bar', 'bars', 'tavern', 'gastropub', 'brewpub', 'taproom', 'alehouse'],
  brewery: ['breweries', 'brewing', 'brewpub', 'taproom', 'alehouse'],
  beer: ['brewery', 'breweries', 'brewing', 'taproom', 'pub', 'pubs', 'alehouse'],
  winery: ['wineries', 'vineyard*', 'cellars'],
  wine: ['vineyard*', 'cellars'],
  restaurant: ['eatery', 'bistro', 'diner', 'steakhouse', 'gastropub'],
  food: ['restaurant', 'restaurants', 'eatery', 'diner', 'grocery'],
  market: ['grocery', 'supermarket'],
  doctor: ['dr', 'physician*', 'family practice', 'family medicine', 'primary care', 'internal medicine', 'medical clinic',
    'medical center', 'medical group', 'urgent care'],
  physician: ['doctor', 'doctors', 'family practice', 'family medicine', 'primary care', 'internal medicine'],
  clinic: ['urgent care'],
  glasses: ['eyewear', 'optical', 'optician*', 'optometr*'],
  hair: ['salon*', 'barber*', 'hairdresser*'],
  haircut: ['hair', 'barber*', 'beauty salon'],
  'hair cut': ['hair', 'barber*', 'beauty salon'],
  'hair cuts': ['hair', 'barber*', 'beauty salon'],
  hairdresser: ['hair', 'beauty salon'],
  hairstylist: ['hair', 'beauty salon'],
  salon: ['hair', 'beauty', 'hairdresser*'],
  barbershop: ['barber*'],
  drain: ['plumb*'],
  plumbing: ['plumber*'],
  painting: ['painter*'],
  cleaning: ['cleaner*', 'maid*', 'janitor*', 'housekeep*'],
  cleaner: ['maid*', 'janitor*', 'housekeep*'],
  roofing: ['roofer*'],
  cooling: ['hvac', 'air conditioning'],
  ac: ['hvac', 'air conditioning', 'air'],
  house: ['home', 'homes', 'residential'],
  renovate: ['remodel*', 'renovation*', 'contractor*'],
  photography: ['photographer*'],
  photos: ['photo', 'photograph*'],
  dog: ['pet', 'pets', 'canine'],
  cat: ['pet', 'pets', 'feline'],
  phone: ['wireless', 'cellular'],
  sports: ['sporting', 'athletic*'],
  lessons: ['lesson*', 'school', 'academy', 'instruction', 'studio'],
  classes: ['class', 'school', 'academy', 'studio'],
  shop: ['store', 'stores', 'shops', 'shopping'],
  store: ['shop', 'shops', 'stores'],
};

// A word like "shop" after a kind of business that is one already adds nothing: every pizza place is one, whatever its
// listing calls itself. It stays after the others, where it does: a pet store is not every place for pets.
const NOUNS = new Set(['shop', 'shops', 'store', 'stores', 'place', 'places', 'spot', 'spots', 'joint', 'restaurant',
  'restaurants', 'food', 'service', 'services', 'company', 'companies', 'business', 'businesses', 'office', 'offices']);
const NOT_ALONE = new Set(['car', 'cars', 'auto', 'pool', 'vision', 'swim', 'nutrition', 'law', 'waste']);
const ALONE = ['barber', 'barbers', 'breakfast', 'brunch', 'chinese', 'cleaning', 'cleaner', 'cleaners', 'dance', 'ethiopian',
  'gas', 'greek', 'hawaiian', 'indian', 'insurance', 'italian', 'japanese', 'korean', 'mediterranean', 'mexican', 'noodle',
  'noodles', 'painting', 'painter', 'painters', 'pawn', 'photography', 'plumbing', 'plumber', 'plumbers', 'ramen', 'roofing',
  'roofer', 'roofers', 'sandwich', 'sandwiches', 'storage', 'tattoo', 'tattoos', 'tea', 'thai', 'tire', 'tires',
  'vietnamese', 'yoga'];

// Said about the search, not about the place.
const HERE = /\b(?:near ?by|near me|near here|close ?by|close to me|close to here|around me|around here|in my area|in the area)\b/g;

// Dropped when the words as typed find nothing at all ("best mexican food in camas wa" is mexican, camas; "looking for a
// dog groomer" is dog, groomer).
const FILLER = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'by', 'with', 'from', 'my', 'me',
  'i', 'we', 'our', 'you', 'your', 'it', 'that', 'this', 'is', 'are', 'be', 'do', 'does', 'can', 'could', 'should', 'have',
  'has', 'any', 'some', 'where', 'what', 'whats', 'which', 'who', 'when', 'how', 'there', 'anyone', 'someone', 'anything',
  'something', 'somewhere', 'know', 'looking', 'recommend', 'recommended', 'recommendation', 'recommendations', 'suggest',
  'suggestions', 'want', 'need', 'get', 'find', 'buy', 'try', 'please', 'near', 'nearest', 'closest', 'close', 'around',
  'here', 'local', 'best', 'good', 'great', 'nice', 'favorite', 'top', 'cheap', 'affordable', 'open', 'now', 'today',
  'tonight', 'tomorrow', 'weekend', 'place', 'places', 'spot', 'spots', 'food', 'restaurant', 'restaurants', 'shop',
  'shops', 'store', 'stores', 'service', 'services', 'company', 'companies', 'business', 'businesses', 'office', 'offices',
  'llc', 'inc', 'corp', 'usa', 'us',
  // A state after its town ("tacos in austin tx").
  'ak', 'al', 'ar', 'az', 'ca', 'co', 'ct', 'dc', 'de', 'fl', 'ga', 'hi', 'ia', 'id', 'il', 'ks', 'ky', 'la', 'ma', 'md',
  'mi', 'mn', 'mo', 'ms', 'mt', 'nc', 'nd', 'ne', 'nh', 'nj', 'nm', 'nv', 'ny', 'oh', 'ok', 'pa', 'ri', 'sc', 'sd', 'tn',
  'tx', 'ut', 'va', 'vt', 'wa', 'wi', 'wv', 'wy', 'alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado',
  'connecticut', 'delaware', 'florida', 'georgia', 'hawaii', 'idaho', 'illinois', 'indiana', 'iowa', 'kansas', 'kentucky',
  'louisiana', 'maine', 'maryland', 'massachusetts', 'michigan', 'minnesota', 'mississippi', 'missouri', 'montana',
  'nebraska', 'nevada', 'ohio', 'oklahoma', 'oregon', 'pennsylvania', 'tennessee', 'texas', 'utah', 'vermont', 'virginia',
  'washington', 'wisconsin', 'wyoming', 'pr', 'vi', 'gu', 'guam']);

const apart = (text) => text.replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');

// Written this way so often that some signs have it, and too far off for the rule about mistyped words (closestWords).
const MISWRITTEN = /\brestraunt(s?)\b/g;

/** What somebody typed, as much of it as is read. */
const typedText = (raw) => String(raw ?? '').trim().slice(0, MOST_TYPED).trim();

/** The typed text folded, with letters and digits apart ("feast316" → "feast 316") and "near me" left out. */
function readQuery(raw) {
  const folded = fold(raw);
  const without = folded.replace(HERE, ' ').replace(/\s+/g, ' ').trim();
  return apart(without || folded).replace(/\s+/g, ' ').replace(MISWRITTEN, 'restaurant$1').trim();
}

/** 'bakery' and 'bakeries', 'shoe' and 'shoes': a word's one and many, singular first; the word itself when unsure. */
function oneAndMany(word) {
  if (word.length < 3 || /\d/.test(word)) return [word];
  if (/[^aeiou]ies$/.test(word) && word.length > 4) return [`${word.slice(0, -3)}y`, word];
  if (/(?:ch|sh|ss|x|z)es$/.test(word)) return [word.slice(0, -2), word];
  if (/[^su]s$/.test(word) && !/is$/.test(word) && word.length > 3) return [word.slice(0, -1), word];
  if (/(?:ch|sh|ss|x|z)$/.test(word)) return [word, `${word}es`];
  if (/[^aeiou]y$/.test(word)) return [word, `${word.slice(0, -1)}ies`];
  if (/s$/.test(word)) return [word];
  return [word, `${word}s`];
}

/** A table's word as a form: '*' the start of a word, anything else a whole one. */
const asForm = (written) => (written.endsWith('*') ? written.slice(0, -1) : `${written} `);

/** Every word and phrase the tables know → the forms it also finds. */
const ALSO_FOUND = (() => {
  const table = new Map();
  const add = (key, forms) => {
    if (!table.has(key)) table.set(key, new Set());
    for (const form of forms) table.get(key).add(form);
  };
  for (const row of [...KINDS, ...SPELLINGS]) {
    // Its own form too: 'burgers' is looked for as the start 'burger', which finds Burgerville.
    for (const written of row) add(written.replace(/\*$/, ''), row.map(asForm));
  }
  for (const [key, row] of Object.entries(ALSO)) add(key, row.map(asForm));
  return table;
})();
const STAND_ALONE = new Set([...KINDS.flat().map((written) => written.replace(/\*$/, '')), ...ALONE]
  .filter((word) => !NOT_ALONE.has(word)));
const STARTS = [...ALSO_FOUND.keys()].filter((key) => !key.includes(' ') && key.length >= 5);
// How a word goes on that begins with one they know and still means it: 'landscap' with 'ers', 'coffee' with 'shop'. Any
// other is a name of its own: Burgerville is no word for burgers, nor Thriftway for thrift shops.
const ENDING = /^(?:e|e?s|i?ers?|ors?|e?ry|ies|y|ians?|ists?|i?c?al|ics?|ings?|ed)$/;
const PLACE_ENDING = /^(?:shops?|stores?|houses?|bars?)$/;
const LONGEST_PHRASE = Math.max(...[...ALSO_FOUND.keys()].map((key) => key.split(' ').length));

/** The forms the tables give a word: as typed, as its one or many, or, half typed, as the beginning of one they know ("barbec"). */
function sameAs(word, { typing = false } = {}) {
  const out = new Set();
  for (const key of oneAndMany(word)) for (const form of ALSO_FOUND.get(key) || []) out.add(form);
  if (!out.size && word.length >= 4) {
    // The start of a word they know, or one they know with another ending ('landscapers').
    const known = (typing && STARTS.find((key) => key.startsWith(word))) || STARTS.find((key) => word.startsWith(key)
      && (PLACE_ENDING.test(word.slice(key.length)) || (STARTS_ONLY.has(key) && ENDING.test(word.slice(key.length)))));
    for (const form of (known && ALSO_FOUND.get(known)) || []) out.add(form);
  }
  return out;
}

/** The forms of the word itself: whole when it is short, the start of a word otherwise, and what its ending turns into. */
function ownForms(word, { typing = false } = {}) {
  // Half typed, it is the start of a word; once long enough to be one, what its ending turns into as well.
  if (typing) return word.length < 5 ? [word] : [word, ...ownForms(word)];
  const [one, many = one] = oneAndMany(word);
  // Two or three Chinese or Japanese signs are a word, not a short one: '東京' begins 東京ラーメン.
  if ((one.length <= 3 && /^[\x20-\x7e]+$/.test(one)) || /^\d+$/.test(word) || WHOLE.has(one)) return [...new Set([`${one} `, `${many} `])];
  // One: the start of a word ('painter' finds Painters). Many: the one as a whole word beside it, never as a start
  // ('vegas' is not vegan).
  const out = new Set(word === one ? [one, ...(many.startsWith(one) ? [] : [many])] : [`${one} `, many]);
  if (/(?:er|or)$/.test(one) && one.length >= 5) out.add(`${one.slice(0, -2)}ing `);
  if (/grapher$/.test(one)) out.add(`${one.slice(0, -2)}y `);
  if (/[^aeiou]ist$/.test(one) && one.length >= 8) out.add(`${one.slice(0, -3)}y `);
  return [...out];
}

function limited(forms) {
  // A form that another one already covers is left out ('barber ' beside 'barber').
  const list = [...new Set(forms)];
  return list.filter((form) => !list.some((other) => other !== form && !other.endsWith(' ') && form.startsWith(other)))
    .slice(0, MAX_FORMS);
}

/** Is this word or phrase a kind of business by itself? */
const standsAlone = (phrase) => oneAndMany(phrase).some((word) => STAND_ALONE.has(word)) || STAND_ALONE.has(phrase);

/**
 * The typed words cut into known phrases and single words, at most MAX_TERMS: 'ice cream truck' → ['ice cream',
 * 'truck']. A noun that adds nothing to the kind before it is left out ('barber shop' → 'barber').
 */
function cut(words) {
  const out = [];
  for (let i = 0; i < words.length && out.length < MAX_TERMS;) {
    let took = 1;
    for (let n = Math.min(LONGEST_PHRASE, words.length - i); n > 1; n -= 1) {
      if (ALSO_FOUND.has(words.slice(i, i + n).join(' '))) { took = n; break; }
    }
    const piece = words.slice(i, i + took);
    if (!(took === 1 && out.length && NOUNS.has(piece[0]) && standsAlone(out[out.length - 1].join(' ')))) out.push(piece);
    i += took;
  }
  return out;
}

/** Is this word a kind of business, or nearly one ("plumber", "restaurant", "salons")? */
const isKind = (word) => standsAlone(word) || oneAndMany(word).some((one) => Object.hasOwn(ALSO, one));

/** The typed text without words like "best", "in" and "food", or null when that leaves it as it is or empty. */
function withoutFiller(raw) {
  const words = readQuery(raw).split(' ').filter(Boolean);
  const kept = words.filter((word) => !FILLER.has(word));
  return kept.length && kept.length < words.length ? kept.join(' ') : null;
}

const STREET_WORD = /\b(?:calle|avenida|carretera|st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|pkwy|parkway|cir|circle|pl|place|hwy|highway)\b/;

/** Does the typed text read as a street address ("316 NE Dallas St", "1700 main")? A name that begins with a number ("7 eleven") doesn't. */
function readsAsAddress(raw) {
  const text = String(raw || '').trim().toLowerCase();
  if (!STREET_WORD.test(text) && cut(readQuery(text).split(' ').filter(Boolean))[0]?.length > 1) return false;
  return /^\d{1,6}\s+[a-z0-9]/.test(text) || (STREET_WORD.test(text) && /\d/.test(text));
}

/**
 * The typed text as terms, every one of which must be found.
 * @param {string} raw
 * @param {{ typing?: boolean }} [opts]  typing: the last word may be half typed, so it counts as the start of a word
 *   whatever its length
 * @returns {Array<{ text: string, own: string[], forms: string[] }>}  `text`: the word or phrase as typed. `own`: its own
 *   forms. `forms`: those and the words that mean the same; any one will do
 */
function readTerms(raw, { typing = false } = {}) {
  const words = readQuery(raw).split(' ').filter(Boolean);
  const pieces = cut(words);
  const joinedAsTyped = fold(raw).split(' ');
  const terms = pieces.map((piece, i) => {
    const text = piece.join(' ');
    const last = typing && i === pieces.length - 1;
    if (piece.length > 1) return { text, own: [last ? text : `${text} `], same: ALSO_FOUND.get(text) || [] };
    return { text, own: ownForms(text, { typing: last }), same: sameAs(text, { typing: last }) };
  });
  // Two words some write as one ("home depot" finds Homedepot), and one we took apart ("3m" is 3 and m, and 3M).
  for (let i = 0; i + 1 < pieces.length; i += 1) {
    const [a, b] = [pieces[i], pieces[i + 1]];
    if (a.length > 1 || b.length > 1) continue;
    const parted = /\d/.test(a[0]) !== /\d/.test(b[0]);
    if (!parted && (a[0].length < 3 || b[0].length < 3)) continue;
    const form = parted ? `${a[0]}${b[0]} ` : `${a[0]}${b[0]}`;
    if (parted && !joinedAsTyped.includes(form.trim())) continue;
    terms[i].own.splice(1, 0, form);
    terms[i + 1].own.splice(1, 0, form);
  }
  return terms.map(({ text, own, same }) => ({ text, own: limited(own), forms: limited([...own, ...same]) }));
}

/** The typed text as the forms of its terms: what the reads look for. */
const termsOf = (raw, opts) => readTerms(raw, opts).map((term) => term.forms);

/** Do the typed words name a kind of business ("pizza", "auto repair"), or begin to (`typing`), and not a business? */
function namesAKind(raw, { typing = false } = {}) {
  const pieces = cut(readQuery(raw).split(' ').filter((word) => word && !FILLER.has(word)));
  if (pieces.length !== 1) return false;
  const said = pieces[0].join(' ');
  return standsAlone(said) || ALSO_FOUND.has(said) || (typing && said.length >= 3 && [...STAND_ALONE].some((kind) => kind.startsWith(said)));
}

/** The kind of business a longer text asks for ("dentist good with kids" → "dentist"), or null when it names none. */
function kindIn(raw) {
  const pieces = cut(readQuery(raw).split(' ').filter((word) => word && !FILLER.has(word))).map((piece) => piece.join(' '));
  return pieces.length > 1 ? pieces.find(standsAlone) || null : null;
}

/** Is this a word the tables know, as it is or as the start of one? Then it is no mistyped one. */
const isKnown = (word) => FILLER.has(word) || KNOWN.some((known) => known.startsWith(word) || (known.length >= 5 && word.startsWith(known)));

/** The typed words with each unknown one changed to the closest the tables have ("barbeqeu resturant"), or null. */
function closestKnown(raw) {
  let changed = false;
  const words = readQuery(raw).split(' ').filter(Boolean).map((word) => {
    if (word.length < 5 || /\d/.test(word) || isKnown(word)) return word;
    const most = word.length >= 7 ? 2 : 1;
    let best = null;
    for (const known of KNOWN) {
      if (known[0] !== word[0]) continue;
      // One they have as the start of a word is held against as much of the typed one ("vetrinarian", veterinar).
      const off = Math.min(...(STARTS_ONLY.has(known) ? [-1, 0, 1].map((d) => word.slice(0, known.length + d)) : [word])
        .map((typed) => editDistance(typed, known, most)));
      if (off <= most && (!best || off < best.off)) best = { known, off };
    }
    if (!best) return word;
    changed = true;
    return best.known;
  });
  return changed ? words.join(' ') : null;
}

/** Letters to add, drop, change or swap to get from one word to the other; `most` + 1 as soon as it is past `most`. */
function editDistance(a, b, most = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before2 = [];
  let before = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      let n = Math.min(before[j] + 1, row[j - 1] + 1, before[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, before2[j - 2] + 1);
      row[j] = n;
      if (n < least) least = n;
    }
    if (least > most) return most + 1;
    before2 = before;
    before = row;
  }
  return before[b.length];
}

/** Terms as the strings the reads take and their cache keys hold: a term's forms, '|' between them. */
const pack = (terms) => terms.map((forms) => forms.join('|'));
const unpack = (stem) => stem.split('|');

/** Is a term in this folded text (one space at each end)? Is every one? */
const has = (hay, forms) => forms.some((form) => hay.includes(` ${form}`));
const holds = (hay, terms) => terms.every((forms) => has(hay, forms));

/** Several texts as one folded text to look in, a space at each end. */
const hayOf = (...texts) => ` ${fold(texts.filter(Boolean).join(' '))} `;

/** A listing's folded text: what it is, the town it is in, and where a place people go to is (`at`, null for the others). */
const textOf = (row) => ({
  own: hayOf(row.name, row.brand, row.category),
  town: hayOf(row.city, row.zipcode),
  at: row.is_home_like === 1 ? null : hayOf(row.street, row.city, row.zipcode),
});

/**
 * Does a listing match, as the catalog's own tests have it (businessCatalog/index.js, stemTests)? Every term is in its
 * name, brand or kind; with two terms or more all but one may be its town or ZIP instead ("pizza camas"); and for a typed
 * address (`street`) every term may be in the street or town of a place people go to. `text`: its textOf, when at hand.
 */
function matches(row, terms, { street = false, text = null } = {}) {
  if (!terms.length) return true;
  const { own, town, at } = text || textOf(row);
  if (street && at !== null) return terms.every((forms) => has(own, forms) || has(at, forms));
  if (terms.length < 2) return holds(own, terms);
  return terms.every((forms) => has(own, forms) || has(town, forms)) && terms.some((forms) => has(own, forms));
}

/** Can the word index answer for this term? Not for one letter as a start, nor for a ZIP, which it doesn't hold. */
const indexed = (forms) => forms.every((form) => form.length > 1) && !/^\d{5} $/.test(forms[0]);

/** The words the tables have as the start of others only ('veterinar*'). */
const STARTS_ONLY = new Set([...KINDS, ...SPELLINGS, ...Object.values(ALSO)].flat().filter((written) => written.endsWith('*') && !written.includes(' '))
  .map((written) => written.slice(0, -1)));

/** Every word the tables know, for reading a mistyped one. */
const EVERY = new Set([...ALSO_FOUND.keys(), ...ALONE].flatMap((key) => key.split(' ')));
const KNOWN = [...EVERY].filter((word) => word.length >= 4);

/** The three-letter word the tables know that was typed with one of its letters twice ("gass", "gymm"), or null. */
function knownShort(word) {
  if (word.length !== 4 || EVERY.has(word)) return null;
  const once = word.replace(/(.)\1/, '$1');
  return once.length === 3 && EVERY.has(once) ? once : null;
}

module.exports = {
  typedText, readTerms, termsOf, withoutFiller, readsAsAddress, namesAKind, isKind, kindIn, isKnown, closestKnown, pack, unpack, has, holds, hayOf, textOf, matches, indexed, readQuery, oneAndMany,
  editDistance, knownShort, KNOWN, FILLER, MAX_TERMS,
};
