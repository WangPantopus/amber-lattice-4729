'use strict';

/**
 * No paid day opens, and no visit of one moves to another date, that the crew's insurance doesn't reach (docs/product/crew-day/README.md, D02).
 *
 *  - The state's own record is asked (../publicRecords, insuranceForDay), each time anew and for the very date: yes or no. A record that is too old, that
 *    can't be read or that belongs to nobody is a no. Nothing is kept of it, and no page shows the answer beforehand.
 *  - Asked where every day opens, whoever opens it, and before that where something would else be left half made: before a new day is saved, before a crew's yes to an
 *    offer, and before homes are offered another date, also by the clock.
 *  - A no stops that one step. The draft, the offer, the review and every home that reserved stay as they are, and a day from before the pilot moves by its own rules.
 *  - The crew and staff read what to do. A home never reads that it was about insurance, nor for which date.
 */

const logger = require('../../utils/logger');
const pilot = require('./pilot');
const rules = require('./rules');

const { CrewDayError } = rules;
// A rig without the state's records sets it to false in its own start file. No setting does.
const RULES = { asked: true };

/** Whether the crew is insured through that local day, as the state's record says it right now. */
async function covers(businessUserId, date) {
  if (!RULES.asked) return true;
  try {
    return await require('../publicRecords').insuranceForDay(String(businessUserId), String(date)) === true;
  } catch (err) {
    logger.warn('crewDay.insurance_unread', { error: err.message });
    return false;
  }
}

const HOW = 'Ask your insurer to send your current policy to Washington\'s Department of Labor & Industries, and check there that it shows. We read its record every night. If it shows there and you still read this, write to Pantopus support.';
const TEXT = {
  open: (day) => `We can't open this day yet: the state's record doesn't show us that you're insured through ${day}. ${HOW} Your draft stays as it is.`,
  save: (day) => `We can't open this day yet: the state's record doesn't show us that you're insured through ${day}. ${HOW} You can save it as a draft meanwhile.`,
  offer: (day) => `We can't open this day yet: the state's record doesn't show us that you're insured through ${day}. ${HOW} Your offer stays, until its time to answer ends.`,
  move: (day) => `You can't offer ${day}: the state's record doesn't show us that you're insured through that day. Nothing was moved. Offer an earlier date, or renew first. ${HOW}`,
  staff: (day) => `This day can't open yet: the state's record doesn't show insurance for this crew through ${day}, or we couldn't read it. It keeps waiting here. Ask the crew to have its insurer send the current policy to Labor & Industries. If the state's page shows it already, look whether the crew's record is linked and when the records were last read.`,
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

module.exports = { RULES, covers, must, mustToMove };
