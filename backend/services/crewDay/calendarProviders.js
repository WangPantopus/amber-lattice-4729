'use strict';

/**
 * Google and Outlook behind one interface (docs/product/crew-day/README.md, D30). For ./calendars.js alone.
 *
 *  - Asked for is only from when to when somebody is busy. Google is asked by its question for busy times, whose answer has nothing else. Outlook has no such question for one's own
 *    calendar, so its list is asked for four fields alone, and nothing but the times leaves this file. Nothing is ever written into a calendar.
 *  - Each is closed until the founder registered Pantopus there (docs/product/crew-day/calendars-setup.md) and set three things: its client id, its secret and the address people come
 *    back to. Without one of them nothing leaves this server.
 *      CREW_DAY_GOOGLE_CLIENT_ID    CREW_DAY_GOOGLE_CLIENT_SECRET
 *      CREW_DAY_OUTLOOK_CLIENT_ID   CREW_DAY_OUTLOOK_CLIENT_SECRET
 *      CREW_DAY_CALENDAR_RETURN     https://…/app/calendars/connected, letter by letter as it is registered
 *  - For tests: CREW_DAY_CALENDAR_STAND_IN, an address on this very machine. While it is set, nobody else is asked, whatever the other settings say. Production takes none.
 *  - Google and Outlook are each asked about the main calendar of the account, and no other.
 *  - Whatever isn't a whole, understood answer is a failure. Then the caller keeps what it knew.
 */

const { DateTime } = require('luxon');

const WAIT_MS = 8000;
const MOST_PAGES = 40;

/**
 * `kind`: "refused" when the person's yes is over. "key" when the calendar doesn't take this key, so that a new one is asked for. "ours" when our own id or secret isn't taken, which is
 * nobody's no. "failed" for anything that may pass. Never a word of what the other side said.
 */
class CalendarError extends Error {
  constructor(kind, message) { super(message); this.name = 'CalendarError'; this.kind = kind; }
}
const failed = (message) => new CalendarError('failed', message);
/** What a place for keys says when a grant is over, and when it doesn't take us. Anything else there may pass. */
const GRANT_OVER = ['invalid_grant', 'interaction_required', 'consent_required'];
const NOT_US = ['invalid_client', 'unauthorized_client'];
/** Production, and not staging, which runs as it does. */
const inProduction = () => process.env.APP_ENV === 'production' || (process.env.NODE_ENV === 'production' && process.env.APP_ENV !== 'staging');
const RETURN_PATH = '/app/calendars/connected';
const setting = (name) => String(process.env[name] || '').trim();

/** Where the stand-in is, or null. Never another machine. */
function standIn() {
  const text = String(process.env.CREW_DAY_CALENDAR_STAND_IN || '').trim();
  if (!text || inProduction()) return null;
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
  if (form && GRANT_OVER.includes(body?.error)) throw new CalendarError('refused', 'not allowed any more');
  if (form && NOT_US.includes(body?.error)) throw new CalendarError('ours', 'our own id or secret isn\'t taken');
  if (!form && response.status === 401) throw new CalendarError('key', 'this key isn\'t taken');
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
    settings: ['CREW_DAY_GOOGLE_CLIENT_ID', 'CREW_DAY_GOOGLE_CLIENT_SECRET'],
    real: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke', api: 'https://www.googleapis.com/calendar/v3' },
    tests: { authorize: '/google/o/oauth2/v2/auth', token: '/google/token', revoke: '/google/revoke', api: '/google/calendar/v3' },
    scope: 'https://www.googleapis.com/auth/calendar.freebusy',
    extra: { access_type: 'offline', prompt: 'consent' },
    async busy(api, token, { from, to }) {
      const body = await ask(`${api}/freeBusy`, { token, json: { timeMin: from, timeMax: to, items: [{ id: 'primary' }] } });
      const mine = body.calendars?.primary;
      if (!mine || mine.errors?.length || !Array.isArray(mine.busy)) throw failed('no busy times in it');
      return mine.busy.map((one) => span(DateTime.fromISO(String(one.start)), DateTime.fromISO(String(one.end))));
    },
  },
  outlook: {
    label: 'Outlook',
    settings: ['CREW_DAY_OUTLOOK_CLIENT_ID', 'CREW_DAY_OUTLOOK_CLIENT_SECRET'],
    // `revoke`: Microsoft has no such call for one app alone. The person takes Pantopus off in their own account.
    real: { authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', revoke: null, api: 'https://graph.microsoft.com/v1.0' },
    tests: { authorize: '/outlook/common/oauth2/v2.0/authorize', token: '/outlook/common/oauth2/v2.0/token', revoke: null, api: '/outlook/v1.0' },
    scope: 'offline_access https://graph.microsoft.com/Calendars.ReadBasic',
    extra: { prompt: 'select_account' },
    async busy(api, token, { from, to, zone }) {
      const out = [];
      let url = `${api}/me/calendarView?${new URLSearchParams({ startDateTime: from, endDateTime: to, $select: 'start,end,showAs,isAllDay,isCancelled', $top: '200' })}`;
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
        if (next && !String(next).startsWith(`${api}/`)) throw failed('a next page elsewhere');
        url = next || null;
      }
      return out;
    },
  },
};
const KEYS = Object.keys(PROVIDERS);

