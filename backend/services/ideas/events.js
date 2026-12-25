'use strict';

/**
 * Local events for one idea: the calendars behind Around you (aroundYouService.dayItems), and only what says when it
 * starts, where it is, and that its calendar still had it within the last three hours, so that a canceled one goes.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { aroundYouEnabled } = require('../../utils/featureFlags');
const { clip } = require('../ai/assistantKit');
const { dayAndTime, capital } = require('../ai/plainTimes');
const { whereWords } = require('./where');
const { HOUR_MS, earliest, directions } = require('./words');

const SEEN_WITHIN_MS = 3 * HOUR_MS;
const NEAR_TIERS = new Set(['place', 'county']);
const FOR_CHILDREN = /\b(kids?|kid's|children|children's|child|family-friendly|story ?times?|story ?hours?|lap ?sit|rhyme ?time|toddlers?|preschool(ers)?|kinder\w*|bab(y|ies)|infants?|tweens?|teens?|youth|juniors?|santa|legos?|homework|grades? ?(k|pre|\d)\w*|\d(st|nd|rd|th) grade(rs)?|elementary|middle school(ers)?)\b/i;
const AGES = /\bages? ?(\d{1,2})/i;
const forChildren = (words) => FOR_CHILDREN.test(words) || Number(AGES.exec(words)?.[1] ?? 99) < 16;
// Public meetings are not a way to make a day better, for nearly everyone (but "Board games" are).
const A_MEETING = /\b(council|commission(ers?)?|board(?! ?games?)|committee|hearing|meeting|agenda|caucus|trustees)\b/i;
// A library's calendar also says when it is shut.
const NOT_ON = /\b(closed|closure|closes early|cancell?ed|cancell?ation|postponed|rescheduled|no (story ?time|class(es)?|school|program(s)?|events?))\b/i;
const NOT_THERE = /\b(online|virtual|zoom|webinar|livestream(ed)?|by phone)\b/i;

/** Whether the person said they want children's events in their brief. Throws when it can't be read. */
async function wantsChildrens(user) {
  if (!user) return false;
  const { data, error } = await supabaseAdmin.from('UserNotificationPreferences').select('brief_interests').eq('user_id', user.id).maybeSingle();
  if (error) throw new Error(`Interests read failed: ${error.message}`);
  return Array.isArray(data?.brief_interests?.kids) && data.brief_interests.kids.length > 0;
}

/**
 * Events starting between `from` and `to`, soonest first.
 * @param {{ user: object|null, where: object, now: DateTime, from: DateTime, to: DateTime, opens: Set<string>|null }} read
 * @returns {Promise<Array<{ at: DateTime, idea: object }>>}
 */
async function upcomingEvents({ user, where, now, from, to, opens }) {
  if (!aroundYouEnabled()) return [];
  const [read, childrens] = await Promise.all([
    // Its regions are towns, counties, metros and states: the point only finds them, and isn't kept when it was given for
    // this answer.
    require('../aroundYouService').dayItems({ ...where.point, userId: user?.id || null, orThrow: true, keep: where.kept }),
    wantsChildrens(user),
  ]);
  const seen = new Set();
  const fits = (read?.items || []).filter((item) => {
    if (item.section !== 'events' || item.kind !== 'ical' || item.all_day || item.under_way || !item.place) return false;
    const at = Date.parse(item.starts_at);
    if (!(at >= from.toMillis() && at <= to.toMillis())) return false;
    if (!(now.toMillis() - Date.parse(item.last_seen_at) <= SEEN_WITHIN_MS)) return false;
    const words = `${item.name} ${item.description || ''}`;
    if (A_MEETING.test(item.name) || NOT_ON.test(words) || NOT_THERE.test(`${item.name} ${item.place}`)) return false;
    if (forChildren(words) && !childrens) return false;
    // Only what the town's or the county's own calendars list is near enough to say.
    if (!NEAR_TIERS.has(item.tier)) return false;
    const key = `${item.name}|${at}`;
    return !seen.has(key) && seen.add(key);
  }).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)).slice(0, 12);
  const named = await require('./places').placesNamed(fits.map((item) => item.place), where.point);
  return fits.map((item) => {
    const at = DateTime.fromISO(item.starts_at, { zone: where.timeZone });
    const venue = clip(item.place.split(',')[0], 60);
    const there = named.get(item.place) || null;
    const details = user && item.post_id && (!opens || opens.has('post'))
      ? { kind: 'open', label: 'See the details', link: `pantopus://posts/${item.post_id}` }
      : { kind: 'web', label: 'See the details', url: item.url };
    const readAt = DateTime.fromISO(item.last_seen_at, { zone: where.timeZone });
    return {
      at,
      idea: {
        id: `event:${item.id}`, kind: 'event', look: 'event', title: clip(item.name, 90),
        line: `${capital(dayAndTime(at, now))}, ${venue}`, facts: [there ? capital(whereWords(there, where).replace(/^[, ]+/, '')) : `In ${item.area || read.area}. We can't tell how far it is.`],
        source: { line: `Listed by ${clip(item.source, 60)}, read at ${readAt.toFormat('h:mm a')}`, credit: there ? '© OpenStreetMap contributors' : null, url: item.url },
        starts_at: at.toUTC().toISO(), hide_after: earliest(now.plus({ hours: 1 }), at), link: details.link || null,
        actions: there
          ? [directions('Take me there', 'filled', there), { ...details, style: 'plain' }]
          : [{ ...details, style: 'filled' }],
      },
    };
  });
}

module.exports = { upcomingEvents };
