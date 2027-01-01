'use strict';

/**
 * For one request whose many parts read the database at the same moment (Today's "Needs you", services/ai/needsYouToday.js).
 * Inside `together`, parts that ask the same question while its read is under way share that read, and no more than AT_ONCE
 * calls of the request are on their way; the others wait their turn. config/supabaseClient.js sends every call through here;
 * outside `together` nothing changes.
 *
 * Nothing is kept: once a read has answered, whoever asks again reads anew, so a second look later in the request (has this
 * changed, may they still see it) is a real one. A read never shares one that started before a write of the same request
 * ended. One that fails fails for each part that shares it, and each part gets the answer as text of its own to parse.
 */

const { AsyncLocalStorage } = require('node:async_hooks');

const AT_ONCE = 24;
const requests = new AsyncLocalStorage();

/** Runs `work` (a function) as one such request and returns what it returns. */
const together = (work) => requests.run({ began: Date.now(), underWay: new Map(), writes: 0, active: 0, waiting: [] }, work);

// "Now", as each part writes it into its own question: a time between the request's start and this moment.
const TIME = /\d{4}-\d\d-\d\dT\d\d(?:%3A|:)\d\d(?:%3A|:)\d\d\.\d{3}Z/gi;
const isNow = (text, request) => { const at = Date.parse(decodeURIComponent(text)); return at >= request.began && at <= Date.now(); };

/** What makes two reads the same question: the address with every header, which name the reader and the form of the answer. */
const questionOf = (url, init, request) => JSON.stringify([init.method || 'GET', url.replace(TIME, (text) => (isNow(text, request) ? 'now' : text)),
  [...new Headers(init.headers).entries()], request.writes]);

/** One call when it is its turn. */
async function inTurn(request, send) {
  if (request.active >= AT_ONCE) await new Promise((go) => { request.waiting.push(go); });
  else request.active += 1;
  try {
    return await send();
  } finally {
    // The place goes to the next in line, or is free again.
    const next = request.waiting.shift();
    if (next) next(); else request.active -= 1;
  }
}

/** The database client's way of sending a call, `send(input, init)`, with the above for requests that run `together`. */
const through = (send) => async (input, init = {}) => {
  const request = requests.getStore();
  if (!request) return send(input, init);
  const method = String(init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    try { return await inTurn(request, () => send(input, init)); } finally { request.writes += 1; }
  }
  // One that its caller may call off, or that comes ready made, is nobody else's.
  if (init.signal || input instanceof Request) return inTurn(request, () => send(input, init));
  const question = questionOf(String(input), init, request);
  let read = request.underWay.get(question);
  if (!read) {
    read = inTurn(request, async () => {
      const response = await send(input, init);
      return { text: await response.text(), status: response.status, statusText: response.statusText, headers: [...response.headers] };
    }).finally(() => request.underWay.delete(question));
    request.underWay.set(question, read);
  }
  const { text, ...answer } = await read;
  return new Response(text || null, answer);
};

module.exports = { together, through, AT_ONCE };
