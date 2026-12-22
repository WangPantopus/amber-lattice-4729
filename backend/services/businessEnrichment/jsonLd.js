/**
 * The business in a page's JSON-LD (schema.org): every application/ld+json block, arrays and @graph included,
 * nodes joined by @id, then the node that is the business (LocalBusiness and its subtypes first, a bare
 * Organization last) and what it says about itself.
 */

const { fromSpecification, fromStrings } = require('./hours');

// schema.org types we read, with the category word a person would use and the entity type it suggests. A type
// not listed still counts when its name ends like a business's (…Store, …Business, …Service, …Salon…).
const HOME = 'home_service';
const SHOP = 'for_profit';
const TYPES = {
  // Site builders (Squarespace, Wix) write LocalBusiness for every site with an address, nonprofits included, so the
  // generic types suggest no entity type; a specific subtype does.
  LocalBusiness: [null, null], Organization: [null, null], Corporation: [null, SHOP], OnlineBusiness: [null, null],
  FoodEstablishment: ['Food & drink', SHOP], Restaurant: ['Restaurant', SHOP], FastFoodRestaurant: ['Fast food', SHOP],
  Bakery: ['Bakery', SHOP], BarOrPub: ['Bar', SHOP], Brewery: ['Brewery', SHOP], Winery: ['Winery', SHOP],
  Distillery: ['Distillery', SHOP], CafeOrCoffeeShop: ['Café', SHOP], IceCreamShop: ['Ice cream', SHOP],
  HealthAndBeautyBusiness: ['Health & beauty', SHOP], BeautySalon: ['Beauty salon', SHOP], HairSalon: ['Hair salon', SHOP],
  NailSalon: ['Nail salon', SHOP], DaySpa: ['Day spa', SHOP], HealthClub: ['Gym', SHOP], TattooParlor: ['Tattoo studio', SHOP],
  SportsActivityLocation: ['Sports & fitness', SHOP], ExerciseGym: ['Gym', SHOP], SportsClub: ['Sports club', SHOP],
  BowlingAlley: ['Bowling', SHOP], GolfCourse: ['Golf course', SHOP], PublicSwimmingPool: ['Swimming pool', SHOP],
  HomeAndConstructionBusiness: ['Home services', HOME], Electrician: ['Electrician', HOME],
  GeneralContractor: ['General contractor', HOME], HVACBusiness: ['Heating & cooling', HOME], HousePainter: ['Painter', HOME],
  Locksmith: ['Locksmith', HOME], MovingCompany: ['Movers', HOME], Plumber: ['Plumber', HOME],
  RoofingContractor: ['Roofing', HOME], LandscapingBusiness: ['Landscaping', HOME], CleaningService: ['Cleaning', HOME],
  Store: ['Shop', SHOP], Florist: ['Florist', SHOP], PawnShop: ['Pawn shop', SHOP], TireShop: ['Tire shop', SHOP],
  HobbyShop: ['Hobby shop', SHOP], AutomotiveBusiness: ['Automotive', SHOP], AutoRepair: ['Auto repair', SHOP],
  AutoBodyShop: ['Auto body', SHOP], AutoWash: ['Car wash', SHOP], AutoDealer: ['Auto dealer', SHOP],
  GasStation: ['Gas station', SHOP], MedicalBusiness: ['Health care', SHOP], MedicalClinic: ['Clinic', SHOP],
  Dentist: ['Dentist', SHOP], Optician: ['Optician', SHOP], Pharmacy: ['Pharmacy', SHOP], Physician: ['Doctor', SHOP],
  Physiotherapy: ['Physical therapy', SHOP], VeterinaryCare: ['Veterinarian', SHOP], ProfessionalService: ['Professional services', SHOP],
  LegalService: ['Legal services', SHOP], Attorney: ['Attorney', SHOP], Notary: ['Notary', SHOP],
  FinancialService: ['Financial services', SHOP], AccountingService: ['Accounting', SHOP], InsuranceAgency: ['Insurance', SHOP],
  RealEstateAgent: ['Real estate', SHOP], TravelAgency: ['Travel agency', SHOP], ChildCare: ['Child care', SHOP],
  DryCleaningOrLaundry: ['Dry cleaning & laundry', SHOP], AnimalShelter: ['Animal shelter', null],
  EntertainmentBusiness: ['Entertainment', SHOP], ArtGallery: ['Art gallery', SHOP], NightClub: ['Night club', SHOP],
  ComedyClub: ['Comedy club', SHOP], MovieTheater: ['Movie theater', SHOP], AmusementPark: ['Amusement park', SHOP],
  LodgingBusiness: ['Lodging', SHOP], Hotel: ['Hotel', SHOP], Motel: ['Motel', SHOP], BedAndBreakfast: ['Bed & breakfast', SHOP],
  SelfStorage: ['Self storage', SHOP], EmploymentAgency: ['Employment agency', SHOP], RecyclingCenter: ['Recycling', SHOP],
  NGO: ['Nonprofit', 'nonprofit_501c3'], NonprofitOrganization: ['Nonprofit', 'nonprofit_501c3'],
  SportsOrganization: ['Sports organization', 'community_group'], SportsTeam: ['Sports team', 'community_group'],
  PerformingGroup: ['Performing arts', null], EducationalOrganization: ['Education', null], School: ['School', null],
  Preschool: ['Preschool', null], PlaceOfWorship: ['Place of worship', 'religious_org'], Church: ['Church', 'religious_org'],
  CatholicChurch: ['Church', 'religious_org'], Mosque: ['Mosque', 'religious_org'], Synagogue: ['Synagogue', 'religious_org'],
  HinduTemple: ['Temple', 'religious_org'], BuddhistTemple: ['Temple', 'religious_org'],
};
const ORGANIZATION_ONLY = new Set(['Organization', 'Corporation', 'OnlineBusiness']);
const BUSINESS_SUFFIX = /(Business|Store|Shop|Restaurant|Service|Contractor|Salon|Club|Clinic|Agency|Studio|Center|Centre)$/;
const NEVER_THE_BUSINESS = new Set(['WebSite', 'WebPage', 'Person', 'BreadcrumbList', 'ImageObject', 'SearchAction',
  'ItemList', 'Review', 'AggregateRating', 'Article', 'BlogPosting', 'NewsArticle', 'Product', 'Offer', 'Event',
  'FAQPage', 'Question', 'Answer', 'VideoObject', 'PostalAddress', 'GeoCoordinates', 'Menu', 'MenuSection', 'MenuItem']);

