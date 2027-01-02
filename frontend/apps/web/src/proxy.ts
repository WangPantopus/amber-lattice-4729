import { NextRequest, NextResponse } from 'next/server';
// Next's proxy: it runs before every request the matcher below names. Next 15 called it the middleware, and so
// do many comments elsewhere. The refresh cookie is path-scoped to /api/users/refresh, so this file
// cannot see it and must never treat "access cookie missing" as "signed out".
// An app document in that state renders with a recovery hint: its first script
// refreshes the session in place (lib/session-refresh.ts) before anyone clears
// cookies, and only a refused or failed refresh goes to the same-origin client
// route SESSION_REFRESH_PATH. See docs/01-authentication-authorization.md §1.5.
import { SESSION_RECOVER_COOKIE, SESSION_RECOVER_MAX_AGE_S, SESSION_REFRESH_PATH } from './lib/session-refresh';
import { readAuthRedirectQuery, safeRedirectPath } from '@pantopus/ui-utils';
import { isItemPath, isLaunchCutPath, launchFeatures } from './lib/featureFlags';
import { isGone } from './lib/site/goneCheck';
import { SHOP_STATE_HEADER, shopOf, shopState } from './lib/site/shopPublic';
import { FIRST_CONTENT_HEADER, isFirstContentRoute } from './lib/firstContent';
import { legacyActivityHref } from './lib/activityHub';

// Backend sets these via same-origin proxy (no separate Next.js session route needed).
const ACCESS_COOKIE = 'pantopus_access';
const SESSION_COOKIE = 'pantopus_session';

const AUTH_PAGES = new Set(['/login', '/register']);

// Public read-only twins of app routes. Used (a) to bounce signed-out visitors
// to the public page and (b) as the fallback when a stale session cannot be
// refreshed.
const PUBLIC_ALIASES: Array<[RegExp, (id: string) => string]> = [
  [/^\/app\/gigs\/(?!(?:new|saved|alerts|requests)$)([^/]+)$/, (id) => `/gigs/${id}`],
  [/^\/app\/marketplace\/([^/]+)$/, (id) => `/listing/${id}`],
  [/^\/app\/feed\/post\/([^/]+)$/, (id) => `/posts/${id}`],
  // A Moment's link (founder, 2026-11-29: public unless kept to connections): the post page shows a live Moment for
  // everyone nearby to anyone signed out; signed in, it plays in Moments.
  [/^\/app\/moments\/([0-9a-fA-F-]{36})$/, (id) => `/posts/${id}`],
  // An order placed without an account opens on its public page, in the tab that placed it.
  [/^\/app\/orders\/([0-9a-fA-F-]{36})$/, (id) => `/order/${id}`],
  [/^\/app\/b\/([^/]+(?:\/[^/]+)?)\/?$/, (id) => `/b/${id}`],
];

// Launch cuts #3/#4: the public listing and task pages are hidden. The task
// detail itself stays, so signed-out visitors sign in to reach it.
function isHiddenPublicTwin(path: string): boolean {
  return isLaunchCutPath(path) || (!launchFeatures.openGigs && /^\/gigs\/[^/]+$/.test(path));
}

function publicAliasFor(pathname: string): string | null {
  for (const [pattern, buildPath] of PUBLIC_ALIASES) {
    const match = pathname.match(pattern);
    if (!match) continue;
    const alias = buildPath(match[1]);
    return isHiddenPublicTwin(alias) ? null : alias;
  }
  return null;
}

// Shared links open in the app for someone signed in. The public pages show only what anyone
// may see, so a neighbor opening a Nearby post or a members-only train got "isn't publicly
// shareable", and their "Open in app" only reaches the phone apps.
const APP_ALIASES: Array<[RegExp, (id: string) => string]> = [
  // Gigs and the Marketplace themselves: what they are for somebody signed out, the real thing for somebody signed in.
  [/^\/(gigs|marketplace)\/?$/, (name) => `/app/${name}`],
  [/^\/gigs\/([^/]+)$/, (id) => `/app/gigs/${id}`],
  [/^\/posts\/([^/]+)$/, (id) => `/app/feed/post/${id}`],
  // An order's id (a guest's receipt link is longer, and is the same page for everyone).
  [/^\/order\/([0-9a-fA-F-]{36})$/, (id) => `/app/orders/${id}`],
  // The guest's cancel page (support-trains/cancel-signup) is the same for everyone.
  [/^\/support-trains\/(?!cancel-signup$)([^/]+)$/, (id) => `/app/support-trains/${id}`],
  // A business's page, and a page of its own: with the app's menu and a way back.
  [/^\/b\/([^/]+(?:\/[^/]+)?)\/?$/, (id) => `/app/b/${id}`],
];

