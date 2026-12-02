// ============================================================
// Access-token check on this server (Instant Screens contract §8, founder decision 4 "choice 5").
//
// A token is accepted here, without asking Supabase Auth, only when all of these hold:
//   * its signature verifies: the project's published JWKS for asymmetric signing keys (the default for new
//     projects), or SUPABASE_JWT_SECRET for a project still on the legacy shared secret;
//   * it hasn't expired, its audience is `authenticated`, its issuer is this project's Auth
//     (`<SUPABASE_URL>/auth/v1`, or SUPABASE_JWT_ISSUER), and it names a signed-in user and a session;
//   * our own session registry (AuthSession) has a row for that session. The registry stays the authority on
//     sign-outs: callers still apply checkSessionPolicy (revocation with its 15-second cache, the
//     sessions_valid_after watermark), exactly as after getUser.
// An authentic token past its expiry is refused for authentication (Supabase refuses it as well).
// Only the logout route may use its verified signature to revoke that same registry session.
// Anything this check
// can't decide goes to Supabase's getUser as before: a malformed token, an unknown key id, a JWKS outage, a
// secret-signed token without SUPABASE_JWT_SECRET, a session without a registry row. A failed registry read
// answers busy: the registry decides sign-outs, so getUser can't stand in for it.
// AUTH_LOCAL_JWT=off sends every token to getUser.
// ============================================================

const { jwtVerify, createRemoteJWKSet, createLocalJWKSet, decodeProtectedHeader, errors } = require('jose');
const authSessionService = require('./authSessionService');
const logger = require('../utils/logger');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ASYMMETRIC_ALGS = ['ES256', 'ES384', 'ES512', 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'EdDSA'];

function issuer() {
  if (process.env.SUPABASE_JWT_ISSUER) return process.env.SUPABASE_JWT_ISSUER;
  return `${String(process.env.SUPABASE_URL || '').replace(/\/+$/, '')}/auth/v1`;
}

let _jwks = null;
let _jwksUrl = null;
function projectJwks() {
  const url = `${issuer()}/.well-known/jwks.json`;
  if (!_jwks || _jwksUrl !== url) {
    // Keys are kept 10 minutes; an unknown key id refetches at most every 30 s (a rotation is picked up then).
    _jwks = createRemoteJWKSet(new URL(url), { timeoutDuration: 3000, cooldownDuration: 30_000, cacheMaxAge: 10 * 60_000 });
    _jwksUrl = url;
  }
  return _jwks;
}

// The project's published keys as verifyLocally last fetched them. Read here, never fetched here.
let _heldKeys = null;
let _heldKeysJson = null;
function heldProjectKeys() {
  if (!_jwks || _jwksUrl !== `${issuer()}/.well-known/jwks.json`) return null;
  const jwks = _jwks.jwks();
  if (!jwks || !Array.isArray(jwks.keys) || jwks.keys.length === 0) return null;
  const json = JSON.stringify(jwks);
  if (json !== _heldKeysJson) {
    _heldKeys = createLocalJWKSet(jwks);
    _heldKeysJson = json;
  }
  return _heldKeys;
}

/**
 * Whether `token` was signed by this project's Auth for a signed-in user, decided only with keys this process already
 * holds (SUPABASE_JWT_SECRET, or the published keys verifyLocally last fetched): no network call and no registry read.
 * An authentic token past its expiry still counts, as an app is about to refresh it. For budgets, never for access.
 * @returns {Promise<boolean|null>} null when this process holds no key that could decide (the published keys not
 *   fetched yet and no shared secret, or AUTH_LOCAL_JWT=off).
 */
async function signedWithHeldKeys(token) {
  if (String(process.env.AUTH_LOCAL_JWT || '').toLowerCase() === 'off') return null;
  let header;
  try {
    header = decodeProtectedHeader(token);
  } catch {
    return false;
  }
  let key;
  let algorithms;
  if (header.alg === 'HS256' && process.env.SUPABASE_JWT_SECRET) {
    key = new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET);
    algorithms = ['HS256'];
  } else if (header.alg === 'HS256' || ASYMMETRIC_ALGS.includes(header.alg)) {
    // A project that publishes keys signs with them; without them or a shared secret, nothing here can decide.
    const published = heldProjectKeys();
    if (!published) return null;
    if (header.alg === 'HS256') return false;
    key = published;
    algorithms = ASYMMETRIC_ALGS;
  } else {
    return false;
  }
  try {
    await jwtVerify(token, key, { issuer: issuer(), audience: 'authenticated', algorithms });
    return true;
  } catch (err) {
    // The signature, issuer and audience were checked before the expiry.
    return err instanceof errors.JWTExpired && err.claim === 'exp';
  }
}