// "1703 Main Street": some site builders' location blocks carry the street where the name belongs.
const ADDRESS_LIKE = /^\d+[A-Za-z]?\s+(?:[NSEW]{1,2}\.?\s+)?[\w.' -]+\b(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|way|ln|lane|ct|court|pl|place|hwy|highway|pkwy|parkway)\.?$/i;

const asArray = (value) => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);
const bareType = (type) => String(type || '').replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, '').trim();
const typesOf = (node) => asArray(node && node['@type']).map(bareType).filter(Boolean);

/** Plain text from a JSON-LD string (some sites put HTML or entities in it). */
function plain(value, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return max && text.length > max ? text.slice(0, max) : text;
}

/** The JSON in one ld+json block, or null. Tolerates comment and CDATA wrappers and trailing commas. */
function parseBlock(raw) {
  const text = String(raw || '').trim()
    .replace(/^<!--/, '').replace(/-->$/, '')
    .replace(/^\s*\/\/\s*<!\[CDATA\[/, '').replace(/\/\/\s*\]\]>\s*$/, '')
    .trim();
  try { return JSON.parse(text); } catch { /* try the common slips */ }
  try {
    // eslint-disable-next-line no-control-regex
    return JSON.parse(text.replace(/,\s*([}\]])/g, '$1').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' '));
  } catch { return null; }
}

