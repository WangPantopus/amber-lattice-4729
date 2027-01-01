'use strict';

/** When Your week is open (12-your-week-contract.md, section 3), for whatever has to keep to the same days (services/homeAsks.js). */

const READY_HOUR = 17;

/** The week to show now, or the next one: { open, monday, sunday, closes }, by the home's clock. */
function weekAt(now) {
  const today = now.startOf('day');
  const issued = now.weekday === 7 && now.hour >= READY_HOUR;
  const open = issued || now.weekday <= 3;
  const monday = now.weekday === 7 ? today.plus({ days: issued ? 1 : -6 }) : today.minus({ days: now.weekday - 1 });
  return { open, monday, sunday: monday.minus({ days: 1 }).toISODate(), closes: monday.plus({ days: 3 }) };
}

/** From when and until when the week of this day is open: { opens, closes }. */
function openFor(day) {
  const monday = day.startOf('day').minus({ days: day.weekday - 1 });
  return { opens: monday.minus({ days: 1 }).set({ hour: READY_HOUR }), closes: monday.plus({ days: 3 }) };
}

module.exports = { READY_HOUR, weekAt, openFor };
