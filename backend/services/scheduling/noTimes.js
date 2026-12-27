'use strict';

/**
 * Times people wanted and couldn't have, for "Sales you missed" in a business's Insights. A customer's booking page says
 * what it is asking for with `asked` when it reads the free times (GET /book/:slug/:eventTypeSlug/slots), the same on the
 * website, iPhone and Android, and the answer is noted here when there was nothing to give them:
 *
 *   asked=page         the page just opened: noted when nothing is free in the next 30 days
 *   asked=2027-01-09   somebody tapped that day: noted when it has no time
 *
 * Kept: the service and the day, never who. One person asking for three days in a visit is one time asked; the other two
 * only say which days are wanted (`again`). The business's own team never counts, nor do its own screens, which read the
 * same times without `asked`.
 */

const { DateTime } = require('luxon');
const logger = require('../../utils/logger');
const { readerKeyOf } = require('../../utils/readerKey');
const { recordFunnelEvent } = require('../funnelEvents');
const { sameVisit } = require('../businessInsights/funnel');

const SOON_DAYS = 30;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The day asked for, when it is a real one that can still be booked. */
function dayOf(asked, tz) {
  if (!DAY.test(asked) || !DateTime.fromISO(asked).isValid) return null;
  const now = DateTime.now().setZone(tz);
  const today = (now.isValid ? now : DateTime.utc()).toISODate();
  return asked >= today && asked <= DateTime.fromISO(today).plus({ days: 366 }).toISODate() ? asked : null;
}

/**
 * @param {import('express').Request} req
 * @param {{ eventType: object, slots: Array<{ start: string, startLocal?: string }>, tz: string, times: Function }} read
 *   `slots`: what was just answered; `times(from, to)`: the same service's free times between two instants
 */
async function note(req, { eventType, slots, tz, times }) {
  const businessId = eventType.owner_id;
  const day = req.query.asked === 'page' ? null : dayOf(req.query.asked, tz);
  if (req.query.asked !== 'page' && !day) return;
  if (day ? slots.some((s) => String(s.startLocal || s.start).slice(0, 10) === day) : slots.length) return;
  const viewerId = req.user?.id || null;
  if (viewerId && (viewerId === businessId || await require('../businessMoney/shared').isBusinessInsider(businessId, viewerId))) return;
  // The month had nothing left; the days after it may have.
  if (!day && (await times(new Date().toISOString(), DateTime.utc().plus({ days: SOON_DAYS }).toISO())).length) return;
  const reader = readerKeyOf(req);
  if (sameVisit(reader, businessId, `no-times:${eventType.id}:${day || 'any'}`)) return;
  const again = sameVisit(reader, businessId, `no-times:${eventType.id}`);
  if (again && !day) return;
  await recordFunnelEvent('booking_no_times', {
    meta: { business_id: businessId, event_type_id: eventType.id, ...(day ? { day } : {}), ...(again ? { again: true } : {}) },
  });
}

/** Never holds up or fails the answer it is noted from. */
function noteNoTimes(req, read) {
  if (typeof req.query.asked !== 'string' || read.eventType.owner_type !== 'business') return;
  note(req, read).catch((err) => logger.warn('scheduling.no_times_not_noted', { eventTypeId: read.eventType.id, error: err.message }));
}

module.exports = { noteNoTimes };
