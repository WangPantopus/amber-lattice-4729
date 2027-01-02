'use strict';

/**
 * Asked for a thing in a size, a color or another of its choices: "red shirt medium" (publicItemSearch.js). The catalog's text index has what a
 * thing says of itself and not its choices, so the words are looked for apart and put together here, by the rules Pantopus AI orders by
 * (ideas/asked.js).
 */

const storefrontItems = require('../storefrontItems');
const { optionsNow } = require('../businessCommerce/stockSplit');
const { askedWords, mentionsAll, choicesSaid } = require('../ideas/asked');
const { askedOf, saysSo } = require('./saysSo');

const choicesOf = (item, left = () => true) => (Array.isArray(item.modifiers) ? item.modifiers : [])
  .flatMap((group) => { const options = (group.options || []).filter(left); return options.length ? [group.name, ...options.map((option) => option.name)] : []; });
const mentions = (item, thing, choices) => mentionsAll([item.name, item.description, ...(item.tags || []), ...choices], thing);

/** What to look for among things with choices, any of the words; null where one word is all there is. */
function wordsFor(thing) {
  const words = askedWords(thing);
  return words.length < 2 ? null : words.join(' or ');
}
/** Whether a thing has every word, its choices read with it. */
const answers = (item, thing) => mentions(item, thing, choicesOf(item));

/** The things that have every word only together with their choices. `look` is the same search for other words. */
async function found(look, thing, text) {
  const words = wordsFor(thing);
  if (!words) return [];
  const said = askedOf(text);
  return (await look(words, { withChoices: true })).filter((item) => answers(item, thing) && (!said.length || saysSo(item, said)));
}

/** Whether something that was asked for is only in choices that are sold out. Of "small or large" one that is left is enough. */
function goneBesides(item, thing) {
  const left = (option) => option.sold_out !== true;
  const has = (option, word) => mentionsAll([option.name], word);
  const missing = askedWords(thing).filter((word) => !mentions(item, word, choicesOf(item, left)));
  const other = askedWords(thing).filter((word) => !mentions(item, word, []));
  const instead = (word) => (Array.isArray(item.modifiers) ? item.modifiers : []).some(({ options }) => (options || [])
    .some((sold) => !left(sold) && has(sold, word) && options.some((option) => left(option) && other.some((said) => has(option, said) && !has(sold, said)))));
  return missing.some((word) => !instead(word));
}

/**
 * The thing in the choice that was asked for: with its name (`choice`), at its price, and sold out where just that is. As it was where no choice was said.
 */
function inChoice(item, thing) {
  const chosen = [...choicesSaid(item, thing).values()];
  // "Size 10", and the one that is called "US 10" is sold out.
  const gone = chosen.some((option) => option.sold_out === true) || (answers(item, thing) && goneBesides(item, thing));
  if (!chosen.length && !gone) return item;
  const more = chosen.reduce((sum, option) => sum + (Number.isSafeInteger(option.price_delta_cents) ? option.price_delta_cents : 0), 0);
  return {
    ...item,
    ...(chosen.length ? { choice: chosen.map((option) => option.name).join(', ') } : {}),
    price_cents: item.price_cents == null ? item.price_cents : item.price_cents + more,
    price_max_cents: item.price_max_cents == null ? item.price_max_cents : item.price_max_cents + more,
    ...(gone ? { in_stock: false } : {}),
  };
}

/** These matches and the ones found by a choice, each in the choice that was said, and within the price that was. */
async function withChoices(matches, { look: read, text }) {
  // A size of which none is left is sold out, as one that the shop marked.
  const look = async (...asked) => (await read(...asked)).map((item) => ({ ...item, modifiers: optionsNow(item) }));
  const thing = storefrontItems.soughtIn(text);
  const { mostCents } = storefrontItems.priceLimit(text);
  const have = new Set(matches.map((item) => item.id));
  const more = (await found(look, thing, text)).filter((item) => !have.has(item.id));
  return [...matches.map((item) => ({ ...item, modifiers: optionsNow(item) })), ...more].map((item) => inChoice(item, thing)).filter((item) => mostCents == null || (item.price_cents != null && item.price_cents <= mostCents));
}

module.exports = { wordsFor, answers, withChoices };
