'use strict';

// Crew Day's clock (services/crewDay; docs/product/crew-day/README.md).

const logger = require('../utils/logger');
const money = require('../services/crewDay/money');
const schedule = require('../services/crewDay/schedule');
const extras = require('../services/crewDay/extras');
const giveBack = require('../services/crewDay/giveBack');

const logged = (name, run) => async () => {
  const result = await run();
  if (Object.values(result).some((n) => n > 0)) logger.info(`[${name}] run`, result);
  return result;
};

// Extra work is answered within minutes: every one of these runs looks at it too, for what a restart of the server lost.
const withExtras = (run) => async () => ({ ...await run(), ...await extras.run() });

module.exports = {
  crewDayExtras: logged('crewDayExtras', () => extras.run()),
  crewDayHolds: logged('crewDayHolds', withExtras(() => money.runHolds())),
  crewDayCharges: logged('crewDayCharges', withExtras(async () => ({ ...await money.runCharges(), ...await giveBack.run() }))),
  crewDayReminders: logged('crewDayReminders', withExtras(() => schedule.runReminders())),
  crewDayDeadlines: logged('crewDayDeadlines', withExtras(() => schedule.runDeadlines())),
};
