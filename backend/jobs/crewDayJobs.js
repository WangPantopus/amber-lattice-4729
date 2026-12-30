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
const paidRoutes = require('../services/crewDay/paidRoutes');

const logged = (name, run) => async () => {
  const result = await run();
  if (Object.values(result).some((n) => n > 0)) logger.info(`[${name}] run`, result);
  return result;
};

module.exports = {
  crewDayExtras: logged('crewDayExtras', async () => ({ ...await extras.run(), ...await walkUp.run(), ...await claims.run(), ...await paidRoutes.run() })),
  crewDayHolds: logged('crewDayHolds', () => money.runHolds()),
  crewDayCharges: logged('crewDayCharges', async () => ({ ...await money.runCharges(), ...await giveBack.run(), ...await payouts.run() })),
  crewDayReminders: logged('crewDayReminders', () => schedule.runReminders()),
  // Once an hour. Does nothing until CREW_DAY_SEASON_REMINDERS is on.
  crewDaySeasons: logged('crewDaySeasons', () => season.run()),
  crewDayDeadlines: logged('crewDayDeadlines', () => schedule.runDeadlines()),
};
