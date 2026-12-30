'use strict';

/**
 * Asked for something "gluten free", "without nuts" or "vegan": only things whose own words say so (storefrontItems.matchItems). The database matches
 * the words apart and drops a "not", so "This loaf is not gluten free" would be the first answer.
 *
 * It only ever leaves out, and in doubt it does. It never makes a dish safe: what is left is what the shop says (textFor goes with it).
 */

const FOODS = 'gluten|wheat|dairy|lactose|milk|egg|tree nut|peanut|nut|soy|sesame|shellfish|fish|sugar|alcohol|caffeine|meat|pork';
const DIET = /\b(vegan|vegetarian|halal|kosher)\b/gi;
const WITHOUT = new RegExp(`\\b(${FOODS})s?[- ]?free\\b|\\bfree (?:of|from) (${FOODS})s?\\b|\\b(?:without|no) (?:any )?(${FOODS})s?\\b(?![- ]?free)`, 'gi');

/** What the words ask a thing to be or to be without: [{ food } or { diet }]. */
function askedOf(words) {
  const text = String(words || '');
  return [...[...text.matchAll(WITHOUT)].map((found) => ({ food: (found[1] || found[2] || found[3]).toLowerCase() })),
    ...[...text.matchAll(DIET)].map((found) => ({ diet: found[1].toLowerCase() }))];
}

/** To be shown with such a thing: "The shop says gluten free. Ask them to be sure." Null when nothing of the kind was asked. */
function textFor(words) {
  const said = [...new Set(askedOf(words).map((one) => one.diet || `${one.food} free`))];
  return said.length ? `The shop says ${said.join(' and ')}. Ask them to be sure.` : null;
}

const DENIED = /\b(?:not|never|cannot|unable)\b|n[’']t\b|\b(?:no|non)[- ]$/i;
const DENIED_AFTER = /^\s*[:–-]?\s*(?:no|not|n\/a|unavailable)\b/i;

/** Whether one sentence says it, and doesn't take it back. */
function sentenceSays(sentence, { food, diet }) {
  // "Tree nut free" is not free of every nut.
  const name = food === 'nut' ? '(?<!tree )nuts?' : `${food}s?`;
  const says = diet ? new RegExp(`\\b${diet}\\b`, 'gi')
    : new RegExp(`\\b${name}[- ]?free\\b|\\bfree (?:of|from) ${name}\\b|\\b(?:without|no|zero) (?:any |added )?${name}\\b(?![- ]?free)|(?:\\bnot|n[’']t) contain (?:any )?${name}\\b(?![- ]?free)`, 'gi');
  return [...sentence.matchAll(says)].some((found) => !DENIED.test(sentence.slice(0, found.index)) && !DENIED_AFTER.test(sentence.slice(found.index + found[0].length)));
}

/** Whether a thing's own words (its name, what it says of itself, its tags) say all of what was asked. */
function saysSo(item, asked) {
  const sentences = [item.name, item.description, ...(item.tags || [])].flatMap((text) => String(text || '').replace(/_/g, ' ').split(/[.!?;\n]+|\bbut\b/i));
  return asked.every((one) => sentences.some((sentence) => sentenceSays(sentence, one))
    && !(one.food && sentences.some((sentence) => new RegExp(`(?<!not |n[’']t )\\bcontain(?:s|ing)?\\b(?! no\\b).{0,40}\\b${one.food}s?\\b(?![- ]?free)`, 'i').test(sentence))));
}

module.exports = { askedOf, textFor, saysSo };