/** Every typed node in the blocks, nodes with the same @id joined. `partOf`: each department's node -> the place it is part of. */
function nodesIn(blocks) {
  const nodes = [];
  const byId = new Map();
  const partOf = new Map();
  let invalid = 0;
  const visit = (value, depth, as, parent) => {
    if (depth > 8 || nodes.length > 800) return;
    if (Array.isArray(value)) { value.forEach((item) => visit(item, depth + 1, as, parent)); return; }
    if (!value || typeof value !== 'object') return;
    if (value['@graph']) visit(value['@graph'], depth + 1);
    let node = parent;
    if (value['@type']) {
      const id = typeof value['@id'] === 'string' ? value['@id'] : null;
      if (id && byId.has(id)) {
        node = byId.get(id);
        Object.assign(node, { ...value, ...node });
      } else {
        node = { ...value };
        nodes.push(node);
        if (id) byId.set(id, node);
      }
      if (as === 'department' && parent) partOf.set(node, parent);
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== '@graph' && child && typeof child === 'object') visit(child, depth + 1, key, node);
    }
  };
  for (const raw of blocks) {
    const parsed = parseBlock(raw);
    if (parsed === null) invalid += 1;
    else visit(parsed, 0);
  }
  for (const node of nodes) {
    for (const { '@id': id } of asArray(node.department).filter(Boolean)) if (byId.has(id)) partOf.set(byId.get(id), node);
  }
  // An {"@id": "#org"} reference reads as the node it names.
  const resolve = (value) => (value && typeof value === 'object' && !Array.isArray(value) && value['@id'] && !value['@type']
    && byId.has(value['@id']) ? byId.get(value['@id']) : value);
  return { nodes, partOf, resolve, invalid };
}

function businessRank(node) {
  const types = typesOf(node);
  if (!types.length) return 0;
  const local = types.some((t) => !ORGANIZATION_ONLY.has(t) && (TYPES[t] || BUSINESS_SUFFIX.test(t)));
  if (local) return 2;
  if (types.some((t) => NEVER_THE_BUSINESS.has(t))) return 0;
  if (types.some((t) => ORGANIZATION_ONLY.has(t) || /Organization$/.test(t))) return 1;
  return 0;
}

const richness = (node) => ['description', 'telephone', 'address', 'openingHoursSpecification', 'openingHours',
  'priceRange', 'image', 'logo', 'sameAs', 'makesOffer', 'hasOfferCatalog', 'hasMenu'].filter((key) => node[key]).length;

function digits(value) { return String(value || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); }

/** The node that is the business, and the site's Organization node (for its logo and links) when it is another. */
function pickBusiness(nodes, known = {}) {
  const ranked = nodes.map((node) => ({ node, rank: businessRank(node) })).filter((entry) => entry.rank > 0);
  if (!ranked.length) return { business: null, organization: null, count: 0 };
  const knownPhone = digits(known.phone_e164);
  const knownCity = String(known.city || '').trim().toLowerCase();
  const score = ({ node, rank }) => {
    let s = rank * 100 + richness(node);
    const address = asArray(node.address)[0];
    if (knownPhone && digits(node.telephone) === knownPhone) s += 50;
    if (knownCity && address && typeof address === 'object' && String(address.addressLocality || '').trim().toLowerCase() === knownCity) s += 20;
    return s;
  };
  ranked.sort((a, b) => score(b) - score(a));
  const business = ranked[0].node;
  const organization = ranked.find((entry) => entry.node !== business && entry.rank === 1)?.node || null;
  return { business, organization, count: ranked.length };
}

function imageUrl(value, base) {
  for (const item of asArray(value)) {
    const url = typeof item === 'string' ? item : item && typeof item === 'object' ? (item.url || item.contentUrl) : null;
    if (typeof url !== 'string') continue;
    try {
      const parsed = new URL(url, base);
      if (/^https?:$/.test(parsed.protocol)) return parsed.href;
    } catch { /* next */ }
  }
  return null;
}

