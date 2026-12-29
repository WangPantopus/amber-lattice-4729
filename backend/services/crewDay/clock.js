'use strict';

/** How a clock goes through what is due: all of it, however much there is, and nothing in the way of the rest. */

const store = require('./store');

const PAGE = 200;

/** Every row of a query, page by page. `query` builds it afresh, in an order that ends in something unique. */
async function everyRow(query, where) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    // eslint-disable-next-line no-await-in-loop -- one page after the other
    const { data, error } = await query().range(from, from + PAGE - 1);
    if (error) throw store.unavailable(where, error);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

/** Takes `list` in order, a few at a time, and begins nothing new after `ms`. A slow one holds up only its own lane. Answers how many are left. */
async function lanes(list, step, { atOnce = 8, ms }) {
  const waiting = [...list];
  const until = Date.now() + ms;
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (waiting.length && Date.now() < until) await step(waiting.shift()); // eslint-disable-line no-await-in-loop -- one of a few lanes
  }));
  return waiting.length;
}

module.exports = { everyRow, lanes };
