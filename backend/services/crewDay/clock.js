'use strict';

/** How a clock goes through what is due: all of it, however much there is, and nothing in the way of the rest. */

const logger = require('../../utils/logger');
const store = require('./store');

const PAGE = 200;

/**
 * Every row of a query, page by page, each once. Read on from the last id and never by position: a row that leaves the
 * list meanwhile lets no other slip by unseen. `query` builds it afresh; whoever asks puts the rows in its own order.
 */
async function everyRow(query, where) {
  const rows = [];
  for (let last = null; ;) {
    // eslint-disable-next-line no-await-in-loop -- one page after the other
    const { data, error } = await (last ? query().gt('id', last) : query()).order('id').limit(PAGE);
    if (error) throw store.unavailable(where, error);
    rows.push(...data);
    if (data.length < PAGE) return rows;
    last = data[data.length - 1].id;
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

/**
 * One run over `rows`, in their order. One that goes wrong is left for the next run, and waits there behind those that
 * didn't: `later` keeps their ids between runs. Answers how many this run had no time for.
 */
async function through(what, rows, step, { ms, later }) {
  const left = await lanes([...rows.filter((row) => !later.has(row.id)), ...rows.filter((row) => later.has(row.id))], async (row) => {
    try {
      await step(row);
      later.delete(row.id);
    } catch (err) {
      later.add(row.id);
      logger.warn(`crewDay.${what}_next_run`, { id: row.id, error: err.message });
    }
  }, { ms });
  if (left) logger.warn(`crewDay.${what}_left_for_next_run`, { left });
  // Gone from the list: answered, moved or over.
  const still = new Set(rows.map((row) => row.id));
  for (const id of later) if (!still.has(id)) later.delete(id);
  return left;
}

module.exports = { everyRow, lanes, through };
