// ============================================================
// API CLIENT
// Connects frontend to backend API (fetch transport: ./http)
// Supports both web (localStorage) and mobile (SecureStore etc.)
// ============================================================

import { API_BASE_URL } from '@pantopus/utils';
import { PROFILE_PARTS, PROFILE_PARTS_HEADER } from './endpoints/profileParts';
import { noteMarks } from './endpoints/shownMarks';
import {
  HttpError,
  buildFullPath,
  buildURL,
  dispatchRequest,
  fetchAdapter,
  mergeHeaders,
  responseHeaders,
  setHeader,
  type HttpAdapter,
  type HttpHeaders,
  type HttpRequestConfig,
  type HttpResponse,
} from './http';

// ============ PLATFORM DETECTION (AUTH-3.3) ============
// Web uses httpOnly cookies for auth; mobile continues using Bearer tokens.

const _autoIsReactNative =
  typeof navigator !== 'undefined' && navigator.product === 'ReactNative';
let _isReactNative = _autoIsReactNative;
let _isWeb = typeof window !== 'undefined' && !_isReactNative;

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
  return match ? match[2] : null;
}

// ============ PLUGGABLE TOKEN STORAGE ============
// Allows different storage backends (localStorage for web, SecureStore for mobile)

const AUTH_TOKEN_KEY = 'pantopus_auth_token';
const REFRESH_TOKEN_KEY = 'pantopus_refresh_token';

export interface TokenStorage {
  getToken: () => string | null;
  setToken: (token: string) => void | Promise<void>;
  clearToken: () => void | Promise<void>;
  /** Optional: for persistent sessions. If not implemented, 401 will not trigger refresh. */
  getRefreshToken?: () => string | null;
  setRefreshToken?: (token: string) => void | Promise<void>;
  clearRefreshToken?: () => void | Promise<void>;
  saveSession?: (session: AuthSessionUpdate) => Promise<void>;
  clearSession?: () => Promise<void>;
}

export interface AuthSessionUpdate {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: number | null;
  userId?: string | null;
}

export interface AuthRefreshResult {
  status: 'success' | 'invalid' | 'transient';
  accessToken?: string | null;
  code?: string;
  message?: string;
  statusCode?: number;
}

export interface AuthClientEvent {
  type: 'session_refresh_ok' | 'session_refresh_failed' | 'session_invalidated';
  trigger?: string;
  status?: AuthRefreshResult['status'];
  code?: string;
  message?: string;
  statusCode?: number;
  reason?: string;
}

export interface ApiRequestConfig extends HttpRequestConfig {
  // Background polling can opt into warn-level dev logging so transient
  // 5xxs do not trigger framework error overlays.
  suppressDevErrorOverlay?: boolean;
  // A public page's own "is this reader signed in?" read. When the session turns out to have ended it is cleared as
  // usual, but the reader stays on the page instead of being sent to /login (or to the unauthorized hook).
  stayOnUnauthorized?: boolean;
}

// ============ TOKEN-CHANGE EVENT EMITTER ============
// Tiny isomorphic emitter so consumers (e.g. SocketContext) can react to
// token mutations without polling.  Only the subscribe function is exported.

type TokenChangeHandler = (token: string | null) => void;
const _tokenChangeHandlers = new Set<TokenChangeHandler>();
export const AUTH_SESSION_CHANGE_KEY = 'pantopus_auth_session_change';
let _authChangeSequence = 0;

function _emitTokenChange(token: string | null): void {
  if (_isWeb) {
    ++_authChangeSequence;
    cancelPendingWebRefresh();
    try {
      // Other tabs cannot observe httpOnly cookie replacement. Broadcast only
      // a nonsecret change marker, never the token or account identity.
      window.localStorage.setItem(AUTH_SESSION_CHANGE_KEY, `${Date.now()}:${_authChangeSequence}`);
    } catch { /* Session mutation must still complete when storage is disabled. */ }
  }
  for (const handler of _tokenChangeHandlers) {
    try { handler(token); } catch { /* listener must not break caller */ }
  }
}

type SessionBoundRequest = ApiRequestConfig & { _authSessionMarker?: string; _retry?: boolean };

function currentRequestSession(): string {
  let marker = '';
  try { marker = window.localStorage.getItem(AUTH_SESSION_CHANGE_KEY) || ''; } catch {}
  return `${_authChangeSequence}:${marker}`;
}

/**
 * A non-secret marker that changes whenever this browser's signed-in session
 * does (sign-in, sign-out, an account switch, here or in another tab). Caches
 * compare it so data from another session is never read back.
 */
export function authSessionMarker(): string {
  return currentRequestSession();
}

function requestSessionChanged(request?: HttpRequestConfig): boolean {
  const marker = (request as SessionBoundRequest | undefined)?._authSessionMarker;
  return _isWeb && marker !== undefined && marker !== currentRequestSession();
}

/**
 * The rejection of every failed API call. It is an `Error`, so handlers written as
 * `err instanceof Error ? err.message : fallback` show the server's reason instead
 * of their generic fallback. The fields callers read (`code`, `statusCode`, `data`,
 * `validationErrors`, ...) stay on the instance, and `message` stays enumerable so
 * spreads and logs keep it.
 */
export class ApiRequestError extends Error {
  code?: string;
  statusCode?: number;
  [field: string]: unknown;