/** The street of "722 W Harvard Ave, Roseburg, OR 97471", when a site puts its whole address in the street field. */
function withoutTown(street, { city, state, zipcode }) {
  const parts = String(street || '').split(/\s*,\s*/).filter(Boolean);
  const town = [city, state, zipcode, 'USA', 'US', 'United States'].filter(Boolean).map((word) => word.toLowerCase());
  const isTown = (part) => town.includes(part.toLowerCase()) || /^[a-z]{2}\.?\s+\d{5}(-\d{4})?$/i.test(part);
  while (parts.length > 1 && isTown(parts[parts.length - 1])) parts.pop();
  return parts.join(', ') || null;
}

function addressOf(value) {
  const address = asArray(value)[0];
  if (!address) return null;
  if (typeof address === 'string') {
    // "1703 Main St, Camas, WA 98607" or Squarespace's "1703 Main Street\nVancouver, WA, 98660\nUnited States".
    const flat = address.trim().replace(/\s*\n\s*/g, ', ').replace(/\s+/g, ' ');
    const m = /^(.+?),\s*([^,]+?),\s*([A-Za-z]{2})\.?,?\s+(\d{5})(?:-\d{4})?\b/.exec(flat);
    return m ? { street: m[1].trim(), city: m[2].trim(), state: m[3].toUpperCase(), zipcode: m[4] } : null;
  }
  if (typeof address !== 'object') return null;
  const street = plain(asArray(address.streetAddress).join(', '), 200);
  const city = plain(address.addressLocality, 100);
  const state = plain(typeof address.addressRegion === 'object' ? address.addressRegion?.name : address.addressRegion, 50);
  const zip = /\d{5}(?:-\d{4})?/.exec(String(address.postalCode || ''));
  const zipcode = zip ? zip[0].slice(0, 5) : null;
  const out = { street: withoutTown(street, { city, state, zipcode }), city: city || null, state: state || null, zipcode };
  return out.street || out.city || out.zipcode ? out : null;
}

/**
 * Squarespace's location block puts the first address line in `name` and the second ("Suite A") in the address:
 * the street is that name, with the suite after it.
 */
function withStreetFromName(address, name) {
  if (!name || !ADDRESS_LIKE.test(name)) return address;
  if (!address) return null;
  const street = address.street;
  if (!street) return { ...address, street: name };
  if (/^(suite|ste\.?|unit|apt\.?|#|bldg\.?|building|floor|fl\.?)\b/i.test(street) || /^#/.test(street)) {
    return { ...address, street: `${name} ${street}` };
  }
  return address;
}

/** Cents from a schema.org price (12.5, "12.50", "$12.50"), only in US dollars (or no currency given). */
function priceCents(offer) {
  if (!offer || typeof offer !== 'object') return null;
  const spec = asArray(offer.priceSpecification)[0];
  const currency = String(offer.priceCurrency || spec?.priceCurrency || 'USD').toUpperCase();
  if (currency !== 'USD') return null;
  const raw = offer.price ?? spec?.price;
  const value = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(/[$,\s]/g, ''));
  if (!Number.isFinite(value) || value < 0 || value >= 100000) return null;
  return Math.round(value * 100);
}

