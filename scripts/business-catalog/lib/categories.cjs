'use strict';
// Which listings the catalog leaves out because they aren't businesses, and which it treats as home-like.
//
// Home-like (07-data-design.md, 8.3): a business whose address is likely someone's home shows no street anywhere, and
// its point moves to the middle of its ZIP. The build can't run the app's address check (it calls paid services) or
// see Pantopus homes, so it goes by what the business does: trades that work at the customer's place and solo
// professionals mostly list their own home, and in-home childcare always does. That hides some real workshops' streets
// too, which is the side to err on. A listing with no house number is home-like as well: its point may be a home.
// The find route still runs the app's own checks (a Pantopus home at the address) before anything is shown.

// Overture's broad categories (basic_category) that work at the customer's place.
const HOME_LIKE_BASIC = [
  'home_service',
  'building_or_construction_service',
  'event_or_party_service',
];

// Overture's detailed categories (taxonomy primary and alternates) that are mostly one person working from home.
const HOME_LIKE_DETAILED = [
  'child_care_and_day_care', 'day_care_preschool', 'babysitter', 'nanny_service', 'home_health_care',
  'cleaning_service', 'janitorial_service', 'house_cleaning', 'carpet_cleaning', 'window_washing',
  'pet_sitting', 'dog_walkers', 'pet_groomer_mobile', 'mobile_pet_grooming',
  'photographer', 'session_photography_service', 'event_photography', 'videographer', 'wedding_planning',
  'graphic_designer', 'web_designer', 'interior_design', 'personal_chef', 'caterer', 'tutoring_service',
  'music_lessons', 'private_tutor', 'notary_public', 'bookkeeper', 'tax_preparation', 'translation_service',
  'writing_service', 'editorial_service', 'personal_assistant', 'life_coach', 'mobile_phone_repair',
  'handyman', 'mover', 'moving_company', 'courier_service', 'personal_trainer', 'massage_therapy_mobile',
  'mobile_car_wash', 'auto_detailing', 'mobile_mechanic', 'tree_service', 'snow_removal_service',
];

// AllThePlaces tags (key=value) for the same kinds of business. A chain's own nursery school is nobody's home.
const HOME_LIKE_ATP = [
  'craft=handyman', 'craft=plumber', 'craft=electrician', 'craft=hvac', 'craft=roofer', 'craft=painter', 'craft=carpenter',
  'craft=cleaning', 'craft=gardener', 'shop=pest_control', 'office=moving_company',
];
const CHILDCARE_ATP = ['amenity=childcare', 'amenity=kindergarten'];

// Not businesses: Overture's natural and geographic features (lakes, rivers, peaks, islands), and its parks and
// historic sites. Counted in the report, never put in the catalog.
const NOT_BUSINESS_ROOTS = ['geographic_entities'];
const NOT_BUSINESS_BASIC = [
  'park', 'historic_site', 'lake', 'river', 'mountain', 'beach', 'island', 'forest', 'national_park', 'waterfall', 'canyon',
  'valley', 'land_feature', 'recreational_trail_or_path', 'bridge', 'canal', 'dam', 'public_plaza', 'public_fountain',
  'sculpture_statue', 'street_art',
];
// The same in AllThePlaces: book boxes (mostly in front yards), mail and parcel drop boxes, the single posts of a
// charging station ("AUB-50775"), and parks with their fields, art, toilets, boat ramps and beaches.
const NOT_BUSINESS_ATP = [
  'amenity=public_bookcase', 'amenity=post_box', 'man_made=charge_point', 'leisure=park', 'leisure=garden', 'leisure=pitch',
  'leisure=playground', 'leisure=dog_park', 'leisure=fitness_station', 'leisure=picnic_table', 'leisure=slipway',
  'tourism=artwork', 'tourism=information', 'amenity=toilets', 'amenity=drinking_water', 'amenity=bench', 'amenity=bbq',
  'man_made=pier', 'natural=beach',
];
// Its feeds that don't say so: National Register houses, airstrips (many private), bike docks, Amtrak's stops (named
// "Alma, MI"), and Seattle's ball fields, courts and wading pools, which call themselves sports centres.
const NOT_BUSINESS_FEEDS = [
  'national_register_of_historic_places', 'our_airports', 'gbfs', 'amtrak_ca_us',
  'stasher', // luggage kept in other people's shops, under the shop's name and with no address
  'seattle_parks_and_recreation_baseball_fields_us', 'seattle_parks_and_recreation_basketball_courts_us',
  'seattle_parks_and_recreation_tennis_courts_us', 'seattle_parks_and_recreation_wading_pools_us',
];
// Farms of fake pages in Overture: one made-up brand ("Thuỳ Linh") over hundreds of "restaurants" and "beauty salons"
// named like people, all over one downtown. A real chain's pages nearly all have a phone or a website; these have neither.
const FAKE_BRAND_ROWS = 5;
const FAKE_BRAND_CONTACT = 0.2;
// Raise this with a rule above that leaves out rows the last build kept: the next build has fewer on purpose, and
// lib/checks.cjs allows for that once.
const RULES = 2;

