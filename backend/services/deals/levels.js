'use strict';

/**
 * How much Pantopus does: one list for each role, and exactly one of it chosen (docs/product/deal-agent/17-founder-review.md, 1.3). "Handle everything" is the third
 * level a person sees. What is stored stays as it was: `level` (assist or negotiate) and `auto`, the permission to agree by itself. So `auto` means handle, and
 * `level` beside it says whether it negotiates as well, which it does only with a first offer that the person set themselves.
 */

const HANDLE = 'handle';
const OFF_LINE = 'This isn’t available right now.';

const LINES = {
  helper: {
    assist: ['Find work for me', 'You choose which jobs to apply for.'], negotiate: ['Negotiate for me', 'I find work and negotiate. You confirm.'],
    handle: ['Handle everything', 'I say yes within your rules only when you and the poster each have a verified home and identity. The poster still picks and pays.'],
  },
  poster: {
    assist: ['Assist me', 'I compare bids and draft replies.'], negotiate: ['Negotiate for me', 'I ask and send proposals. You approve the hire.'],
    handle: ['Handle everything', 'I reserve one helper within your rules. You pay to book.'],
  },
  buyer: { assist: ['Find it for me', 'You choose and make every offer.'], negotiate: ['Negotiate for me', 'I find and negotiate. You confirm.'],
    handle: ['Handle everything', 'I reserve one match within your rules and hold your card. You’re charged only when you confirm that you have it.'] },
  seller: {
    assist: ['Assist me', 'I compare offers. You answer them.'], negotiate: ['Negotiate for me', 'I negotiate. You accept.'],
    handle: ['Handle everything', 'I automatically accept one offer within your rules. The buyer still pays.'],
  },
};

/** The one that is chosen, by what is stored. */
const chosenOf = ({ level, auto, handle = false }) => (handle || auto ? HANDLE : level || 'assist');

/**
 * For a schema: `handle` as an app sends it, as it is stored. `first`: the field with this role's first offer. `auto`: the least it may do by itself when the
 * app says nothing, or null where that has to be said. An app of before sends a level and `auto` beside it, which means the same.
 */
const read = (first, auto) => (value) => (value.level === HANDLE ? { ...value, level: value[first] ? 'negotiate' : 'assist', auto: value.auto || auto, handle: true } : value.auto ? { ...value, handle: true } : value);

/**
 * `levels` for a sheet: [{ id, title, line, also, chosen, offered, why }]. `why`: for each one that isn't offered, by its id. `also`: what it does besides, for
 * this person. A gray one says what somebody can do about it (17-founder-review.md, 2.1), so one whose switch is off isn't there at all, unless it is the one
 * that is chosen: then the sheet has to say why it stopped.
 * `blocked`: what somebody lacks for "Handle everything", with the way to it (verified.js); `why` has its sentence, for an app that doesn't know it.
 * `then`: what has to be allowed on a page of its own after this sheet, for a level that isn't given by the sheet alone.
 */
function list(role, terms, { negotiate = null, handle = null, assist = null, also = null, then = null, blocked = null, without = [] } = {}) {
  const chosen = chosenOf(terms);
  const why = { assist, negotiate, handle };
  return Object.entries(LINES[role]).filter(([id]) => !without.includes(id) && (why[id] !== OFF_LINE || id === chosen)).map(([id, [title, line]]) => ({
    id, title, line, also: id === HANDLE && chosen === HANDLE ? also : null, chosen: id === chosen, offered: !why[id], why: why[id] || null, ...(then && id === HANDLE ? { then } : {}), ...(blocked && id === HANDLE ? { blocked } : {}),
  }));
}

module.exports = { HANDLE, OFF_LINE, chosenOf, read, list };