function appAliasFor(pathname: string): string | null {
  for (const [pattern, buildPath] of APP_ALIASES) {
    const match = pathname.match(pattern);
    if (match) return buildPath(match[1]);
  }
  return null;
}

// A document request (not a client navigation's RSC fetch or a prefetch): only
// a document runs the recovery script, so only it gets the hint. The chat
// service worker forwards Messages navigations itself, which Chrome sends
// with Sec-Fetch-Dest "empty" and Sec-Fetch-Mode "navigate".
function isDocumentRequest(req: NextRequest): boolean {
  const headers = req.headers;
  if (!headers) return true;
  if (headers.get('rsc') || headers.get('next-router-prefetch') || headers.get('purpose') === 'prefetch') return false;
  const dest = headers.get('sec-fetch-dest');
  return dest === null || dest === 'document' || headers.get('sec-fetch-mode') === 'navigate';
}

// Marks a response for a stale session so the app document recovers in place.
// The hint names the public fallback for a refresh the server refuses. A hint
// the previous hop just set (`/` → /app/place, a shared link → its app page)
// keeps its fallback when this page has none of its own.
function withRecoveryHint(req: NextRequest, res: NextResponse, onFail: string | null): NextResponse {
  if (!isDocumentRequest(req)) return res;
  const carried = req.cookies.get(SESSION_RECOVER_COOKIE)?.value;
  res.cookies.set(SESSION_RECOVER_COOKIE, onFail ?? (carried || '1'), {
    path: '/',
    maxAge: SESSION_RECOVER_MAX_AGE_S,
    sameSite: 'lax',
    httpOnly: false,
    secure: new URL(req.url).protocol === 'https:',
  });
  return res;
}

// A tab's document request carries its first content (lib/firstContent.ts): the
// page reads it on the server with the visitor's session. No other request may
// ask for it, so client navigations and prefetches, whose payloads the router
// keeps, never carry account data. Next hides its own navigation headers (RSC,
// Next-Router-Prefetch) from this file, and browsers before Sec-Fetch send none
// of those either; a document navigation is also the only request that accepts HTML.
function renderAppPage(req: NextRequest, pathname: string): NextResponse {
  const firstContent = isFirstContentRoute(pathname) && isDocumentRequest(req)
    && (req.headers?.get('accept') ?? '').includes('text/html');
  if (!firstContent && !req.headers?.has(FIRST_CONTENT_HEADER)) return NextResponse.next();
  const headers = new Headers(req.headers);
  if (firstContent) headers.set(FIRST_CONTENT_HEADER, '1');
  else headers.delete(FIRST_CONTENT_HEADER);
  return NextResponse.next({ request: { headers } });
}

const MAIL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The Mailbox addresses that only send you elsewhere, for old links and the ones
// the API hands out. They answer here, because a redirect() page inside the app
// shell can only redirect from the browser, which can crash Next's Router (see
// next.config.js). That file's list can't do these: it runs before this one, so it
// would skip the launch cuts and the sign-in redirect, and it can't check the query.
function mailboxRedirect(pathname: string, query: URLSearchParams): string | null {
  switch (pathname) {
    // The Mailbox's own address opens the drawer pages, Me by default, and the
    // Home drawer for Home links (`?scope=home&homeId=…` from the Home sidebar,
    // Hub cards and Home records), keeping the Home's id.
    case '/app/mailbox': {
      if (query.get('scope') !== 'home') return '/app/mailbox/personal';
      const homeId = query.get('homeId');
      return homeId && MAIL_UUID.test(homeId)
        ? `/app/mailbox/home?homeId=${homeId.toLowerCase()}`
        : '/app/mailbox/home';
    }
    // Legacy Travel Mode page: the one the mailbox menu opens.
    case '/app/mailbox/vacation':
      return '/app/mailbox/travel';
    // Older certified-mail links use the mailbox's reader and receipt controls.
    // The reader moves Home letters into their own drawer.
    case '/app/mailbox/certified': {
      const id = query.get('id');
      return id && MAIL_UUID.test(id) ? `/app/mailbox/personal/${id}` : '/app/mailbox/personal';
    }
    // Legacy Earn wallet: what Mail earned is on Pay & Wallet.
    case '/app/mailbox/earn/wallet':
      return '/app/wallet';
    default:
      return null;
  }
}

