'use strict';

/**
 * Where the checks of money, journey and risk are plugged in (docs/product/crew-day/README.md). They live in files of their own and come
 * by themselves; this is the only place that knows them, so nothing else has to change when one arrives.
 *
 *  - Two gates ask `money()`: a difference nobody explained closes the money gate, a comparison that isn't there, can't be read or is too
 *    old the product gate. Both for new commitments only.
 *  - `refused()` keeps why somebody was turned away. It never holds a refusal up and never changes one.
 *  - Staff's pages answer 404 until their file is there.
 */

const logger = require('../../utils/logger');
const { CrewDayError } = require('./rules');

const FILES = { moneyCheck: () => require('./moneyCheck'), moneySettled: () => require('./moneySettled'), journey: () => require('./journey'), riskPreview: () => require('./riskPreview'), whatIf: () => require('./whatIf') }; // eslint-disable-line global-require
/** The file, or null while it isn't there. Any other fault in it is a fault. */
function file(name) {
  try {
    return FILES[name]();
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND' && String(err.message).includes(`'./${name}'`)) return null;
    throw err;
  }
}
const ask = (name, what, ...args) => {
  const there = file(name);
  if (typeof there?.[what] !== 'function') throw new CrewDayError(404, 'NOT_FOUND', 'This isn\'t there yet.');
  return there[what](...args);
};

const ABOUT_MONEY = ['uncompared', 'difference'];
const NOT_CHECKED = 'The daily comparison of the money is missing or too old.';
/** What the comparison of the money closes, as sentences for staff: { money: [], product: [] }. */
async function money() {
  if (!file('moneyCheck')) return { money: [], product: ['The daily comparison of the money isn\'t connected.'] };
  const asked = await ask('moneyCheck', 'asksForPause').catch(() => null);
  if (!asked) return { money: [], product: ['The daily comparison of the money can\'t be read.'] };
  const reasons = asked.reasons || [];
  const of = (mine) => reasons.filter((one) => ABOUT_MONEY.includes(one.key) === mine).map((one) => one.text);
  const product = of(false);
  // Whatever closes without a reason, or was never checked, still closes.
  if ((asked.pause && !reasons.length) || ((asked.overdue || !asked.checked_at) && !product.length)) product.push(asked.text || NOT_CHECKED);
  return { money: of(true), product };
}
/** Losses that finance and the founder settled in writing: [{ key, payment_id, booking_id, day_id, cents }]. */
const settledLosses = async () => (file('moneySettled') ? ask('moneySettled', 'losses') : []);
/** Why a home or a crew was turned away: `gate` is money, people or product. Kept beside the refusal, after it. */
function refused({ day, booking = null, gate }) {
  if (!day?.id || !gate) return;
  setImmediate(async () => {
    try {
      const there = file('journey');
      if (typeof there?.refused === 'function') await there.refused({ day, booking, gate });
    } catch (err) {
      logger.warn('crewDay.refusal_unkept', { crewDayId: day.id, gate, error: err.message });
    }
  });
}
/** The clock's: once a day by itself, however often it is called. The bank is asked from the day in CREW_DAY_BANK_CHECK on. */
async function daily() {
  const there = file('moneyCheck');
  return typeof there?.daily === 'function' ? there.daily({ bank: there.reader() }) : {};
}

module.exports = { money, settledLosses, refused, daily,
  whatIf: (body) => ask('whatIf', 'page', body), moneyPage: () => ask('moneyCheck', 'page'), moneyCause: (userId, body) => ask('moneySettled', 'write', userId, body), moneyConfirm: (userId, body) => ask('moneySettled', 'confirm', userId, body), journey: (range) => ask('journey', 'read', range), addCost: (userId, body) => ask('journey', 'addCost', userId, body), risk: () => ask('riskPreview', 'preview') };
