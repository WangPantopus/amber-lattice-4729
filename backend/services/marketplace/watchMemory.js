'use strict';

/**
 * Which items a shop watch knows already: what could be had when it began, and what it told of since. Anything else that can
 * be had is news, however old it is: a draft put up long ago and published today, or a thing that is back in stock.
 *
 * It is kept in the watch's own `filters`, which are part of an index (saved_search_same_once_idx) whose rows hold about
 * 2,700 bytes. So first a list of short marks (`filters.seen`), and past 200 of them a sieve of a fixed size
 * (`filters.sieve`, a Bloom filter). A known item is always known. One that is news may pass for known: about 1 in 100 once a
 * watch knows 1,000 items, and far fewer before.
 */

const crypto = require('crypto');

const MARK = 6;
const MOST_MARKS = 200;
const SIEVE_BYTES = 1200;
const HASHES = 7;

const markOf = (id) => crypto.createHash('sha1').update(String(id)).digest('base64url').slice(0, MARK);
const marksOf = (text) => (typeof text === 'string' ? text.match(new RegExp(`.{${MARK}}`, 'g')) || [] : []);

/** The bits of a mark in the sieve. */
function bitsOf(mark) {
  const hash = crypto.createHash('sha256').update(mark).digest();
  return Array.from({ length: HASHES }, (_, i) => hash.readUInt32BE(i * 4) % (SIEVE_BYTES * 8));
}

/** Whether a watch has looked at what was there at all. */
const hasLooked = (filters) => typeof filters?.seen === 'string';

/** @returns {(id: string) => boolean} */
function knownTo(filters) {
  const marks = new Set(marksOf(filters?.seen));
  const sieve = filters?.sieve ? Buffer.from(filters.sieve, 'base64url') : null;
  return (id) => {
    const mark = markOf(id);
    // eslint-disable-next-line no-bitwise
    return marks.has(mark) || Boolean(sieve && bitsOf(mark).every((bit) => sieve[bit >> 3] & (1 << (bit & 7))));
  };
}

/** What `filters` say once these marks are known too: { seen, sieve? }. */
function remembering(filters, more) {
  const marks = [...new Set([...marksOf(filters?.seen), ...more])];
  if (!filters?.sieve && marks.length <= MOST_MARKS) return { seen: marks.join('') };
  const sieve = filters?.sieve ? Buffer.from(filters.sieve, 'base64url') : Buffer.alloc(SIEVE_BYTES);
  // eslint-disable-next-line no-bitwise
  for (const mark of marks) for (const bit of bitsOf(mark)) sieve[bit >> 3] |= 1 << (bit & 7);
  return { seen: '', sieve: sieve.toString('base64url') };
}

module.exports = { markOf, marksOf, hasLooked, knownTo, remembering };