// Not commercial: places kept in the search file for maps and search (e.g. a church can still claim a nonprofit page),
// but excluded from the honest "live businesses" count in the build report and Census coverage meter (Wave 0).
const NOT_COMMERCIAL_BASIC = {
  worship: [
    'christian_place_of_worship', 'religious_organization', 'jewish_place_of_worship', 'muslim_place_of_worship',
    'buddhist_place_of_worship', 'hindu_place_of_worship', 'place_of_worship', 'religious_landmark',
    'religious_retreat_or_center',
  ],
  atm: ['atm'],
  government: [
    'government_office', 'government_department', 'courthouse', 'military_site', 'military_base', 'jail_or_prison',
    'embassy', 'public_plaza', 'public_fountain', 'public_restroom', 'public_facility', 'monument', 'memorial_site',
    'cemetery', 'lighthouse', 'fort', 'castle',
  ],
  schools: [
    'elementary_school', 'middle_school', 'high_school', 'college_university', 'campus_building',
    'school_district_office', 'kindergarten', 'education_office', 'place_of_learning',
  ],
  emergency: ['fire_station', 'police_station', 'public_safety_service'],
  libraries: ['library'],
};

const NOT_COMMERCIAL_CODES = {
  worship: [
    'amenity=place_of_worship', 'place_of_worship', 'church', 'synagogue', 'mosque', 'temple',
    'buddhist_temple', 'hindu_temple', 'religious_organization',
  ],
  atm: ['atm', 'amenity=atm'],
  government: [
    'post_office', 'amenity=post_office', 'amenity=courthouse', 'amenity=townhall', 'office=government',
    'government_office', 'courthouse', 'city_hall', 'town_hall', 'embassy', 'prison', 'military_base',
  ],
  schools: [
    'amenity=school', 'amenity=college', 'amenity=university', 'school', 'elementary_school', 'middle_school',
    'high_school', 'college_university', 'public_school', 'private_school',
  ],
  emergency: [
    'amenity=fire_station', 'amenity=police', 'fire_station', 'police_station', 'fire_department', 'police_department',
  ],
  libraries: ['library', 'amenity=library', 'public_library'],
};

// Practitioner categories: doctors, dentists, lawyers, real estate/insurance/financial agents, stylists, etc.
// Individual practitioners often share one office's phone and street with the firm or clinic; Wave 0 counts extra
// practitioner listings sharing a phone and street with a business separately from distinct businesses.
const HEALTH_FACILITY_BASIC = [
  'hospital', 'pharmacy', 'urgent_care_clinic', 'medical_center', 'blood_bank', 'medical_supply_store',
  'rehabilitation_center', 'nursing_home', 'hospice',
];
const PRACTITIONER_BASIC = [
  'attorney_or_law_firm', 'dental_clinic', 'doctors_office', 'specialized_health_care',
  'complementary_and_alternative_medicine', 'surgery', 'diagnostics_imaging_or_lab_service',
  'personal_or_beauty_service',
];
const PRACTITIONER_CODES = [
  'real_estate_agent', 'real_estate_broker', 'insurance_agency', 'insurance_agent', 'auto_insurance',
  'home_and_rental_insurance', 'life_insurance', 'financial_advising', 'financial_advisor', 'financial_planner',
  'financial_service', 'accountant', 'tax_service', 'tax_preparation', 'bookkeeper', 'mortgage_broker',
  'mortgage_lender', 'notary_public', 'lawyer', 'attorney', 'attorney_or_law_firm', 'doctors_office',
  'dental_clinic', 'general_dentistry', 'orthodontics', 'oral_surgeon', 'chiropractic', 'optometry',
  'podiatry', 'dermatology', 'cardiology', 'orthopedics', 'internal_medicine', 'pediatric_clinic',
  'obstetrics_and_gynecology', 'acupuncture', 'naturopathic_medicine', 'nursing', 'physical_therapy',
  'counseling_and_mental_health', 'psychologist', 'psychiatrist', 'veterinarian',
  'hair_salon', 'beauty_salon', 'barber', 'nail_salon', 'makeup_artist', 'massage_therapist',
  'healthcare=doctor', 'healthcare=dentist', 'healthcare=optometrist', 'healthcare=therapist',
  'office=lawyer', 'office=insurance', 'office=estate_agent', 'office=accountant', 'office=financial_advisor',
];

