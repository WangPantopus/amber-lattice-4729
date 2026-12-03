/**
 * What a page's links say: the business's social profiles (Instagram, Facebook, Yelp, TikTok, X, YouTube,
 * LinkedIn, Nextdoor), its phone (tel:) and email (mailto:), and which same-site page is worth a second look for
 * hours or services (/menu, /services, /about and their usual cousins).
 */

const { normalizeUsNumber } = require('../fastCheck/phoneProvider');

// The site builders' and platforms' own profiles that templates link to by default.
const PLATFORM_HANDLES = new Set(['wix', 'wixcom', 'squarespace', 'godaddy', 'shopify', 'wordpress', 'wordpressdotcom',
  'weebly', 'toasttab', 'toast', 'mindbody', 'mindbodyonline', 'vagaro', 'square', 'squareup', 'yelp', 'facebook',
  'instagram', 'tiktok', 'twitter', 'x', 'youtube', 'linkedin', 'nextdoor', 'google', 'bentobox', 'popmenu',
  'doordash', 'ubereats', 'grubhub', 'opentable', 'resy', 'toast_tab', 'toast-inc', 'getbento', 'chownow', 'olo',
  'clover', 'booksy', 'styleseat', 'glossgenius', 'squarespacehelp', 'wixwebsite', 'sharer', 'share', 'intent', 'home',
  'login']);

const SOCIAL_RULES = [
  { key: 'instagram', host: /(^|\.)instagram\.com$/, path: /^\/([A-Za-z0-9._]{1,30})\/?$/, url: (h) => `https://www.instagram.com/${h}/` },
  { key: 'facebook', host: /(^|\.)(facebook|fb)\.com$/, path: /^\/(?:pg\/)?([A-Za-z0-9.\-]{2,80})\/?(?:about\/?|$)/, url: (h) => `https://www.facebook.com/${h}` },
  { key: 'facebook', host: /(^|\.)(facebook|fb)\.com$/, path: /^\/profile\.php$/, url: (h, u) => `https://www.facebook.com/profile.php?id=${u.searchParams.get('id')}`, needId: true },
  { key: 'yelp', host: /(^|\.)yelp\.com$/, path: /^\/biz\/([A-Za-z0-9\-%]{2,150})\/?$/, url: (h) => `https://www.yelp.com/biz/${h}` },
  { key: 'tiktok', host: /(^|\.)tiktok\.com$/, path: /^\/@([A-Za-z0-9._]{2,30})\/?$/, url: (h) => `https://www.tiktok.com/@${h}` },
  { key: 'x', host: /(^|\.)(twitter|x)\.com$/, path: /^\/([A-Za-z0-9_]{1,15})\/?$/, url: (h) => `https://x.com/${h}` },
  { key: 'youtube', host: /(^|\.)youtube\.com$/, path: /^\/(@[A-Za-z0-9._\-]{2,60}|(?:channel|c|user)\/[A-Za-z0-9_\-]{2,60})\/?$/, url: (h) => `https://www.youtube.com/${h}` },
  { key: 'linkedin', host: /(^|\.)linkedin\.com$/, path: /^\/company\/([A-Za-z0-9\-_%]{2,100})\/?$/, url: (h) => `https://www.linkedin.com/company/${h}` },
  { key: 'nextdoor', host: /(^|\.)nextdoor\.com$/, path: /^\/pages\/([A-Za-z0-9\-_]{2,120})\/?$/, url: (h) => `https://nextdoor.com/pages/${h}/` },
];

