/**
 * The sites a person can sign in to so a link on their Work shows it is theirs (CONTRACT "Proving a link by signing in").
 * Each site answers one question, "does the account that signed in own this page?", with its smallest read-only
 * permission, and gives the permission back straight after. Nothing here stores or logs a token, a code or the name of
 * an account. It proves a page; it never signs anyone in to Pantopus.
 *
 * A site is offered only when both of its keys are on the server (LINK_PROOF_GITHUB_CLIENT_ID and _SECRET,
 * LINK_PROOF_YOUTUBE_CLIENT_ID and _SECRET). With none, nothing about signing in leaves the server.
 */

const logger = require('../../utils/logger');
const { publicApiBaseUrl } = require('../../config/authPolicy');

const CALL_MS = 8000;
const DROP_MS = 4000;
const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';

const env = (name) => String(process.env[name] || '').trim();
const hosted = () => process.env.NODE_ENV === 'production' || ['production', 'staging'].includes(process.env.APP_ENV);

// A local stand-in that speaks the sites' protocols (LINK_PROOF_STANDIN_URL): this computer only, never a hosted server.
function standIn() {
  if (hosted() || !env('LINK_PROOF_STANDIN_URL')) return null;
  try {
    const url = new URL(env('LINK_PROOF_STANDIN_URL'));
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? url.origin : null;
  } catch (_) { return null; }
}

/** The API's own address, where a site sends the person back: exactly what is typed in at the site. */
function returnBase() {
  const set = publicApiBaseUrl();
  if (set) return set;
  if (process.env.APP_ENV === 'production') return 'https://api.pantopus.com';
  if (process.env.APP_ENV === 'staging') return 'https://staging-api.pantopus.com';
  return hosted() ? null : `http://127.0.0.1:${process.env.PORT || 8000}`;
}
const returnAddress = (site) => `${returnBase()}/api/profile-page/link-proof/${site}/return`;

class SiteDown extends Error {}

/** One call to a site: its status and JSON. A site that doesn't answer, or answers 5xx or 429, is down. */
async function call(url, options = {}, ms = CALL_MS) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(ms) });
    const body = response.status === 204 ? null : await response.json().catch(() => null);
    if (response.status >= 500 || response.status === 429) throw new SiteDown(`status ${response.status}`);
    return { status: response.status, body };
  } catch (err) {
    if (err instanceof SiteDown) throw err;
    throw new SiteDown(err.name === 'TimeoutError' ? 'timeout' : 'unreachable');
  }
}
/** A read that must answer 200; null for "no such page" (or a Google account with no channel). */
async function read(url, options) {
  const { status, body } = await call(url, options);
  if (status === 404 || body?.error?.errors?.[0]?.reason === 'youtubeSignupRequired') return null;
  if (status !== 200 || !body) throw new SiteDown(`status ${status}`);
  return body;
}

