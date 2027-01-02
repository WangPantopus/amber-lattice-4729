'use strict';

/**
 * The owner's letter (docs/product/insights-2026-12-25, part 4): a business's last week, or its last month, in its owner's
 * Mail. One sentence, a few numbers, one thing to try and the way to Insights. The numbers are the Insights page's own,
 * counted over whole days where the business is: Monday to Sunday, or the calendar month.
 *
 * It comes on Mondays unless the owner made it monthly or turned it off ("BusinessProfile".owner_letter; null is weekly).
 * A week with nothing in it has no letter. Written at most once for a business and a week (pantopusLetters' key).
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { one, count, listed, plural, DAY_NAMES, LEAST } = require('./page');
const { hourBands, levelsOf, quietest } = require('./busyHours');

const CHOICES = ['weekly', 'monthly', 'off'];
const MOST_AT_ONCE = 4;
// Fewer page views than this in a week without a sale or a new customer is nothing to write about.
const LEAST_VIEWS = 10;

/** The whole days a letter written at `now` is about, as index.js's windowFor answers a period; null when none is due that day. */
function windowOf(kind, zone, now = new Date()) {
  const today = DateTime.fromJSDate(now, { zone }).startOf('day');
  if (kind === 'monthly' ? today.day !== 1 : today.weekday !== 1) return null;
  const from = kind === 'monthly' ? today.minus({ months: 1 }) : today.minus({ days: 7 });
  const before = kind === 'monthly' ? from.minus({ months: 1 }) : from.minus({ days: 7 });
  const dates = [];
  for (let d = from; d < today; d = d.plus({ days: 1 })) dates.push(d.toISODate());
  const utc = (d) => d.toUTC().toISO();
  return { days: dates.length, timezone: zone, from: utc(from), to: utc(today), prevFrom: utc(before), prevTo: utc(from), dates, named: from.toFormat('LLLL') };
}

/** "December 21 to 27", "December 28 to January 3". */
function datesText(dates) {
  const [from, to] = [dates[0], dates[dates.length - 1]].map((d) => DateTime.fromISO(d));
  return `${from.toFormat('LLLL d')} to ${to.toFormat(from.month === to.month ? 'd' : 'LLLL d')}`;
}