  constructor(fields: { message: string; [field: string]: unknown }) {
    super(fields.message);
    this.name = 'ApiRequestError';
    Object.assign(this, fields);
    Object.defineProperty(this, 'message', {
      value: fields.message,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
}

function sessionChangedError() {
  return new ApiRequestError({
    message: 'Your account changed. Please try again.',
    code: 'AUTH_SESSION_CHANGED',
    statusCode: 409,
  });
}

/** `NOT_FOUND`, `SLOT_FULL`: a machine code, never user copy. */
function looksLikeMachineCode(value: string): boolean {
  return /^[A-Z][A-Z0-9_]*$/.test(value);
}

/** Plain copy for a failure whose body carries no human message. */
function plainMessageForStatus(status: number | undefined): string {
  if (typeof status !== 'number') return 'Something went wrong. Please try again.';
  if (status >= 500) return 'Something went wrong on our side. Please try again.';
  switch (status) {
    case 403:
      return "You don't have permission to do that.";
    case 404:
      return "We couldn't find what you were looking for.";
    case 409:
      return 'This changed while you were working. Refresh and try again.';
    case 413:
      return 'That file is too large.';
    case 429:
      return 'Too many attempts. Please wait a moment and try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

/**
 * Subscribe to token mutations (set / clear / session apply).
 * Returns an unsubscribe function.
 */
export function onTokenChange(handler: TokenChangeHandler): () => void {
  _tokenChangeHandlers.add(handler);
  return () => { _tokenChangeHandlers.delete(handler); };
}

/** Successful web login replaces httpOnly cookies without returning body tokens. */
export function acceptCookieAuthSession(): void {
  if (!_isWeb || getCookie('pantopus_session') !== '1') return;
  _tokenCache = null;
  _refreshTokenCache = null;
  _emitTokenChange('__session__');
}

// In-memory token cache (always synchronous for interceptor access)
let _tokenCache: string | null = null;
let _refreshTokenCache: string | null = null;

// Default storage: on web, tokens are in httpOnly cookies (AUTH-3.3) so storage
// is a no-op. On mobile/SSR, use in-memory + localStorage fallback.
const defaultStorage: TokenStorage = {
  getToken: () => {
    // Web: token is in httpOnly cookie, not accessible to JS
    if (_isWeb) return null;
    if (_tokenCache) return _tokenCache;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        _tokenCache = localStorage.getItem(AUTH_TOKEN_KEY);
        return _tokenCache;
      } catch {
        return null;
      }
    }
    return null;
  },
  setToken: (token: string) => {
    // Web: token is set as httpOnly cookie by server
    if (_isWeb) return;
    _tokenCache = token;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(AUTH_TOKEN_KEY, token);
      } catch {
        // Keep in-memory token even if persistence fails.
      }
    }
  },
  clearToken: () => {
    // Web: cookie cleared via /logout endpoint
    if (_isWeb) return;
    _tokenCache = null;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.removeItem(AUTH_TOKEN_KEY);
      } catch {
        // no-op
      }
    }
  },
  getRefreshToken: () => {
    if (_isWeb) return null;
    if (_refreshTokenCache) return _refreshTokenCache;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        _refreshTokenCache = localStorage.getItem(REFRESH_TOKEN_KEY);
        return _refreshTokenCache;
      } catch {
        return null;
      }
    }
    return null;
  },
  setRefreshToken: (token: string) => {
    if (_isWeb) return;
    _refreshTokenCache = token;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(REFRESH_TOKEN_KEY, token);
      } catch {
        // Keep in-memory token even if persistence fails.
      }
    }
  },
  clearRefreshToken: () => {
    if (_isWeb) return;
    _refreshTokenCache = null;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.removeItem(REFRESH_TOKEN_KEY);
      } catch {
        // no-op
      }
    }
  },
};

let _storage: TokenStorage = defaultStorage;

// Callback invoked on 401 (e.g. revoke local session, redirect to login)
let _onUnauthorized: (() => void | Promise<void>) | null = null;
let _onAuthEvent: ((event: AuthClientEvent) => void) | null = null;
const isDev = process.env.NODE_ENV !== 'production';

/**
 * True while this page's own "Delete account" waits for its answer. The server
 * ends the session before it answers, so another read's 401 is only handed back
 * to its caller then: the page that asked stays until it knows what came of it.
 */
export const accountDeletion = { pending: false };
const isAccountDeletion = (config: SessionBoundRequest) => config.method === 'delete' && config.url === '/api/users/account';

