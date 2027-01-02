'use strict';

/**
 * Google and Outlook behind one interface (docs/product/crew-day/README.md, D30). For ./calendars.js alone.
 *
 *  - Asked for is only from when to when somebody is busy. Google is asked by its question for busy times, whose answer has nothing else. Outlook has no such question for one's own
 *    calendar, so its list is asked for four fields alone, and nothing but the times leaves this file. Nothing is ever written into a calendar.
 *  - No account and no key exists yet, so it speaks to a stand-in alone: CREW_DAY_CALENDAR_STAND_IN, an address on this very machine. Without one neither is open. The real addresses,
 *    keys and the consent page are the founder's step, and come here then.
 *  - Whatever isn't a whole, understood answer is a failure. Then the caller keeps what it knew.
 */

const { DateTime } = require('luxon');

const WAIT_MS = 8000;
const MOST_PAGES = 40;

/** `kind`: "refused" when the person has to allow it again, "failed" for anything that may pass. Never a word of what the other side said. */
class CalendarError extends Error {
  constructor(kind, message) { super(message); this.name = 'CalendarError'; this.kind = kind; }
}
const failed = (message) => new CalendarError('failed', message);

/** Where the stand-in is, or null. Never another machine. */
function standIn() {
  const text = String(process.env.CREW_DAY_CALENDAR_STAND_IN || '').trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? url.origin : null;
  } catch { return null; }
}

async function ask(url, { token = null, form = null, json = null, headers = {} } = {}) {
  let response;
  try {
    response = await fetch(url, { method: form || json ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(WAIT_MS),
      headers: { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(form ? { body: new URLSearchParams(form) } : json ? { body: JSON.stringify(json) } : {}) });
  } catch { throw failed('no answer'); }
  const body = await response.json().catch(() => null);
  if (response.ok && body && typeof body === 'object') return body;
  // A key that ended, or a grant that was taken back. Anything else may pass.
  if (response.status === 401 || (response.status === 400 && body?.error === 'invalid_grant')) throw new CalendarError('refused', 'not allowed any more');
  throw failed(`answered ${response.status}`);
}

/** [from, to] as UTC texts, or a failure: a time that can't be read is no free time. */
function span(from, to) {
  if (!from?.isValid || !to?.isValid || to < from) throw failed('a time that is none');
  return [from.toUTC().toISO(), to.toUTC().toISO()];
}

const PROVIDERS = {
  google: {
    label: 'Google',
    paths: { authorize: '/google/o/oauth2/v2/auth', token: '/google/token', revoke: '/google/revoke' },
    scope: 'https://www.googleapis.com/auth/calendar.freebusy',
    extra: { access_type: 'offline', prompt: 'consent' },
    async busy(base, token, { from, to }) {
      const body = await ask(`${base}/google/calendar/v3/freeBusy`, { token, json: { timeMin: from, timeMax: to, items: [{ id: 'primary' }] } });
      const mine = body.calendars?.primary;
      if (!mine || mine.errors?.length || !Array.isArray(mine.busy)) throw failed('no busy times in it');
      return mine.busy.map((one) => span(DateTime.fromISO(String(one.start)), DateTime.fromISO(String(one.end))));
    },
  },
  outlook: {
    label: 'Outlook',
    paths: { authorize: '/outlook/common/oauth2/v2.0/authorize', token: '/outlook/common/oauth2/v2.0/token', revoke: null },
    scope: 'offline_access https://graph.microsoft.com/Calendars.ReadBasic',
    extra: { prompt: 'select_account' },
    async busy(base, token, { from, to, zone }) {
      const out = [];
      let url = `${base}/outlook/v1.0/me/calendarView?${new URLSearchParams({ startDateTime: from, endDateTime: to, $select: 'start,end,showAs,isAllDay,isCancelled', $top: '200' })}`;
      for (let page = 0; url; page += 1) {
        if (page === MOST_PAGES) throw failed('too long a list');
        const body = await ask(url, { token, headers: { prefer: 'outlook.timezone="UTC"' } }); // eslint-disable-line no-await-in-loop -- one page after the other
        if (!Array.isArray(body.value)) throw failed('no list in it');
        for (const one of body.value) {
          if (one.isCancelled === true || ['free', 'workingElsewhere'].includes(one.showAs)) continue; // eslint-disable-line no-continue
          // A whole day has no clock of its own: it is that day where the crew is.
          const at = (when) => DateTime.fromISO(String(when?.dateTime).slice(0, one.isAllDay ? 10 : undefined), { zone: one.isAllDay ? zone : 'utc' });
          out.push(span(at(one.start), at(one.end)));
        }
        const next = body['@odata.nextLink'];
        // The next page is on the same machine, or the key goes nowhere.
        if (next && !String(next).startsWith(`${base}/outlook/`)) throw failed('a next page elsewhere');
        url = next || null;
      }
      return out;
    },
  },
};
const KEYS = Object.keys(PROVIDERS);

const open = (key) => Boolean(standIn() && Object.hasOwn(PROVIDERS, key));
/** That it is the stand-in that answers, and no real calendar: [text] or nothing. */
const onlyForTests = () => (standIn() ? ['Only the stand-in for tests is connected, no real calendar.'] : []);
function of(key) {
  const base = standIn();
  if (!base || !Object.hasOwn(PROVIDERS, key)) throw failed('not open');
  return { base, its: PROVIDERS[key] };
}
const client = { client_id: 'stand-in', client_secret: 'stand-in' };
function keysFrom(body, before = null) {
  if (typeof body.access_token !== 'string' || !body.access_token) throw failed('no key in it');
  const seconds = Number(body.expires_in);
  // Outlook gives a new second key each time, Google none after the first.
  return { access: body.access_token, refresh: typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : before, expiresAt: new Date(Date.now() + (Number.isFinite(seconds) ? seconds : 0) * 1000).toISOString() };
}

/** Where the person allows it. `challenge`: of the secret that only this server can show later (PKCE). */
function authorizeUrl(key, { state, challenge, redirectUri }) {
  const { base, its } = of(key);
  return `${base}${its.paths.authorize}?${new URLSearchParams({ client_id: client.client_id, response_type: 'code', redirect_uri: redirectUri, scope: its.scope, state, code_challenge: challenge, code_challenge_method: 'S256', ...its.extra })}`;
}
/** { access, refresh, expiresAt } for the code they came back with. */
async function exchange(key, { code, verifier, redirectUri }) {
  const { base, its } = of(key);
  const keys = keysFrom(await ask(`${base}${its.paths.token}`, { form: { ...client, grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri } }));
  if (!keys.refresh) throw failed('no lasting key');
  return keys;
}
async function refresh(key, refreshToken) {
  const { base, its } = of(key);
  return keysFrom(await ask(`${base}${its.paths.token}`, { form: { ...client, grant_type: 'refresh_token', refresh_token: refreshToken } }), refreshToken);
}
/** [[from, to], …] in UTC. `zone`: where a whole day is. */
async function busy(key, accessToken, range) {
  const { base, its } = of(key);
  return its.busy(base, accessToken, range);
}
/** Gives the grant back where the other side has a way to. */
async function revoke(key, refreshToken) {
  const { base, its } = of(key);
  if (its.paths.revoke) await ask(`${base}${its.paths.revoke}`, { form: { token: refreshToken } });
}

module.exports = { KEYS, CalendarError, open, onlyForTests, label: (key) => PROVIDERS[key]?.label || key, authorizeUrl, exchange, refresh, busy, revoke };