// Stores with counters of their own. A listing with the store's name and a counter's word ("Fred Meyer Pharmacy",
// "Safeway Fuel Station", "Wilsonville Toyota Service"), or with the store's name and a counter's kind, is a part of the
// store: it has its own hours, and may close alone.
const DEALER_CODES = ['auto_dealer', 'used_auto_dealer'];
const STORE_CODES = [
  'grocery_store', 'supermarket', 'shop=supermarket', 'superstore', 'department_store', 'shop=department_store',
  'discount_store', 'warehouse_club_store', 'shop=wholesale', 'home_improvement_store', 'shop=doityourself',
  'shop=car', ...DEALER_CODES,
];
const COUNTER_CODES = [
  'pharmacy', 'drugstore', 'amenity=pharmacy', 'gas_station', 'fueling_station', 'amenity=fuel', 'jewelry_store',
  'eyewear_store', 'optometry', 'vision_or_eye_care_clinic', 'shop=optician', 'camera_and_photography_store',
  'tire_shop', 'oil_change_station', 'automotive_repair', 'shop=car_repair', 'auto_parts_store', 'shop=car_parts',
  'nursery_and_gardening_store', 'check_cashing_payday_loans', 'mobile_phone_store', 'mobile_phone_repair',
];
const COUNTER_WORDS = [
  'pharmacy', 'fuel(?: station| center)?', 'gas(?:oline| station)?', 'jewelers', 'service(?: center| department| dept)?',
  'parts(?: center| department| dept)?', 'service (?:and|&) parts', 'parts (?:and|&) service', 'auto care centers?',
  'auto center', 'garden center', 'patio & garden services',
  'bakery', 'deli', 'floral', 'vision(?: center| & glasses)', 'optical(?: center| department)?', 'photo center',
  'portraits', 'salon', 'house cleaning services', 'money(?: center| services)?', 'food court',
  'tire(?: center| service center)?', 'tech(?: services)?', 'pet services', 'wireless services', 'mobile', 'car wash',
  'grocery pickup and delivery',
];
// Machines that also stand by themselves, and those that nearly always stand in somebody's shop.
const STANDING_CODES = ['amenity=vending_machine', 'ev_charging_station', 'amenity=charging_station'];
const MACHINE_CODES = ['atm', 'amenity=atm', ...STANDING_CODES];
const MONEY_DESK_CODES = ['money_transfer_service', 'amenity=money_transfer'];

