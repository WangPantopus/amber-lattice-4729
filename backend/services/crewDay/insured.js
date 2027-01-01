'use strict';

/**
 * No paid day opens, and no visit of one moves to another date, that the crew's insurance doesn't reach (docs/product/crew-day/README.md, D02). Nothing switches this off.
 *
 *  - The state's own record is asked (../publicRecords, insuranceForDay), each time anew and for the very date: yes or no. A record that is too old, that
 *    can't be read or that belongs to nobody is a no. Nothing is kept of it, and no page shows the answer beforehand.
 *  - Asked where every day opens, whoever opens it, and before that where something would else be left half made: before a new day is saved, before a crew's yes to an
 *    offer, and before homes are offered another date, also by the clock.
 *  - A date that was offered earlier is asked about again at the home's own yes, and once more when the clock carries out a move that both agreed on.
 *  - A no stops that one step. The draft, the offer, the review and every home that reserved stay as they are, and a day from before the pilot moves by its own rules.
 *  - The crew and staff read what to do. A home never reads that it was about insurance, nor for which date.
 */

const logger = require('../../utils/logger');
const pilot = require('./pilot');
const rules = require('./rules');

const { CrewDayError } = rules;

/** Whether the crew is insured through that local day, as the state's record says it right now. */
async function covers(businessUserId, date) {
  try {
    return await require('../publicRecords').insuranceForDay(String(businessUserId), String(date)) === true;
  } catch (err) {
    logger.warn('crewDay.insurance_unread', { error: err.message });
    return false;
  }
}

// True whether the record says no, is too old, isn't linked or can't be read: nobody is told which, and nothing is promised about when it is read again.
const HOW = 'Ask your insurer to send your current policy to Washington\'s Department of Labor & Industries, and check there that it shows. If it does and you still read this, write to Pantopus support.';
const NOT_SHOWN = (day) => `we can't confirm from the state's record that you're insured through ${day}`;
const TEXT = {
  open: (day) => `We can't open this day yet: ${NOT_SHOWN(day)}. ${HOW} Your draft stays as it is.`,
  save: (day) => `We can't open this day yet: ${NOT_SHOWN(day)}. ${HOW} You can save it as a draft meanwhile.`,
  offer: (day) => `We can't open this day yet: ${NOT_SHOWN(day)}. ${HOW} Your offer stays, until its time to answer ends.`,
  move: (day) => `You can't offer ${day}: ${NOT_SHOWN('that day')}. Nothing was moved. You can offer another date. ${HOW}`,
  staff: (day) => `This day can't open yet: we can't confirm from the state's record that this crew is insured through ${day}. It keeps waiting here. Ask the crew to have its insurer send the current policy to Labor & Industries. If the state's page shows it already, look whether the crew's record is linked, and whether the state's records are being read at all.`,
};

/** Refuses a paid step of this crew on any of `dates`, each asked once. `kind`: who reads it, and what stays (TEXT). */
async function must(businessUserId, dates, kind, field = 'service_date') {
  for (const date of [...new Set([].concat(dates).map(String))]) {
    // eslint-disable-next-line no-await-in-loop -- three at most, and the first no is enough
    if (!await covers(businessUserId, date)) throw new CrewDayError(409, 'NEEDS_INSURANCE', TEXT[kind](rules.formatDay(date, { long: true })), { field });
  }
}
/** The same before visits of an open day are offered other dates. A day from before the pilot isn't asked about. */
const mustToMove = async (day, dates) => (pilot.binds(day) ? must(day.business_user_id, dates, 'move', 'dates') : undefined);

/** Whether a visit of this day may go to that date: a day from before the pilot isn't asked about. */
const reaches = async (day, date) => !pilot.binds(day) || covers(day.business_user_id, date);
/** The home's own last word on a date it was offered earlier: asked anew. It reads that the day isn't possible, never why. `then`: what it can do. */
async function mustStillReach(day, date, then) {
  if (!await reaches(day, date)) throw new CrewDayError(409, 'DATE_NOT_POSSIBLE', `${rules.formatDay(date, { long: true })} isn't possible right now. ${then}`);
}
/** For staff alone, beside a free return visit that is offered or agreed: { date, text } while nobody can say that the crew is insured then, else null. It stops nothing: a person decides. */
async function returnLine(booking, day) {
  const { offer, return: visit } = booking.proposal?.case || {};
  const date = visit?.status === 'booked' ? visit.date : ['open', 'checking'].includes(offer?.status) ? offer.date : null;
  if (booking.problem_status !== 'open' || !date || date < rules.todayIn(day.timezone) || await reaches(day, date)) return null;
  return { date, text: `Not known whether this crew is insured on ${rules.formatDay(date, { long: true })}. The return visit isn't stopped by itself. Look before it goes ahead.` };
}

module.exports = { covers, must, mustToMove, reaches, mustStillReach, returnLine };