const tab = (businessId, key, more = '') => `/app/businesses/${businessId}/dashboard?tab=${key}${more}`;
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${count(n)} times`);

function opening(value, monthly) {
  const span = monthly ? 'month' : 'week';
  const { sales_cents: sales, sales_trend: trend } = value.revenue;
  if (!sales) return `No sales last ${span}. Your page was opened ${times(value.views?.total || 0)}.`;
  if (trend === null) return `${one(sales)} in sales last ${span}.`;
  if (trend >= 5) return `A good ${span}: ${one(sales)} in sales, ${count(trend)}% more than the ${span} before.`;
  if (trend <= -5) return `${one(sales)} in sales, ${count(-trend)}% less than the ${span} before.`;
  return `A steady ${span}: ${one(sales)} in sales, about the same as the ${span} before.`;
}

/** The weekday most people came on, when it stands out from the next. */
function busiestDay(busy) {
  const days = Array(7).fill(0);
  for (const [dow, , n] of busy?.came || []) days[dow] += n;
  const order = days.map((n, dow) => ({ n, dow })).sort((a, b) => b.n - a.n);
  return order[0].n >= 5 && order[0].n > order[1].n ? DAY_NAMES[order[0].dow] : null;
}

/** One thing to try, from fixed rules, the strongest first: { text, action } or null. A button opens a page; it never sends. */
function suggestion(businessId, value, { mailOn, monthly }) {
  const { missed, loyal, busy, reviews } = value;
  const top = missed?.top;
  if (top?.on_sale && top.orders >= 2) {
    const day = busiestDay(busy);
    return { text: `${top.name} was turned down as sold out ${times(top.orders)}. Try making more${day ? ` on ${day}, your busiest day` : ''}.`,
      action: { label: top.name.length <= 22 ? `Update ${top.name} stock` : 'Update its stock', href: tab(businessId, 'catalog', `&item=${top.item_id}`) } };
  }
  if (reviews?.unreplied_count > 0) {
    const n = reviews.unreplied_count;
    return { text: `${plural(n, 'review is', 'reviews are')} waiting for your reply. A short answer shows on your page.`, action: { label: 'Reply to reviews', href: tab(businessId, 'reviews') } };
  }
  if (mailOn && loyal && loyal.quiet >= LEAST && (loyal.regulars === loyal.quiet || loyal.regulars - loyal.quiet >= LEAST)) {
    return { text: `${count(loyal.quiet)} regulars haven’t been back in 45 days. A free note to your customers may bring some of them in.`,
      action: { label: 'Write a free note', href: tab(businessId, 'mail', '&view=new&format=customer_note') } };
  }
  const grid = mailOn && monthly && busy ? levelsOf(busy, hourBands(busy), busy.dates) : null;
  const slow = grid && !busy.away.length ? quietest(grid) : null;
  if (slow) {
    const days = slow.days.length > 3 ? 'most days' : listed(slow.days.map((d) => `${DAY_NAMES[d]}s`));
    return { text: `Your quietest time is ${slow.band.words} on ${days}. An offer for those hours may help.`,
      action: { label: 'Start an offer', href: tab(businessId, 'mail', '&view=new') } };
  }
  return null;
}

/** Coupons used in the window, and the offer that is running now. */
async function mailOf(businessId, w) {
  const [used, running] = await Promise.all([
    supabaseAdmin.rpc('business_mail_coupon_count', { p_business_user_id: businessId, p_from: w.from, p_to: w.to }),
    supabaseAdmin.from('AdCampaign').select('name').eq('business_user_id', businessId).eq('status', 'active').neq('audience_mode', 'own_customers')
      .order('starts_at', { ascending: false }).limit(1),
  ]);
  // During a rolling upgrade the earlier database cannot separate expired,
  // fully refunded coupons. Leave Mail out of this letter until it can.
  if (used.error?.code === 'PGRST202') return null;
  if (used.error || running.error) throw new Error((used.error || running.error).message);
  if (!Number.isSafeInteger(used.data) || used.data < 0) throw new Error('Coupon count unavailable');
  return { used: used.data, running: running.data?.[0]?.name || null };
}

/** The letter for one business and window: { subject, content, summary, key_facts, actions }, or null when there is nothing to say. */
function letterOf({ businessId, name, value, mail, monthly, mailOn }) {
  const { revenue: r, customers: c, sellers, missed, views } = value;
  // A letter with a hole in it would be wrong for good: it waits for the next run.
  if (!r || !c || !views) throw new Error('a part of the week couldn’t be counted');
  if (!r.sales_count && !c.new_in_period && views.total < LEAST_VIEWS) return null;
  const best = [...(sellers?.items || []), ...(sellers?.services || [])].sort((a, b) => b.cents - a.cents || b.sold - a.sold)[0];
  const facts = [
    best?.name ? { label: 'Best seller', value: best.name } : null,
    { label: 'New customers', value: count(c.new_in_period) },
    mail && (mail.used > 0 || mail.running) ? { label: 'Mail', value: plural(mail.used, 'coupon used', 'coupons used') } : null,
    missed?.sold_out > 0 ? { label: 'Turned down as sold out', value: plural(missed.sold_out, 'order', 'orders') } : null,
  ].filter(Boolean);
  const first = opening(value, monthly);
  const thing = suggestion(businessId, value, { mailOn, monthly });
  const title = monthly ? `Your ${value.window.named} at ${name}` : `Your week at ${name}`;
  return {
    subject: title,
    summary: first,
    key_facts: facts,
    content: [...(monthly ? [] : [datesText(value.window.dates), '']), first, '', ...facts.map((f) => `${f.label}: ${f.value}`),
      ...(mail?.running ? [`“${mail.running}” is running.`] : []),
      ...(thing ? ['', monthly ? 'One thing for this month' : 'One thing for this week', thing.text] : []),
      '', monthly ? 'This letter comes on the first of each month. Make it weekly, or turn it off, in business settings.'
        : 'This letter comes on Mondays. Make it monthly, or turn it off, in business settings.'].join('\n'),
    actions: [...(thing ? [thing.action] : []), { label: 'Open Insights', href: tab(businessId, 'insights') }],
  };
}

/**
 * Writes one business's letter if one is due today where it is. Answers 'sent', 'made' (before), 'quiet', 'not_due' or 'paused':
 * none is written while the business has paused Pantopus's help (ai/businessPause.js), nor later for a day that it was paused on.
 */
async function writeFor(businessId, kind, now = new Date()) {
  const insights = require('./index');
  const zone = await insights.timezoneOf(businessId);
  const w = windowOf(kind, zone, now);
  if (!w) return 'not_due';
  const { missedByPause } = require('../ai/businessPause');
  if (await missedByPause(businessId, w.to)) return 'paused';
  if (!(await insights.v2On(businessId))) return 'not_due';
  const letters = require('../pantopusLetters');
  const key = `owner-letter:${businessId}:${kind}:${w.dates[0]}`;
  if (await letters.wasMade(key)) return 'made';
  const ownerId = await require('../../utils/businessPermissions').getBusinessPrimaryOwnerId(businessId);
  if (!ownerId) return 'not_due';
  const [value, { data: user, error }, mail, mailOn] = await Promise.all([
    insights.computePayload(businessId, null, true, { zone: Promise.resolve(zone), window: w }),
    supabaseAdmin.from('User').select('name, username').eq('id', businessId).maybeSingle(),
    mailOf(businessId, w),
    require('../featureFlagService').isFeatureEnabled('business_mail_campaigns', ownerId).catch(() => false),
  ]);
  if (error) throw new Error(error.message);
  const letter = letterOf({ businessId, name: String(user?.name || user?.username || 'your business').slice(0, 80), value: { ...value, ...value.cards }, mail, monthly: kind === 'monthly', mailOn });
  if (!letter) return 'quiet';
  // Counting took a moment.
  if (await missedByPause(businessId, w.to)) return 'paused';
  const made = await letters.sendSafe(key, { recipient_user_id: ownerId, ...letter });
  if (!made) throw new Error('the letter couldn’t be stored');
  return made.created ? 'sent' : 'made';
}

/** Every letter due now (jobs/ownerLetters.js, once a day). One that fails is logged and tried again the next run of that day. */
async function writeDue(now = new Date()) {
  if (!require('../../utils/featureFlags').isLaunchFeatureEnabled('mailbox')) return { sent: 0 };
  const { data, error } = await supabaseAdmin.rpc('business_owner_letters_due', { p_since: new Date(now.getTime() - 33 * 86_400_000).toISOString() });
  if (error) throw new Error(error.message);
  const list = Array.isArray(data) ? data : [];
  const out = { sent: 0, made: 0, quiet: 0, not_due: 0, paused: 0, failed: 0 };
  const next = async () => {
    for (let row = list.shift(); row; row = list.shift()) {
      try { out[await writeFor(row.business_user_id, row.owner_letter, now)] += 1; } catch (err) {
        out.failed += 1;
        logger.warn('ownerLetter.not_written', { businessId: row.business_user_id, error: err.message });
      }
    }
  };
  await Promise.all(Array.from({ length: MOST_AT_ONCE }, next));
  logger.info('ownerLetter.done', out);
  return out;
}

/** How often this business's letter comes, and whether this person is the owner it goes to. */
async function settingOf(businessId, userId) {
  const [{ data, error }, ownerId] = await Promise.all([
    supabaseAdmin.from('BusinessProfile').select('owner_letter').eq('business_user_id', businessId).maybeSingle(),
    require('../../utils/businessPermissions').getBusinessPrimaryOwnerId(businessId),
  ]);
  if (error) throw new Error(error.message);
  return { owner_letter: data?.owner_letter || 'weekly', yours: ownerId === userId };
}

async function setLetter(businessId, choice) {
  const { error } = await supabaseAdmin.from('BusinessProfile').update({ owner_letter: choice }).eq('business_user_id', businessId);
  if (error) throw new Error(error.message);
}

module.exports = { CHOICES, windowOf, letterOf, writeFor, writeDue, settingOf, setLetter };