// Each reason to ask Supabase is logged once per process, so staging shows why the local check isn't used.
const loggedReasons = new Set();
function undecided(reason) {
  if (!loggedReasons.has(reason)) {
    loggedReasons.add(reason);
    logger.info('auth.local_jwt_undecided', { reason });
  }
  return { status: 'undecided', reason };
}

/** @returns {Promise<{status:'valid', claims:object, mode:string}|{status:'expired'}|{status:'undecided', reason:string}>} */
async function verifyLocally(token, { allowExpiredForRevocation = false } = {}) {
  if (String(process.env.AUTH_LOCAL_JWT || '').toLowerCase() === 'off') return undecided('off');
  let header;
  try {
    header = decodeProtectedHeader(token);
  } catch {
    return { status: 'undecided', reason: 'malformed' };
  }
  let key;
  let algorithms;
  let mode;
  if (ASYMMETRIC_ALGS.includes(header.alg)) {
    key = projectJwks();
    algorithms = ASYMMETRIC_ALGS;
    mode = 'jwks';
  } else if (header.alg === 'HS256') {
    const secret = process.env.SUPABASE_JWT_SECRET;
    if (!secret) return undecided('no_shared_secret');
    key = new TextEncoder().encode(secret);
    algorithms = ['HS256'];
    mode = 'shared_secret';
  } else {
    return undecided(`alg_${header.alg}`);
  }
  try {
    const { payload } = await jwtVerify(token, key, { issuer: issuer(), audience: 'authenticated', algorithms });
    if (payload.role !== 'authenticated' || !UUID.test(String(payload.sub || '')) || !UUID.test(String(payload.session_id || ''))) {
      return undecided('claims');
    }
    return { status: 'valid', claims: payload, mode };
  } catch (err) {
    // The signature verified before the expiry was read, so the token is authentic and past its time.
    if (err instanceof errors.JWTExpired) {
      // A signed expired token can revoke only its own registry session. It
      // must never authenticate an ordinary request or open a connection.
      const payload = err.payload;
      if (allowExpiredForRevocation && err.claim === 'exp' && payload?.role === 'authenticated'
          && UUID.test(String(payload.sub || '')) && UUID.test(String(payload.session_id || ''))) {
        return { status: 'valid', claims: payload, mode };
      }
      return { status: 'expired' };
    }
    return undecided(err?.code || err?.name || 'verify_failed');
  }
}

let loggedActive = false;

/**
 * Verify an access token. `authClient` is the Supabase client whose getUser decides when this server can't.
 * `onLocalClaims(claims)`, when given, hears the claims of a token whose signature verified here, before the
 * registry read, so a caller can start its own reads for that user alongside it. The token is not accepted yet.
 * @returns {Promise<{ok:true, via:'local'|'supabase', user:{id:string, email:string|null, emailConfirmed:boolean|null}}
 *   |{ok:false, reason:'invalid'|'busy', error?:object}>}
 */
async function verifyAccessToken(token, { authClient, allowExpiredForRevocation = false, onLocalClaims = null }) {
  const local = await verifyLocally(token, { allowExpiredForRevocation });
  if (local.status === 'expired') return { ok: false, reason: 'invalid' };
  if (local.status === 'valid') {
    if (onLocalClaims) onLocalClaims(local.claims);
    let state;
    try {
      state = await authSessionService.getSessionStateCached(local.claims.session_id);
    } catch (error) {
      if (error.authBusy) return { ok: false, reason: 'busy', error };
      throw error;
    }
    if (state.known) {
      if (!loggedActive) {
        loggedActive = true;
        logger.info('auth.local_jwt_active', { mode: local.mode });
      }
      return {
        ok: true,
        via: 'local',
        user: { id: local.claims.sub, email: local.claims.email || null, emailConfirmed: null },
      };
    }
  }

  const { data, error } = await authClient.auth.getUser(token);
  if (error && authSessionService.isAuthServiceBusy(error)) return { ok: false, reason: 'busy', error };
  if (error || !data?.user) return { ok: false, reason: 'invalid', error };
  return {
    ok: true,
    via: 'supabase',
    // Supabase leaves email_confirmed_at out of the user while the address is unconfirmed: absent is not confirmed.
    user: { id: data.user.id, email: data.user.email, emailConfirmed: Boolean(data.user.email_confirmed_at) },
  };
}

module.exports = { verifyAccessToken, verifyLocally, signedWithHeldKeys };
