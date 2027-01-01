'use strict';

/**
 * Busy hours (services/businessInsights/page.js): when people come, by weekday and part of the day, against how long the
 * business is open then. Pure, from business_insights_busy's counts.
 *
 * A cell is how many came in an open hour of that weekday, beside the busiest cell: five steps, never a count. The parts of
 * the day are always the same ones, cut to the hours the business opens; a cell where it is closed is null.
 */

// Where a day is cut, in hours.
const CUTS = [0, 5, 7, 9, 11, 14, 17, 19, 21, 24];
// Fewer than this say little about which hours are busy.
const LEAST_CAME = 30;
const STEPS = [0.15, 0.35, 0.6, 0.85];

const clock = (h) => (h % 12 === 0 ? 12 : h % 12);
const half = (h) => (h % 24 < 12 ? 'a.m.' : 'p.m.');
const minutes = (text) => { const [h, m] = String(text || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };

/** "7–9" and "7 to 9 a.m.", "11 a.m. to 2 p.m.". */
function bandOf(from, to) {
  const words = half(from) === half(to) ? `${clock(from)} to ${clock(to)} ${half(from)}` : `${clock(from)} ${half(from)} to ${clock(to)} ${half(to)}`;
  return { from, to, label: `${clock(from)}–${clock(to)}`, words };
}

const fits = (band, hour) => hour >= band.from && hour < band.to;

/** Open minutes by weekday: [[from, to], …], or null for a business that hasn't said its hours. */
function openings(busy) {
  const said = busy.hours.filter(([, open, close, closed]) => closed || (open && close));
  if (!said.length) return null;
  const week = Array.from({ length: 7 }, () => []);
  for (const [dow, open, close, closed] of said) {
    if (closed) continue;
    const from = minutes(open);
    let to = minutes(close);
    // Open past midnight: counted to the end of the day here.
    if (to <= from) to = 24 * 60;
    week[dow].push([from, to]);
  }
  return week;
}

/** The parts of the day to show: those with an open hour, else those anyone came in. */
function hourBands(busy) {
  const week = openings(busy);
  const bands = CUTS.slice(1).map((to, i) => bandOf(CUTS[i], to));
  const used = bands.filter((b) => (week ? week.some((day) => day.some(([from, to]) => from < b.to * 60 && to > b.from * 60)) : busy.came.some(([, hour]) => fits(b, hour))));
  if (!used.length) return [];
  // Nothing missing in the middle: a business that closes for the afternoon still has an afternoon.
  return bands.slice(bands.indexOf(used[0]), bands.indexOf(used[used.length - 1]) + 1);
}

/** { bands, days: [{ dow, levels }], closed: [dow] } from Monday, or null with too little to tell hours apart. */
function levelsOf(busy, bands, dates) {
  const total = busy.came.reduce((sum, [, , n]) => sum + n, 0);
  if (total < LEAST_CAME || !bands.length) return null;
  const week = openings(busy);
  const howMany = Array(7).fill(0);
  for (const date of dates) howMany[new Date(`${date}T12:00:00Z`).getUTCDay()] += 1;
  const openHours = (dow, b) => {
    if (!week) return b.to - b.from;
    return week[dow].reduce((sum, [from, to]) => sum + Math.max(0, Math.min(to, b.to * 60) - Math.max(from, b.from * 60)), 0) / 60;
  };
  const rates = Array.from({ length: 7 }, (_, dow) => bands.map((b) => {
    const open = openHours(dow, b);
    // Less than half an hour of it is open: too little to judge.
    if (open < 0.5 || !howMany[dow]) return null;
    return busy.came.reduce((sum, [d, hour, n]) => sum + (d === dow && fits(b, hour) ? n : 0), 0) / (open * howMany[dow]);
  }));
  const max = Math.max(...rates.flat().filter((r) => r !== null), 0);
  if (max <= 0) return null;
  const level = (r) => (r === null ? null : STEPS.filter((s) => r / max >= s).length);
  const order = [1, 2, 3, 4, 5, 6, 0];
  const isOpen = (dow) => rates[dow].some((r) => r !== null);
  return { bands, rates, max, days: order.filter(isOpen).map((dow) => ({ dow, levels: rates[dow].map(level) })), closed: order.filter((dow) => !isOpen(dow)) };
}

/** The one busiest part of one weekday, or null when another is as busy. */
function busiest(grid) {
  const top = grid.days.flatMap(({ dow }) => grid.rates[dow].map((rate, i) => ({ dow, i, rate }))).filter((c) => c.rate === grid.max);
  return top.length === 1 ? { dow: top[0].dow, band: grid.bands[top[0].i] } : null;
}

/**
 * The quietest part of the day and the weekdays it is as quiet on, or null where no part stands out. `alone`: no other part
 * of any day is as quiet.
 */
function quietest(grid) {
  const cells = [];
  for (const { dow, levels } of grid.days) levels.forEach((n, i) => { if (n !== null) cells.push({ dow, i, n, rate: grid.rates[dow][i] }); });
  if (cells.length < 6) return null;
  const lowest = Math.min(...cells.map((c) => c.n));
  const quiet = cells.filter((c) => c.n === lowest).sort((a, b) => a.rate - b.rate);
  // Most of the week is as quiet: there is nothing to single out.
  if (lowest > 1 || quiet.length > cells.length / 2) return null;
  const band = quiet[0].i;
  const days = quiet.filter((c) => c.i === band).map((c) => c.dow);
  const order = grid.days.map((d) => d.dow);
  return { band: grid.bands[band], days: days.sort((a, b) => order.indexOf(a) - order.indexOf(b)), alone: quiet.length === days.length };
}

module.exports = { busiest, fits, hourBands, levelsOf, quietest };
