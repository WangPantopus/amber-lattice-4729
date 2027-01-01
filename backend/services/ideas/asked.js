'use strict';

/**
 * What somebody asked to order, against the names of the shops around and the choices of a thing (docs/product/autopilot-v2/14-ordering-contract.md,
 * section 4.3): "raspberry jam 32 oz at Cedar Farm" is the jam, in that size, at that shop. It reads words and nothing else.
 */

const { thingIn } = require('../storefrontItems');

const PLACE_WORDS = new Set(['at', 'from']);
// Said around a shop's name; alone they ask for nothing: "something from Cedar Farm".
const EMPTY_WORDS = new Set(['at', 'from', 'the', 'a', 'an', 'in', 'some', 'any', 'something', 'anything', 'there']);
const SMALL_WORDS = new Set(['a', 'an', 'the', 'of', 'with', 'and', 'or', 'in', 'some', 'any', 'size', 'please']);
const SAME = new Map([['ounce', 'oz'], ['ounces', 'oz'], ['pound', 'lb'], ['pounds', 'lb'], ['lbs', 'lb'], ['lg', 'large'], ['med', 'medium'], ['sm', 'small'],
  ['l', 'large'], ['m', 'medium'], ['s', 'small']]);

const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase();
/** One word without its marks: "Farm's," is "farms". */
const keyOf = (word) => plain(word).replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
/** The words and numbers of a text, a number apart from its unit: "32oz jam" is 32, oz, jam. "M" is medium, "extra large" is XL. */
const wordsOf = (text) => (plain(text).replace(/\b(?:extra|x)[ -](large|small)\b/g, (_, size) => (size === 'large' ? 'xl' : 'xs')).match(/\d+(?:\.\d+)?|[a-z]+/g) || []).map((word) => SAME.get(word) || word).filter((word) => !SMALL_WORDS.has(word));
/** The words of the thing asked for, without a price limit or a time. */
const askedWords = (said) => wordsOf(thingIn(said));

const beginning = (word) => (word.length > 4 ? word.slice(0, -2) : word.length > 3 ? word.replace(/s$/, '') : word);
/** Whether a shop's word is the one that was said. "Jams" finds "jam"; a number only itself. */
const sameWord = (word, said) => (/^\d/.test(said) || word.length < 3 ? word === said : word.startsWith(beginning(said)));

/** Whether everything that was said is somewhere in what the shop says of a thing. */
function mentionsAll(texts, said) {
  const words = wordsOf(texts.join(' '));
  const asked = askedWords(said);
  return asked.length > 0 && asked.every((one) => words.some((word) => sameWord(word, one)));
}

/** The choices that were said, one for each group at most: group id → option. What the thing is called itself chooses nothing. */
function choicesSaid(item, said) {
  const asked = askedWords(said);
  const named = wordsOf(item.name);
  const chosen = new Map();
  for (const group of Array.isArray(item.modifiers) ? item.modifiers : []) {
    const fits = (group.options || []).map((option) => ({ option, words: wordsOf(option.name) }))
      .filter(({ words }) => words.length && words.every((word) => asked.some((one) => sameWord(word, one))) && !words.every((word) => named.includes(word)))
      .sort((a, b) => b.words.length - a.words.length);
    // "Small or large" chooses neither.
    if (fits.length && fits[0].words.length !== fits[1]?.words.length) chosen.set(group.id, fits[0].option);
  }
  return chosen;
}

/**
 * The shops whose name was said, or null: { shops, rest, sure }. `rest`: what was said without it, null when that asks for nothing.
 * `sure`: it can only be the shop ("at Cedar Farm", or the whole name); else it may be part of what a thing is called.
 */
function shopNamed(shops, said) {
  const raw = String(said || '').split(/\s+/).filter((word) => keyOf(word));
  const keys = raw.map(keyOf);
  let best = null;
  for (const shop of shops) {
    const all = String(shop.name || '').split(/\s+/).map(keyOf).filter(Boolean);
    const name = all.length > 1 && all[0] === 'the' ? all.slice(1) : all;
    for (let from = 0; from < keys.length; from += 1) {
      let count = 0;
      while (count < name.length && from + count < keys.length && [name[count], `${name[count]}s`].includes(keys[from + count])) count += 1;
      if (count) {
        const before = keys[from - 1] === 'the' ? from - 2 : from - 1;
        const after = PLACE_WORDS.has(keys[before]);
        const whole = count === name.length;
        const sure = (after && (count > 1 || whole || name[0].length > 3)) || (whole && count > 1);
        if (sure || count > 1 || whole) {
          const better = !best || Number(sure) - Number(best.sure) || count - best.count;
          if (better === true || better > 0) best = { shops: [shop], sure, count, first: after ? before : from, end: from + count };
          else if (better === 0 && !best.shops.includes(shop)) best.shops.push(shop);
        }
      }
    }
  }
  if (!best) return null;
  const left = raw.filter((_, i) => i < best.first || i >= best.end);
  return { shops: best.shops, sure: best.sure, rest: left.some((word) => !EMPTY_WORDS.has(keyOf(word))) ? left.join(' ') : null };
}

module.exports = { askedWords, mentionsAll, choicesSaid, shopNamed };
