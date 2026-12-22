'use strict';

/**
 * The business map's groups (docs/product/business-discovery-map/CONTRACT.md §3): the catalog's roughly 2,000 kinds
 * (Overture's taxonomy codes, AllThePlaces' OpenStreetMap tags, Foursquare's labels) and a Pantopus business's own
 * categories, folded into thirteen keys. One mapping, used by the monthly build (scripts/business-catalog, which
 * stores the key in `places.category_group`) and by the reader (./index.js, for a file built before that column and
 * for Pantopus businesses), so the two never disagree.
 *
 * `groupOf(codes)` also says when a kind is never on the business map (`null`): worship, schools, government, ATMs,
 * libraries and emergency services (the catalog's not-commercial kinds, scripts/business-catalog/lib/categories.cjs).
 */

const GROUPS = [
  'food_drink', 'coffee', 'shops', 'groceries', 'home_services', 'health', 'beauty', 'auto', 'fitness', 'pets', 'kids',
  'professional', 'other',
];

const LABELS = {
  food_drink: 'Food & drink',
  coffee: 'Coffee',
  shops: 'Shops',
  groceries: 'Groceries',
  home_services: 'Home services',
  health: 'Health',
  beauty: 'Beauty',
  auto: 'Auto',
  fitness: 'Fitness',
  pets: 'Pets',
  kids: 'Kids',
  professional: 'Professional',
  other: null,
};

