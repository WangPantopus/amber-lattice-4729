'use strict';

// "Paste your website": a business that is on no list gets the same "Is this you?" as one that is, made from its own
// site. Its candidate id is `web:<the address>`, which enrich.js reads again (from memory) for the confirm step.
//
// What a website says about itself proves nothing: anybody can write "Nike" and a phone number on theirs. So the only
// proof offered is a document, as for a business typed by hand; the site's own email, phone and DNS are never offered.
// A listing or a public record of the same website comes first in the answer, with its own proofs.

const logger = require('../../utils/logger');
const { ClaimError } = require('./evidence');
const { find } = require('./find');
const { domainOf, httpsUrl, isSharedSite, displayPhone } = require('./proofs');
const { normalizePhone, namesAgree } = require('../../utils/businessTieRule');
const { websiteUrl } = require('../businessEnrichment');

const WEB_ID = /^web:(.{4,300})$/;
const MOST_LISTED = 3;

// A page on one of these is no website of the business's own, and they turn readers away.
const PROFILE_SITES = ['facebook.com', 'fb.com', 'instagram.com', 'tiktok.com', 'x.com', 'twitter.com', 'linkedin.com', 'youtube.com',
  'yelp.com', 'google.com', 'goo.gl', 'g.page', 'nextdoor.com', 'tripadvisor.com', 'doordash.com', 'ubereats.com', 'grubhub.com',
  'angi.com', 'homeadvisor.com', 'thumbtack.com', 'houzz.com', 'bbb.org', 'etsy.com', 'amazon.com', 'linktr.ee', 'linktree.com'];
const onSite = (host, site) => host === site || host.endsWith(`.${site}`);

/** The address in a `web:` candidate id, or null for any other id. */
function websiteOfCandidate(candidateId) {
  const [, address] = WEB_ID.exec(String(candidateId || '')) || [];
  return address ? httpsUrl(`https://${address}`) : null;
}

/** What was typed as an address to read; refuses in the owner's words. */
function addressOf(typed) {
  const parsed = websiteUrl(String(typed || '').slice(0, 2048));
  const host = parsed?.url?.hostname.replace(/^www\./, '').toLowerCase();
  if (!host || !/\.[a-z][a-z0-9-]+$/.test(host)) {
    throw new ClaimError(422, 'not_a_website', 'That doesn\'t look like a website. Paste its address, like joesbakery.com.');
  }
  if (PROFILE_SITES.some((site) => onSite(host, site)) && host !== 'sites.google.com') {
    throw new ClaimError(422, 'not_own_website', 'Paste your business\'s own website. A page on another site, like Facebook or Yelp, can\'t be read.');
  }
  // What tracks where a visitor came from is no part of the address.
  const { url } = parsed;
  const path = url.pathname.replace(/\/+$/, '');
  return { url: `https://${url.host}${path}`, id: `web:${url.host}${path}`.slice(0, 304), host };
}

const NOT_READ = {
  robots_disallowed: 'This website asks not to be read by other services, so we can\'t fill in your page from it.',
  timeout: 'This website took too long to answer. Try again, or enter your business yourself.',
  too_large: 'This website is too large to read. Enter your business yourself.',
};

/** "north-star-pacific.vercel.app" → "North Star Pacific", for a site that never says its own name. */
function nameFromHost(host) {
  const label = host.split('.')[0];
  return label.split(/[-_]+/).filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
}

/** The businesses we already list with this very website, or with its phone and name. */
async function alreadyListed({ host, name = null, phone = null, userId }) {
  const asked = await Promise.all([
    isSharedSite(host) ? null : find({ q: host }),
    phone ? find({ phone, q: name }) : null,
  ].map((ask) => Promise.resolve(ask).catch((error) => {
    logger.warn('businessClaim.from_website_find_failed', { error: error.message, userId });
    return null;
  })));
  const [bySite, byPhone] = asked.map((answer) => answer?.results || []);
  const same = [
    ...bySite.filter((result) => domainOf(result.website_domain) === host),
    ...byPhone.filter((result) => namesAgree(result.name, name)
      && (domainOf(result.website_domain) === host || normalizePhone(result.phone_display) === phone)),
  ];
  return [...new Map(same.map((result) => [result.candidate_id, result])).values()].slice(0, MOST_LISTED);
}

/**
 * @param {{ url: string }} body
 * @param {{ userId: string, signal?: AbortSignal }} ctx
 * @returns the shape of find.js: `results`, what we list already first and the website's own last
 */
async function fromWebsite(body, { userId, signal }) {
  const { url, id, host } = addressOf(body.url);
  // Needed here, not above: enrich.js reads `web:` ids with this file.
  // eslint-disable-next-line global-require
  const read = await require('./enrich').enrichPreview({ candidate_id: id }, { userId, signal });
  const sources = { records: 'ok', catalog: 'ok', map: 'ok' };
  if (!read?.website?.fetched) {
    // A site that is down for a moment hides nobody we list already.
    const listed = await alreadyListed({ host, userId });
    if (listed.length) return { results: listed, website: { url, fetched: false }, sources };
    throw new ClaimError(422, 'website_not_read', NOT_READ[read?.website?.reason]
      || 'We couldn\'t open this website. Check the address, or enter your business yourself.', { reason: read?.website?.reason || null });
  }
  const said = (key) => read.fields.find((field) => field.key === key)?.value ?? null;
  const name = String(said('name') || nameFromHost(host)).slice(0, 100);
  const phone = normalizePhone(said('public_phone'));
  const place = read.location || {};
  const listed = await alreadyListed({ host, name, phone, userId });
  return {
    results: [...listed, {
      candidate_id: id,
      source: 'catalog',
      source_label: 'Your website',
      kind: 'place',
      name,
      category: read.suggested_categories[0] || null,
      street: place.street || null,
      city: place.city || null,
      state: place.state || null,
      zipcode: place.zipcode || null,
      distance_m: null,
      licence: null,
      status: null,
      since: null,
      phone_display: phone ? displayPhone(phone) : null,
      phone_masked: false,
      website_domain: host,
      checked_on: new Date().toISOString().slice(0, 10),
      already_claimed: false,
      claimed_by_this_business: false,
      also: [],
      maybe_also: [],
      available_proofs: ['document'],
    }],
    website: { url: read.website.url || url, fetched: true },
    sources,
  };
}

module.exports = { fromWebsite, websiteOfCandidate, addressOf, nameFromHost };