/** Gives a permission back; anything but a 2xx is worth a line in the log. */
async function giveBack(url, options) {
  const { status } = await call(url, options, DROP_MS);
  if (status < 200 || status > 299) throw new SiteDown(`status ${status}`);
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// ---------- GitHub ----------

// The site's own pages that sit where an account's would.
const GITHUB_OWN = new Set(['about', 'apps', 'collections', 'contact', 'customer-stories', 'enterprise', 'events', 'explore',
  'features', 'issues', 'login', 'marketplace', 'new', 'notifications', 'orgs', 'organizations', 'pricing', 'pulls', 'search',
  'security', 'settings', 'signup', 'site', 'sponsors', 'stars', 'topics', 'trending', 'users']);

const github = {
  key: 'github',
  name: 'GitHub',
  clientId: 'LINK_PROOF_GITHUB_CLIENT_ID',
  clientSecret: 'LINK_PROOF_GITHUB_CLIENT_SECRET',
  note: 'Pantopus asks GitHub once whether this page is under your account, sees only public information, then gives the permission back.',
  terms: null,
  under: 'under the GitHub account',
  urls() {
    const base = standIn();
    return base
      ? { authorize: `${base}/github/login/oauth/authorize`, token: `${base}/github/login/oauth/access_token`, api: `${base}/github/api` }
      : { authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', api: 'https://api.github.com' };
  },
  /** An account's page, or a repository's front page. Pages inside a repository can be other people's words. */
  page(url) {
    if (!/^(www\.)?github\.com$/.test(url.hostname)) return null;
    const [owner, repo, ...rest] = url.pathname.split('/').filter(Boolean);
    if (!owner || rest.length || !/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(owner) || GITHUB_OWN.has(owner.toLowerCase())) return null;
    if (repo === undefined) return { owner };
    const name = repo.replace(/\.git$/, '');
    return /^[\w.-]{1,100}$/.test(name) && !/^\.{1,2}$/.test(name) ? { owner, repo: name } : null;
  },
  // No scope at all: read-only, public information.
  ask: () => ({ prompt: 'select_account', allow_signup: 'false' }),
  granted: () => true,
  tokenHeaders: { Accept: 'application/json' },
  async owns(page, token) {
    const { api } = this.urls();
    const options = { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'Pantopus', 'X-GitHub-Api-Version': '2022-11-28' } };
    const me = await read(`${api}/user`, options);
    if (!me?.id || !me.login) throw new SiteDown('no account');
    const owner = page.repo
      ? (await read(`${api}/repos/${encodeURIComponent(page.owner)}/${encodeURIComponent(page.repo)}`, options))?.owner
      : (same(me.login, page.owner) ? me : await read(`${api}/users/${encodeURIComponent(page.owner)}`, options));
    if (!owner) return 'missing';
    // By the account's number, which a changed name never moves.
    if (owner.id === me.id) return 'yes';
    return owner.type === 'Organization' ? 'organization' : 'other';
  },
  /** Takes Pantopus off the person's list of allowed apps, the token with it. */
  async drop(token, id, secret) {
    await giveBack(`${this.urls().api}/applications/${encodeURIComponent(id)}/grant`, {
      method: 'DELETE',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
        'Content-Type': 'application/json', 'User-Agent': 'Pantopus', 'X-GitHub-Api-Version': '2022-11-28' },
      body: JSON.stringify({ access_token: token }),
    });
  },
};

// ---------- YouTube (through Google) ----------

const VIDEO_ID = /^[\w-]{11}$/;
const CHANNEL_TAB = /^(featured|videos|shorts|streams|playlists|about)$/;