// Home requests can contain private addresses, access records and postal codes,
// including JSON strings retained for exact retries. Keep the entire exchange
// out of development diagnostics; recursive field redaction cannot cover it.
function isPrivateRequest(url?: string): boolean {
  // Regular and one-off bookings include private appointment details. The
  // management link itself is private, even when there is no request body.
  // Ideas: the request can carry where the person is (docs/product/autopilot-v2/11-finding-things-contract.md, section 5).
  // A Dispatch or Task review names its Home and carries the confirmation for that audience.
  if (/\/api\/(?:dispatch|gigs)\/[^/?#]+\/home-save(?:[/?#]|$)/i.test(url || '')) return true;
  // Mail: what is written in it, and whom and where it is for.
  // Where an order goes, its steps to the door, and the photos of it with their links, seal and place: for the shop and for whoever ordered it.
  // Deals, offers for discussion and take-home pay: a limit, a minimum and what an offer comes to are their owner's alone.
  try { return /^\/api\/(?:(?:homes|ideas|mailbox|public\/book(?:ing)?|ai\/(?:deals|rules))|gigs\/[^/]+\/(?:talks|bid-preview)|(?:businesses\/[^/]+\/)?orders\/[^/]+\/(?:address|delivery(?:-(?:photo|seal))?))(?:\/|$)/.test(new URL(url || '', 'http://localhost').pathname); }
  catch { return true; }
}


function redactSensitive(value: any): any {
  if (!value || typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }

  const sensitiveKeys = new Set([
    'password',
    'newPassword',
    'token',
    'accessToken',
    'refreshToken',
    'authorization',
    // A deal's own terms: a limit, a minimum and travel numbers are their owner's alone.
    'terms',
    'trip',
    // Where a delivery goes, the number of its seal, and how near the address its photo was taken: also in the order itself and in lists of orders.
    'address',
    'seal',
    'proof',
    // A person's own home, as the mailbox's drawers name it.
    'address_line',
  ]);

  const result: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (sensitiveKeys.has(k)) {
      result[k] = '[REDACTED]';
      continue;
    }
    result[k] = typeof v === 'object' ? redactSensitive(v) : v;
  }
  return result;
}

function awaitMaybe<T>(value: T | Promise<T>): Promise<T> {
  return Promise.resolve(value);
}

function emitAuthEvent(event: AuthClientEvent): void {
  if (!_onAuthEvent) return;

  try {
    _onAuthEvent(event);
  } catch {
    // Auth telemetry must not break runtime auth behavior.
  }
}

/**
 * Configure the API client's token storage and auth behavior.
 * Call this once during app initialization.
 *
 * @param storage  - Token storage adapter (get/set/clear)
 * @param onUnauthorized - Called on 401 responses (e.g. navigate to login)
 * @param baseURL  - Override the API base URL (useful for mobile where localhost doesn't work)
 */
export function configureApiClient(options: {
  storage?: TokenStorage;
  onUnauthorized?: () => void | Promise<void>;
  onAuthEvent?: (event: AuthClientEvent) => void;
  baseURL?: string;
  /** Explicitly set the platform so the client uses the correct auth strategy.
   *  'mobile' → Bearer token auth (no CSRF needed).
   *  'web'    → cookie auth + CSRF header.
   *  Defaults to auto-detection via navigator.product. */
  platform?: 'web' | 'mobile';
}): void {
  if (options.storage) _storage = options.storage;
  if (options.onUnauthorized) _onUnauthorized = options.onUnauthorized;
  if (options.onAuthEvent) _onAuthEvent = options.onAuthEvent;
  if (options.baseURL) {
    apiClient.defaults.baseURL = options.baseURL;
  }
  if (options.platform === 'mobile') {
    _isReactNative = true;
    _isWeb = false;
  } else if (options.platform === 'web') {
    _isReactNative = false;
    _isWeb = true;
  }
}

export function getApiBaseUrl(): string {
  // The web client's base is '' (same-origin through the Next proxy, where the
  // session cookie lives); only an unset base falls back to the API host.
  return apiClient.defaults.baseURL ?? API_BASE_URL;
}

/**
 * Auth headers for a raw fetch (e.g. a streaming response), matching the
 * transport the API client uses: on the web the httpOnly session cookie
 * plus the CSRF header for writes, never a Bearer token; elsewhere the
 * stored Bearer token.
 */
export function fetchAuthHeaders(method = 'GET'): Record<string, string> {
  if (_isWeb) {
    // Which build is asking, as every other request says (the assistant's chat stream uses these headers too).
    const headers: Record<string, string> = { 'x-token-transport': 'cookie', 'X-Client-Platform': WEB_BUILD };
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) {
      const csrf = getCookie('pantopus_csrf');
      if (csrf) headers['x-csrf-token'] = csrf;
    }
    return headers;
  }
  const token = _tokenCache || _storage.getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// ============ TOKEN MANAGEMENT ============

export function getAuthToken(): string | null {
  if (_tokenCache) return _tokenCache;
  if (_storage.getToken()) return _storage.getToken();
  // Web: after page refresh _tokenCache is empty, but httpOnly cookies
  // still provide auth via the same-origin proxy. Detect an active session
  // from the JS-readable pantopus_session flag cookie so auth guards don't
  // redirect to login while valid cookies exist.
  if (_isWeb && getCookie('pantopus_session') === '1') return '__session__';
  return null;
}

/**
 * Check if the user has an active session without returning a token string.
 * Preferred for auth guards on web where the actual token is in httpOnly cookies.
 */
export function hasActiveSession(): boolean {
  return getAuthToken() !== null;
}

export function setAuthToken(token: string): void {
  _tokenCache = token; // always update in-memory cache immediately
  _storage.setToken(token);
  _emitTokenChange(token);
}

export function clearAuthToken(): void {
  _tokenCache = null;
  _storage.clearToken();
  if (_storage.clearRefreshToken) {
    _refreshTokenCache = null;
    _storage.clearRefreshToken();
  }
  _emitTokenChange(null);
}

export function setRefreshToken(token: string): void {
  _refreshTokenCache = token;
  if (_storage.setRefreshToken) _storage.setRefreshToken(token);
}

export function getRefreshToken(): string | null {
  if (_refreshTokenCache) return _refreshTokenCache;
  return _storage.getRefreshToken ? _storage.getRefreshToken() : null;
}

export async function applyAuthSession(session: AuthSessionUpdate): Promise<void> {
  _tokenCache = session.accessToken;
  if (session.refreshToken !== undefined) {
    _refreshTokenCache = session.refreshToken ?? null;
  }

  if (_storage.saveSession) {
    await _storage.saveSession(session);
    _emitTokenChange(session.accessToken);
    return;
  }

  const operations: Array<Promise<unknown>> = [
    awaitMaybe(_storage.setToken(session.accessToken)),
  ];

  if (session.refreshToken !== undefined) {
    if (session.refreshToken && _storage.setRefreshToken) {
      operations.push(awaitMaybe(_storage.setRefreshToken(session.refreshToken)));
    } else if (_storage.clearRefreshToken) {
      operations.push(awaitMaybe(_storage.clearRefreshToken()));
    }
  }

  await Promise.all(operations);
  _emitTokenChange(session.accessToken);
}

export async function clearAuthSession(): Promise<void> {
  _tokenCache = null;
  _refreshTokenCache = null;

  if (_storage.clearSession) {
    await _storage.clearSession();
    _emitTokenChange(null);
    return;
  }

  const operations: Array<Promise<unknown>> = [
    awaitMaybe(_storage.clearToken()),
  ];
  if (_storage.clearRefreshToken) {
    operations.push(awaitMaybe(_storage.clearRefreshToken()));
  }
  await Promise.all(operations);
  _emitTokenChange(null);
}

/**
 * Preload token from async storage into memory cache.
 * Call this on app startup (mobile) before any API calls.
 */
export function setTokenCache(token: string | null): void {
  _tokenCache = token;
  _emitTokenChange(token);
}

// ============ CLIENT DEFAULTS ============

const ACCEPT = 'application/json, text/plain, */*';

const clientDefaults: { baseURL: string; timeout: number; headers: HttpHeaders } = {
  // Web: use relative URLs so requests go through the Next.js rewrite
  // proxy (same-origin → cookies sent automatically, no CORS needed).
  // Mobile: use the full backend URL directly.
  baseURL: _isWeb ? '' : API_BASE_URL,
  timeout: 30000,
  headers: {
    Accept: ACCEPT,
    'Content-Type': 'application/json',
  },
};

// ============ STARTUP SESSION RECOVERY (web) ============
// An app document loaded after the 1-hour access cookie expired starts
// POST /api/users/refresh from its first inline script, before this bundle
// arrives (apps/web src/lib/session-refresh.ts). Requests wait for that
// refresh instead of being refused, and a 401 retry shares it as the
// single-flight refresh. When it fails the document is already leaving for
// /session/refresh, which signs out, retries or explains.

type StartupRecovery = { promise?: Promise<AuthRefreshResult>; handedOff?: boolean };
let _startupRecovery: Promise<AuthRefreshResult> | null = null;

function startupRecoveryHandle(): StartupRecovery | undefined {
  if (!_isWeb || typeof window === 'undefined') return undefined;
  return (window as unknown as { __pantopusRecovery?: StartupRecovery }).__pantopusRecovery;
}

function sessionRecoveringError() {
  // No status code: screens keep loading (queries retry) while the page leaves.
  return new ApiRequestError({ message: 'Restoring your session…', code: 'AUTH_SESSION_RECOVERING' });
}

/** Resolves once this page's startup session recovery (if any) has settled. */
async function awaitStartupRecovery(): Promise<void> {
  const pending = _startupRecovery;
  if (!pending) return;
  const result = await pending;
  if (result.status === 'success') return;
  // The document is navigating to the refresh page; keep requests out of its way.
  if (startupRecoveryHandle()?.handedOff) throw sessionRecoveringError();
}

(function adoptStartupRecovery() {
  const early = startupRecoveryHandle()?.promise;
  if (!early) return;
  const pending = early.then(
    (result): AuthRefreshResult => result,
    (): AuthRefreshResult => ({ status: 'transient', message: 'Could not reach the server' }),
  );
  _startupRecovery = pending;
  void pending.then((result) => {
    if (result.status === 'success' || !startupRecoveryHandle()?.handedOff) {
      if (_startupRecovery === pending) _startupRecovery = null;
    }
  });
})();

// ============ EARLY READS (web) ============
// An app document starts its first GET requests from an inline script while
// its scripts download (apps/web src/lib/early-reads.ts). This page's first
// request for the same URL takes that response instead of asking again: once,
// only a successful one, only while it is fresh and only for the session that
// started it. The request and response steps run as for any request. What the
// person changes ends the ones nobody took: they were read before the change.

type EarlyReads = { marker: string; at: number; reads: Record<string, Promise<Response | null> | undefined> };
const EARLY_READ_MAX_AGE_MS = 30_000;

const earlyReads = () => (_isWeb && typeof window !== 'undefined'
  ? (window as unknown as { __pantopusEarly?: EarlyReads }).__pantopusEarly : undefined);

/**
 * A read the page's server made for this document (apps/web components/first-content), whose reply's text is here or
 * still to come: this page's first request for that address takes it as an early read. null leaves the request to the
 * network.
 */
export function handOverRead(address: string, text: Promise<string | null>): void {
  const early = earlyReads();
  if (!early?.reads || early.reads[address]) return;
  early.reads[address] = text
    .then((body) => (body === null ? null : new Response(body, { headers: { 'Content-Type': 'application/json' } })))
    .catch(() => null);
}

function takeEarlyRead(config: HttpRequestConfig): Promise<Response | null> | null {
  const early = earlyReads();
  if (!early?.reads || _authChangeSequence !== 0) return null;
  if ((config.method || 'get').toLowerCase() !== 'get') {
    // A page also posts by itself while it loads; a change follows a tap or a key.
    if (typeof navigator === 'undefined' || navigator.userActivation?.hasBeenActive !== false) early.reads = {};
    return null;
  }
  const url = buildURL(buildFullPath(config.baseURL, config.url), config.params);
  const read = early.reads[url];
  if (!read) return null;
  delete early.reads[url];
  let marker = '';
  try { marker = window.localStorage.getItem(AUTH_SESSION_CHANGE_KEY) || ''; } catch { /* no storage, no marker */ }
  if (marker !== early.marker || Date.now() - early.at > EARLY_READ_MAX_AGE_MS) return null;
  return read;
}

// The network unless an early read answers.
const earlyReadAdapter: HttpAdapter = async (config) => {
  const early = takeEarlyRead(config);
  if (early) {
    const response = await early.catch(() => null);
    if (response?.ok) {
      try {
        const data = await response.json();
        return { data, status: response.status, statusText: response.statusText, headers: responseHeaders(response), config };
      } catch { /* not JSON: ask the network */ }
    }
  }
  return fetchAdapter(config);
};

// Which build is asking, so the server can count old ones (the apps send ios-2.0.7 and android-2.0.9).
const WEB_BUILD = process.env.NEXT_PUBLIC_BUILD_SHA ? `web-${process.env.NEXT_PUBLIC_BUILD_SHA}` : 'web';

// ============ REQUEST STEPS ============
// Every request runs these before it is sent; a failure here is handled as a
// failed request (handleRequestError), as is a retry's.

// Pulse, reinvented: the proof that this reader opened a place relic where it was left (POST /api/reinvented/seals/:id/open
// answers `open: { token, expires_at }`). Sent back as X-Relic-Open on requests to the new Pulse's and Moments' routes
// until it runs out (about half an hour), it lets the reader use what the relic holds; the server stores nothing. One
// at a time: the relic opened last. It is signed for one reader, so it proves nothing for another account.
let _relicOpen: { token: string; expires: number } | null = null;

export function setRelicOpen(proof: { token: string; expires_at: string } | null | undefined): void {
  const expires = proof ? Date.parse(proof.expires_at) : NaN;
  _relicOpen = proof && typeof proof.token === 'string' && Number.isFinite(expires) ? { token: proof.token, expires } : null;
}

async function prepareRequest(config: SessionBoundRequest): Promise<SessionBoundRequest> {
  await awaitStartupRecovery();
  if (requestSessionChanged(config)) throw sessionChangedError();
  if (_isWeb) config._authSessionMarker = currentRequestSession();
  const headers = (config.headers ??= {});
  if (_isWeb) {
    // Web: auth token is in httpOnly cookie, sent automatically via
    // same-origin proxy. Tell backend not to include tokens in JSON body.
    setHeader(headers, 'x-token-transport', 'cookie');
    setHeader(headers, 'X-Client-Platform', WEB_BUILD);
    // Attach CSRF token for mutating requests.
    const method = (config.method || '').toUpperCase();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const csrf = getCookie('pantopus_csrf');
      if (csrf) {
        setHeader(headers, 'x-csrf-token', csrf);
      }
    }
  } else {
    // Mobile / SSR: use Bearer token from storage
    const token = _tokenCache || _storage.getToken();
    if (token) {
      setHeader(headers, 'Authorization', `Bearer ${token}`);
    }
  }

  if (_relicOpen) {
    if (_relicOpen.expires <= Date.now()) _relicOpen = null;
    else if (/^\/api\/(reinvented|moments)(\/|\?|$)/.test(config.url || '')) setHeader(headers, 'X-Relic-Open', _relicOpen.token);
  }

  if (isDev && !isPrivateRequest(config.url)) {
    console.info('[API request]', {
      method: config.method?.toUpperCase(),
      url: `${config.baseURL || ''}${config.url || ''}`,
      params: redactSensitive(config.params),
      data: redactSensitive(config.data),
    });
  }

  return config;
}

