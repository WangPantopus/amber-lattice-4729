#!/usr/bin/env node
/**
 * Stand-ins for GitHub and Google/YouTube sign-in, on this computer only, to check proving a link by signing in
 * (services/profilePage/linkSites.js) without accounts at the real sites. Made-up people. They hold Pantopus to what the
 * real sites do: the exact return address, PKCE S256, a code that works once, the client's secret, the scope asked for.
 *
 *   node backend/scripts/link-proof-standin.js 41695 http://127.0.0.1:41665
 *   then start a local backend with LINK_PROOF_STANDIN_URL=http://127.0.0.1:41695 and, for each site,
 *   LINK_PROOF_<SITE>_CLIENT_ID=standin and LINK_PROOF_<SITE>_CLIENT_SECRET=standin-secret
 *
 * GET /set?down=none|sign-in|token|api|revoke breaks a part; GET /log lists what was asked (never a token).
 */
const http = require('http');
const crypto = require('crypto');

const port = Number(process.argv[2] || 41695);
const api = String(process.argv[3] || 'http://127.0.0.1:8000').replace(/\/$/, '');
const CLIENT = { id: 'standin', secret: 'standin-secret' };
const SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';

const GITHUB = {
  accounts: { 'maria-kovacs': { id: 101, type: 'User' }, 'dan-r': { id: 102, type: 'User' }, 'riverbend-guild': { id: 201, type: 'Organization' } },
  repos: { 'maria-kovacs/joinery-calculator': 'maria-kovacs', 'dan-r/deck-notes': 'dan-r', 'riverbend-guild/shop-rules': 'riverbend-guild' },
};
const CHANNELS = {
  UCmariamariamariamaria12: { handle: '@mariabuilds', user: 'mariabuilds' },
  UCdandandandandandandan1: { handle: '@danrdecks', user: 'danrdecks' },
};
const VIDEOS = { mariavideo1: 'UCmariamariamariamaria12', danrvideo01: 'UCdandandandandandandan1' };
const PEOPLE = {
  github: { 'maria-kovacs': 'maria-kovacs', 'dan-r': 'dan-r' },
  google: { 'Maria Builds': 'UCmariamariamariamaria12', 'Dan R Decks': 'UCdandandandandandandan1', 'No channel': '' },
};