// Where signed-in traffic to an /app path goes: hidden features and the
// Mailbox's redirect-only addresses redirect, everything else renders.
function appRoute(req: NextRequest, pathname: string): NextResponse {
  // Launch cut #10 (Mailbox): the mailbox itself, with any scope or drawer in
  // its query, opens Messages, which took its tab. Its other pages land on Place.
  if (!launchFeatures.mailbox && /^\/app\/mailbox\/?$/.test(pathname)) {
    return NextResponse.redirect(new URL('/app/chat', req.url));
  }
  // "Orders, bookings & rewards" (navigation simplification, 2026-12-20): the older lists ("Orders & payments", "My
  // orders", "Rewards", "My bookings") open it on their segment, keeping their query. Before the launch cuts: "My
  // bookings" opens its segment whether or not the scheduling pages are open.
  const activity = legacyActivityHref(pathname, req.nextUrl.searchParams);
  if (activity) return NextResponse.redirect(new URL(activity, req.url));
  // Launch cut: app pages of a hidden feature send signed-in users to Place. (One item's page asks whether something is held for them first.)
  if (isLaunchCutPath(pathname) && !isItemPath(pathname)) {
    return NextResponse.redirect(new URL('/app/place', req.url));
  }
  // A business's order by its own address (the team's notice links it): the queue, open at that order.
  const queued = pathname.match(/^\/app\/business(?:es)?\/([0-9a-fA-F-]{36})\/orders\/([0-9a-fA-F-]{36})\/?$/);
  if (queued) return NextResponse.redirect(new URL(`/app/businesses/${queued[1]}/dashboard?tab=orders&order=${queued[2]}`, req.url));
  const mailboxPage = mailboxRedirect(pathname, req.nextUrl.searchParams);
  if (mailboxPage) return NextResponse.redirect(new URL(mailboxPage, req.url));
  return renderAppPage(req, pathname);
}

// A business's page: asked at each view whether it is public now (lib/site/shopPublic.ts). The page draws what the answer means; only here can
// it be a 503, so that a search engine comes back later instead of letting go of the business.
async function shopPage(req: NextRequest, res: NextResponse, username: string): Promise<NextResponse> {
  const headers = new Headers(req.headers);
  headers.delete(FIRST_CONTENT_HEADER);
  // Never a visitor's own word.
  headers.delete(SHOP_STATE_HEADER);
  const state = isDocumentRequest(req) ? await shopState(username) : null;
  if (state) headers.set(SHOP_STATE_HEADER, state);
  let answer = NextResponse.next({ request: { headers } });
  if (state === 'gone') answer = NextResponse.rewrite(req.nextUrl, { status: 404, request: { headers } });
  if (state === 'unknown') answer = NextResponse.rewrite(req.nextUrl, { status: 503, headers: { 'Retry-After': '60' }, request: { headers } });
  for (const cookie of res.cookies.getAll()) answer.cookies.set(cookie);
  return answer;
}

export async function proxy(req: NextRequest) {
  const res = route(req);
  const shop = shopOf(req.nextUrl.pathname);
  if (shop && res.headers.get('x-middleware-next') === '1') return shopPage(req, res, shop);
  // A listing or a task that was public and is over answers 410, so that search engines let go of it. The page itself
  // draws what to say (its own address, so only the status differs).
  if (res.headers.get('x-middleware-next') !== '1' || !isDocumentRequest(req) || !(await isGone(req.nextUrl.pathname))) return res;
  return NextResponse.rewrite(req.nextUrl, { status: 410, headers: { 'X-Robots-Tag': 'noindex' } });
}

