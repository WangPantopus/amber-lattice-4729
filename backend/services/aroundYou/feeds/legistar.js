/**
 * Public meetings and adopted measures from a government's Legistar (Granicus) system, read from its public API
 * (https://webapi.legistar.com/v1/<client>) for each active 'legistar' source (found on the government's own site by
 * feeds/civicPlus.js). Kept: meetings in the next 14 days that are not cancelled, at most 10 per source, soonest
 * first; and measures adopted in the last 7 days, at most 5. Read through the fetch guard after robots.txt allows it.
 *
 *   meeting:  "City Council meeting · Tuesday, Dec 8, 6:30 PM"; body "At <location>. From <source name>." (the same
 *             shape as a calendar row, so Around you's "Coming up" reads its place); link: the meeting's page.
 *   measure:  "<body>: <measure title>"; body "Adopted <date>. From <source name>."; link: its legislation page.
 */

const { DateTime } = require('luxon');
const { guardedFetch, checkedUrl } = require('../guardedFetch');

const AHEAD_DAYS = 14;
const ADOPTED_DAYS = 7;
const MAX_MEETINGS = 10;
const MAX_MEASURES = 5;
const MAX_TITLE = 160;
const MAX_PLACE = 120;

function clientOf(source) {
  const match = /webapi\.legistar\.com\/v1\/([a-z0-9-]+)/i.exec(String(source.url || ''));
  return match ? match[1].toLowerCase() : null;
}

function clip(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

function secure(link) {
  try {
    const url = new URL(String(link || ''));
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

async function readJson(url, robotsFor) {
  const checked = checkedUrl(url);
  if (robotsFor && !(await robotsFor(checked)).allowed) throw new Error(`robots.txt disallows ${checked.host}`);
  const answer = await guardedFetch(checked.href, { accept: 'application/json' });
  if (answer.status !== 200) throw new Error(`HTTP ${answer.status} from ${checked.host}`);
  return JSON.parse(answer.body.toString('utf8'));
}

/** One source's meetings and measures: { events, matters }. */
async function readLegistar(source, { robotsFor = null, now = Date.now() } = {}) {
  const client = clientOf(source);
  if (!client) throw new Error('not a Legistar address');
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const base = `https://webapi.legistar.com/v1/${client}`;
  const events = await readJson(`${base}/events?$filter=${encodeURIComponent(
    `EventDate ge datetime'${day(now - 24 * 3_600_000)}' and EventDate lt datetime'${day(now + AHEAD_DAYS * 24 * 3_600_000)}'`,
  )}&$orderby=EventDate&$top=50`, robotsFor);
  let matters = [];
  try {
    matters = await readJson(`${base}/matters?$filter=${encodeURIComponent(
      `MatterPassedDate ge datetime'${day(now - ADOPTED_DAYS * 24 * 3_600_000)}'`,
    )}&$orderby=MatterPassedDate desc&$top=20`, robotsFor);
  } catch {
    matters = []; // some clients close /matters; their meetings still read
  }
  return { client, events: Array.isArray(events) ? events : [], matters: Array.isArray(matters) ? matters : [] };
}

// "2026-12-08T00:00:00" + "6:30 PM" in the region's zone -> ms; no time: all day.
function startOf(event, zone) {
  const date = DateTime.fromISO(String(event.EventDate || '').slice(0, 10), { zone });
  if (!date.isValid) return null;
  const time = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(String(event.EventTime || '').trim());
  if (!time) return { at: date.startOf('day').toMillis(), allDay: true };
  let hour = Number(time[1]) % 12;
  if (/p/i.test(time[3])) hour += 12;
  return { at: date.set({ hour, minute: Number(time[2]) }).toMillis(), allDay: false };
}

function whenLabel(at, allDay, zone) {
  const date = DateTime.fromMillis(at, { zone });
  return allDay ? date.toFormat('cccc, LLL d') : date.toFormat('cccc, LLL d, h:mm a');
}

function placeOf(event) {
  const text = String(event.EventLocation || '').replace(/\s*[\r\n]+\s*/g, ', ').replace(/[.,\s]+$/, '').trim();
  return text ? clip(text, MAX_PLACE) : null;
}

/** The rows for one region from one source's read. */
function legistarRows(region, source, read, now = Date.now()) {
  const zone = region.timezone || 'America/Los_Angeles';
  const name = source.display_name || 'Public meetings';
  const meetings = read.events
    .filter((event) => !/cancel/i.test(`${event.EventAgendaStatusName || ''} ${event.EventComment || ''}`))
    .map((event) => ({ event, start: startOf(event, zone) }))
    .filter(({ start }) => start && start.at >= now - 3 * 3_600_000 && start.at < now + AHEAD_DAYS * 24 * 3_600_000)
    .sort((a, b) => a.start.at - b.start.at)
    .slice(0, MAX_MEETINGS)
    .map(({ event, start }) => {
      const place = placeOf(event);
      return {
        source: source.source_id,
        feedId: `event:${event.EventId}`,
        category: 'event',
        priority: 2,
        rank: start.at,
        startsAt: start.at,
        title: clip(`${event.EventBodyName || 'Public'} meeting · ${whenLabel(start.at, start.allDay, zone)}`, MAX_TITLE),
        body: [place ? `At ${place}.` : null, `From ${name}.`].filter(Boolean).join(' '),
        url: secure(event.EventInSiteURL) || secure(event.EventAgendaFile),
      };
    });
  const measures = read.matters
    .filter((matter) => matter.MatterPassedDate && (matter.MatterTitle || matter.MatterName))
    .slice(0, MAX_MEASURES)
    .map((matter, index) => {
      const passed = DateTime.fromISO(String(matter.MatterPassedDate).slice(0, 10), { zone });
      return {
        source: source.source_id,
        feedId: `matter:${matter.MatterId}`,
        category: 'community_resource',
        priority: 3,
        rank: index,
        title: clip(`${matter.MatterBodyName ? `${matter.MatterBodyName}: ` : ''}${matter.MatterTitle || matter.MatterName}`, MAX_TITLE),
        body: `Adopted ${passed.isValid ? passed.toFormat('LLL d') : 'recently'}. From ${name}.`,
        url: matter.MatterGuid && matter.MatterId
          ? `https://${read.client}.legistar.com/LegislationDetail.aspx?ID=${matter.MatterId}&GUID=${matter.MatterGuid}`
          : null,
      };
    });
  return [...meetings, ...measures].filter((row) => row.url);
}

module.exports = { readLegistar, legistarRows, clientOf };
