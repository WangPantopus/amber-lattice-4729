'use strict';

/**
 * Which destinations typed words ask for (destinations.js). Plain rules and no AI: every word of a phrase must be typed,
 * in any order, by its stem ("receipts" finds receipt) or a slip away from it ("reciept"), and what is still being typed
 * counts as the start of a word. Pure: no database, so a search that asks for none ("pizza") costs nothing.
 */

const { plain } = require('../../utils/typedWords');

const MAX_TYPED = 80;
const MIN_START = 3;
// Said around what is asked for, never what is asked for.
const SMALL = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'my', 'of', 'on', 'or', 'the', 'to', 'with', 'is', 'are', 'was', 'be', 'am',
  'do', 'does', 'did', 'how', 'what', 'whats', 'when', 'whens', 'where', 'wheres', 'who', 'which', 'why', 'can', 'could', 'should', 'will', 'would', 'i', 'im', 'id',
  'me', 'we', 'us', 'our', 'your', 'you', 'it', 'its', 'this', 'that', 'there', 'here', 'want', 'wanna', 'need', 'like', 'please', 'show', 'see', 'view',
  'look', 'open', 'go', 'find', 'get', 'take', 'near', 'nearby', 'next', 'time', 'come', 'now', 'today', 'tonight', 'tomorrow', 'week', 'weekend', 'some', 'someone', 'somebody', 'something', 'pantopus', 'app', 'up', 'have', 'has', 'let']);

/** A word without its plural: enough for these phrases, and never a guess at a different word. */
function stem(word) {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ch|sh|x|ss)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

const split = (text) => plain(text).replace(/'/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The telling words, in order. All of them when only small ones were typed ("what to do"). */
function telling(words) {
  const kept = words.filter((word) => !SMALL.has(word));
  return kept.length ? kept : words;
}

// One letter from a word of ours, and words of their own.
const NO_SLIP = new Set(['massage', 'massages']);

/** One letter wrong, missing, extra or swapped with the next. Long words that begin alike only: "plant" is no "plan". */
function slip(typed, word) {
  if (NO_SLIP.has(typed) || Math.min(typed.length, word.length) < 6 || Math.abs(typed.length - word.length) > 1 || typed[0] !== word[0]) return false;
  let at = 0;
  while (at < typed.length && typed[at] === word[at]) at += 1;
  const [a, b] = [typed.slice(at), word.slice(at)];
  return a.slice(1) === b.slice(1) || a.slice(1) === b || a === b.slice(1) || (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2));
}

function readPhrase(said) {
  if (said.startsWith('=')) return { whole: split(said).join(' ') };
  const open = said.endsWith('~');
  const words = telling(split(said));
  return { open, words: words.map((word) => ({ word, stem: stem(word) })) };
}

/** What was typed: its telling words, and whether the last one may still be going on. */
function readTyped(text) {
  const raw = String(text == null ? '' : text).slice(0, MAX_TYPED);
  const words = telling(split(raw));
  return { words: words.map((word) => ({ word, stem: stem(word) })), typing: /[\p{L}\p{N}]$/u.test(raw), whole: split(raw).join(' ') };
}

const EXACT = 3;
const SLIP = 2;
const START = 1;
function hit(typed, said, mayGoOn) {
  if (typed.stem === said.stem) return EXACT;
  if (slip(typed.word, said.word) || slip(typed.stem, said.stem)) return SLIP;
  return mayGoOn && said.word.startsWith(typed.word) ? START : 0;
}

/**
 * How well a phrase answers what was typed; 0 when it doesn't. Whole phrases first, longer ones above shorter ones, then
 * phrases still being typed ("send mo" is on its way to "send money").
 */
function scorePhrase(phrase, typed, own) {
  if (phrase.whole) return phrase.whole === typed.whole ? NAMED : 0;
  const free = typed.words.map((_, index) => index);
  const last = typed.words.length - 1;
  // Alone it takes a few letters to tell a word; after another ("send m") one is enough.
  const goesOn = typed.typing && (last > 0 || typed.words[last].word.length >= MIN_START);
  let met = 0;
  let quality = 0;
  let begun = false;
  phrase.words.forEach((said, place) => {
    let best = 0;
    let bestAt = -1;
    free.forEach((index) => {
      // One letter goes on with a phrase, it doesn't begin one: "plan b" is on its way to no bookmark.
      const mayGoOn = goesOn && index === last && (place > 0 || typed.words[index].word.length >= MIN_START);
      const found = hit(typed.words[index], said, mayGoOn);
      if (found > best) { best = found; bestAt = index; }
    });
    if (!best) return;
    free.splice(free.indexOf(bestAt), 1);
    met += 1;
    quality += best;
    if (best === START) begun = true;
  });
  if (!met) return 0;
  // Words of the row's other phrases say the same thing again ("scan a qr code"); any other word asks for something else.
  const over = free.filter((index) => !own.has(typed.words[index].stem)).length;
  const again = free.length - over;
  const worst = phrase.words.length * EXACT - quality;
  if (met === phrase.words.length) {
    if (over > (phrase.open ? 3 : 0)) return 0;
    return 100 + 10 * met - 4 * worst - 6 * over - 3 * again - (begun ? 12 : 0) - (phrase.open && !over ? 1 : 0);
  }
  // Not all of it yet: two words of it at least, from its own first one, and nothing else typed. One word says too little:
  // "coffee" looks for coffee, not for a coffee walk.
  if (free.length || last < 1 || !typed.typing || !hit(typed.words[0], phrase.words[0], false)) return 0;
  return 40 + 10 * met - 4 * (met * EXACT - quality);
}

// How far below the best answer another may stand, and what a phrase typed whole scores at least. Beside one of those,
// phrases that are only begun ("pay" is the start of "payments") aren't meant.
const WITHIN = 30;
const WHOLE = 97;
// A name typed just as the apps write it ("=my posts"): over anything its words may also mean.
const NAMED = 150;

/** @returns {(text: string) => { row: object, score: number }[]} the rows these words ask for, best first. */
function matcher(rows) {
  const read = rows.map((row) => {
    const phrases = row.say.map(readPhrase);
    return { row, phrases, own: new Set(phrases.flatMap(({ words = [] }) => words.map((said) => said.stem))) };
  });
  return (text) => {
    const typed = readTyped(text);
    if (!typed.words.length || typed.words.reduce((sum, { word }) => sum + word.length, 0) < 2) return [];
    const found = read
      .map(({ row, phrases, own }, order) => ({ row, order, score: Math.max(...phrases.map((phrase) => scorePhrase(phrase, typed, own))) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || a.order - b.order);
    const least = found.length ? Math.max(Math.min(found[0].score, WHOLE + WITHIN) - WITHIN, found[0].score >= WHOLE ? WHOLE : 0) : 0;
    return found.filter(({ score }) => score >= least).map(({ row, score }) => ({ row, score }));
  };
}

module.exports = { matcher };
