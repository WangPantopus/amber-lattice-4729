'use strict';

/**
 * Business mail campaigns (Wave E, E-PR2): the numbers and names every part of it shares.
 *
 * Everything here is behind the FeatureFlag row `business_mail_campaigns` (off by default). The second switch,
 * `mailbox_earn_rewards`, belongs to the Earn work and is never read here.
 */

const FLAG = 'business_mail_campaigns';

// A verified read costs the business this much (founder decision E2: $0.20 to $0.25).
const PRICE_PER_READ_CENTS = 20;
// What a paper postcard costs per home, for the comparison card (design, print and postage).
const USPS_PER_HOME_CENTS = 85;
// The share of delivered homes expected to read, for the composer's estimate.
const READ_RATE_LOW = 0.4;
const READ_RATE_HIGH = 0.55;

// A neighborhood campaign needs at least this many reachable verified homes; below it no number is shown at all.
const REACH_FLOOR = 25;
// Reach is rounded to the nearest ten.
const REACH_ROUND = 10;

const RADIUS_MILES = [0.5, 1, 2, 3, 5];
/** What a business can want from a mailing (the composer's first question; forecast.js has their words). */
const GOALS = ['new_customers', 'bring_back', 'sell_item', 'fill_bookings', 'announce', 'update_customers', 'sell_remaining'];
/** Fewer homes than this say little about an offer: the results page says so, and "Draft it wider" looks for this many. */
const ENOUGH_TO_JUDGE = 50;
const METERS_PER_MILE = 1609.344;
// A ring is drawn around the location's point on a grid this fine (about a quarter to a third of a mile).
const CENTER_GRID_DEGREES = 0.005;
const MAX_ZIPCODES = 5;

// The smallest budget is what every home it can reach would cost, from $5 and never more than $25 (minBudgetCents): a
// town of 30 homes never has to prepay $25 for mail that can cost $6 at most.
const BUDGET_FLOOR_CENTS = 500;
const BUDGET_MIN_CENTS = 2500;
const BUDGET_MAX_CENTS = 500000;

const FORMATS = ['coupon', 'postcard', 'customer_note'];
const AUDIENCE_MODES = ['radius', 'zipcodes', 'own_customers'];
const AUDIENCE_SEGMENTS = ['all', 'new_movers_90d', 'non_customers', 'returning_customers'];
const DISCOUNT_TYPES = ['percentage', 'fixed', 'free_item', 'bogo'];
const REDEMPTION_MODES = ['both', 'online', 'instore'];
// What these take off depends on what is on the counter, so they are used in store only.
const IN_STORE_TYPES = ['free_item', 'bogo'];

// A household gets at most this many offers a week unless it chose another number.
const DEFAULT_MAX_OFFERS_PER_WEEK = 5;
// One business reaches the same home with a neighborhood mailer at most once in this many days.
const BUSINESS_COOLDOWN_DAYS = 14;
// A home that said "Not for me" or "Fewer like this" hears nothing from that business for this long.
const FEEDBACK_REST_DAYS = 60;
const WEEKLY_CAP_DAYS = 7;

// Own-customer notes: free, at most this many sends per business in a rolling window, to at most this many people.
const NOTE_SENDS_PER_WINDOW = 2;
const NOTE_WINDOW_DAYS = 30;
const NOTE_MAX_RECIPIENTS = 500;

// The dispatcher: homes per chunk, and how long before the delivery morning planning starts.
const CHUNK_SIZE = 500;
const PLAN_AHEAD_HOURS = 12;
const QUEUE_PLAN = 'campaign-plan-batches';
const QUEUE_CHUNK = 'campaign-deliver-chunk';

// Deliveries a resident can still see on the shelf, once their deliver_at has come. The dispatcher writes
// 'delivered'; 'scheduled' is read the same way, for any writer that uses it.
const SHELF_STATUSES = ['scheduled', 'delivered', 'opened', 'verified_read', 'clipped'];
// Deliveries nobody has opened: what an opt-out or a mute takes away at once.
const UNOPENED_STATUSES = ['scheduled', 'delivered'];
const SHELF_MAX_ITEMS = 20;

// A campaign's photo: where the upload route keeps it (business-media/<business id>/campaign-….webp) and its size.
const CAMPAIGN_MEDIA_FOLDER = 'business-media';
const CAMPAIGN_MEDIA_PREFIX = 'campaign-';
const CAMPAIGN_PHOTO_WIDTH = 1600;
const CAMPAIGN_PHOTO_HEIGHT = 900;

const minBudgetCents = (reach) => Math.max(BUDGET_FLOOR_CENTS, Math.min(BUDGET_MIN_CENTS, Math.round(Number(reach) || 0) * PRICE_PER_READ_CENTS));

module.exports = {
  BUDGET_FLOOR_CENTS, minBudgetCents,
  FLAG, PRICE_PER_READ_CENTS, USPS_PER_HOME_CENTS, READ_RATE_LOW, READ_RATE_HIGH, REACH_FLOOR, REACH_ROUND,
  RADIUS_MILES, GOALS, ENOUGH_TO_JUDGE, METERS_PER_MILE, CENTER_GRID_DEGREES, IN_STORE_TYPES, MAX_ZIPCODES, BUDGET_MIN_CENTS, BUDGET_MAX_CENTS, FORMATS, AUDIENCE_MODES,
  AUDIENCE_SEGMENTS, DISCOUNT_TYPES, REDEMPTION_MODES, DEFAULT_MAX_OFFERS_PER_WEEK, BUSINESS_COOLDOWN_DAYS, FEEDBACK_REST_DAYS,
  WEEKLY_CAP_DAYS, NOTE_SENDS_PER_WINDOW, NOTE_WINDOW_DAYS, NOTE_MAX_RECIPIENTS, CHUNK_SIZE, PLAN_AHEAD_HOURS,
  QUEUE_PLAN, QUEUE_CHUNK, SHELF_STATUSES, UNOPENED_STATUSES, SHELF_MAX_ITEMS, CAMPAIGN_MEDIA_FOLDER,
  CAMPAIGN_MEDIA_PREFIX, CAMPAIGN_PHOTO_WIDTH, CAMPAIGN_PHOTO_HEIGHT,
};
