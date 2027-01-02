/**
 * One press that arrives twice. Android's network library sends a request again by itself when the answer was lost, and
 * installed apps send no `client_request_id` with many of them, so the server sees two separate requests a moment apart.
 *
 * Put `samePress` after sign-in on a route where that would write twice, or would answer the second with an error. The
 * same person sending exactly the same content to the same address is then given the first one's answer: while the first
 * is still at work (the second waits for it), and for 3 seconds after it succeeded. Nobody signed in: the network
 * address counts instead of the person, and the content, which names their email, counts as always.
 *
 * - A request with a `client_request_id` passes: its key decides, as before.
 * - So does anything but JSON (or no content at all): the files of an upload aren't compared, so two are never taken for one.
 * - Only a success is kept, with its own status (200, 201). After a refusal or a fault the second runs by itself.
 * - The answer is kept when the first caller is gone: a lost connection is the usual reason for the second request.
 * - Other content from the same person to the same address ends the memory of what came before: changed to A, to B and
 *   back to A, the third is carried out. Taking a thing back has an address of its own: put `forgetPresses` after
 *   `samePress` on the route that makes it and on the one that takes it back, so that each ends the other's memory and
 *   made, taken back, made and taken back again is carried out four times. Both hold for a first that is still at work
 *   too. The cost: when the same person does something else there meanwhile, a repeat of that first is carried out by
 *   itself, as it was before this file.
 * - Where a repeat is answered rightly once the first is done, `sameMoment` is enough: it waits and keeps nothing.
 *   `answerOnce` does the same from inside a route, where only some of its answers may be kept.
 * - Never on something a person may mean twice (a chat message, a counter).
 * - It is not what protects money. That stays with the database and with Stripe's keys.
 *
 * It lives in this process's memory: right for one API container, as we run now (scripts/deploy/backend.sh). It doesn't
 * see a request that lands on the other container during a release, or comes after a restart. With two API containers it
 * would need a store that both share.
 */
const crypto = require('crypto');
const { clientIpKey } = require('../utils/clientIpKey');

const KEPT_MS = 3000; // after the answer is ready
const WAIT_MS = 10 * 1000; // how long a second request waits for the first
const FORGET_MS = 60 * 1000; // a first request that never answers
const MAX_ENTRIES = 1000;
const MAX_ANSWER = 32 * 1024; // characters

const presses = new Map();

const whoOf = (req) => (req.user?.id ? `user:${req.user.id}` : `guest:${clientIpKey(req)}`);
const hash = (parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');

const forgetIn = (key, entry, ms) => {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => { if (presses.get(key) === entry) presses.delete(key); }, ms);
  entry.timer.unref();
};

/**
 * Forgotten, answered or still at work: the next press of the same thing runs by itself. One at work goes on and answers
 * those who wait for it already; its answer isn't kept.
 */
function forget(which) {
  for (const [key, entry] of presses) {
    if (!which(entry)) continue;
    entry.overtaken = true;
    clearTimeout(entry.timer);
    presses.delete(key);
  }
}

/** For a route that makes something and the one that takes it back: none of this person's earlier presses is answered from memory any more. */
function forgetPresses(req, res, next) {
  const who = whoOf(req);
  forget((entry) => entry.who === who && entry !== res.locals.press);
  return next();
}

/** The same for somebody who takes it back without being signed in there: from the link in their email. */
const forgetPressesOf = (userId) => forget((entry) => entry.who === `user:${userId}`);

function waitFor(entry) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), WAIT_MS);
    entry.answer.then((answer) => { clearTimeout(timer); resolve(answer); });
  });
}

async function samePress(req, res, next) {
  const who = whoOf(req);
  const place = [who, req.scheduling?.ownerId || req.businessUserId || null, req.method, req.originalUrl];
  const spot = hash(place);
  const key = hash([...place, req.body ?? null]);
  const first = presses.get(key);
  if (!first) forget((entry) => entry.spot === spot);
  const hasContent = Number(req.get('content-length')) > 0 || req.get('transfer-encoding') !== undefined;
  if (req.body?.client_request_id || (hasContent && !req.is('json'))) return next();
  if (first) {
    const answer = await waitFor(first);
    if (answer) return res.status(answer.status).type('json').send(answer.text);
    return next();
  }
  if (presses.size >= MAX_ENTRIES) return next();

  const entry = { who, spot };
  res.locals.press = entry;
  entry.answer = new Promise((resolve) => { entry.settle = resolve; });
  presses.set(key, entry);
  forgetIn(key, entry, FORGET_MS);
  let settled = false;
  const settle = (answer) => {
    if (settled) return;
    settled = true;
    entry.settle(answer);
    if (answer && !entry.overtaken) forgetIn(key, entry, KEPT_MS);
    else if (presses.get(key) === entry) { clearTimeout(entry.timer); presses.delete(key); }
  };
  // Every answer of these routes goes through res.json, also when nobody is left to read it ('finish' never comes then).
  const json = res.json.bind(res);
  res.json = (body) => {
    const text = res.statusCode >= 200 && res.statusCode < 300 ? JSON.stringify(body) : null;
    settle(text && text.length <= MAX_ANSWER ? { status: res.statusCode, text } : null);
    return json(body);
  };
  res.once('finish', () => settle(null)); // answered some other way: nothing to give
  return next();
}

/** Inside a route, before it answers: who waits for this answer gets it, and it isn't kept for anybody after that. */
function answerOnce(res) {
  if (res.locals.press) res.locals.press.overtaken = true;
}
const notAfterwards = (req, res, next) => { answerOnce(res); return next(); };
// For a route that answers a repeat rightly by itself once the first is done, and goes wrong only at the same moment.
const sameMoment = [samePress, notAfterwards];

module.exports = { samePress, sameMoment, answerOnce, forgetPresses, forgetPressesOf };
