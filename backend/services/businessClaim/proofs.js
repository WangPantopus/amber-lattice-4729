'use strict';

// Which proofs a found business can use, and the small rules they share: the website domains a proof can stand on,
// free webmail, masking a phone.

// Addresses anyone can get: an email there proves nothing about a business.
const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'rocketmail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'aim.com', 'protonmail.com', 'proton.me', 'pm.me',
  'gmx.com', 'gmx.us', 'mail.com', 'zoho.com', 'zohomail.com', 'yandex.com', 'hey.com', 'fastmail.com',
  'tutanota.com', 'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'bellsouth.net', 'cox.net',
  'charter.net', 'earthlink.net', 'frontier.com', 'centurylink.net', 'q.com', 'juno.com', 'netzero.net',
]);

// Sites that host many businesses' pages. A page there is not the business's own domain: no email on it, no DNS. The
// monthly catalog build uses this list too, to pick a listing's own website (scripts/business-catalog).
const SHARED_SITES = [
  'facebook.com', 'fb.com', 'instagram.com', 'tiktok.com', 'x.com', 'twitter.com', 'linkedin.com', 'youtube.com',
  'yelp.com', 'google.com', 'goo.gl', 'g.page', 'business.site', 'linktr.ee', 'linktree.com', 'nextdoor.com',
  'tripadvisor.com', 'doordash.com', 'ubereats.com', 'grubhub.com', 'toasttab.com', 'square.site', 'squareup.com',
  'wixsite.com', 'squarespace.com', 'weebly.com', 'wordpress.com', 'godaddysites.com', 'carrd.co', 'myshopify.com',
  'business.com', 'mindbodyonline.com', 'vagaro.com', 'booksy.com', 'schedulicity.com', 'styleseat.com',
  'etsy.com', 'amazon.com', 'angi.com', 'homeadvisor.com', 'thumbtack.com', 'houzz.com', 'bbb.org',
  // Online ordering, booking and menu platforms that give each business a page or subdomain of their own domain
  // (found on December 3: a café's listed website was cafenatalia.food-ts.com).
  'food-ts.com', 'chownow.com', 'menufy.com', 'order.online', 'clover.com', 'popmenu.com', 'slicelife.com',
  'beyondmenu.com', 'menupages.com', 'allmenus.com', 'seamless.com', 'postmates.com', 'ezcater.com', 'olo.com',
  'spoton.com', 'opentable.com', 'resy.com', 'exploretock.com', 'sevenrooms.com', 'acuityscheduling.com',
  'setmore.com', 'genbook.com', 'square.online',
  // Site builders and hosts whose free subdomains many unrelated businesses share.
  'webflow.io', 'netlify.app', 'vercel.app', 'github.io', 'jimdosite.com', 'site123.me', 'strikingly.com',
  'mystrikingly.com', 'yolasite.com', 'webnode.com', 'ueniweb.com', 'wix.com', 'editorx.io', 'blogspot.com',
  'tumblr.com', 'business.google.com', 'sites.google.com',
  // Directories, link shorteners, and booking, ticket and payment sites that listings in Washington and Oregon give as their
  // website (found on December 21).
  'wikipedia.org', 'yellowpages.com', 'superpages.com', 'dexknows.com', 'citysearch.com', 'mapquest.com',
  'foursquare.com', 'manta.com', 'bizapedia.com', 'buzzfile.com', 'dandb.com', 'cortera.com', 'whitepages.com',
  'magicyellow.com', 'whodoyou.com', 'locality.com', 'cityranked.com', 'chamberofcommerce.com', 'cityseekr.com',
  'eventseeker.com', 'oregonlive.com', 'indeed.com', 'roadtrippers.com', 'parkopedia.com', 'groupon.com',
  'restaurant.com', 'menuism.com', 'menupix.com', 'diningguide.com', 'foodeist.com', 'urbanspoon.com', 'untappd.com',
  'foodcartsportland.com', 'singleplatform.com', 'localharvest.org', 'wheresweed.com', 'weedmaps.com', 'leafly.com',
  'allbud.com', 'dutchie.com', 'psychologytoday.com', 'wellness.com', 'kareo.com', 'zillow.com', 'trulia.com',
  'homesnap.com', 'loopnet.com', 'airbnb.com', 'abnb.me', 'vrbo.com', 'homeaway.com', 'hipcamp.com', 'buildzoom.com',
  'angieslist.com', 'servicemagic.com', 'contractors.com', 'porch.com', 'massagebook.com', 'fresha.com', 'mytime.com',
  'phorest.com', 'gocheckin.net', 'joinblvd.com', 'heygoldie.com', 'mangomint.com', 'moego.pet', 'pocketsuite.io',
  'getsquire.com', 'glossgenius.com', 'bookedby.com', 'skytab.com', 'hotplate.com', 'square.link', 'ueni.com',
  'brand.site', 'bit.ly', 'tinyurl.com', 'share.google', 'g.co', 'wa.me', 'bio.site', 'msha.ke', 'beacons.ai',
  'lnk.bio', 'linkin.bio', 'campsite.bio', 'taplink.cc', 'flow.page', 'liinks.co', 'yelp.to', 'youtu.be', 'forms.gle',
  'mailchi.mp', 'stan.store', 'pinterest.com', 'myspace.com', 'flickr.com', 'vimeo.com', 'spotify.com', 'patreon.com',
  'discord.gg', 'ebay.com', 'eventbrite.com', 'signupgenius.com', 'calendly.com', 'jotform.com', 'zeffy.com',
  'gofundme.com', 'gofund.me', 'paypal.com', 'paypal.me', 'venmo.com', 'cash.app', 'withcherry.com',
  'fb.me', 'shopify.com', 'square.com', 'gloriafood.com', 'booking.com', 'healthgrades.com', 'realtor.com', 'apartments.com',
  'local.yahoo.com', 'maps.apple.com',
  // Money desks and machines inside other people's shops.
  'westernunion.com', 'moneygram.com', 'bytefederal.com', 'coinflip.tech',
];

