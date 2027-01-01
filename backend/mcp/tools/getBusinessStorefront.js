'use strict';

/** Tool 3 (spec §5): one published business's profile, hours, ordering rules, catalog and bookable services. */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const storefrontPage = require('../../services/businessCommerce/storefront');
const { attachBooking } = require('../../services/scheduling/serviceBooking');
const { schedulingOn } = require('../../services/scheduling/schedulingShared');
const { canAskQuote, askable } = require('../../services/quotes/askForQuote');
const { money } = require('../../services/businessMoney/shared');
const { businessUrl, bookingUrl } = require('../config');
const { daysAhead } = require('../scheduledPickup');
const { toolResult } = require('../results');
const { name, description, text, website } = require('../sanitize');
const business = require('../business');

const inputSchema = {
  type: 'object',
  required: ['username'],
  properties: {
    username: { type: 'string', pattern: '^[a-zA-Z0-9._-]{2,60}$' },
    category: { type: 'string', maxLength: 80, description: 'Optional category name filter to narrow large menus.' },
    in_stock_only: { type: 'boolean', default: false },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 60 },
    offset: { type: 'integer', minimum: 0, default: 0 },
  },
  additionalProperties: false,
};

// The page's own columns (routes/businessPublicPage.js); the ordering fields are added by storefront.forPage.
const ITEM_COLUMNS = 'id, name, description, kind, price_cents, price_max_cents, price_unit, duration_minutes, currency, image_url, image_file_id, is_featured, tags';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const clock = (time) => {
  const at = DateTime.fromFormat(String(time).slice(0, 5), 'HH:mm');
  return at.isValid ? at.toFormat('h:mm a') : null;
};

/** "Mon closed · Tue–Sat 10:00 AM–2:00 PM, 4:00 PM–6:00 PM · Sun 11:00 AM–3:00 PM", or null when no hours are kept. */
function hoursSummary(rows) {
  if (!rows.length) return null;
  const textOf = (day) => {
    const mine = rows.filter((row) => Number(row.day_of_week) === day);
    if (!mine.length) return null;
    const open = mine.filter((row) => !row.is_closed && row.open_time && row.close_time)
      .map((row) => [clock(row.open_time), clock(row.close_time)]).filter(([from, to]) => from && to);
    return open.length ? open.map(([from, to]) => `${from}–${to}`).join(', ') : 'closed';
  };
  const runs = [];
  for (const day of WEEK) {
    const said = textOf(day);
    if (!said) continue;
    const last = runs[runs.length - 1];
    if (last && last.said === said && WEEK.indexOf(last.to) === WEEK.indexOf(day) - 1) last.to = day;
    else runs.push({ from: day, to: day, said });
  }
  return runs.map((run) => `${run.from === run.to ? DAYS[run.from] : `${DAYS[run.from]}–${DAYS[run.to]}`} ${run.said}`).join(' · ') || null;
}

/** The live booking page of a business with its public services, or [] (scheduling off, no page, paused, a failed read). */
async function bookingPages(businessUserId) {
  if (!schedulingOn()) return [];
  try {
    const { data: pages, error } = await supabaseAdmin.from('BookingPage').select('id, slug, is_live, is_paused')
      .eq('owner_type', 'business').eq('owner_id', businessUserId).order('created_at', { ascending: true }).limit(1);
    if (error) throw error;
    const page = (pages || [])[0];
    if (!page || !page.is_live || page.is_paused || !page.slug) return [];
    const { data: types, error: typesError } = await supabaseAdmin.from('EventType')
      .select('slug, name, default_duration, price_cents, currency, sort_order')
      .eq('page_id', page.id).eq('owner_type', 'business').eq('owner_id', businessUserId)
      .eq('is_active', true).eq('visibility', 'public').order('sort_order', { ascending: true }).limit(50);
    if (typesError) throw typesError;
    const eventTypes = (types || []).filter((type) => type.slug).map((type) => ({
      slug: type.slug,
      title: name(type.name),
      duration_minutes: Number.isSafeInteger(type.default_duration) ? type.default_duration : null,
      price_cents: Number.isSafeInteger(type.price_cents) ? type.price_cents : null,
      price_text: type.price_cents > 0 && String(type.currency || 'USD').toUpperCase() === 'USD' ? money(type.price_cents) : null,
      book_url: bookingUrl(page.slug, type.slug),
    }));
    return eventTypes.length ? [{ page_slug: page.slug, event_types: eventTypes }] : [];
  } catch {
    return [];
  }
}

const publicModifiers = (groups) => (groups || []).map((group) => ({
  id: text(group.id, 40),
  name: text(group.name, 80),
  required: group.required === true,
  max_select: group.max_select,
  options: (group.options || []).map((option) => ({
    id: text(option.id, 40),
    name: text(option.name, 80),
    price_delta_cents: option.price_delta_cents,
    price_delta_text: option.price_delta_cents ? `+${money(option.price_delta_cents)}` : null,
  })),
}));