/** Catalog lines the site declares: offers (makesOffer, hasOfferCatalog) and menus (hasMenu → sections → items). */
function itemsOf(business, nodes, resolve, defaultKind) {
  const items = [];
  const push = (name, kind, cents, description) => {
    const clean = plain(name, 120);
    if (!clean || items.some((item) => item.name.toLowerCase() === clean.toLowerCase())) return;
    items.push({ name: clean, kind, price_cents: cents, description: plain(description, 300) });
  };
  const fromOffer = (offerRaw, depth = 0) => {
    const offer = resolve(offerRaw);
    if (!offer || typeof offer !== 'object' || depth > 4) return;
    const types = typesOf(offer);
    if (types.includes('OfferCatalog')) { asArray(offer.itemListElement).forEach((el) => fromOffer(el, depth + 1)); return; }
    if (types.includes('ListItem')) { fromOffer(offer.item, depth + 1); return; }
    const thing = resolve(offer.itemOffered) || (types.includes('Offer') ? null : offer);
    if (!thing || typeof thing !== 'object') return;
    const thingTypes = typesOf(thing);
    const kind = thingTypes.includes('Product') ? 'product' : thingTypes.includes('Service') ? 'service' : defaultKind;
    push(thing.name, kind, types.includes('Offer') ? priceCents(offer) : priceCents(asArray(thing.offers)[0]), thing.description);
  };
  const fromMenu = (menuRaw, depth = 0) => {
    const menu = resolve(menuRaw);
    if (!menu || typeof menu !== 'object' || depth > 4) return;
    asArray(menu.hasMenuSection).forEach((section) => fromMenu(section, depth + 1));
    for (const itemRaw of asArray(menu.hasMenuItem)) {
      const item = resolve(itemRaw);
      if (item && typeof item === 'object') push(item.name, 'menu_item', priceCents(asArray(item.offers)[0]), item.description);
    }
  };
  if (business) {
    asArray(business.makesOffer).forEach((offer) => fromOffer(offer));
    asArray(business.hasOfferCatalog).forEach((catalog) => fromOffer(catalog));
    asArray(business.hasMenu).forEach((menu) => (typeof menu === 'object' ? fromMenu(menu) : null));
  }
  // A menu page often carries a Menu node of its own.
  for (const node of nodes) if (typesOf(node).includes('Menu')) fromMenu(node);
  return items;
}

/** A same-site menu page the business names (hasMenu / menu as a URL), or null. */
function menuUrlOf(business, base) {
  for (const value of [...asArray(business?.hasMenu), ...asArray(business?.menu)]) {
    const href = typeof value === 'string' ? value : value && typeof value === 'object' && !value['@type'] ? value.url || value['@id'] : null;
    if (typeof href !== 'string') continue;
    try {
      const url = new URL(href, base);
      if (/^https?:$/.test(url.protocol)) return url.href;
    } catch { /* next */ }
  }
  return null;
}

/**
 * What the page's JSON-LD says about the business.
 * @returns {{ found: boolean, blocks: number, invalid: number, nodes: number, businessNodes: number,
 *   sparse: boolean, name, description, tagline, telephone, email, priceRange, cuisine, sameAs: string[], logo,
 *   image, address, hours: object[], items: object[], categories: string[], entityType: string|null, menuUrl }}
 */
