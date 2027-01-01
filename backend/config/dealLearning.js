// What Pantopus may learn from what a person chose themself (docs/product/deal-agent/10-learning-contract.md). Only these kinds of preference
// exist, each with its few answers: nothing else can ever be suggested or kept. A preference breaks a tie or fills in a form. It never allows a
// payment, a yes, sharing or a higher limit, and it never reaches the other side.
//
//   id        `${key}:${scope}:${value}`, never changes once released: it is kept with the preference and with a "No thanks"
//   role      whose forms and lists it is for
//   use       tie: decides between two that are otherwise equal · fill: stands in a form until the person changes it
//   sources   what it may be read from, each only after its own switch
//   many      several can stand beside each other (two kinds of work), else one for each scope
const { KINDS } = require('./itemFacts');
const { REQUIREMENTS } = require('./gigRequirements');

const DAYPARTS = { morning: { title: 'Mornings', noun: 'the morning', from: 5, to: 12 }, afternoon: { title: 'Afternoons', noun: 'the afternoon', from: 12, to: 17 }, evening: { title: 'Evenings', noun: 'the evening', from: 17, to: 23 } };
const WAYS = { delivery: { title: 'Delivery', noun: 'delivery' }, pickup: { title: 'Pickup', noun: 'pickup' } };
const LOADERS = { buyer: { title: 'The buyer loads' }, seller: { title: 'You help load' } };
const SIZES = { large: 'large items', small: 'small items' };
/** Large is what somebody has to load. */
const sizeOf = (kind) => (KINDS[kind] ? (KINDS[kind].big ? 'large' : 'small') : null);
// Nothing about children is ever suggested or kept from what somebody did, though the work can be hired and done like any other.
const LEARNED = Object.keys(REQUIREMENTS).filter((category) => category !== 'Child Care');
const lower = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
const requirement = (category, key) => (REQUIREMENTS[category] || []).find((item) => item.key === key) || null;
const named = (category, key) => requirement(category, key).bring || requirement(category, key).noun;

const PREFERENCES = {
  item_way: {
    role: 'buyer', use: 'tie', sources: ['past_deals', 'searches'], scopes: Object.keys(SIZES), values: () => Object.keys(WAYS),
    title: (scope, value) => `${WAYS[value].title} for ${SIZES[scope]}`,
    fact: (scope, value) => `You prefer ${WAYS[value].noun} for ${SIZES[scope]}.`,
    asks: (scope, value) => `Prefer ${WAYS[value].noun} for ${SIZES[scope]}?`,
    chose: (scope, value) => `You chose ${WAYS[value].noun}`, of: (scope, n) => `${n} ${SIZES[scope]}`,
    does: (scope, value) => `When two cost the same, I put the one with ${WAYS[value].noun} first.`,
    choice: (value) => WAYS[value].title,
  },
  task_time: {
    role: 'poster', use: 'tie', sources: ['past_deals'], scopes: ['any'], values: () => Object.keys(DAYPARTS),
    title: (scope, value) => `${DAYPARTS[value].title} for tasks at your home`,
    fact: (scope, value) => `You prefer tasks done in ${DAYPARTS[value].noun}.`,
    asks: (scope, value) => `Prefer ${lower(DAYPARTS[value].title)} for new ones?`,
    chose: (scope, value) => `You chose ${DAYPARTS[value].noun}`, of: (scope, n) => `${n} tasks`,
    does: (scope, value) => `When two bids cost the same, I put the one in ${DAYPARTS[value].noun} first.`,
    choice: (value) => DAYPARTS[value].title,
  },
  task_includes: {
    role: 'poster', use: 'fill', many: true, sources: ['past_deals'], scopes: LEARNED, values: (scope) => (REQUIREMENTS[scope] || []).filter((item) => !item.core).map((item) => item.key),
    title: (scope, value) => `${requirement(scope, value).short} for ${scope}`,
    fact: (scope, value) => `You ask for ${named(scope, value)} in ${scope} tasks.`,
    asks: (scope, value) => `Tick ${named(scope, value)} when you post the next one?`,
    chose: (scope, value) => `You asked for ${named(scope, value)}`, of: (scope, n) => `${n} ${scope} tasks`,
    does: (scope, value) => `I tick ${named(scope, value)} when you post a ${scope} task. You can untick it.`,
    choice: (value, scope) => requirement(scope, value).label,
  },
  job_kind: {
    role: 'helper', use: 'fill', many: true, sources: ['past_deals', 'searches', 'saves'], scopes: ['any'], values: () => LEARNED,
    title: (scope, value) => `${value} in new searches`,
    fact: (scope, value) => `You look for ${value} jobs.`,
    asks: (scope, value) => `Start new searches with ${value}?`,
    chose: (scope, value) => `You chose ${value}`, of: (scope, n) => `${n} jobs`,
    does: (scope, value) => `I fill in ${value} when you start a search for work. You can take it out.`,
    choice: (value) => value,
  },
  sale_loading: {
    role: 'seller', use: 'fill', sources: ['past_deals'], scopes: ['large'], values: () => Object.keys(LOADERS),
    title: (scope, value) => `${LOADERS[value].title} ${SIZES[scope]}`,
    fact: (scope, value) => (value === 'buyer' ? `You ask buyers to load ${SIZES[scope]}.` : `You help load ${SIZES[scope]}.`),
    asks: (scope, value) => (value === 'buyer' ? 'Ask for that on the next one?' : 'Offer that on the next one?'),
    chose: (scope, value) => (value === 'buyer' ? 'The buyer loaded it' : 'You helped load it'), of: (scope, n) => `${n} large sales`,
    does: (scope, value) => (value === 'buyer' ? 'I fill in “Buyer handles it” when you sell a large item. You can change it.' : 'I fill in “You help” when you sell a large item. You can change it.'),
    choice: (value) => LOADERS[value].title,
  },
};