// Kinds whose code says little to a person ("Fuel", "Car"), most of them from the chains' own lists.
const PLAIN_KINDS = {
  atm: 'ATM', 'amenity=atm': 'ATM', 'amenity=fuel': 'Gas station', 'amenity=doctors': 'Medical office',
  'amenity=charging_station': 'EV charging station', 'leisure=fitness_centre': 'Gym',
  'healthcare=psychotherapist': 'Therapist', 'office=estate_agent': 'Real estate agent', 'office=it': 'IT company',
  'shop=car': 'Car dealer', 'shop=car_repair': 'Auto repair', 'shop=car_parts': 'Auto parts store',
  'shop=tyres': 'Tire shop', 'shop=motorcycle': 'Motorcycle dealer', 'shop=bicycle': 'Bike shop',
  'shop=convenience': 'Convenience store', 'shop=wholesale': 'Warehouse club', 'shop=hardware': 'Hardware store',
  'shop=doityourself': 'Home improvement store', 'shop=houseware': 'Home goods store', 'shop=paint': 'Paint store',
  'shop=furniture': 'Furniture store', 'shop=bed': 'Mattress store', 'shop=clothes': 'Clothing store',
  'shop=shoes': 'Shoe store', 'shop=jewelry': 'Jewelry store', 'shop=toys': 'Toy store', 'shop=gift': 'Gift shop',
  'shop=video_games': 'Video game store', 'shop=party': 'Party supply store', 'shop=craft': 'Craft store',
  'shop=pastry': 'Bakery', 'shop=beauty': 'Beauty salon', 'shop=hairdresser': 'Hair salon',
  'shop=mobile_phone': 'Cell phone store', 'shop=medical_supply': 'Medical supply store', 'shop=gas': 'Gas supplier',
  'shop=storage_rental': 'Self storage', 'shop=plant_hire': 'Equipment rental', 'shop=sports': 'Sporting goods store',
  'shop=copyshop': 'Print and copy shop', 'shop=books': 'Bookstore', 'shop=electronics': 'Electronics store',
  'shop=stationery': 'Stationery store', 'shop=cosmetics': 'Cosmetics store', 'shop=trade': 'Building supply store',
  'shop=hairdresser_supply': 'Beauty supply store', 'shop=nutrition_supplements': 'Vitamins and supplements store',
  'shop=fashion_accessories': 'Fashion accessories store', 'shop=swimming_pool': 'Pool supply store', 'shop=pet': 'Pet store',
  'shop=carpet': 'Carpet store', 'shop=flooring': 'Flooring store', 'shop=tiles': 'Tile store', 'shop=coffee': 'Coffee shop',
  'shop=confectionery': 'Candy store', 'shop=chocolate': 'Chocolate shop', 'shop=dairy': 'Dairy store', 'shop=water': 'Water supplier',
  'shop=alcohol': 'Liquor store', 'shop=wine': 'Wine shop', 'shop=cannabis': 'Cannabis store', 'shop=outdoor': 'Outdoor gear store',
  'shop=interior_decoration': 'Home decor store', 'shop=musical_instrument': 'Musical instrument store', 'shop=games': 'Game store',
  'shop=second_hand': 'Thrift store', 'shop=agrarian': 'Farm supply store', 'shop=rental': 'Rental service', 'shop=caravan': 'RV dealer',
  'shop=boat': 'Boat dealer', 'shop=watches': 'Watch store', 'shop=power_tools': 'Power tool store', 'shop=pyrotechnics': 'Fireworks store',
  'shop=telecommunication': 'Internet and phone service', 'shop=money_lender': 'Loan office', 'shop=bag': 'Luggage and bag store',
  'shop=frame': 'Framing shop', 'shop=window_blind': 'Window blind store', 'shop=pawnbroker': 'Pawn shop',
  'office=insurance': 'Insurance agency', 'office=mortgage': 'Mortgage lender', 'office=financial': 'Financial services',
  'office=government': 'Government office', 'craft=signmaker': 'Sign shop', 'craft=gardener': 'Lawn care', 'craft=cleaning': 'Cleaning service',
  'amenity=kindergarten': 'Preschool', 'amenity=veterinary': 'Veterinarian', 'amenity=cinema': 'Movie theater', 'amenity=toilets': 'Restrooms',
  'amenity=bicycle_rental': 'Bike rental', 'amenity=post_box': 'Mail drop box', 'amenity=community_centre': 'Community center',
  'amenity=social_centre': 'Social center', 'leisure=sports_centre': 'Sports center', 'leisure=pitch': 'Sports field',
  'leisure=slipway': 'Boat ramp', 'healthcare=physiotherapist': 'Physical therapist', 'healthcare=birthing_centre': 'Birth center',
  'man_made=charge_point': 'EV charging station', ev_charging_station: 'EV charging station',
};

const list = (values) => values.map((v) => `'${v}'`).join(', ');

