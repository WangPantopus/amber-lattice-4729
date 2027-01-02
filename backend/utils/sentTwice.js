// The same request, sent again within moments: a phone or a browser sends one again when the connection drops after it went
// out, and a button can be pressed twice. A route that is given no key of its own makes its row's id from who asks and what
// they send, so the primary key admits one, also when both arrive at once.

const { createHash } = require('node:crypto');

// Counted from the first row's own time. A request goes out again at once, or when the person presses again after the 20 to 30
// seconds an app waits for an answer; a minute covers both. The same words after that are meant, and make a new row.
const AGAIN_MS = 60 * 1000;
const AT_ONCE = 20;

/** One uuid for these words, always the same. */
function idFrom(...parts) {
  const h = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Adds a row once. The first row for these words has the id 0, the next one meant as new the id 1, and so on, so two requests
 * that arrive together want the same id. `add(id)` inserts it under that id and `read(ids)` reads the rows with these ids, both as
 * the route answers them with `id` and `created_at`; `same(row)` says whether a row still stands for this request. Answers what
 * `add` does, with `repeated` for a row that was there.
 */
async function addOnce(parts, { add, read, same = () => true }) {
  const again = (row) => row && Date.now() - Date.parse(row.created_at) < AGAIN_MS && same(row);
  for (let from = 0; ; from += AT_ONCE) {
    const ids = Array.from({ length: AT_ONCE }, (_, n) => idFrom(...parts, from + n));
    const { data: rows, error } = await read(ids);
    if (error) return { data: null, error };
    const found = (id) => (rows || []).find((row) => row.id === id);
    const first = ids.map(found).find(again);
    if (first) return { data: first, error: null, repeated: true };
    for (const id of ids.slice(ids.findLastIndex(found) + 1)) {
      const added = await add(id);
      if (!added.error) return added;
      // The other one of two that arrived together is there now.
      const there = (await read([id])).data?.[0];
      if (again(there)) return { data: there, error: null, repeated: true };
      if (!there) return added;
    }
  }
}

module.exports = { idFrom, addOnce };