/** Where a request goes, but for the one answer that has to ask the server (proxy, above). */
export function route(req: NextRequest): NextResponse {
  const { pathname, search } = req.nextUrl;

  // Requests next.config.js rewrites to the API carry the edge secret, so the API trusts
  // the visitor's address that Vercel wrote into X-Forwarded-For instead of treating every
  // web visitor as Vercel's address (backend/middleware/edgeClientIp.js).
  if (pathname.startsWith('/api/')) {
    const edgeSecret = process.env.EDGE_PROXY_SECRET;
    if (!edgeSecret) return NextResponse.next();
    const headers = new Headers(req.headers);
    headers.set('x-pantopus-edge', edgeSecret);
    // Only the share-card renderer (app/api/og/place) may mark a preview as a share card,
    // which spends the cards' budget instead of the visitor's daily lookups.
    headers.delete('x-pantopus-share-card');
    return NextResponse.next({ request: { headers } });
  }

  // Launch cut (src/lib/featureFlags.ts): public pages of a hidden feature
  // (persona pages and /@handle, listings, task browse, booking pages) land
  // on the home page.
  if (!pathname.startsWith('/app') && isLaunchCutPath(pathname)) {
    return NextResponse.redirect(new URL('/', req.url));
  }
  // Launch cut #4: the public task page is hidden; its link opens the task
  // detail in the app (signed-out visitors sign in first).
  if (!launchFeatures.openGigs && /^\/gigs\/[^/]+$/.test(pathname)) {
    const taskUrl = new URL(`/app${pathname}`, req.url);
    taskUrl.search = search || '';
    return NextResponse.redirect(taskUrl);
  }

  const personaMatch = pathname.match(/^\/(?:@|%40)([^/]+)$/i);
  if (personaMatch) {
    const rewriteUrl = new URL(`/persona/${personaMatch[1]}`, req.url);
    rewriteUrl.search = search;
    return NextResponse.rewrite(rewriteUrl);
  }

  if (pathname === '/signin') {
    const dest = new URL('/login', req.url);
    dest.search = search;
    return NextResponse.redirect(dest);
  }
  const hasSessionFlag = req.cookies.get(SESSION_COOKIE)?.value === '1';
  const hasAccessCookie = Boolean(req.cookies.get(ACCESS_COOKIE)?.value);
  const isAuthenticated = hasSessionFlag && hasAccessCookie;
  // The 1-hour access cookie expired (or was dropped) while the 30-day session
  // flag is still set. The 7-day refresh cookie may well be alive — we cannot
  // tell from here — so this is "maybe signed in", never "signed out".
  const hasStaleSession = hasSessionFlag && !hasAccessCookie;

  // The refresh route itself must always pass, in every cookie state, or the
  // recovery hand-off below would loop.
  if (pathname === SESSION_REFRESH_PATH) {
    return NextResponse.next();
  }

  if (hasStaleSession) {
    // Recovery in place: route as for a signed-in visitor and let the app
    // document refresh before its first API request (lib/session-refresh.ts).
    // Cookies are NOT cleared here — /session/refresh clears them (via
    // /api/users/logout) only when the refresh endpoint says the session is
    // truly invalid. App pages are prerendered for everyone and carry no
    // account data, so rendering one before the refresh exposes nothing.
    if (pathname.startsWith('/app')) {
      const alias = publicAliasFor(pathname);
      return withRecoveryHint(req, appRoute(req, pathname), alias ? `${alias}${search || ''}` : null);
    }
    // A shared link opens in the app once refreshed; the public page is the fallback.
    const appPath = appAliasFor(pathname);
    if (appPath) {
      const redirectUrl = new URL(appPath, req.url);
      redirectUrl.search = search || '';
      return withRecoveryHint(req, NextResponse.redirect(redirectUrl), `${pathname}${search || ''}`);
    }
    if (pathname === '/') {
      // Returning users land on their Place once refreshed; the landing page
      // stays the fallback when the refresh cookie is gone.
      return withRecoveryHint(req, NextResponse.redirect(new URL('/app/place', req.url)), '/');
    }
    // /login, /register and the auth-flow pages render normally. A fresh
    // login simply overwrites the cookies; nothing to clear up front.
    return NextResponse.next();
  }

  if (!isAuthenticated) {
    const alias = publicAliasFor(pathname);
    if (alias) {
      const redirectUrl = new URL(alias, req.url);
      redirectUrl.search = search || '';
      return NextResponse.redirect(redirectUrl);
    }
  }

  if (isAuthenticated) {
    const appPath = appAliasFor(pathname);
    if (appPath) {
      const redirectUrl = new URL(appPath, req.url);
      redirectUrl.search = search || '';
      return NextResponse.redirect(redirectUrl);
    }
  }

  // Returning users visiting the root land on their Place (the default
  // landing for the authed app).
  if (pathname === '/' && isAuthenticated) {
    return NextResponse.redirect(new URL('/app/place', req.url));
  }

  // Keep authenticated users out of login/register pages.
  if (AUTH_PAGES.has(pathname) && isAuthenticated) {
    const destination = safeRedirectPath(readAuthRedirectQuery(req.nextUrl.searchParams), '/app/place');
    return NextResponse.redirect(new URL(destination, req.url));
  }

  // App routes require session.
  if (pathname.startsWith('/app') && !isAuthenticated) {
    const loginUrl = new URL('/login', req.url);
    const redirectTo = `${pathname}${search || ''}`;
    loginUrl.searchParams.set('redirectTo', redirectTo);
    return NextResponse.redirect(loginUrl);
  }

  if (pathname.startsWith('/app')) return appRoute(req, pathname);

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)',
    '/api/:path*',
    // Not /socket.io: a signed-in tab that can't reach the API directly (src/lib/liveConnection.ts) polls it about 20
    // times a minute (Vercel doesn't pass WebSockets on) and every run of this file is billed. The API's Socket.IO
    // answers before Express, so it never reads the edge secret.
  ],
};
