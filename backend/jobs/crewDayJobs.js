'use strict';

// Crew Day's clock (services/crewDay; docs/product/crew-day/README.md).

const logger = require('../utils/logger');
const money = require('../services/crewDay/money');
const schedule = require('../services/crewDay/schedule');
const extras = require('../services/crewDay/extras');
const giveBack = require('../services/crewDay/giveBack');
const season = require('../services/crewDay/season');
const walkUp = require('../services/crewDay/walkUp');
const payouts = require('../services/crewDay/payouts');
const claims = require('../services/crewDay/claims');
const alarms = require('../services/crewDay/alarms');
const checks = require('../services/crewDay/checks');
const paidRoutes = require('../services/crewDay/paidRoutes');
const calendars = require('../services/crewDay/calendars');

const logged = (name, run) => async () => {
  const result = await run();
  if (Object.values(result).some((n) => n > 0)) logger.info(`[${name}] run`, result);
  return result;
};

/** What was taken out of a report first: until its file has its other name, nothing may count it as left out. */
const photosOf = async () => ({ ...await require('../services/crewDay/photoOut').run().catch((err) => { logger.error('crewDay.photos_out_not_run', { error: err.message }); return {}; }), ...await require('../services/crewDay/photoGone').run() });

module.exports = {
  // The alarms beside the rest: nothing that takes long or fails keeps somebody from being woken.
  crewDayExtras: logged('crewDayExtras', async () => {
    const [alarm, rest] = await Promise.allSettled([alarms.run(), (async () => ({ ...await extras.run(), ...await walkUp.run(), ...await claims.run(), ...await paidRoutes.run(), ...await calendars.run() }))()]);
    if (alarm.status === 'rejected') logger.error('crewDay.alarms_not_run', { error: alarm.reason?.message });
    if (rest.status === 'rejected') throw rest.reason;
    return { ...rest.value, ...alarm.value };
  }),
  // First what waits for a bank to let an earlier hold go: only then a card may be asked again (services/crewDay/askDate.js).
  crewDayHolds: logged('crewDayHolds', async () => {
    const moves = await require('../services/crewDay/askDate').finishMoves().catch((err) => { logger.error('crewDay.moves_not_run', { error: err.message }); return {}; });
    return { ...moves, ...await money.runHolds() };
  }),
  // The credits last, and by themselves: nothing that goes wrong with one keeps a charge or a payout waiting. They do nothing until their switches are on.
  crewDayCharges: logged('crewDayCharges', async () => {
    // What a home's bank account pays first, by itself as well: once it failed the card is charged, and once it is there nothing else is.
    const debits = await require('../services/crewDay/debits').run().catch((err) => { logger.error('crewDay.debits_not_run', { error: err.message }); return {}; });
    const result = { ...await money.runCharges(), ...await giveBack.run(), ...await payouts.run() };
    const credits = await (async () => ({ ...await require('../services/crewDay/funds').run(), ...await require('../services/crewDay/seasonPlan').run() }))().catch((err) => { logger.error('crewDay.credits_not_run', { error: err.message }); return {}; });
    return { ...debits, ...result, ...credits };
  }),
  crewDayReminders: logged('crewDayReminders', async () => {
    const ratings = await require('../services/crewDay/guestRating').run().catch((err) => { logger.error('crewDay.ratings_not_run', { error: err.message }); return {}; });
    return { ...ratings, ...await schedule.runReminders() };
  }),
  // Once an hour. Does nothing until CREW_DAY_SEASON_REMINDERS is on.
  crewDaySeasons: logged('crewDaySeasons', () => season.run()),
  // With it the daily comparison of the money, which keeps one a day by itself. It never holds the deadlines up.
  crewDayDeadlines: logged('crewDayDeadlines', async () => {
    // Whatever the deadlines do: somebody was told that a photo goes.
    const [deadlines, photos] = await Promise.all([schedule.runDeadlines().then((done) => ({ done }), (err) => ({ err })), photosOf().catch((err) => { logger.error('crewDay.photos_not_run', { error: err.message }); return {}; })]);
    if (deadlines.err) throw deadlines.err;
    const result = deadlines.done;
    return { ...result, ...photos, ...await checks.daily().catch((err) => { logger.error('crewDay.money_check_not_run', { error: err.message }); return {}; }),
      ...await require('../services/crewDay/photoList').daily().catch((err) => { logger.error('crewDay.photo_list_not_run', { error: err.message }); return {}; }) };
  }),
};