/** 'amenity=cafe', 'Coffee Shop', 'coffee_shop' → 'cafe', 'coffee_shop', 'coffee_shop'. */
function codeOf(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/^[a-z_:]+=/, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// Never on the business map: the catalog's not-commercial kinds (lib/categories.cjs NOT_COMMERCIAL_*), as bare codes.
const HIDDEN = new Set([
  'christian_place_of_worship', 'religious_organization', 'jewish_place_of_worship', 'muslim_place_of_worship',
  'buddhist_place_of_worship', 'hindu_place_of_worship', 'place_of_worship', 'religious_landmark',
  'religious_retreat_or_center', 'church', 'synagogue', 'mosque', 'temple', 'buddhist_temple', 'hindu_temple',
  'church_cathedral', 'atm', 'government_office', 'government_department', 'courthouse', 'military_site',
  'military_base', 'jail_or_prison', 'prison', 'embassy', 'public_plaza', 'public_fountain', 'public_restroom',
  'public_facility', 'monument', 'memorial_site', 'cemetery', 'lighthouse', 'fort', 'castle', 'post_office',
  'townhall', 'city_hall', 'town_hall', 'government', 'elementary_school', 'middle_school', 'high_school',
  'college_university', 'campus_building', 'school_district_office', 'kindergarten', 'education_office',
  'place_of_learning', 'school', 'college', 'university', 'public_school', 'private_school', 'fire_station',
  'police_station', 'public_safety_service', 'police', 'fire_department', 'police_department', 'library',
  'public_library', 'public_bookcase',
]);

// What AllThePlaces lists that is somebody's home and no business: the little free library boxes ("Public bookcase"),
// named after whoever keeps one and placed at their address, and the houses on the National Register of Historic
// Places, which come with no kind and no brand ("Kraus, Joseph, House").
const HOME_KIND = 'Public bookcase';
const HOME_NAME = '(^|[^a-z])(house|houses|residence|homestead|farm|farmstead|farmhouse|ranch|cabin|cottage|bungalow|duplex|estate|mansion)($|,| and | [(])';
const HOME_NAME_RE = new RegExp(HOME_NAME, 'i');

/** Is a catalog row somebody's home (above)? Treated as a person's row: never listed, pinned or found by name. */
function atSomeonesHome({ source, category, brand, name }) {
  if (category) return category === HOME_KIND;
  return source === 'alltheplaces' && !brand && HOME_NAME_RE.test(name || '');
}

// Exact codes the word rules below would put in the wrong group.
const EXACT = {
  auto_insurance: 'professional',
  car_insurance: 'professional',
  internet_cafe: 'other',
  cat_cafe: 'coffee',
  flea_market: 'shops',
  health_food_store: 'groceries',
  health_and_medical: 'health',
  pet_sitting: 'pets',
  dog_walkers: 'pets',
  veterinarian: 'pets',
  vet: 'pets',
  animal_hospital: 'pets',
  pharmacy: 'health',
  chemist: 'health',
  drugstore: 'health',
  optician: 'health',
  eyewear_and_optician: 'health',
  liquor_store: 'shops',
  alcohol: 'shops',
  beverages: 'shops',
  wine: 'shops',
  convenience: 'groceries',
  convenience_store: 'groceries',
  supermarket: 'groceries',
  greengrocer: 'groceries',
  butcher: 'groceries',
  seafood_market: 'groceries',
  fish_market: 'groceries',
  farmers_market: 'groceries',
  deli: 'food_drink',
  delicatessen: 'food_drink',
  caterer: 'food_drink',
  catering: 'food_drink',
  fuel: 'auto',
  gas_station: 'auto',
  charging_station: 'auto',
  ev_charging_station: 'auto',
  parking: 'auto',
  car_wash: 'auto',
  tyres: 'auto',
  laundromat: 'home_services',
  laundry: 'home_services',
  dry_cleaning: 'home_services',
  dry_cleaner: 'home_services',
  massage: 'beauty',
  massage_therapy: 'beauty',
  spa: 'beauty',
  day_spa: 'beauty',
  hairdresser: 'beauty',
  bank: 'professional',
  banks: 'professional',
  credit_union: 'professional',
  bureau_de_change: 'professional',
  money_transfer: 'professional',
  estate_agent: 'professional',
  copyshop: 'professional',
  printing_services: 'professional',
  shipping_center: 'professional',
  storage_rental: 'professional',
  self_storage: 'professional',
  toys: 'kids',
  toy_store: 'kids',
  baby_goods: 'kids',
  childcare: 'kids',
  child_care_and_day_care: 'kids',
  day_care_preschool: 'kids',
  babysitter: 'kids',
  nanny_service: 'kids',
  tutoring_service: 'kids',
  private_tutor: 'kids',
  playground: 'kids',
  indoor_playcenter: 'kids',
  sports_centre: 'fitness',
  sports_center: 'fitness',
  swimming_pool: 'fitness',
  dojo: 'fitness',
  clinic: 'health',
  dentist: 'health',
  doctors: 'health',
  doctor: 'health',
  hospital: 'health',
  medical_supply: 'health',
  hearing_aids: 'health',
  locksmith: 'home_services',
  hvac: 'home_services',
  hardware: 'shops',
  hardware_store: 'shops',
  doityourself: 'shops',
  garden_centre: 'shops',
  nursery_garden: 'shops',
  it_service_and_computer_repair: 'professional',
  computer_repair: 'professional',
  money_transfer_service: 'professional',
  cosmetic_dentistry: 'health',
  child_psychiatry: 'health',
  childrens_hospital: 'health',
  child_protection_service: 'other',
  parking_garage: 'auto',
  family_practice: 'health',
  outpatient_care_facility: 'health',
  fueling_station: 'auto',
  garbage_collection_service: 'home_services',
};

// Word rules, first match wins: a code is split on '_' and each word tried against each group's words in this order.
const WORDS = [
  ['pets', ['pet', 'pets', 'veterinary', 'veterinarian', 'animal', 'dog', 'dogs', 'cat', 'cats', 'kennel', 'kennels',
    'groomer', 'grooming_pet', 'aquarium_supplies', 'equine', 'horse', 'stable', 'stables']],
  ['kids', ['kids', 'kid', 'child', 'children', 'childrens', 'baby', 'toy', 'toys', 'preschool', 'daycare', 'nanny',
    'babysitting', 'tutoring', 'tutor', 'youth']],
  ['coffee', ['coffee', 'cafe', 'espresso', 'coffeehouse', 'tea_room', 'teahouse', 'tea']],
  ['groceries', ['grocery', 'groceries', 'supermarket', 'hypermarket', 'convenience', 'greengrocer', 'butcher',
    'organic', 'produce', 'farmers', 'bodega', 'food_store', 'market']],
  ['food_drink', ['restaurant', 'restaurants', 'food', 'bar', 'bars', 'pub', 'brewery', 'brewpub', 'winery',
    'distillery', 'taproom', 'bakery', 'bakeries', 'pizza', 'pizzeria', 'diner', 'bistro', 'grill', 'steakhouse',
    'sushi', 'taco', 'taqueria', 'burger', 'burgers', 'sandwich', 'sandwiches', 'buffet', 'cafeteria', 'tavern',
    'lounge', 'nightclub', 'cocktail', 'beer', 'ice_cream', 'icecream', 'gelato', 'frozen', 'yogurt', 'dessert',
    'desserts', 'donut', 'donuts', 'doughnut', 'bagel', 'bagels', 'juice', 'smoothie', 'boba', 'creperie', 'noodle',
    'noodles', 'ramen', 'barbecue', 'bbq', 'chicken', 'wings', 'seafood', 'eatery', 'kitchen', 'canteen', 'snack',
    'snacks', 'candy', 'confectionery', 'chocolate', 'chocolatier', 'pastry', 'patisserie', 'cupcake', 'brunch',
    'breakfast', 'fast', 'hot_dog', 'poke', 'pho', 'dim', 'kebab', 'falafel', 'wine_bar', 'biergarten', 'pastries']],
  ['auto', ['auto', 'automotive', 'fuel', 'fueling', 'car', 'cars', 'vehicle', 'vehicles', 'tire', 'tires', 'tyre', 'motorcycle',
    'motorcycles', 'motor', 'oil', 'towing', 'tow', 'truck', 'trucks', 'rv', 'muffler', 'transmission', 'smog',
    'windshield', 'autobody', 'collision', 'dealership', 'dealer', 'mechanic', 'scooter', 'boat']],
  ['beauty', ['beauty', 'hair', 'salon', 'salons', 'barber', 'barbershop', 'barbers', 'nail', 'nails', 'cosmetics',
    'cosmetic', 'tattoo', 'piercing', 'eyelash', 'lash', 'lashes', 'brow', 'brows', 'waxing', 'makeup', 'skin',
    'skincare', 'tanning', 'esthetician', 'aesthetician', 'perfumery', 'threading', 'hairdresser', 'medspa']],
  ['health', ['health', 'healthcare', 'medical', 'medicine', 'doctor', 'doctors', 'physician', 'dentist', 'dental',
    'dentistry', 'orthodontist', 'orthodontics', 'clinic', 'hospital', 'pharmacy', 'drugstore', 'therapy', 'therapist',
    'physical', 'physiotherapy', 'physiotherapist', 'chiropractor', 'chiropractic', 'optometrist', 'optometry',
    'ophthalmologist', 'eye', 'vision', 'audiologist', 'hearing', 'counseling', 'counselling', 'mental', 'psychologist',
    'psychiatrist', 'psychotherapist', 'urgent', 'laboratory', 'lab', 'diagnostic', 'diagnostics', 'imaging',
    'radiology', 'podiatrist', 'podiatry', 'dermatologist', 'dermatology', 'cardiologist', 'cardiology',
    'pediatrician', 'pediatric', 'nursing', 'nurse', 'hospice', 'rehabilitation', 'rehab', 'acupuncture',
    'acupuncturist', 'naturopathic', 'surgeon', 'surgery', 'midwife', 'obstetrician', 'gynecologist', 'urologist',
    'oncologist', 'allergist', 'blood', 'dialysis', 'sleep', 'addiction', 'speech', 'occupational', 'wellness',
    'obstetrics', 'gynecology', 'psychology', 'psychiatry', 'psychotherapy', 'orthopedics', 'orthopedic', 'neurology',
    'ophthalmology', 'gastroenterology', 'oncology', 'urology', 'endocrinology', 'pulmonology', 'nephrology',
    'rheumatology', 'hematology', 'otolaryngology', 'audiology', 'anesthesiology', 'geriatric', 'cardiovascular',
    'nutrition', 'nutritionist', 'dietitian', 'outpatient', 'hospitalist', 'medical_center']],
  ['fitness', ['gym', 'gyms', 'fitness', 'yoga', 'pilates', 'martial', 'karate', 'taekwondo', 'judo', 'jiu', 'boxing',
    'kickboxing', 'crossfit', 'barre', 'spin', 'cycling', 'climbing', 'bouldering', 'trainer', 'training', 'bootcamp',
    'sports_club', 'athletic', 'swim', 'swimming', 'dance']],
  ['home_services', ['plumber', 'plumbing', 'electrician', 'electrical', 'hvac', 'heating', 'cooling',
    'air_conditioning', 'roofing', 'roofer', 'contractor', 'contractors', 'construction', 'builder', 'builders',
    'landscaping', 'landscaper', 'lawn', 'gardener', 'gardening', 'pest', 'exterminator', 'cleaning', 'cleaner',
    'cleaners', 'janitorial', 'maid', 'handyman', 'painter', 'painting', 'painters', 'carpenter', 'carpentry',
    'carpet', 'window', 'windows', 'locksmith', 'mover', 'movers', 'moving', 'flooring', 'remodeling', 'remodel',
    'renovation', 'pool', 'appliance', 'garage', 'fence', 'fencing', 'gutter', 'gutters', 'tree', 'snow', 'septic',
    'pressure', 'solar', 'insulation', 'drywall', 'masonry', 'concrete', 'paving', 'excavation', 'demolition',
    'waterproofing', 'restoration', 'chimney', 'siding', 'deck', 'interior', 'upholstery', 'junk', 'hauling',
    'irrigation', 'well', 'welding', 'glass', 'glazier', 'tile', 'cabinetry', 'cabinet', 'countertop', 'home_service',
    'home_services', 'building', 'repair', 'installation', 'installer', 'sewing', 'tailor', 'alterations', 'shoe_repair',
    'laundry', 'laundromat', 'dry']],
  ['professional', ['lawyer', 'lawyers', 'attorney', 'attorneys', 'law', 'legal', 'notary', 'accountant',
    'accountants', 'accounting', 'tax', 'bookkeeper', 'bookkeeping', 'cpa', 'insurance', 'real', 'estate',
    'realtor', 'property', 'financial', 'finance', 'investment', 'investing', 'bank', 'banking', 'mortgage', 'loan',
    'loans', 'credit', 'wealth', 'advisor', 'adviser', 'consultant', 'consulting', 'marketing', 'advertising',
    'agency', 'architect', 'architects', 'architecture', 'engineer', 'engineering', 'surveyor', 'surveying',
    'software', 'it', 'computer', 'web', 'design', 'designer', 'graphic', 'printing', 'printer', 'print', 'office',
    'coworking', 'staffing', 'employment', 'recruiter', 'recruiting', 'travel', 'photographer', 'photography',
    'videographer', 'translation', 'translator', 'courier', 'shipping', 'storage', 'business', 'payroll',
    'professional', 'company', 'corporate', 'publisher', 'media', 'studio', 'money']],
  ['shops', ['store', 'stores', 'shop', 'shops', 'shopping', 'retail', 'retailer', 'boutique', 'clothing', 'clothes',
    'apparel', 'fashion', 'shoe', 'shoes', 'footwear', 'jewelry', 'jewellery', 'jeweler', 'furniture', 'hardware',
    'electronics', 'book', 'books', 'bookstore', 'florist', 'flowers', 'flower', 'gift', 'gifts', 'department', 'mall',
    'outlet', 'thrift', 'secondhand', 'second_hand', 'consignment', 'antique', 'antiques', 'sporting', 'bicycle',
    'bike', 'mobile_phone', 'phone', 'liquor', 'tobacco', 'vape', 'smoke', 'cannabis', 'dispensary', 'pawn',
    'music', 'instruments', 'art', 'craft', 'crafts', 'fabric', 'hobby', 'mattress', 'paint', 'garden', 'nursery',
    'supply', 'supplies', 'wholesale', 'variety', 'dollar', 'discount', 'kiosk', 'optical', 'eyewear', 'lighting',
    'home_goods', 'housewares', 'kitchenware', 'appliances', 'video', 'games', 'comics', 'records', 'beauty_supply',
    'merchandise', 'goods', 'trade', 'marine', 'firearms', 'guns', 'outdoor', 'luggage', 'bridal', 'perfume',
    'stationery', 'party', 'costume', 'carpets', 'rugs', 'frame', 'framing', 'camera', 'computers']],
];

const WORD_GROUP = new Map();
for (const [group, words] of WORDS) for (const word of words) if (!WORD_GROUP.has(word)) WORD_GROUP.set(word, group);
const PRIORITY = new Map(WORDS.map(([group], i) => [group, i]));

const cache = new Map();
const CACHE_MAX = 20000;

/** One code's group: a key, 'other' when nothing fits, or null when the kind is never on the business map. */
function groupOfCode(raw) {
  const code = codeOf(raw);
  if (!code) return 'other';
  if (cache.has(code)) return cache.get(code);
  let group;
  if (HIDDEN.has(code) || /(^|_)place_of_worship$/.test(code)) group = null;
  else if (EXACT[code] !== undefined) group = EXACT[code];
  else {
    const words = code.split('_');
    const pick = (tries) => {
      let best = null;
      for (const word of tries) {
        const found = WORD_GROUP.get(word);
        if (found && (best == null || PRIORITY.get(found) < PRIORITY.get(best))) best = found;
      }
      return best;
    };
    // A two-word phrase ('hot_dog', 'real_estate') says more than its words, so it decides first.
    group = pick(words.slice(0, -1).map((w, i) => `${w}_${words[i + 1]}`)) || pick(words) || 'other';
    // A store selling a trade's goods ('flooring_store', 'building_supply_store') is a shop, not the trade.
    if (group === 'home_services' && /(^|_)(store|shop|supply|supplies|outlet)$/.test(code) && !/repair/.test(code)) {
      group = 'shops';
    }
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(code, group);
  return group;
}

/**
 * A business's group from its kinds, the main one first: the first kind with a group decides; a business whose main
 * kind is never on the map (a church that also runs a day care) stays off it.
 * @param {string|string[]|null} codes
 * @returns {string|null} a key of GROUPS, or null (never on the business map)
 */
function groupOf(codes) {
  const list = (Array.isArray(codes) ? codes : [codes]).filter((c) => c != null && String(c).trim());
  if (!list.length) return 'other';
  const first = groupOfCode(list[0]);
  if (first !== 'other') return first;
  for (const code of list.slice(1)) {
    const group = groupOfCode(code);
    if (group && group !== 'other') return group;
  }
  return 'other';
}

/** Keys from a query's `groups` ('coffee,food_drink'); unknown keys are dropped; null when none are left. */
function parseGroups(text) {
  if (text == null || text === '') return null;
  const keys = [...new Set(String(text).split(',').map((k) => k.trim()).filter((k) => GROUPS.includes(k)))];
  return keys.length ? keys : null;
}

module.exports = { GROUPS, LABELS, HOME_NAME, groupOf, groupOfCode, parseGroups, codeOf, atSomeonesHome };