/** { key, url } for a profile link, or null for anything else (posts, share buttons, the platform's own page). */
function socialOf(href) {
  let url;
  try { url = new URL(href); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  for (const rule of SOCIAL_RULES) {
    if (!rule.host.test(host)) continue;
    const m = rule.path.exec(url.pathname);
    if (!m) continue;
    if (rule.needId) {
      if (!/^\d{5,20}$/.test(url.searchParams.get('id') || '')) continue;
      return { key: rule.key, url: rule.url(null, url) };
    }
    const handle = m[1];
    const bare = handle.replace(/^@/, '').toLowerCase();
    if (PLATFORM_HANDLES.has(bare) || /^(p|reel|reels|explore|accounts|stories|tv|watch|embed|hashtag|search|events|groups|pages|plugins|dialog|tr|policies|privacy|help|legal|about)$/.test(bare)) continue;
    return { key: rule.key, url: rule.url(handle, url) };
  }
  return null;
}

/** The social profiles in a list of links, first one per network wins: { instagram: url, … }. */
function socialLinks(hrefs) {
  const out = {};
  for (const href of hrefs) {
    const social = socialOf(href);
    if (social && !out[social.key]) out[social.key] = social.url;
  }
  return out;
}

const EMAIL = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;
const NOT_THE_BUSINESS_EMAIL = /(^|[.@])(example\.(com|org)|domain\.com|email\.com|sentry\.io|wix\.com|wixpress\.com|squarespace\.com|godaddy\.com|yourdomain|yoursite)/i;

/** The page's phone (the tel: number linked most, US numbers only) and email (the first mailto: that looks real). */
function contactLinks(links) {
  const phones = new Map();
  let email = null;
  for (const { href } of links) {
    if (/^tel:/i.test(href)) {
      let number = href.slice(4);
      try { number = decodeURIComponent(number); } catch { /* as written */ }
      const e164 = normalizeUsNumber(number);
      if (e164) phones.set(e164, (phones.get(e164) || 0) + 1);
    } else if (/^mailto:/i.test(href) && !email) {
      let address = href.slice(7).split('?')[0];
      try { address = decodeURIComponent(address); } catch { /* as written */ }
      address = address.trim();
      if (EMAIL.test(address) && !NOT_THE_BUSINESS_EMAIL.test(address) && !/^(no-?reply|donotreply)@/i.test(address)) email = address.toLowerCase();
    }
  }
  const phone = [...phones.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  return { phone, email };
}

const siteOf = (host) => String(host || '').toLowerCase().replace(/^www\./, '');

const PAGE_WORDS = {
  menu: /^(menu|menus|our-menu|food-menu|food|dinner|lunch|brunch|breakfast|drinks|drink-menu|food-drink|food-and-drink|eat)$/,
  services: /^(services|our-services|what-we-do|pricing|prices|rates|treatments|classes|memberships|service-menu|services-pricing|services-and-pricing)$/,
  about: /^(about|about-us|our-story|contact|contact-us|hours|visit|visit-us|location|locations|find-us|hours-location|hours-and-location|hours-locations)$/,
};
const TEXT_WORDS = {
  menu: /^(menu|menus|our menu|food|food & drink|food and drink|drinks)$/i,
  services: /^(services|our services|pricing|prices|rates|treatments|classes|memberships|what we do)$/i,
  about: /^(about|about us|our story|contact|contact us|hours|visit|visit us|location|locations|find us|hours & location|hours and location)$/i,
};
const NOT_A_PAGE = /\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mov)$/i;

/**
 * The one same-site page worth reading for what the home page lacked, or null. `needs` is { hours, items }.
 * A page named for menus or services helps with items; about, contact, hours and visit pages with hours.
 */
function secondPage(links, pageUrl, { needs, menuUrl } = {}) {
  const home = new URL(pageUrl);
  const candidates = [];
  const consider = (href, text, bonus = 0) => {
    let url;
    try { url = new URL(href); } catch { return; }
    if (!/^https?:$/.test(url.protocol) || siteOf(url.hostname) !== siteOf(home.hostname)) return;
    if (url.pathname === home.pathname || NOT_A_PAGE.test(url.pathname)) return;
    const segments = url.pathname.split('/').filter(Boolean).map((s) => s.toLowerCase());
    if (!segments.length || segments.length > 2) return;
    const last = segments[segments.length - 1].replace(/\.(html?|php|aspx?)$/, '');
    const words = String(text || '').trim();
    const family = Object.keys(PAGE_WORDS).find((f) => PAGE_WORDS[f].test(last) || TEXT_WORDS[f].test(words));
    if (!family) return;
    let score = bonus;
    if (needs.items && (family === 'menu' || family === 'services')) score += 3;
    if (needs.hours && family === 'about') score += /hours|visit|location|find/.test(`${last} ${words.toLowerCase()}`) ? 3 : 2;
    if (score <= 0) return;
    url.hash = '';
    candidates.push({ url: url.href, score, family });
  };
  if (menuUrl && needs.items) consider(menuUrl, 'menu', 1);
  for (const link of links) if (link.url) consider(link.url, link.text);
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] || null;
}

module.exports = { socialLinks, socialOf, contactLinks, secondPage, siteOf };