const codes = new Map();
const tokens = new Map();
const log = [];
let down = 'none';
const note = (what) => { log.push(what); console.log(what); };
const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const html = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Stand-in sign-in</title><style>body{font:17px system-ui;margin:32px auto;max-width:420px;padding:0 16px}button,a.b{display:block;width:100%;box-sizing:border-box;margin:12px 0;padding:14px;font:600 17px system-ui;border-radius:12px;border:1px solid #999;background:#fff;color:#111;text-align:center;text-decoration:none}</style>${body}`);
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function authorize(site, url, res) {
  const q = url.searchParams;
  const key = site === 'google' ? 'youtube' : 'github';
  const problems = [
    q.get('client_id') !== CLIENT.id && 'unknown client_id',
    q.get('redirect_uri') !== `${api}/api/profile-page/link-proof/${key}/return` && 'redirect_uri_mismatch',
    q.get('response_type') !== 'code' && site === 'google' && 'response_type',
    !/^[\w-]{43}$/.test(q.get('code_challenge') || '') && 'code_challenge',
    q.get('code_challenge_method') !== 'S256' && 'code_challenge_method',
    !q.get('state') && 'state',
    site === 'google' && q.get('scope') !== SCOPE && 'scope',
    site === 'github' && q.get('scope') && 'asks for more than public information',
  ].filter(Boolean);
  if (problems.length) { note(`${site} refused: ${problems.join(', ')}`); return html(res, 400, `<h1>Error 400</h1><p>${esc(problems.join(', '))}</p>`); }
  const back = new URL(q.get('redirect_uri'));
  back.searchParams.set('state', q.get('state'));
  const chosen = q.get('as');
  if (chosen === null) {
    const link = (as, more = '') => `${url.pathname}?${esc(new URLSearchParams([...q, ['as', as]]))}${more}`;
    return html(res, 200, `<h1>${site === 'google' ? 'Google' : 'GitHub'} stand-in</h1><p>Pantopus wants to ${site === 'google' ? 'view your YouTube account' : 'see your public information'}.</p>
${Object.keys(PEOPLE[site]).map((name) => `<a class="b" href="${link(name)}">Allow as ${esc(name)}</a>`).join('')}
${site === 'google' ? `<a class="b" href="${link('Maria Builds', '&amp;untick=1')}">Go on without the permission</a>` : ''}<a class="b" href="${link('')}">Cancel</a>`);
  }
  if (chosen === '') { back.searchParams.set('error', 'access_denied'); note(`${site} cancelled`); } else {
    const code = crypto.randomBytes(16).toString('hex');
    codes.set(code, { site, account: PEOPLE[site][chosen], challenge: q.get('code_challenge'), redirect: q.get('redirect_uri'), scope: site === 'google' && !q.get('untick') ? SCOPE : '', until: Date.now() + 600000 });
    back.searchParams.set('code', code);
    note(`${site} allowed as ${chosen}`);
  }
  res.writeHead(302, { Location: back.href });
  return res.end();
}

function trade(site, form, res) {
  const bad = (error, status = 400) => { note(`${site} token refused: ${error}`); return json(res, site === 'github' ? 200 : status, { error }); };
  const code = codes.get(form.get('code'));
  if (form.get('client_id') !== CLIENT.id || form.get('client_secret') !== CLIENT.secret) return bad(site === 'github' ? 'incorrect_client_credentials' : 'invalid_client', 401);
  codes.delete(form.get('code'));
  const proof = crypto.createHash('sha256').update(form.get('code_verifier') || '').digest('base64url');
  if (!code || code.site !== site || code.until < Date.now() || code.redirect !== form.get('redirect_uri') || code.challenge !== proof) {
    return bad(site === 'github' ? 'bad_verification_code' : 'invalid_grant');
  }
  const token = `standin_${crypto.randomBytes(16).toString('hex')}`;
  tokens.set(token, { site, account: code.account, scope: code.scope });
  note(`${site} token given`);
  return json(res, 200, { access_token: token, token_type: 'bearer', scope: code.scope });
}

http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const path = url.pathname;
    if (path === '/set') { down = url.searchParams.get('down') || 'none'; note(`down: ${down}`); return json(res, 200, { down }); }
    if (path === '/log') return json(res, 200, { open_tokens: tokens.size, log });
    const part = /authorize$|\/auth$/.test(path) ? 'sign-in' : /access_token$|\/token$/.test(path) ? 'token' : /revoke$|\/grant$/.test(path) ? 'revoke' : 'api';
    if (down === part) return json(res, 503, { error: 'unavailable' });
    if (path === '/github/login/oauth/authorize') return authorize('github', url, res);
    if (path === '/google/o/oauth2/v2/auth') return authorize('google', url, res);
    if (path === '/github/login/oauth/access_token') return trade('github', new URLSearchParams(body), res);
    if (path === '/google/token') return trade('google', new URLSearchParams(body), res);
    if (path === '/google/revoke') {
      const had = tokens.delete(new URLSearchParams(body).get('token'));
      note(`google permission given back: ${had}`);
      return json(res, had ? 200 : 400, {});
    }
    if (path === `/github/api/applications/${CLIENT.id}/grant` && req.method === 'DELETE') {
      const own = req.headers.authorization === `Basic ${Buffer.from(`${CLIENT.id}:${CLIENT.secret}`).toString('base64')}`;
      const had = own && tokens.delete(JSON.parse(body || '{}').access_token);
      note(`github permission given back: ${had}`);
      res.writeHead(had ? 204 : 404); return res.end();
    }
    const token = tokens.get(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!token) return json(res, 401, { message: 'Bad credentials' });
    note(`${token.site} asked ${path.replace(/^\/(github\/api|google\/youtube\/v3)/, '')}${url.search}`);
    if (token.site === 'github') {
      const person = (login) => (GITHUB.accounts[login] ? { login, ...GITHUB.accounts[login] } : null);
      const [, kind, owner, repo] = path.replace('/github/api', '').split('/').map((s) => decodeURIComponent(s).toLowerCase());
      if (kind === 'user') return json(res, 200, person(token.account));
      if (kind === 'users' && person(owner)) return json(res, 200, person(owner));
      const of = kind === 'repos' && GITHUB.repos[`${owner}/${repo}`];
      return of ? json(res, 200, { full_name: `${owner}/${repo}`, owner: person(of) }) : json(res, 404, { message: 'Not Found' });
    }
    if (token.scope !== SCOPE) return json(res, 403, { error: { errors: [{ reason: 'insufficientPermissions' }] } });
    const q = url.searchParams;
    if (path.endsWith('/videos')) return json(res, 200, { items: VIDEOS[q.get('id')] ? [{ id: q.get('id'), snippet: { channelId: VIDEOS[q.get('id')] } }] : [] });
    const found = Object.entries(CHANNELS).filter(([id, c]) => (q.get('mine') ? id === token.account : q.get('forHandle') ? c.handle === q.get('forHandle').toLowerCase() : c.user === q.get('forUsername')));
    return json(res, 200, { items: found.map(([id]) => ({ id })) });
  });
}).listen(port, '127.0.0.1', () => console.log(`stand-ins on http://127.0.0.1:${port}, sending people back to ${api}`));
