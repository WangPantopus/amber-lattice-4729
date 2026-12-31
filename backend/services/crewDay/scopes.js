'use strict';

/**
 * What a home has to say for each kind of work, which of a crew's packages then fits it, and how long that takes on the route.
 * Rules only: nothing here reads or writes anything, and no price or tax is ever worked out. A home answers the questions when it
 * asks for a day or joins a street's request; the packages are prepared for when these services open, and until then days go on
 * with the crew's own options, as they do now.
 *
 *  - Two packages, `standard` and `extended`, each with bounds that are the same for every crew. A crew offers one or both, and
 *    says how long each takes: Pantopus never supplies the minutes.
 *  - Whatever lies outside both is a private estimate: too large, unusual, damaged, or something the home isn't sure of.
 *    A crew that can't get to the work at all says no politely.
 *  - Only what is missing is asked, and nothing is concluded from something else: a large home isn't a tall one.
 *
 * assess() answers { outcome, tier, minutes, missing, reasons }:
 *   ask       something hasn't been answered yet: `missing` names it
 *   standard, extended   the package that fits, with `minutes` on the route (the work and the way to the next stop)
 *   estimate  the crew prices it in private: `reasons` say why
 *   no        it can't be done there as it is
 */

const TIERS = ['standard', 'extended'];
// "Not sure" is an answer: it goes to a private estimate. Undefined is a question that is still open.
const UNSURE = null;
const YES_NO = [true, false];

// `ask`: the question. `values`: what can be answered. `fits`: which values each package takes. `why`: words for one that fits none.
const ACCESS = (question, tight) => ({ ask: question, values: ['clear', 'tight', 'none'], fits: { standard: ['clear'], extended: ['clear'] }, why: tight, never: { none: 'The crew can\'t get to the work.' } });
const DAMAGE = (question) => ({ ask: question, values: YES_NO, fits: { standard: [false], extended: [false] }, why: 'Something is damaged there.' });
const STORIES = (extended) => ({ ask: 'How many stories?', values: [1, 2, 3], fits: { standard: [1], extended }, why: 'It has three stories or more.' });

const SCOPES = {
  gutter_cleaning: {
    stories: STORIES([1, 2]),
    // Square feet: up to 2,000; 2,001 to 2,800; more.
    size: { ask: 'How big is the home?', values: ['to_2000', 'to_2800', 'over_2800'], fits: { standard: ['to_2000'], extended: ['to_2000', 'to_2800'] }, why: 'It is larger than the crew\'s packages.' },
    guards: { ask: 'Are there gutter guards?', values: YES_NO, fits: { standard: [false], extended: [false] }, why: 'It has gutter guards.' },
    access: ACCESS('Can a ladder get all the way around?', 'A ladder can\'t get all the way around.'),
    damage: DAMAGE('Is a gutter loose or broken?'),
  },
  pressure_washing: {
    // Square feet of driveway: up to 600; 601 to 1,200; more.
    size: { ask: 'How big is the driveway?', values: ['to_600', 'to_1200', 'over_1200'], fits: { standard: ['to_600'], extended: ['to_600', 'to_1200'] }, why: 'It is larger than the crew\'s packages.' },
    surface: { ask: 'What is it made of?', values: ['concrete', 'asphalt', 'pavers', 'other'], fits: { standard: ['concrete'], extended: ['concrete'] }, why: 'It isn\'t concrete.' },
    access: ACCESS('Can a van park next to it?', 'A van can\'t park next to it.'),
    // A crew that brings its own water needs none.
    water: { ask: 'Is there an outside tap?', values: YES_NO, fits: { standard: [true], extended: [true] }, why: 'There is no outside tap.', crew: 'brings_water', never: { false: 'There is no water there, and this crew doesn\'t bring its own.' } },
    damage: DAMAGE('Is the surface cracked or lifting?'),
  },
  window_washing: {
    panes: { ask: 'How many panes of glass?', values: ['to_15', 'to_30', 'over_30'], fits: { standard: ['to_15'], extended: ['to_15', 'to_30'] }, why: 'It has more panes than the crew\'s packages.' },
    stories: STORIES([1, 2]),
    screens: { ask: 'Who takes the outside screens off?', values: ['none', 'home', 'crew'], fits: { standard: ['none', 'home'], extended: ['none', 'home'] }, why: 'The crew has to take the screens off.', crew: 'takes_screens' },
    access: ACCESS('Can the crew get to every side?', 'The crew can\'t get to every side.'),
    damage: DAMAGE('Is any glass cracked or loose?'),
  },
  leaf_cleanup: {
    // Bags of leaves.
    volume: { ask: 'About how many bags of leaves?', values: ['to_5', 'to_12', 'over_12'], fits: { standard: ['to_5'], extended: ['to_5', 'to_12'] }, why: 'It is more than the crew\'s packages.' },
    haul: { ask: 'Should the bags be taken away?', values: YES_NO, fits: { standard: YES_NO, extended: YES_NO }, why: 'The bags have to be taken away.', crew: 'hauls_away', needs: true },
    access: ACCESS('Can the crew get into the yard?', 'The way into the yard is tight.'),
    unusual: { ask: 'Is there anything besides leaves, such as branches or a fallen tree?', values: YES_NO, fits: { standard: [false], extended: [false] }, why: 'There is more than leaves.' },
  },
};
const PREPARED = Object.keys(SCOPES);

