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

// AllThePlaces tags (key=value) for the same kinds of business.
const HOME_LIKE_ATP = ['craft=handyman', 'amenity=childcare', 'amenity=kindergarten'];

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

const list = (values) => values.map((v) => `'${v}'`).join(', ');

/** SQL true when a source row (columns basic_category, category, categories, source) is home-like by what it does. */
function homeLikeSql() {
  return `(basic_category IN (${list(HOME_LIKE_BASIC)})
    OR list_has_any(categories, [${list(HOME_LIKE_DETAILED)}])
    OR (source = 'alltheplaces' AND category IN (${list(HOME_LIKE_ATP)})))`;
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
  return `CASE WHEN ${column} IS NULL THEN NULL ELSE upper(${words}[1]) || ${words}[2:] END`;
}

module.exports = {
  homeLikeSql,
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