/** The address people come back to, as it is registered, or null where it isn't one that our page answers. */
function returnAddress() {
  try {
    const url = new URL(setting('CREW_DAY_CALENDAR_RETURN'));
    return url.protocol === 'https:' && !url.username && url.href === `${url.origin}${RETURN_PATH}` ? url.href : null;
  } catch { return null; }
}
/** The settings that are missing before this one could be asked: their names alone. */
function lacking(key) {
  if (standIn()) return [];
  return [...PROVIDERS[key].settings.filter((name) => !setting(name)), ...(returnAddress() ? [] : ['CREW_DAY_CALENDAR_RETURN'])];
}
const open = (key) => Object.hasOwn(PROVIDERS, key) && !lacking(key).length;
/** That it is the stand-in that answers, and no real calendar: [text] or nothing. */
const onlyForTests = () => (standIn() ? ['Only the stand-in for tests is connected, no real calendar.'] : []);
function of(key) {
  if (!open(key)) throw failed('not open');
  const [its, base] = [PROVIDERS[key], standIn()];
  if (base) return { its, at: Object.fromEntries(Object.entries(its.tests).map(([what, path]) => [what, path && `${base}${path}`])), client: { client_id: 'stand-in', client_secret: 'stand-in' } };
  const [id, secret] = its.settings.map(setting);
  return { its, at: its.real, client: { client_id: id, client_secret: secret } };
}
/** Whether they allowed the busy times: on Google's page each thing has a tick of its own. An answer that doesn't say counts as yes, and reading shows it. */
function ticked(its, scope) {
  if (typeof scope !== 'string' || !scope.trim()) return true;
  const last = (text) => text.toLowerCase().split('/').pop();
  return its.scope.split(' ').filter((one) => one !== 'offline_access').every((one) => scope.split(/\s+/).some((got) => last(got) === last(one)));
}
function keysFrom(body, before = null) {
  if (typeof body.access_token !== 'string' || !body.access_token) throw failed('no key in it');
  const seconds = Number(body.expires_in);
  // Outlook gives a new second key each time, Google none after the first.
  return { access: body.access_token, refresh: typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : before, expiresAt: new Date(Date.now() + (Number.isFinite(seconds) ? seconds : 0) * 1000).toISOString() };
}

/** Where the person allows it. `challenge`: of the secret that only this server can show later (PKCE). */
function authorizeUrl(key, { state, challenge, redirectUri }) {
  const { at, client, its } = of(key);
  return `${at.authorize}?${new URLSearchParams({ client_id: client.client_id, response_type: 'code', redirect_uri: redirectUri, scope: its.scope, state, code_challenge: challenge, code_challenge_method: 'S256', ...its.extra })}`;
}
/** { access, refresh, expiresAt, ticked } for the code they came back with. `ticked`: whether they allowed the busy times. */
async function exchange(key, { code, verifier, redirectUri }) {
  const { at, client, its } = of(key);
  const body = await ask(at.token, { form: { ...client, grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri } });
  const keys = keysFrom(body);
  if (!keys.refresh) throw failed('no lasting key');
  return { ...keys, ticked: ticked(its, body.scope) };
}
async function refresh(key, refreshToken) {
  const { at, client } = of(key);
  return keysFrom(await ask(at.token, { form: { ...client, grant_type: 'refresh_token', refresh_token: refreshToken } }), refreshToken);
}
/** [[from, to], …] in UTC. `zone`: where a whole day is. */
async function busy(key, accessToken, range) {
  const { at, its } = of(key);
  return its.busy(at.api, accessToken, range);
}
/**
 * Gives the grant back where the other side has a way to. That takes the key alone, so a server people use also does it once our own settings there are gone. Any other machine without
 * them has only made-up keys, and asks nobody.
 */
async function revoke(key, refreshToken) {
  const { revoke: url } = open(key) ? of(key).at : PROVIDERS[key].real;
  if (!url) return;
  if (!open(key) && process.env.NODE_ENV !== 'production') throw failed('not open');
  await ask(url, { form: { token: refreshToken } });
}

/** Whether ending it here ends it there too. */
const endsThere = (key) => Boolean(PROVIDERS[key]?.real.revoke);

module.exports = { KEYS, CalendarError, standIn, returnAddress, lacking, open, endsThere, onlyForTests, label: (key) => PROVIDERS[key]?.label || key, authorizeUrl, exchange, refresh, busy, revoke };
