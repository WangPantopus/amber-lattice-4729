'use strict';

// Crew Day's clock (services/crewDay; docs/product/crew-day/README.md).

const logger = require('../utils/logger');
const money = require('../services/crewDay/money');
const schedule = require('../services/crewDay/schedule');

const logged = (name, run) => async () => {
  const result = await run();
  if (Object.values(result).some((n) => n > 0)) logger.info(`[${name}] run`, result);
  return result;
};

module.exports = {
  crewDayHolds: logged('crewDayHolds', () => money.runHolds()),
  crewDayCharges: logged('crewDayCharges', () => money.runCharges()),
  crewDayReminders: logged('crewDayReminders', () => schedule.runReminders()),
  crewDayDeadlines: logged('crewDayDeadlines', () => schedule.runDeadlines()),
};