// What a suggestion may be read from. All off until the person turns one on; each says what is read, how far back and what for.
const SOURCES = {
  past_deals: {
    title: 'What you bought, sold and got done', months: 12,
    line: 'What kind of thing or work it was, how and when it was done, and what it included. Never messages, names, addresses or prices.',
    range: 'The last 12 months, finished ones only',
  },
  searches: { title: 'Searches you turned on', months: 12, line: 'The kinds of things and work you had Pantopus look for, and whether you asked for delivery or pickup. Never your limits.', range: 'The last 12 months' },
  saves: { title: 'Tasks you saved', months: 6, line: 'The kind of work in tasks you saved.', range: 'The last 6 months' },
};

// "Would you choose this again?": what an answer may point to. Something that went wrong has its own way, a dispute, and is never read here.
const REASONS = {
  timing: { yes: 'The timing', no: 'The timing' },
  handoff: { yes: 'How it changed hands', no: 'Pickup or delivery' },
  scope: { yes: 'It was clear what was included', no: 'It wasn’t clear what was included' },
  price: { yes: 'The price', no: 'The price' },
  travel: { yes: 'The trip was short', no: 'The trip was too long' },
};
const REASONS_FOR = { poster: ['timing', 'scope', 'price'], helper: ['timing', 'scope', 'travel', 'price'], buyer: ['timing', 'handoff', 'price'], seller: ['timing', 'handoff', 'price'] };

/** { key, scope, value } of an id, or null when there is no such preference. */
function parse(id) {
  const [key, scope, value, ...rest] = String(id || '').split(':');
  const kind = Object.hasOwn(PREFERENCES, key) ? PREFERENCES[key] : null;
  return kind && !rest.length && kind.scopes.includes(scope) && kind.values(scope).includes(value) ? { key, scope, value } : null;
}
const idOf = ({ key, scope, value }) => `${key}:${scope}:${value}`;

module.exports = { PREFERENCES, SOURCES, REASONS, REASONS_FOR, DAYPARTS, sizeOf, parse, idOf };