/** SQL true when a source row (columns basic_category, category, categories, source, brand_wikidata) is home-like by what it does. */
function homeLikeSql() {
  return `(basic_category IN (${list(HOME_LIKE_BASIC)})
    OR list_has_any(categories, [${list(HOME_LIKE_DETAILED)}])
    OR (source = 'alltheplaces' AND (category IN (${list(HOME_LIKE_ATP)})
      OR (category IN (${list(CHILDCARE_ATP)}) AND brand_wikidata IS NULL))))`;
}

/**
 * SQL for the listings that are only a part of the place they were tied to: a machine, a money desk, or a store's
 * counter. Such a row says nothing about the place's name, kind, hours or closing, and a `guest`, another company's
 * machine or desk, nothing about its brand, phone or website either. A place with nothing but parts has none. Reads
 * `rows` and `ties` (rid, g).
 */
function partsOfPlacesSql() {
  // Without the store's number ("FRED MEYER #00024").
  const fold = (text) => `regexp_replace(trim(regexp_replace(regexp_replace(lower(${text}), '[''’.]', '', 'g'), '[^a-z0-9&]+', ' ', 'g')), ' [0-9]+$', '')`;
  const goesOn = (longer, shorter) => `starts_with(${longer} || ' ', ${shorter} || ' ')`;
  const named = (names, called) => `coalesce(len(list_filter(${names}, lambda n: ${goesOn('n', called)} OR ${goesOn(called, 'n')})) > 0, FALSE)`;
  return `
    WITH listings AS (
      SELECT t.g, r.rid, ${fold('r.name')} AS name, ${fold('coalesce(r.brand, r.name)')} AS company, r.category AS kind, r.is_practitioner
      FROM rows r JOIN ties t USING (rid) WHERE r.is_place
    ), listed AS MATERIALIZED (
      SELECT *,
        -- "Bank of America Financial Center & Drive-Thru ATM" is a branch.
        coalesce(kind IN (${list([...MACHINE_CODES, ...MONEY_DESK_CODES])}), FALSE)
          OR (regexp_matches(name, '(^| )atm( |$)') AND kind IS DISTINCT FROM 'amenity=bank') AS machine,
        -- Not "Pearl Street Market & Deli", and not what a chain's own list calls a store.
        CASE WHEN coalesce(kind, '') NOT LIKE 'shop=%' THEN
          nullif(regexp_extract(name, '^(.*[a-z0-9]) (?:${COUNTER_WORDS.join('|')})$', 1), '') END AS counter_of
      FROM listings
    ), places AS (
      SELECT g, list(DISTINCT name) AS names,
        list(DISTINCT name) FILTER (WHERE kind IN (${list(STORE_CODES)}) AND counter_of IS NULL) AS stores,
        list(DISTINCT name) FILTER (WHERE kind IN (${list(STORE_CODES)}) AND counter_of IS NULL AND kind NOT IN (${list(DEALER_CODES)})) AS sure
      FROM listed WHERE NOT machine GROUP BY g
    ), known AS (
      -- A bank's machine at its own branch. The lists of machines often call one by the shop it stands in.
      SELECT l.*, p.stores, p.sure, ${named('p.names', 'l.company')}
          OR (coalesce(l.kind, '') = 'amenity=vending_machine' AND ${named('p.names', 'l.name')}) AS own
      FROM listed l JOIN places p USING (g)
    ), parts AS MATERIALIZED (
      SELECT g, rid, machine AND NOT own AS guest FROM known
      -- "Coinstar" and "Coinstar Kiosk" are one machine, and nothing else.
      WHERE (machine AND NOT (own AND coalesce(kind IN (${list(STANDING_CODES)}), FALSE)))
        -- Not a bakery that another list calls "Castle Rock Bakery & Coffee", a grocery.
        OR len(list_filter(stores, lambda n:
          ${goesOn('counter_of', 'n')} OR (${goesOn('n', 'counter_of')} AND NOT ${goesOn('n', 'name')}))) > 0
        OR (kind IN (${list(COUNTER_CODES)}) AND ${named('sure', 'name')})
        OR (stores IS NOT NULL AND (regexp_matches(name, ' (parts|service) dep(t|artment)$')
          OR (is_practitioner AND NOT ${named('stores', 'name')}))) -- a doctor inside the store
    )
    SELECT rid, guest FROM parts WHERE g IN (SELECT g FROM listed ANTI JOIN parts USING (rid))`;
}