const youtube = {
  key: 'youtube',
  name: 'YouTube',
  clientId: 'LINK_PROOF_YOUTUBE_CLIENT_ID',
  clientSecret: 'LINK_PROOF_YOUTUBE_CLIENT_SECRET',
  note: 'You choose your channel at Google. Pantopus asks YouTube once whether this page is on it, changes nothing there, then gives the permission back.',
  terms: { text: 'YouTube\'s Terms of Service', url: 'https://www.youtube.com/t/terms' },
  under: 'on the YouTube channel',
  urls() {
    const base = standIn();
    return base
      ? { authorize: `${base}/google/o/oauth2/v2/auth`, token: `${base}/google/token`, revoke: `${base}/google/revoke`, api: `${base}/google/youtube/v3` }
      : { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token',
        revoke: 'https://oauth2.googleapis.com/revoke', api: 'https://www.googleapis.com/youtube/v3' };
  },
  /** A video's page, or a channel's by its id, handle or old user name. A "/c/" name can't be looked up, so it isn't offered. */
  page(url) {
    const video = (id) => (VIDEO_ID.test(id || '') ? { video: id } : null);
    const [first, second, third, ...rest] = url.pathname.split('/').filter(Boolean);
    if (url.hostname === 'youtu.be') return second === undefined ? video(first) : null;
    if (!/^((www|m)\.)?youtube\.com$/.test(url.hostname)) return null;
    if (first === 'watch') return second === undefined ? video(url.searchParams.get('v')) : null;
    if (['shorts', 'live', 'embed'].includes(first)) return third === undefined ? video(second) : null;
    let name = null;
    try { name = decodeURIComponent(first || ''); } catch (_) { return null; }
    if (/^@[^\s/]{3,60}$/.test(name)) return third === undefined && (!second || CHANNEL_TAB.test(second)) ? { handle: name } : null;
    if (rest.length || (third && !CHANNEL_TAB.test(third))) return null;
    if (first === 'channel' && /^UC[\w-]{22}$/.test(second || '')) return { channel: second };
    if (first === 'user' && /^[\w.-]{1,60}$/.test(second || '')) return { user: second };
    return null;
  },
  ask: () => ({ scope: YOUTUBE_SCOPE, prompt: 'select_account', access_type: 'online', include_granted_scopes: 'false' }),
  // Google lets a person leave the permission unticked and go on.
  granted: (token) => String(token.scope || '').split(' ').includes(YOUTUBE_SCOPE),
  tokenHeaders: { Accept: 'application/json' },
  async owns(page, token) {
    const { api } = this.urls();
    const get = (path, query) => read(`${api}/${path}?${new URLSearchParams(query)}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
    const mine = new Set(((await get('channels', { part: 'id', mine: 'true' }))?.items || []).map((c) => c.id));
    if (!mine.size) return 'other';
    let on = page.channel;
    if (page.video) on = (await get('videos', { part: 'snippet', id: page.video }))?.items?.[0]?.snippet?.channelId;
    else if (page.handle) on = (await get('channels', { part: 'id', forHandle: page.handle }))?.items?.[0]?.id;
    else if (page.user) on = (await get('channels', { part: 'id', forUsername: page.user }))?.items?.[0]?.id;
    if (!on) return 'missing';
    return mine.has(on) ? 'yes' : 'other';
  },
  async drop(token) {
    await giveBack(this.urls().revoke, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }) });
  },
};

const SITES = { github, youtube };

const keysOf = (site) => {
  const id = env(site.clientId);
  const secret = env(site.clientSecret);
  return id && secret && returnBase() ? { id, secret } : null;
};

/** The site that can speak for this link and whose keys are on the server, or null. */
function siteFor(card) {
  let url;
  try { url = new URL(card.url); } catch (_) { return null; }
  return Object.values(SITES).find((site) => site.page(url) && keysOf(site)) || null;
}

/** What the owner's card offers beside the line (CONTRACT `sign_in`); null when this link has no such way. */
function offerFor(card) {
  const site = siteFor(card);
  return site ? { site: site.key, name: site.name, text: `Sign in to ${site.name}`, note: site.note, terms: site.terms } : null;
}

/** The site's own sign-in page for this attempt: an exact return address, the one-time state and PKCE (S256). */
function authorizeUrl(site, state, challenge) {
  const url = new URL(site.urls().authorize);
  url.search = new URLSearchParams({ client_id: keysOf(site).id, redirect_uri: returnAddress(site.key), response_type: 'code',
    state, code_challenge: challenge, code_challenge_method: 'S256', ...site.ask() });
  return url.href;
}

/**
 * Trades the code for a token, asks the one question and gives the token back, in memory only. Answers yes, other,
 * organization, missing, declined (the permission was left out), ended (the code is no good) or down.
 */
async function ownership(site, card, code, verifier) {
  const keys = keysOf(site);
  const page = site.page(new URL(card.url));
  if (!keys || !page) return 'ended';
  let token = null;
  try {
    const { status, body } = await call(site.urls().token, {
      method: 'POST',
      headers: { ...site.tokenHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: keys.id, client_secret: keys.secret, code, code_verifier: verifier,
        redirect_uri: returnAddress(site.key), grant_type: 'authorization_code' }),
    });
    token = body?.access_token || null;
    if (status !== 200 || !token) {
      // The site's short error word only ("bad_verification_code", "invalid_grant", "invalid_client").
      const word = /^[a-z_]{1,60}$/.test(body?.error || '') ? body.error : `status ${status}`;
      logger.warn('Link proof: the site refused the code', { site: site.key, reason: word });
      return ['bad_verification_code', 'invalid_grant'].includes(word) ? 'ended' : 'down';
    }
    if (!site.granted(body)) return 'declined';
    return await site.owns(page, token);
  } catch (err) {
    if (!(err instanceof SiteDown)) throw err;
    logger.warn('Link proof: the site did not answer', { site: site.key, reason: err.message });
    return 'down';
  } finally {
    if (token) {
      await site.drop(token, keys.id, keys.secret)
        .catch((err) => logger.warn('Link proof: the permission was not given back', { site: site.key, reason: err.message }));
    }
  }
}

const nameOf = (key) => SITES[key]?.name || null;

module.exports = { SITES, siteFor, offerFor, authorizeUrl, ownership, nameOf };
