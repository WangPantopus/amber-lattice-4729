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
const NOT_BUSINESS_BASIC = ['park', 'historic_site', 'lake', 'river', 'mountain', 'beach', 'island', 'forest'];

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
    OR coalesce(basic_category, '') IN (${list(NOT_BUSINESS_BASIC)}))`;
}

/** SQL turning a category code ('coffee_shop', 'amenity=cafe') into the words shown ('Coffee shop', 'Cafe'). */
function categoryLabelSql(column) {
  const words = `replace(regexp_replace(${column}, '^[a-z_:]+=', ''), '_', ' ')`;
  return `CASE WHEN ${column} IS NULL THEN NULL ELSE upper(${words}[1]) || ${words}[2:] END`;
}

module.exports = { homeLikeSql, notBusinessSql, categoryLabelSql, HOME_LIKE_BASIC, HOME_LIKE_DETAILED };
