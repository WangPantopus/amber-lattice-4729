'use strict';

/**
 * What somebody typed, looked for in our own tables: tasks, mail, the vault, listings. Every word must be found, in any
 * order, in any of the fields, as part of a word ("librar" finds Library) or by its stem ("mowing" finds mow, "joes"
 * finds Joe's). People are found by services/personSearch.js and businesses by businessMap/searchWords.js.
 */

const { ilikeContains, quoteFilterValue } = require('./escapeIlike');

const MAX_WORDS = 6;
// Left out beside other words: "the garage" is any garage.
const FILLER = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'my', 'of', 'on', 'or', 'the', 'to', 'with']);

/** Lower case, without accents, and with one kind of apostrophe (iPhones type ’). For comparing two texts here. */
function plain(text) {
  return String(text == null ? '' : text).normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[‘’ʼ`´]/g, "'");
}

/** The words to look for: letters and digits, with $ . @ ' & - kept inside them ("$84.00", "a@b"). */
function typedWords(text) {
  const words = [...new Set(String(text == null ? '' : text).normalize('NFKC').toLowerCase().replace(/[‘’ʼ`´]/g, "'").split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{M}\p{N}$.@'&-]/gu, '').replace(/^[.'&-]+|[.'&-]+$/g, ''))
    .filter(Boolean))];
  const telling = words.filter((word) => !FILLER.has(word));
  return (telling.length ? telling : words).slice(0, MAX_WORDS);
}

/**
 * `query` with only the rows that hold every one of `words` in one of `fields` (text columns, or `json->>key`). With
 * `joined`, the fields are that joined table's (join it with !inner).
 */
function holdingWords(query, words, fields, joined) {
  return words.reduce((asked, word) => asked.or(fields.flatMap((field) => [
    `${field}.ilike.${ilikeContains(word)}`, `${field}.wfts(english).${quoteFilterValue(word)}`]).join(','),
  joined ? { referencedTable: joined } : {}), query);
}

/** Whether one of these texts holds the word, by the same rule: for rows whose shown text differs from the stored one. */
function holdsWord(texts, word) {
  const bare = (text) => plain(text).replace(/'/g, '');
  const sought = bare(word);
  const ending = sought.replace(/(ing|ed|es|s)$/, '');
  const stem = (ending.length >= 3 ? ending : sought).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const begins = new RegExp(`(^|[^\\p{L}\\p{N}])${stem}`, 'u');
  return texts.some((text) => typeof text === 'string' && (bare(text).includes(sought) || begins.test(bare(text))));
}

/** Whether these names (one person's) hold every part typed, in any order: "lee ann" is Ann Lee, "obrien" is O'Brien. */
function namesHold(names, typed) {
  const bare = (text) => plain(text).replace(/'/g, '');
  const said = names.map(bare).join(' ');
  return bare(typed).split(/[\s-]+/).filter(Boolean).every((part) => said.includes(part));
}

module.exports = { plain, typedWords, holdingWords, holdsWord, namesHold };
