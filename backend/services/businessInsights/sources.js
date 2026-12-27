'use strict';

/**
 * The names Wave F's business metrics are counted under (spec 4.1): where a page view came from, and the public
 * events a business's page, map card and Moments send. Allowlists only: nothing free-form is ever stored.
 */

// Where a business page view came from (BusinessProfileView.source). A client may say one of these; anything else is
// stored as the reading route's default. 'public_page' is the default the /api/b page reads have always stored.
// 'global_search' is an item shown in the app's main search; 'search' is business search.
// 'mail_offer' and 'mail_note' are a visit from an opened Local Offer and from a customer note. They are for counting only: a
// visit from mail never makes someone a customer Pantopus brought, so neither is in pricing.js's or quotes.js's lists.
// 'mcp_agent' is a link an outside AI assistant got from Pantopus's MCP server (backend/mcp); every link it returns says so.
const VIEW_SOURCES = Object.freeze(['business_map', 'business_moment', 'pulse_reply', 'search', 'global_search', 'plan', 'mail_coupon', 'mail_offer', 'mail_note',
  'mcp_agent', 'direct_link']);
const LEGACY_VIEW_SOURCES = Object.freeze(['public_page']);

// How Insights names each source. A view with any other stored source (none, 'public_page', or something an older
// client sent) is a direct open as far as anyone can tell, and is counted under direct_link.
const VIEW_SOURCE_LABELS = Object.freeze({
  business_map: 'Business Map',
  business_moment: 'Business Moments',
  pulse_reply: 'Pulse replies',
  search: 'Search',
  global_search: 'Items in search',
  plan: 'Plans',
  mail_coupon: 'Digital Mail',
  mail_offer: 'Local Offers',
  mail_note: 'Your notes',
  mcp_agent: 'AI assistants',
  direct_link: 'Direct & other',
});

/** The allowlisted source to store for a page view, or `fallback` when the client sent none we know. */
function viewSourceOr(raw, fallback) {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return VIEW_SOURCES.includes(value) || LEGACY_VIEW_SOURCES.includes(value) ? value : fallback;
}

/** The source Insights reports a stored view under. */
function reportedViewSource(stored) {
  return Object.prototype.hasOwnProperty.call(VIEW_SOURCE_LABELS, stored) ? stored : 'direct_link';
}

// POST /:businessId/public-events: what a person did on the business's public surfaces, and where.
const PUBLIC_EVENTS = Object.freeze(['map_card_open', 'cta_call', 'cta_directions', 'cta_website', 'cta_message', 'cta_quote', 'cta_book']);
// A tap says where its page was opened from, so a place's taps can be read beside its views; a tap on a page opened directly
// is the page's own ('business_page').
const PUBLIC_EVENT_SOURCES = Object.freeze(['business_map', 'business_page', 'business_moment', 'pulse_reply', 'search', 'global_search', 'plan',
  'mail_coupon', 'mail_offer', 'mail_note', 'mcp_agent']);
const PUBLIC_EVENT_PREFIX = 'business_public_';
const CTA_EVENTS = Object.freeze(PUBLIC_EVENTS.filter((e) => e.startsWith('cta_')));

// POST /:businessId/inbox/start `source`: where the person opened the conversation from (a page view's or a tap's).
const INQUIRY_SOURCES = Object.freeze([...new Set([...VIEW_SOURCES, ...PUBLIC_EVENT_SOURCES])]);

module.exports = {
  VIEW_SOURCES,
  LEGACY_VIEW_SOURCES,
  VIEW_SOURCE_LABELS,
  viewSourceOr,
  reportedViewSource,
  PUBLIC_EVENTS,
  PUBLIC_EVENT_SOURCES,
  PUBLIC_EVENT_PREFIX,
  CTA_EVENTS,
  INQUIRY_SOURCES,
};