// Each answer: what a home taps, and what a crew reads of it (left out where it says nothing). In the order of its values.
const YES = 'Yes'; const NO = 'No';
const ANSWERS = {
  gutter_cleaning: {
    stories: [['One', 'one story'], ['Two', 'two stories'], ['Three or more', 'three stories']],
    size: [['Up to 2,000 sq ft', 'up to 2,000 sq ft'], ['2,001 to 2,800 sq ft', '2,001 to 2,800 sq ft'], ['More than 2,800 sq ft', 'more than 2,800 sq ft']],
    guards: [[YES, 'gutter guards'], [NO, 'no gutter guards']],
    access: [[YES, null], ['Not everywhere', 'a ladder can\'t get all the way around'], [NO, 'no way in for a ladder']],
    damage: [[YES, 'a gutter is loose or broken'], [NO, null]],
  },
  pressure_washing: {
    size: [['Up to 600 sq ft', 'up to 600 sq ft'], ['601 to 1,200 sq ft', '601 to 1,200 sq ft'], ['More than 1,200 sq ft', 'more than 1,200 sq ft']],
    surface: [['Concrete', 'concrete'], ['Asphalt', 'asphalt'], ['Pavers', 'pavers'], ['Something else', 'another surface']],
    access: [[YES, null], ['Close by', 'a van can park close by'], [NO, 'no way in for a van']],
    water: [[YES, 'an outside tap'], [NO, 'no outside tap']],
    damage: [[YES, 'the surface is cracked or lifting'], [NO, null]],
  },
  window_washing: {
    panes: [['Up to 15', 'up to 15 panes'], ['16 to 30', '16 to 30 panes'], ['More than 30', 'more than 30 panes']],
    stories: [['One', 'one story'], ['Two', 'two stories'], ['Three or more', 'three stories']],
    screens: [['There are none', 'no screens'], ['I do', 'the home takes the screens off'], ['The crew, please', 'the crew takes the screens off']],
    access: [[YES, null], ['Not every side', 'one side is hard to get to'], [NO, 'no way to get to the windows']],
    damage: [[YES, 'some glass is cracked or loose'], [NO, null]],
  },
  leaf_cleanup: {
    volume: [['Up to 5', 'up to 5 bags'], ['6 to 12', '6 to 12 bags'], ['More than 12', 'more than 12 bags']],
    haul: [[YES, 'the bags have to go'], [NO, 'the bags can stay']],
    access: [[YES, null], ['It is tight', 'a tight way into the yard'], [NO, 'no way into the yard']],
    unusual: [[YES, 'more than leaves'], [NO, null]],
  },
};

/** What a home is asked for this work, in order: [{ key, ask, options: [{ value, label }] }]. "Not sure" is null and always fine. Empty for a service that is always estimated. */
const questions = (service) => Object.entries(SCOPES[service] || {}).map(([key, one]) => ({ key, ask: one.ask, options: one.values.map((value, i) => ({ value, label: ANSWERS[service][key][i][0] })) }));

/** Whether this is an answer to this question. "Not sure" is one. */
const isAnswer = (service, key, value) => value === UNSURE || Boolean(SCOPES[service]?.[key]?.values.includes(value));
/** One answer in a crew's words, or null where it says nothing. */
function words(service, key, value) {
  const at = SCOPES[service]?.[key]?.values.indexOf(value) ?? -1;
  return at < 0 ? null : ANSWERS[service][key][at][1];
}
/**
 * What several homes answered, for a crew: every question once, in order, never how many said what. One home among others with
 * something the rest don't have reads "on some".
 */
