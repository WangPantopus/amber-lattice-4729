// The same request, sent again within moments: a phone or a browser sends one again when the connection drops after it went
// out, and a button can be pressed twice. A route that is given no key of its own makes its row's id from who asks and what
// they send, so the primary key admits one, also when both arrive at once. After a minute or two the same words make a new row.

const { createHash } = require('node:crypto');

const WINDOW_MS = 60 * 1000;
const TAKEN = '23505';

/** One uuid for these words, always the same. */
function idFrom(...parts) {
  const h = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Adds a row once. `add(id)` inserts it under that id (none: the database's own), `read(id)` reads it as `add` answers it, and
 * `same(row)` says whether it still stands for this request. Answers what `add` does, with `repeated` for a row that was there.
 */
async function addOnce(parts, { add, read, same = () => true }) {
  const now = Math.floor(Date.now() / WINDOW_MS);
  // The first can have come just before the minute turned.
  const [id, before] = [now, now - 1].map((window) => idFrom(window, ...parts));
  const earlier = await read(before);
  if (earlier.data && same(earlier.data)) return { ...earlier, repeated: true };
  const added = await add(id);
  if (added.error?.code !== TAKEN) return added;
  const first = await read(id);
  return first.data && same(first.data) ? { ...first, repeated: true } : add();
}

module.exports = { idFrom, addOnce };
