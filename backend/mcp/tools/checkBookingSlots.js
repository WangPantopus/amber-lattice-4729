'use strict';

/** Tool 4 (spec §5): open appointment times for one bookable service of a published business. */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const availabilityService = require('../../services/scheduling/availabilityService');
const { schedulingOn } = require('../../services/scheduling/schedulingShared');
const { money } = require('../../services/businessMoney/shared');
const { validTimezone } = require('../../utils/timezone');
const { businessUrl, bookingUrl } = require('../config');
const { toolResult, toolError } = require('../results');
const { name, text } = require('../sanitize');

const inputSchema = {
  type: 'object',
  required: ['page_slug', 'event_type_slug'],
  properties: {
    page_slug: { type: 'string', minLength: 1, maxLength: 80 },
    event_type_slug: { type: 'string', minLength: 1, maxLength: 80 },
    from_date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Start date (YYYY-MM-DD in business timezone). Defaults to today.' },
    days: { type: 'integer', minimum: 1, maximum: 14, default: 7 },
  },
  additionalProperties: false,
};

// Slugs are letters, digits and hyphens. Anything else is refused before it reaches `ilike`, where % and _ match anything.
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const MAX_SLOTS = 200;

const notFound = () => toolError('NOT_FOUND', 'No bookable service on Pantopus matches that page_slug and event_type_slug.');

/**
 * The live booking page of a published business and its public, active service. A page that is off, a person's or a
 * home's page, an unpublished business, a secret or inactive service: all answer the same NOT_FOUND (M-INV-1).
 */
async function load(pageSlug, eventTypeSlug) {
  if (!SLUG.test(pageSlug) || !SLUG.test(eventTypeSlug)) throw notFound();
  const { data: page, error } = await supabaseAdmin.from('BookingPage')
    .select('id, slug, owner_type, owner_id, is_live, is_paused, timezone').ilike('slug', pageSlug).maybeSingle();
  if (error) throw new Error(error.message);
  if (!page || !page.is_live || page.owner_type !== 'business') throw notFound();
  const [{ data: owner, error: ownerError }, { data: profile, error: profileError }] = await Promise.all([
    supabaseAdmin.from('User').select('id, username, name').eq('id', page.owner_id).eq('account_type', 'business').maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('business_user_id').eq('business_user_id', page.owner_id).eq('is_published', true).maybeSingle(),
  ]);
  if (ownerError || profileError) throw new Error((ownerError || profileError).message);
  if (!owner || !profile) throw notFound();
  const { data: eventType, error: typeError } = await supabaseAdmin.from('EventType').select('*')
    .eq('page_id', page.id).eq('owner_type', 'business').eq('owner_id', page.owner_id)
    .ilike('slug', eventTypeSlug).eq('is_active', true).eq('visibility', 'public').maybeSingle();
  if (typeError) throw new Error(typeError.message);
  if (!eventType) throw notFound();
  return { page, owner, eventType };
}

/** A time as the frozen contract writes it: UTC, to the second, with Z. */
const instant = (value) => new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');

async function run(args) {
  const { page, owner, eventType } = await load(args.page_slug, args.event_type_slug);
  const username = text(owner.username, 60);
  const unavailable = (message) => toolError('BOOKING_UNAVAILABLE', message, { page_url: businessUrl(username) });
  if (!schedulingOn()) throw unavailable("Online booking isn't available right now. Send the person to page_url, where they can ask this business for a quote.");
  if (page.is_paused) throw unavailable('This business has paused online booking. Send the person to page_url, where they can ask for a quote.');

  const zone = validTimezone(page.timezone) || 'America/Los_Angeles';
  const today = DateTime.now().setZone(zone).startOf('day');
  const asked = args.from_date ? DateTime.fromISO(args.from_date, { zone }) : today;
  if (!asked.isValid) throw toolError('VALIDATION', 'from_date is not a real date. Use YYYY-MM-DD.');
  const from = asked < today ? today : asked;
  const to = from.plus({ days: args.days - 1 });

  const slots = await availabilityService.computeSlots({
    ownerType: eventType.owner_type,
    ownerId: eventType.owner_id,
    eventType,
    from: from.toISODate(),
    to: to.toISODate(),
    viewerTimezone: zone,
  });

  // Who could host a time is the business's own affair: only when it starts leaves here.
  const shown = slots.slice(0, MAX_SLOTS).map((slot) => {
    const startAt = instant(slot.start);
    return {
      start_at: startAt,
      local_label: DateTime.fromISO(startAt, { zone }).toFormat('ccc LLL d, h:mm a'),
      book_url: bookingUrl(page.slug, eventType.slug, { slot: startAt }),
    };
  });

  return toolResult({
    business_name: name(owner.name),
    service_title: name(eventType.name),
    duration_minutes: Number.isSafeInteger(eventType.default_duration) ? eventType.default_duration : null,
    price_text: eventType.price_cents > 0 && String(eventType.currency || 'USD').toUpperCase() === 'USD' ? money(eventType.price_cents) : null,
    timezone: zone,
    slots: shown,
    ...(slots.length > MAX_SLOTS ? { more_slots_from_date: DateTime.fromISO(shown[shown.length - 1].start_at, { zone }).toISODate() } : {}),
  }, shown.length
    ? `${shown.length} open time${shown.length === 1 ? '' : 's'} from ${from.toISODate()} to ${to.toISODate()} (${zone}). Share a slot's book_url so the person can confirm the booking themselves on Pantopus; nothing is booked by this tool.`
    : `No open times from ${from.toISODate()} to ${to.toISODate()} (${zone}). Try a later from_date.`);
}

module.exports = {
  name: 'check_booking_slots',
  title: 'Check booking slots',
  description: 'Read real-time open appointment times for a bookable service at a Pantopus business. page_slug and event_type_slug come from get_business_storefront (booking_pages, or an item\'s book_url). Returns at most 14 days of open slots in the business\'s time zone; nothing is booked.',
  inputSchema,
  cache: 'no-store',
  run,
};
