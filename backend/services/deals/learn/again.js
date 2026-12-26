'use strict';

/**
 * "Would you choose this again?" (docs/product/deal-agent/10-learning-contract.md, section 3), asked for a week after something was finished, on pages
 * that are open anyway: no notice, no reminder. The answer is the person's own, no review, and nobody else learns of it. No answer
 * means nothing. Something that went wrong goes its own way and is never asked about here.
 */

const { REASONS, REASONS_FOR } = require('../../../config/dealLearning');
const { DealError } = require('../switches');
const { clip } = require('../../ai/assistantKit');
const words = require('../words');
const store = require('./store');
const { finishedBy } = require('./finished');

const ASKED_DAYS = 7;
const CHANGED_DAYS = 365;
const DID = { poster: 'Done', helper: 'You did it', buyer: 'Bought', seller: 'Sold' };
const reasonsOf = (role, answer) => REASONS_FOR[role].map((id) => ({ id, label: REASONS[id][answer] }));

/** After a yes: "Repeat this" opens the sheet with what kind of thing it was, and nothing else of it. No price, no person. */
function repeatOf(item) {
  const start = { buyer: item.kind && { terms: { kind: item.kind, ...(item.way ? { handoff: item.way } : {}) }, repeat: { every: 'month' } }, helper: { terms: { categories: [item.category] }, repeat: { every: 'week' } }, poster: { terms: {}, repeat: { every: 'month', categories: [item.category] } } }[item.role];
  return start ? { label: 'Repeat this', role: item.role, ...start, link: `pantopus://deals/new?role=${item.role}&repeat=1` } : null;
}

function view(item, now, zone, said = null) {
  const at = words.at(item.at, zone);
  const day = at.hasSame(now, 'day') ? 'today' : words.longDay(at, now);
  return {
    type: item.type, id: item.id, role: item.role, title: 'Would you choose this again?', about: `${clip(item.title, 80)} · ${DID[item.role]} ${day}`, line: 'Only you see your answer. It isn’t a review.',
    answers: [{ answer: 'yes', label: 'Yes' }, { answer: 'no', label: 'No' }], reasons_title: { yes: 'What was good about it?', no: 'What wasn’t right?' }, reasons: { yes: reasonsOf(item.role, 'yes'), no: reasonsOf(item.role, 'no') },
    problem: { label: 'Something went wrong?', link: item.link }, answer: said ? { answer: said.answer, reasons: said.reasons } : null, repeat: said?.answer === 'yes' ? repeatOf(item) : null,
  };
}

/**
 * The question for now, or null. One that was answered today stays, with its answer, so that a reason or "Take my answer back" can still be reached;
 * the next one comes the day after. Otherwise the newest finished thing without an answer.
 */
async function newest(userId, now, zone) {
  const [done, answers] = await Promise.all([finishedBy(userId, { days: ASKED_DAYS, now: now.toMillis() }), store.answersOf(userId)]);
  const today = (one) => { const said = answers.get(store.subjectKey(one)); return said && words.at(said.at, zone).hasSame(words.at(now.toMillis(), zone), 'day') ? said : null; };
  const item = done.find(today) || done.find((one) => !answers.has(store.subjectKey(one)));
  return item ? view(item, now, zone, today(item)) : null;
}

async function own(userId, subject, now) {
  const item = (await finishedBy(userId, { days: CHANGED_DAYS, now: now.toMillis() })).find((one) => one.type === subject.type && one.id === subject.id);
  if (!item) throw new DealError(404, 'NOTHING_TO_ANSWER', 'There’s nothing to answer here.');
  return item;
}
/** The question about one thing they finished, with their answer when there is one. */
async function ask(userId, subject, now, zone) {
  const [item, answers] = await Promise.all([own(userId, subject, now), store.answersOf(userId)]);
  return view(item, now, zone, answers.get(store.subjectKey(item)) || null);
}
async function answer(userId, { type, id, answer: said, reasons = [] }, now, zone) {
  const item = await own(userId, { type, id }, now);
  const known = REASONS_FOR[item.role];
  if (reasons.some((one) => !known.includes(one))) throw new DealError(400, 'REASON_UNKNOWN', 'Choose from the reasons on the screen.');
  await store.saveAnswer(userId, { type, id }, { answer: said, reasons, role: item.role });
  return view(item, now, zone, { answer: said, reasons });
}
const takeBack = (userId, subject) => store.dropAnswer(userId, subject);

module.exports = { newest, ask, answer, takeBack };
