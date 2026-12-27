'use strict';

/**
 * A person's own insights (docs/product/insights-2026-12-25, part 3): their money, and what happened to a post, a
 * Moment, a plan, a listing or a task of theirs. The server writes the whole page, words and all, and the website,
 * iPhone and Android only draw it, so a number or a sentence can't differ between them.
 *
 *   page:   { version: 1, title, sub?, tabs: [{ key, label, selected, path }] | null, cards: [card], footer: [{ icon, text }] }
 *   card:   { key, column: 'leading' | 'trailing', wide?, icon?, kicker?, total?: { text, tone }, title?, size?: 'large',
 *             body?, tiles?: [{ label, value }], rows?: [row], choices?: [action], note?, actions?: [action] }
 *   row:    { kind: 'line', label, sub?, value } | { kind: 'rule' } | { kind: 'item', label, sub?, value, action }
 *   action: { kind, label, id?, path?, count?, about?, category? }
 *
 * A `path` is another of these pages, under /api/insights/ ("listing/<id>", "money?period=last"): the action `insights`
 * and every tab have one. `tone`: neutral | success. `icon`: idea | lock | clock. `wide`: on a wide window it spans the leading columns. An app
 * leaves out a card, a row, an icon or an action it doesn't know, so the server can add some later. Everything here is
 * one person's own and is read by nobody else: each page's file asks whose it is before it answers.
 */

const { money: cash } = require('../businessMoney/shared');

const num = (n) => Number(n || 0).toLocaleString('en-US');
const plural = (n, one, many = `${one}s`) => `${num(n)} ${Number(n) === 1 ? one : many}`;
const people = (n) => plural(n, 'person', 'people');
/** "$95" for whole dollars, "$24.50" otherwise: for a sentence about prices people type in whole dollars. */
const short = (cents) => cash(cents).replace(/\.00$/, '');
const sentence = (words) => words.charAt(0).toUpperCase() + words.slice(1);
/** "a, b and c" */
const listed = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

const line = (label, value, sub = null) => ({ kind: 'line', label, value: String(value), sub });
const item = (label, value, sub, action) => ({ kind: 'item', label, value, sub, action });
const RULE = Object.freeze({ kind: 'rule' });

function card(key, { column = 'leading', wide = false, icon = null, kicker = null, total = null, title = null, size = null, body = null,
  tiles = [], rows = [], choices = [], note = null, actions = [] }) {
  return { key, column, wide, icon, kicker, total, title, size, body, tiles, rows: rows.filter(Boolean), choices, note, actions: actions.filter(Boolean) };
}

const ONLY_YOU = Object.freeze({ icon: 'lock', text: 'Only you can see this.' });

function page({ title = 'Insights', sub = null, tabs = null, cards, footer = [ONLY_YOU] }) {
  return { version: 1, title, sub, tabs, cards: cards.filter(Boolean), footer };
}

/** The card that says whose thing the page is about. */
const head = (kicker, title, action = null) => card('head', { kicker, title, actions: action ? [action] : [] });
/** "What you could do": one suggestion, one button. The button opens something, or does the one thing it says. */
const next = (title, body, action = null) => card('next', { column: 'trailing', icon: 'idea', kicker: 'What you could do', title, body, actions: action ? [action] : [] });

const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
/** Someone else's, or gone: said the same way, so a page never tells a stranger that something exists. */
const notFound = () => fail(404, 'NOT_FOUND', "This isn't available.");
const unavailable = (what) => fail(503, 'INSIGHTS_UNAVAILABLE', `We couldn't load ${what} right now. Please try again.`);

/** A read's rows, or the error it ended with. */
function must(result, what) {
  if (result?.error) throw Object.assign(unavailable('this'), { cause: `${what}: ${result.error.message}` });
  return result?.data ?? null;
}
/** A count's number, or the error it ended with. */
function counted(result, what) {
  if (result?.error) throw Object.assign(unavailable('this'), { cause: `${what}: ${result.error.message}` });
  return result?.count || 0;
}

module.exports = { cash, short, num, plural, people, sentence, listed, line, item, RULE, card, page, head, next, ONLY_YOU, fail, notFound, unavailable, must, counted };