function together(service, homes, skip = []) {
  return Object.entries(SCOPES[service] || {}).filter(([key]) => !skip.includes(key)).flatMap(([key, one]) => {
    const said = one.values.filter((value) => homes.some((home) => home?.[key] === value));
    if (!said.length) return [];
    const texts = said.map((value) => words(service, key, value)).filter(Boolean);
    if (typeof one.values[0] === 'boolean' && said.length === 2) return [`${words(service, key, true) || words(service, key, false)} on some`];
    return texts.length ? [`${texts.join(' and ')}${texts.length < said.length ? ' on some' : ''}`] : [];
  });
}

/** What the crew can do here, as it said itself. */
const can = (crew, key) => crew.can?.[key] === true;

/** Whether one answer suits a package of this crew. */
function suits(one, value, tier, crew) {
  if (one.needs !== undefined) return value !== one.needs || can(crew, one.crew);
  return one.fits[tier].includes(value) || Boolean(one.crew && can(crew, one.crew));
}

/** Minutes on the route: the work, as the crew timed it, and the way to the next stop. Null when it never said. */
function occupied(minutes, between) {
  return Number.isInteger(minutes) && minutes > 0 && Number.isInteger(between) && between >= 0 ? minutes + between : null;
}

/** `facts`: what the home answered. `crew`: { tiers: { standard: minutes, extended: minutes }, between, can }. */
function assess(service, facts = {}, crew = {}) {
  const said = (outcome, more = {}) => ({ outcome, tier: null, minutes: null, missing: [], reasons: [], ...more });
  const scope = SCOPES[service];
  if (!scope) return said('estimate', { reasons: ['This work is always priced in private.'] });
  const parts = Object.entries(scope);
  const wrong = parts.filter(([key, one]) => facts[key] !== undefined && facts[key] !== UNSURE && !one.values.includes(facts[key])).map(([key]) => key);
  if (wrong.length) return said('ask', { missing: wrong });
  // What rules it out comes first: nobody answers five questions to hear that.
  const never = parts.map(([key, one]) => (one.crew && can(crew, one.crew) ? null : one.never?.[String(facts[key])])).filter(Boolean);
  if (never.length) return said('no', { reasons: never });
  const missing = parts.filter(([key]) => facts[key] === undefined).map(([key]) => key);
  if (missing.length) return said('ask', { missing });
  const unsure = parts.filter(([key]) => facts[key] === UNSURE);
  if (unsure.length) return said('estimate', { reasons: unsure.map(([, one]) => `Not sure: ${one.ask.replace(/\?$/, '').toLowerCase()}.`) });
  const fitting = TIERS.filter((tier) => parts.every(([key, one]) => suits(one, facts[key], tier, crew)));
  if (!fitting.length) {
    // The answers no package takes; when each alone would do, it is the two together.
    const why = parts.filter(([key, one]) => !TIERS.some((tier) => suits(one, facts[key], tier, crew))).map(([, one]) => one.why);
    return said('estimate', { reasons: why.length ? why : ['No package covers these together.'] });
  }
  const offered = fitting.find((tier) => crew.tiers?.[tier] !== undefined);
  if (!offered) return said('estimate', { reasons: ['The crew doesn\'t offer a package for this.'] });
  const minutes = occupied(crew.tiers[offered], crew.between);
  if (minutes === null) return said('estimate', { reasons: ['The crew hasn\'t said how long this takes.'] });
  return said(offered, { tier: offered, minutes });
}

/** The crew's own answer to an estimate, in minutes on the route. */
const estimated = (minutes, crew) => occupied(minutes, crew.between);

/** Which of a crew's packages still fit into this much unbroken time. Never "two more homes": that depends on which. */
function fitInto(freeMinutes, crew) {
  return TIERS.filter((tier) => { const needs = occupied(crew.tiers?.[tier], crew.between); return needs !== null && needs <= freeMinutes; });
}

/** Which answers a package of this crew takes, for each question it still asks: { stories: [1], … }. */
const takesFor = (service, tier, crew) => Object.fromEntries(Object.entries(SCOPES[service] || {}).filter(([key]) => !settledBy(service, key, crew)).map(([key, one]) => [key, one.values.filter((value) => suits(one, value, tier, crew))]));
/** What the crew can do itself makes a question needless: then any of its answers, else null. */
function settledBy(service, key, crew) {
  const one = SCOPES[service]?.[key];
  return one?.crew && one.needs === undefined && can(crew || {}, one.crew) ? one.values : null;
}

/** The answers an ordinary home gives to a question: what a crew's smallest package is for. */
const usual = (service, key) => SCOPES[service]?.[key]?.fits.standard || [];

module.exports = { takesFor, settledBy, usual, TIERS, UNSURE, PREPARED, questions, isAnswer, words, together, assess, estimated, fitInto };