/** SQL true when a source row isn't a business at all. */
function notBusinessSql() {
  return `(coalesce(category_root, '') IN (${list(NOT_BUSINESS_ROOTS)})
    OR coalesce(basic_category, '') IN (${list(NOT_BUSINESS_BASIC)})
    OR (source = 'alltheplaces' AND coalesce(category, '') IN (${list(NOT_BUSINESS_ATP)})))`;
}

/** SELECT of the brands in a table of source rows that are farms of fake pages. */
function fakeBrandsSql(table) {
  return `SELECT brand FROM ${table} WHERE source = 'overture' AND brand IS NOT NULL AND brand_wikidata IS NULL GROUP BY brand
    HAVING count(*) >= ${FAKE_BRAND_ROWS} AND count(DISTINCT name) >= count(*) * 0.8
      AND count(*) FILTER (WHERE phone IS NOT NULL OR website IS NOT NULL) < count(*) * ${FAKE_BRAND_CONTACT}
      AND count(*) FILTER (WHERE contains(lower(name), lower(left(brand, 4)))) < count(*) * 0.1`;
}

/** SQL returning a non-commercial kind ('worship'|'atm'|'government'|'schools'|'emergency'|'libraries') or NULL. */
function notCommercialKindSql() {
  const cases = Object.keys(NOT_COMMERCIAL_BASIC).map((kind) => {
    const basic = NOT_COMMERCIAL_BASIC[kind];
    const codes = NOT_COMMERCIAL_CODES[kind];
    return `WHEN coalesce(basic_category, '') IN (${list(basic)}) OR coalesce(category, '') IN (${list(codes)}) THEN '${kind}'`;
  });
  return `(CASE ${cases.join(' ')} ELSE NULL END)`;
}

/** SQL true when a source row is a practitioner/agent category (for counting shared phone+street practitioner listings). */
function isPractitionerSql() {
  return `((coalesce(category_root, '') = 'health_care' AND coalesce(basic_category, '') NOT IN (${list(HEALTH_FACILITY_BASIC)}))
    OR coalesce(basic_category, '') IN (${list(PRACTITIONER_BASIC)})
    OR coalesce(category, '') IN (${list(PRACTITIONER_CODES)}))`;
}

/** SQL normalizing a street + ZIP into a comparable key (house number + street base + ZIP, no suite/unit/PO box). */
function streetKeySql(streetCol, zipCol) {
  return `(CASE
    WHEN ${zipCol} IS NOT NULL AND ${streetCol} IS NOT NULL
      AND regexp_matches(${streetCol}, '^\\s*\\d')
      AND NOT regexp_matches(lower(${streetCol}), '\\b(p\\.?\\s*o\\.?\\s*box|post office box)\\b')
    THEN nullif(trim(regexp_replace(
      regexp_replace(lower(strip_accents(${streetCol})), '\\b(suite|ste|unit|apt|apartment|bldg|building|floor|fl|rm|room|#)\\b.*$|#.*$', ' ', 'i'),
      '[^a-z0-9]+', ' ', 'g'
    )), '') || '|' || ${zipCol}
  END)`;
}

/** SQL turning a category code ('coffee_shop', 'amenity=cafe') into the words shown ('Coffee shop', 'Cafe'). */
function categoryLabelSql(column) {
  const words = `replace(regexp_replace(${column}, '^[a-z_:]+=', ''), '_', ' ')`;
  const plain = Object.entries(PLAIN_KINDS).map(([code, label]) => `WHEN '${code}' THEN '${label}'`).join(' ');
  return `CASE ${column} ${plain} ELSE upper(${words}[1]) || ${words}[2:] END`;
}

module.exports = {
  homeLikeSql,
  partsOfPlacesSql,
  notBusinessSql,
  notCommercialKindSql,
  isPractitionerSql,
  streetKeySql,
  categoryLabelSql,
  NOT_BUSINESS_FEEDS,
  RULES,
  fakeBrandsSql,
  HOME_LIKE_BASIC,
  HOME_LIKE_DETAILED,
  NOT_COMMERCIAL_BASIC,
  NOT_COMMERCIAL_CODES,
};