// ============ TOKEN REFRESH MUTEX ============
// Prevents concurrent 401 responses from triggering parallel refresh attempts.
// The first 401 starts the refresh; subsequent 401s wait for the same promise.
let _refreshPromise: Promise<AuthRefreshResult> | null = null;
let _webRefreshController: AbortController | null = null;

function cancelPendingWebRefresh(): void {
  if (!_isWeb) return;
  _webRefreshController?.abort();
  _webRefreshController = null;
  _refreshPromise = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === AUTH_SESSION_CHANGE_KEY || event.key === null) cancelPendingWebRefresh();
  });
}

async function doTokenRefresh(): Promise<AuthRefreshResult> {
  // On web, the refresh token is in an httpOnly cookie sent automatically
  // via same-origin proxy. On mobile, it's in the in-memory / storage cache.
  const refreshToken = _isWeb ? 'cookie' : getRefreshToken();
  if (!refreshToken) {
    return { status: 'invalid', message: 'No refresh token available' };
  }

  // Use relative URL on web (same-origin proxy), absolute on mobile.
  // A bare request (no request steps, no early reads) avoids the 401
  // handling recursing on the refresh itself.
  const baseURL = _isWeb ? '' : (apiClient.defaults.baseURL || API_BASE_URL);
  const headers: Record<string, string> = { Accept: ACCEPT, 'Content-Type': 'application/json' };
  if (_isWeb) headers['x-token-transport'] = 'cookie';
  const controller = _isWeb ? new AbortController() : null;
  if (controller) _webRefreshController = controller;
  const sessionMarker = _isWeb ? currentRequestSession() : null;

  try {
    const { data } = await dispatchRequest({
      method: 'post',
      url: `${baseURL}/api/users/refresh`,
      data: _isWeb ? {} : { refreshToken },
      headers,
      timeout: 10000,
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (_isWeb && sessionMarker !== currentRequestSession()) {
      return { status: 'transient', code: 'AUTH_SESSION_CHANGED', message: 'Account changed during refresh' };
    }
    const newAccess = (data as any)?.accessToken ?? (data as any)?.access_token;
    const newRefresh = (data as any)?.refreshToken ?? (data as any)?.refresh_token;
    const expiresAt = (data as any)?.expiresAt ?? (data as any)?.expires_at;

    if (newAccess) {
      await applyAuthSession({
        accessToken: newAccess,
        refreshToken: newRefresh ?? refreshToken,
        expiresAt,
      });
      return { status: 'success', accessToken: newAccess };
    }

    // Web: tokens are in httpOnly cookies (not in JSON body). A successful
    // response (ok: true) means cookies were refreshed — return sentinel.
    if (_isWeb && (data as any)?.ok) {
      return { status: 'success', accessToken: '__session__' };
    }

    return {
      status: 'invalid',
      message: 'Refresh response did not contain a usable session',
    };
  } catch (error) {
    if (error instanceof HttpError) {
      const statusCode = error.response?.status;
      const responseData: any = error.response?.data;
      const message = responseData?.error || responseData?.message || error.message;
      const code = responseData?.code;

      if (statusCode === 400 || statusCode === 401) {
        return { status: 'invalid', statusCode, code, message };
      }

      return { status: 'transient', statusCode, code, message };
    }

    return {
      status: 'transient',
      message: error instanceof Error ? error.message : 'Failed to refresh session',
    };
  } finally {
    if (_webRefreshController === controller) _webRefreshController = null;
  }
}

export async function refreshAuthSession(options?: { trigger?: string }): Promise<AuthRefreshResult> {
  const trigger = options?.trigger ?? 'manual';
  // The page's startup recovery is this page's refresh while it runs.
  if (_startupRecovery) return _startupRecovery;

  if (!_refreshPromise) {
    const sessionMarker = _isWeb ? currentRequestSession() : null;
    const pending: Promise<AuthRefreshResult> = doTokenRefresh().then(
      (result) => {
        if (_refreshPromise === pending) _refreshPromise = null;
        if (_isWeb && sessionMarker !== currentRequestSession()) {
          return { status: 'transient' as const, code: 'AUTH_SESSION_CHANGED', message: 'Account changed during refresh' };
        }
        if (result.status === 'success') {
          emitAuthEvent({
            type: 'session_refresh_ok',
            trigger,
            status: result.status,
          });
        } else {
          emitAuthEvent({
            type: 'session_refresh_failed',
            trigger,
            status: result.status,
            code: result.code,
            message: result.message,
            statusCode: result.statusCode,
          });
        }
        return result;
      },
      (error) => {
        if (_refreshPromise === pending) _refreshPromise = null;
        throw error;
      }
    );
    _refreshPromise = pending;
  }
  return _refreshPromise;
}

// ============ RESPONSE STEPS ============
// A response that arrived (2xx, or any status the request's validateStatus
// accepts) goes through handleResponse. Every failure goes through
// handleRequestError: the request steps', the network's and a status's.

function handleResponse<T>(response: HttpResponse<T>): HttpResponse<T> {
  if (requestSessionChanged(response.config)) throw sessionChangedError();
  noteMarks(response.config.url || '', response.data, currentRequestSession());
  if (isDev && !isPrivateRequest(response.config.url)) {
    console.info('[API response]', {
      status: response.status,
      url: `${response.config.baseURL || ''}${response.config.url || ''}`,
      data: redactSensitive(response.data),
    });
  }
  return response;
}

/** `Retry-After` in seconds, when the server gave one as a number. */
function retryAfterSeconds(response?: HttpResponse): number | undefined {
  const value = Object.entries(response?.headers ?? {}).find(([name]) => name.toLowerCase() === 'retry-after')?.[1];
  const seconds = Number(value);
  return value != null && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

type RequestFailure = { code?: string; message?: string; config?: SessionBoundRequest; response?: HttpResponse };

async function handleRequestError(failure: unknown): Promise<HttpResponse> {
  const error = failure as RequestFailure;
  if (error.code === 'AUTH_SESSION_CHANGED') return Promise.reject(error);
  const originalRequest = error.config;
  if (requestSessionChanged(originalRequest)) return Promise.reject(sessionChangedError());
  let refreshResult: AuthRefreshResult | null = null;
  let didInvalidateSession = false;

  // Handle 401 Unauthorized — try refresh token first for persistent sessions
  if (error.response?.status === 401 && originalRequest && !originalRequest._retry
    && (!accountDeletion.pending || isAccountDeletion(originalRequest))) {
    const reqUrl = originalRequest.url || '';
    // Only skip refresh-and-retry for actual auth endpoints whose 401s are
    // expected (wrong credentials, expired codes, etc.). Use exact path
    // suffixes to avoid false positives like /login-history or /login-stats.
    const AUTH_ENDPOINT_SUFFIXES = [
      '/login',
      '/register',
      '/refresh',
      '/logout',
      '/oauth/callback',
      '/oauth/token',
    ];
    const normalizedUrl = reqUrl.split('?')[0];
    const isAuthEndpoint = AUTH_ENDPOINT_SUFFIXES.some(
      (suffix) => normalizedUrl === suffix || normalizedUrl.endsWith(suffix)
    );
    if (!isAuthEndpoint) {
      const refreshToken = getRefreshToken();
      // On web, refresh token is in httpOnly cookie (getRefreshToken returns null)
      // but doTokenRefresh will send it via withCredentials.
      // A logged-out web request must not refresh and invalidate the session
      // again: that can remount private readers and repeat the same 401 loop.
      // The session flag still permits recovery when only access has expired.
      const canRefresh = _isWeb
        ? hasActiveSession()
        : (refreshToken && _storage.getRefreshToken);
      if (canRefresh) {
        try {
          // Mutex: reuse in-flight refresh promise or start a new one
          refreshResult = await refreshAuthSession({ trigger: 'response_401' });
          if (requestSessionChanged(originalRequest)) return Promise.reject(sessionChangedError());
          if (refreshResult.status === 'success' && refreshResult.accessToken) {
            originalRequest._retry = true;
            // On web, auth is via httpOnly cookies — don't set a Bearer header.
            // On mobile, set the new access token.
            if (!_isWeb && originalRequest.headers) {
              setHeader(originalRequest.headers, 'Authorization', `Bearer ${refreshResult.accessToken}`);
            }
            // Not awaited: the retry's own failure reaches the caller as it is.
            return request(originalRequest);
          }
        } catch {
          // Refresh threw unexpectedly — fall through to clear and redirect
          if (!requestSessionChanged(originalRequest)) _refreshPromise = null;
        }
      }
      if (requestSessionChanged(originalRequest)) return Promise.reject(sessionChangedError());
      if (refreshResult?.status === 'invalid') {
        didInvalidateSession = true;
        emitAuthEvent({
          type: 'session_invalidated',
          trigger: 'response_401',
          reason: refreshResult.code || 'refresh_invalid',
          code: refreshResult.code,
          message: refreshResult.message,
          statusCode: refreshResult.statusCode,
        });
        if ((originalRequest as ApiRequestConfig).stayOnUnauthorized) {
          await clearAuthSession();
        } else if (_onUnauthorized) {
          try {
            await _onUnauthorized();
          } catch {
            // Unauthorized hooks are for cleanup/navigation only; they must
            // not replace the original API error observed by the caller.
          } finally {
            // Run after the hook so consumers can still read tokens for best-effort server logout.
            if (!requestSessionChanged(originalRequest)) await clearAuthSession();
          }
        } else if (typeof window !== 'undefined' && window.location) {
          await clearAuthSession();
          const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
          window.location.href = `/login?redirectTo=${encodeURIComponent(returnTo)}`;
        } else {
          await clearAuthSession();
        }
      } else if (refreshResult?.status === 'transient') {
        // The refresh endpoint is temporarily unreachable (5xx, timeout, network).
        // The session may still be valid — don't clear it, but emit an event so
        // consumers know the 401 could not be resolved by refresh.
        emitAuthEvent({
          type: 'session_refresh_failed',
          trigger: 'response_401',
          status: 'transient',
          code: refreshResult.code,
          message: refreshResult.message,
          statusCode: refreshResult.statusCode,
        });
      }
    }
  }

  const responseData: any = error.response?.data;
  const detailsRaw: any = responseData?.details;
  const validationDetails: Array<{ field: string; message: string; code?: string }> = Array.isArray(detailsRaw)
    ? detailsRaw
        .map((detail: any) => {
          if (typeof detail === 'string') {
            return { field: '', message: detail };
          }
          if (detail?.message) {
            return {
              field: detail?.field || '',
              message: detail.message,
              code: detail?.code,
            };
          }
          return null as null;
        })
        .filter((detail): detail is { field: string; message: string; code?: string } => Boolean(detail))
    : [];

  const validationErrors: string[] = Array.isArray(detailsRaw)
    ? detailsRaw
        .map((detail: any) => {
          if (typeof detail === 'string') return detail;
          if (detail?.field && detail?.message) return `${detail.field}: ${detail.message}`;
          if (detail?.message) return detail.message;
          return null;
        })
        .filter(Boolean)
    : [];

  const isValidationError = error.response?.data?.error === 'Validation failed';
  const status = error.response?.status;
  const requestUrl = `${error.config?.baseURL || ''}${error.config?.url || ''}`;
  const isNetworkError = !error.response;
  // Newer endpoints separate their stable recovery code from human copy.
  // Keep the legacy error-field fallback for older response envelopes.
  const errorCode = typeof responseData?.code === 'string' ? responseData.code
    : typeof responseData?.error === 'string' ? responseData.error : error.code;
  const userFacingMessage = typeof responseData?.message === 'string' ? responseData.message : '';
  const machineError = typeof responseData?.error === 'string' ? responseData.error : '';
  // Transport and proxy failures carry no API envelope. Screens show this
  // message, so use plain copy rather than the transport's "Request failed with status
  // code 500" or the request URL; the dev log below keeps the status and URL.
  const transportMessage = error.code === 'ERR_CANCELED'
    ? error.message
    : isNetworkError
      ? 'Network error. Please check your connection and try again.'
      : plainMessageForStatus(status);
  // A bare `error` field is shown only when it reads as copy: machine codes
  // (`NOT_FOUND`) and 5xx internals (driver or provider text) get plain copy.
  // A 503's text is the backend's deliberate "try again" wording, so it stays.
  // `message` is the backend's deliberate user-facing field and always wins.
  const isServerInternal = typeof status === 'number' && status >= 500 && status !== 503;
  const readableMachineError = machineError && !looksLikeMachineCode(machineError) && !isServerInternal
    ? machineError
    : '';
  // The website is released before the server: an address the server doesn't have yet is new, not the person's mistake.
  const serverBehind = status === 404 && machineError === 'Route not found';
  const errorMessage = isValidationError && validationErrors.length > 0
    ? validationErrors[0]
    : serverBehind ? 'This isn’t ready yet. Please try again in a little while.' : (
        userFacingMessage ||
        readableMachineError ||
        transportMessage ||
        'An error occurred'
      );

  if (isDev && !isPrivateRequest(error.config?.url)) {
    let responseSafe: unknown;
    try {
      responseSafe = redactSensitive(error.response?.data);
    } catch {
      responseSafe = error.response?.data ?? null;
    }
    const logPayload = {
      status: status ?? null,
      url: requestUrl || null,
      message: String(errorMessage || 'An error occurred'),
      code: error.code ?? null,
      networkError: isNetworkError,
      response: responseSafe,
    };
    const suppressDevErrorOverlay = Boolean(error.config?.suppressDevErrorOverlay);
    // console.error triggers red error overlays in Expo/RN and Next.js.
    // Background polling can opt into warn-level logging so transient 5xxs
    // do not take over the screen during normal app use.
    if (status && status >= 500 && !suppressDevErrorOverlay) {
      console.error('[API error]', logPayload);
    } else {
      console.warn('[API error]', logPayload);
    }
  }

  return Promise.reject(new ApiRequestError({
    message: errorMessage,
    code: errorCode,
    statusCode: status,
    retryAfter: retryAfterSeconds(error.response),
    data: error.response?.data,
    validationErrors,
    validationDetails,
    authRefreshStatus: refreshResult?.status,
    authRefreshCode: refreshResult?.code,
    authRefreshStatusCode: refreshResult?.statusCode,
    authInvalidated: didInvalidateSession,
  }));
}

// ============ CLIENT ============
// `apiClient.get/post/put/patch/delete/request` resolve to `{ data, status,
// headers }` and reject with an ApiRequestError, as the axios instance did.

/** The request's settings over the client's; its own headers win, by name in any case. */
function withDefaults(config: ApiRequestConfig): SessionBoundRequest {
  return {
    ...config,
    method: (config.method || 'get').toLowerCase(),
    baseURL: config.baseURL !== undefined ? config.baseURL : clientDefaults.baseURL,
    timeout: config.timeout !== undefined ? config.timeout : clientDefaults.timeout,
    headers: mergeHeaders(clientDefaults.headers, config.headers),
  };
}

async function request<T = any>(config: ApiRequestConfig): Promise<HttpResponse<T>> {
  const merged = withDefaults(config);
  let response: HttpResponse<T>;
  try {
    response = await dispatchRequest(await prepareRequest(merged), merged.adapter || earlyReadAdapter);
  } catch (error) {
    return handleRequestError(error);
  }
  return handleResponse(response);
}

const bodyOf = (config?: ApiRequestConfig) =>
  config && Object.prototype.hasOwnProperty.call(config, 'data') ? config.data : undefined;

const apiClient = {
  defaults: clientDefaults,
  request,
  get: <T = any>(url: string, config?: ApiRequestConfig) =>
    request<T>({ ...config, method: 'get', url, data: bodyOf(config) }),
  delete: <T = any>(url: string, config?: ApiRequestConfig) =>
    request<T>({ ...config, method: 'delete', url, data: bodyOf(config) }),
  post: <T = any>(url: string, data?: any, config?: ApiRequestConfig) =>
    request<T>({ ...config, method: 'post', url, data }),
  put: <T = any>(url: string, data?: any, config?: ApiRequestConfig) =>
    request<T>({ ...config, method: 'put', url, data }),
  patch: <T = any>(url: string, data?: any, config?: ApiRequestConfig) =>
    request<T>({ ...config, method: 'patch', url, data }),
};

export default apiClient;

// ============ HELPER FUNCTIONS ============

export async function apiRequest<T = any>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
  url: string,
  data?: any,
  config?: ApiRequestConfig
): Promise<T> {
  const profilePage = typeof url === 'string' && url.startsWith('/api/profile-page');
  const response = await apiClient.request<T>({
    method,
    url,
    data,
    ...config,
    ...(profilePage ? { headers: { ...(config?.headers as Record<string, string> | undefined), [PROFILE_PARTS_HEADER]: PROFILE_PARTS } } : {}),
  });
  return response.data;
}

/**
 * Asks Add Home's suggestions, Property details, the Home's value and Place for the new record words
 * (backend/services/recordVocabulary.js). Older servers ignore it, so readers take both vocabularies.
 */
export const RECORD_VOCABULARY = { vocabulary: '2' };

export async function get<T = any>(
  url: string,
  params?: any,
  config?: ApiRequestConfig
): Promise<T> {
  return apiRequest<T>('GET', url, undefined, { ...config, params });
}

export async function post<T = any>(
  url: string,
  data?: any,
  config?: ApiRequestConfig
): Promise<T> {
  return apiRequest<T>('POST', url, data, config);
}

/** POST with no body (e.g. like, save). Bypasses shared apiRequest to avoid any body/formData code path. */
export async function postNoBody<T = any>(url: string): Promise<T> {
  const response = await apiClient.request<T>({
    method: 'POST',
    url,
    data: undefined,
  });
  return response.data;
}

export async function put<T = any>(
  url: string,
  data?: any,
  config?: ApiRequestConfig
): Promise<T> {
  return apiRequest<T>('PUT', url, data, config);
}

export async function del<T = any>(
  url: string,
  data?: any,
  config?: ApiRequestConfig
): Promise<T> {
  return apiRequest<T>('DELETE', url, data, config);
}

export async function patch<T = any>(
  path: string,
  data?: any,
  config?: ApiRequestConfig
): Promise<T> {
  return apiRequest<T>('PATCH', path, data, config);
}


// ============ FILE UPLOAD HELPER ============

export async function uploadFile<T = any>(
  url: string,
  file: File,
  additionalData?: Record<string, any>,
  config?: ApiRequestConfig
): Promise<T> {
  const formData = new FormData();
  formData.append('file', file);

  if (additionalData && typeof additionalData === 'object' && !Array.isArray(additionalData)) {
    Object.entries(additionalData).forEach(([key, value]: [string, any]) => {
      if (value === undefined || value === null) return;
      try {
        const str =
          typeof value === 'object'
            ? (() => {
                try {
                  return JSON.stringify(value);
                } catch {
                  return String(value);
                }
              })()
            : String(value);
        formData.append(key, str);
      } catch {
        // skip malformed entries
      }
    });
  }

  const response = await apiClient.post<T>(url, formData, {
    ...config,
    headers: {
      'Content-Type': 'multipart/form-data',
      ...config?.headers,
    },
  });

  return response.data;
}