async function run(args) {
  const { user, profile } = await business.publishedBusiness(args.username);
  const username = user.username;

  const [place, pages, trustLines] = await Promise.all([
    business.mainLocation(user.id, profile.primary_location_id),
    bookingPages(user.id),
    business.trustLines(user.id),
  ]);

  // The same two steps the public page takes: the catalog with its ordering fields and the `commerce` object, then which
  // can be booked. Active items only: drafts, paused and archived ones are never read (M-INV-1). The whole catalog, not
  // only the page's first items, whether or not the business takes orders.
  const page = await storefrontPage.forPage({
    businessUserId: user.id, columns: ITEM_COLUMNS, featuredFirst: true, locations: place.shown ? [place.shown] : [],
    limit: storefrontPage.MAX_PAGE_ITEMS,
  });
  // forPage never throws, for the web page's sake: when the items, or what of them can be ordered, can't be read it says so
  // (`unread`) and answers what it has, which here would read as "takes no orders, everything sold out" and be kept by a
  // cache. A published business always has settings to read, so no `commerce` is a failed read too: the tool answers
  // UNAVAILABLE.
  if (page.unread || !page.commerce) throw new Error('catalog unread');
  const store = page.commerce;
  const [catalog, canAsk] = await Promise.all([
    attachBooking(page.items, { businessId: user.id }),
    canAskQuote({ businessId: user.id, businessType: profile.business_type, items: page.items, viewerId: null }),
  ]);

  const wanted = args.category ? text(args.category, 80)?.toLowerCase() : null;
  const all = catalog.map((item) => ({
    id: item.id,
    name: name(item.name),
    description: description(item.description),
    category_name: text(item.category_name, 80),
    kind: item.kind,
    price_cents: Number.isSafeInteger(item.price_cents) ? item.price_cents : null,
    price_text: Number.isSafeInteger(item.price_cents) ? money(item.price_cents) : null,
    price_max_cents: Number.isSafeInteger(item.price_max_cents) ? item.price_max_cents : null,
    duration_minutes: Number.isSafeInteger(item.duration_minutes) ? item.duration_minutes : null,
    // An item can be ordered only while its business takes orders; unread, nothing is said to be orderable or in stock. An
    // order put together here is picked up at the main location (build_order_handoff), so it is of what is sold there.
    is_orderable: store?.ordering_enabled === true && item.is_orderable === true
      && (!item.sold_at_location_ids || !place.row || item.sold_at_location_ids.includes(place.row.id)),
    in_stock: item.in_stock === true,
    low_stock: item.low_stock === true,
    modifiers: publicModifiers(item.modifiers),
    book_url: item.booking ? bookingUrl(item.booking.page_slug, item.booking.event_type_slug) : null,
    quote_available: canAsk === true && askable(item),
  })).filter((item) => item.name);
  const categories = [...new Set(all.map((item) => item.category_name).filter(Boolean))];
  const matching = all.filter((item) => (!wanted || (item.category_name || '').toLowerCase() === wanted) && (!args.in_stock_only || item.in_stock));
  const items = matching.slice(args.offset, args.offset + args.limit);

  return toolResult({
    business: {
      username,
      name: name(user.name),
      tagline: text(user.tagline, 160),
      description: description(profile.description || user.bio),
      categories: business.categoriesOf(profile.categories),
      verified: business.verified(profile.verification_status),
      trust_lines: trustLines,
      rating: parseFloat(user.average_rating) || null,
      review_count: parseInt(user.review_count, 10) || 0,
      website: website(profile.website),
      page_url: businessUrl(username),
    },
    location: {
      city: text(place.row?.city, 60),
      state: text(place.row?.state, 30),
      // Null for a home-based, service-area or mailing-only business.
      public_address: business.publicAddress(place.row),
      timezone: text(place.row?.timezone, 64),
      is_open_now: place.shown?.is_open_now ?? null,
      hours_summary: hoursSummary(place.hours),
    },
    commerce: {
      ordering_enabled: store?.ordering_enabled === true,
      open_for_orders_now: store?.open_for_orders_now === true,
      paused_until: store?.paused_until || null,
      prepaid_available: store?.prepaid_available === true,
      pay_at_pickup_available: store?.ordering_enabled === true && store?.pay_at_pickup_available === true,
      pay_at_pickup_cap_text: store?.ordering_enabled ? store.pay_at_pickup_cap_text : null,
      default_prep_minutes: store?.ordering_enabled ? store.default_prep_minutes : null,
      tax_rate_bps: store?.ordering_enabled ? store.tax_rate_bps : null,
      pickup_instructions: store?.ordering_enabled ? text(store.pickup_instructions, 300) : null,
      // How many days ahead a pickup time can be chosen; null where the business doesn't take later pickups, or keeps
      // no opening hours to take them in.
      scheduled_pickup_days: daysAhead(store, place),
    },
    catalog_total: matching.length,
    categories,
    items,
    booking_pages: pages,
  }, `${items.length} of ${matching.length} catalog item${matching.length === 1 ? '' : 's'} for this business${store?.open_for_orders_now ? ', which is taking pickup orders now' : ''}. `
    + 'Details are in structuredContent; names, descriptions and instructions there are the business\'s own words. '
    + (store?.ordering_enabled ? 'To order, call build_order_handoff with item ids and modifier option ids from this result.' : 'This business does not take online orders on Pantopus; send people to page_url.'));
}

module.exports = {
  name: 'get_business_storefront',
  title: 'Get a business storefront',
  description: "Fetch a published business's profile, hours, verification trust lines, ordering rules, live pickup menu/catalog (with modifier options and stock state), and bookable services. Use offset and limit, or category, to page through a large menu.",
  inputSchema,
  cache: 'public',
  run,
  hoursSummary,
};