const onSite = (domain, site) => domain === site || domain.endsWith(`.${site}`);

/** A website's host, lowercase, without "www."; null for anything that isn't a plain http(s) host name. */
function domainOf(urlOrDomain) {
  let text = String(urlOrDomain || '').trim().toLowerCase();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(text)) text = `https://${text}`;
  let host;
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    host = url.hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '').replace(/\.$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /^\d+(\.\d+){3}$/.test(host)) return null;
  return host;
}

/** A full http(s) URL for a website given as a URL or a bare domain ("lacamas.com" → "https://lacamas.com"), or null. */
function httpsUrl(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text.replace(/^\/+/, '')}`;
  return domainOf(withScheme) ? withScheme : null;
}

/** A domain on a site that hosts many businesses (a Facebook page, a Wix subdomain). */
function isSharedSite(domain) {
  return Boolean(domain) && SHARED_SITES.some((site) => onSite(domain, site));
}

/** The business's own domain (email can prove it), or null. */
function ownDomain(urlOrDomain) {
  const domain = domainOf(urlOrDomain);
  if (!domain || isSharedSite(domain) || FREE_EMAIL_DOMAINS.has(domain)) return null;
  return domain;
}

function isFreeEmailDomain(domain) {
  return FREE_EMAIL_DOMAINS.has(String(domain || '').toLowerCase());
}

/** "(360) •••-•142": the area code and the last three digits of a US number. */
function maskPhone(e164) {
  const digits = String(e164 || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (digits.length !== 10) return null;
  return `(${digits.slice(0, 3)}) •••-•${digits.slice(7)}`;
}

/** "(360) 555-0142". */
function displayPhone(e164) {
  const digits = String(e164 || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (digits.length !== 10) return null;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/** "j•••@lacamasgutter.com". */
function maskEmail(email) {
  const [local, domain] = String(email || '').split('@');
  if (!local || !domain) return null;
  return `${local[0]}•••@${domain}`;
}

// Fastest first (contract §5.1).
const PROOF_ORDER = ['registry_phone', 'domain_email', 'dns_txt', 'catalog_phone', 'mail_code', 'document'];

/**
 * The proofs a found business can use, fastest first. `members` are the tied entries of one result:
 * { source: 'public_record'|'catalog'|'map_place', has_phone, has_registry_phone?, public_phone?, website_domain, website, street, home_like }.
 */
function availableProofs(members, chainDomains = new Set()) {
  const proofs = new Set(['document']);
  const registryPhone = members.some((m) => (m.has_registry_phone != null
    ? Boolean(m.has_registry_phone)
    : m.source === 'public_record' && m.has_phone));
  if (registryPhone) proofs.add('registry_phone');
  // A chain's domain (many locations, or a brand) proves a job at the chain, not this store.
  const usable = (m) => {
    const domain = domainOf(m.website_domain || m.website);
    return domain && !isSharedSite(domain) && !chainDomains.has(domain) && !m.brand ? domain : null;
  };
  if (members.some((m) => usable(m) && ownDomain(usable(m)))) proofs.add('domain_email');
  if (members.some((m) => usable(m))) proofs.add('dns_txt');
  const listingPhone = members.some((m) => Boolean(m.public_phone) || (m.source !== 'public_record' && m.has_phone));
  if (!registryPhone && listingPhone) proofs.add('catalog_phone');
  if (members.some((m) => m.street) && !members.some((m) => m.home_like)) proofs.add('mail_code');
  return PROOF_ORDER.filter((proof) => proofs.has(proof));
}

/** 'YYYY-MM-DD' from a date string or a Date (pg answers Dates), or null. */
function isoDay(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

const KIND_LABELS = {
  contractor_licence: 'Contractor', nonprofit: 'Nonprofit', health_credential: 'Health provider', carrier: 'Carrier',
  childcare_licence: 'Childcare', liquor_licence: 'Bar or liquor store', registration: null,
};
const sentence = (text) => {
  const t = String(text || '').trim().toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : null;
};

/**
 * What a record's business does, in a few words: its licence specialty ("Painting/wallcovering"), its licence type
 * when the specialty says nothing ("General contractor", "Electrical contractor"), the health taxonomy, or its kind.
 */
function categoryOfRecord(record) {
  if (!record) return null;
  const licence = record.facts?.licence || {};
  const specialty = Array.isArray(licence.specialties) ? licence.specialties[0] : null;
  const type = licence.type ? String(licence.type) : '';
  // WA's construction licences name a trade as the specialty; its plumbing and electrical licences name a level there
  // ("RESIDENTIAL", "JOURNEY LEVEL"), so the type says more. Oregon's types carry residential/commercial and a level.
  if (/^construction contractor$/i.test(type)) {
    return specialty && !/^general$/i.test(specialty) ? sentence(specialty) : 'General contractor';
  }
  if (type) return sentence(type.replace(/^(residential|commercial)\s+/i, '').replace(/\s+level\s+\d+$/i, ''));
  if (specialty) return sentence(specialty);
  const taxonomy = record.facts?.health?.taxonomies?.find((t) => t.primary) || record.facts?.health?.taxonomies?.[0];
  if (taxonomy?.label) return taxonomy.label;
  return KIND_LABELS[record.kind] || null;
}

/**
 * Shapes a catalog row's embedded national registry record into the PublicBusinessRecord server shape used by
 * trustLinesForRecord, enrich, businessFile, and nonprofit EIN auto-approval. Never carries private_people.
 */
function recordFromCatalog(place) {
  const reg = place?.registry;
  if (!reg) return null;
  return {
    id: null,
    source: reg.source,
    source_id: reg.source_id,
    source_label: reg.source_label || 'Public record',
    kind: reg.kind,
    name: place.name,
    address: place.home_like || place.is_individual ? null : (place.street || null),
    city: place.city || null,
    state: place.state || null,
    zipcode: place.zipcode || null,
    phone_e164: reg.phone_e164 || null,
    website_domain: place.website_domain || null,
    status: reg.status || null,
    valid_from: reg.since ? `${reg.since}-01-01` : null,
    is_individual: Boolean(place.is_individual),
    is_home_like: Boolean(place.home_like),
    identifiers: reg.identifiers || {},
    facts: reg.facts || {},
    checked_on: isoDay(place.source_date),
    fetched_at: place.source_date || null,
  };
}

// A domain on this many listings or more is a chain's: its email or DNS proves a job there, not one store.
const CHAIN_LISTINGS = 3;

module.exports = {
  SHARED_SITES, categoryOfRecord, recordFromCatalog, CHAIN_LISTINGS, httpsUrl, isoDay, domainOf, ownDomain, isSharedSite, isFreeEmailDomain, maskPhone, displayPhone, maskEmail, availableProofs, PROOF_ORDER,
};
