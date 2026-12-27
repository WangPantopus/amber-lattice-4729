'use strict';

/**
 * The web's pass for its live connection (founder's decision, 2026-12-24).
 *
 * The phone apps open their live connection straight to this server with their sign-in token. A web page can't: its
 * token is in a cookie the page's scripts never see, and which the browser sends only to the web's own address. So the
 * page asks for a pass there (POST /api/auth/live-pass) and presents it here (socket/chatSocketio.js), where it stands
 * for the token it was made with. A script that got into the page could ask for one too, and send it elsewhere: that is
 * one live connection, until the sign-in behind it ends. So a pass is worth as little as it can be:
 *
 *  - it works once: it is gone as soon as anyone presents it, accepted or not;
 *  - it is gone after 30 seconds;
 *  - it only opens the live connection. It is a random word, not a token: every route refuses it as an invalid sign-in.
 *
 * Passes live in this process's memory only, so "once" needs nothing shared: while two processes run side by side
 * during a release, the one that didn't make a pass doesn't know it and refuses it, and the page asks for a new one.
 * Never put a pass in an address or a log.
 */

const crypto = require('crypto');

const LIFETIME_MS = 30_000;
const passes = new Map(); // pass → { accessToken, expiresAt }

function issue(accessToken) {
  const pass = crypto.randomBytes(32).toString('base64url');
  passes.set(pass, { accessToken, expiresAt: Date.now() + LIFETIME_MS });
  setTimeout(() => passes.delete(pass), LIFETIME_MS).unref();
  return { pass, expires_in: LIFETIME_MS / 1000 };
}

/** The access token this pass stands for, or null. Whatever the answer, the pass is used up. */
function redeem(pass) {
  if (typeof pass !== 'string') return null;
  const held = passes.get(pass);
  passes.delete(pass);
  return held && held.expiresAt > Date.now() ? held.accessToken : null;
}

module.exports = { issue, redeem };