function readJsonLd(blocks, { base, known = {}, today } = {}) {
  const { nodes, resolve, invalid } = nodesIn(blocks);
  const { business, organization, count } = pickBusiness(nodes, known);
  const empty = { found: false, blocks: blocks.length, invalid, nodes: nodes.length, businessNodes: 0, sparse: true,
    sameAs: [], hours: [], items: [], categories: [], entityType: null };
  if (!business) {
    const items = itemsOf(null, nodes, resolve, 'menu_item');
    return { ...empty, items };
  }
  const org = organization || {};
  const types = typesOf(business);
  const generic = (t) => t === 'LocalBusiness' || ORGANIZATION_ONLY.has(t);
  const listed = [...types.filter((t) => TYPES[t] && !generic(t)), ...types.filter((t) => TYPES[t] && generic(t))];
  const categories = [...new Set(listed.map((t) => TYPES[t][0]).filter(Boolean))];
  for (const t of types) {
    if (!TYPES[t] && BUSINESS_SUFFIX.test(t) && !ORGANIZATION_ONLY.has(t)) {
      categories.push(t.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()).replace(/ (\w)/g, (m, c) => ` ${c.toLowerCase()}`));
    }
  }
  const entityType = listed.map((t) => TYPES[t][1]).find(Boolean)
    || (types.some((t) => !TYPES[t] && BUSINESS_SUFFIX.test(t)) ? SHOP : null);
  const defaultKind = entityType === HOME || categories.some((c) => /services?$/i.test(c)) ? 'service'
    : types.some((t) => /Store|Shop$/.test(t)) ? 'product'
      : types.some((t) => ['FoodEstablishment', 'Restaurant', 'Bakery', 'BarOrPub', 'CafeOrCoffeeShop', 'FastFoodRestaurant',
        'IceCreamShop', 'Brewery', 'Winery', 'Distillery'].includes(t)) ? 'menu_item' : 'service';

  let hours = fromSpecification(business.openingHoursSpecification, today);
  if (!hours.length) hours = fromStrings(business.openingHours);
  const items = itemsOf(business, nodes, resolve, defaultKind);
  const cuisine = asArray(business.servesCuisine).map((c) => plain(c, 40)).filter(Boolean).join(', ') || null;
  const result = {
    found: true,
    blocks: blocks.length,
    invalid,
    nodes: nodes.length,
    businessNodes: count,
    name: [plain(business.name, 200), plain(org.name, 200)].find((n) => n && !ADDRESS_LIKE.test(n)) || null,
    description: plain(business.description, 2000) || plain(org.description, 2000),
    tagline: plain(business.slogan, 255) || plain(org.slogan, 255),
    telephone: plain(asArray(business.telephone)[0], 40) || plain(asArray(org.telephone)[0], 40),
    email: plain(asArray(business.email)[0], 200) || plain(asArray(org.email)[0], 200),
    priceRange: plain(business.priceRange, 20),
    cuisine: cuisine && cuisine.length > 100 ? cuisine.slice(0, 100) : cuisine,
    sameAs: [...asArray(business.sameAs), ...asArray(org.sameAs)].filter((s) => typeof s === 'string'),
    logo: imageUrl(business.logo, base) || imageUrl(org.logo, base),
    image: imageUrl(business.image, base),
    address: withStreetFromName(addressOf(business.address), plain(business.name, 200)),
    hours,
    items,
    categories: categories.slice(0, 5),
    entityType,
    menuUrl: menuUrlOf(business, base),
  };
  const facts = [result.description, hours.length, result.telephone, result.address, items.length].filter(Boolean).length;
  // Sparse: a bare Organization, or a business node with fewer than three of description, hours, phone, address and
  // offers. Then the Claude draft may help.
  result.sparse = businessRank(business) < 2 || facts < 3;
  return result;
}

/**
 * Every place the page's JSON-LD says a business is at, one per branch on a page that lists them:
 * [{ name, organization, department, telephone, address: { street, city, state, zipcode }, point: { lat, lng }|null }].
 * Only places with a street. `organization`: the page calls it an Organization, no more, so the address may be its head
 * office. `department`: part of another place, with a phone of its own but that place's address, which may be a copy: a
 * car dealer's service shop stands at the showroom's address, wherever the shop is.
 */
function readLocations(blocks) {
  const { nodes, partOf, resolve } = nodesIn(blocks);
  const phoneOf = (node) => plain(asArray(node.telephone)[0], 40);
  const streetOf = (node) => addressOf(resolve(asArray(node.address)[0]))?.street?.toLowerCase();
  const out = [];
  for (const node of nodes) {
    if (!businessRank(node)) continue;
    const name = plain(node.name, 200);
    const whole = partOf.get(node);
    const department = Boolean(whole) && digits(phoneOf(node)) !== digits(phoneOf(whole)) && streetOf(node) === streetOf(whole);
    // The address is the business's own, or its `location`'s.
    for (const holder of [node, ...asArray(node.location).map(resolve)]) {
      if (!holder || typeof holder !== 'object') continue;
      const geo = resolve(asArray(holder.geo)[0]) || {};
      const [lat, lng] = [Number.parseFloat(geo.latitude), Number.parseFloat(geo.longitude)];
      for (const written of asArray(holder.address)) {
        const address = withStreetFromName(addressOf(resolve(written)), name);
        if (!address?.street) continue;
        out.push({
          name: name && !ADDRESS_LIKE.test(name) ? name : null,
          organization: businessRank(node) < 2,
          department,
          telephone: phoneOf(holder.telephone ? holder : node),
          address,
          point: Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null,
        });
      }
    }
  }
  return out;
}

module.exports = { readJsonLd, readLocations, parseBlock, plain };
