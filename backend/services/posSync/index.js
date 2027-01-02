'use strict';

/**
 * POS live sync (Wave D, pillar 3): connecting a business to Square, Shopify or Stripe Products, keeping its catalog
 * and stock in step, and letting it go.
 *
 * Connecting Square or Shopify takes three steps, so nobody can attach somebody else's account to a business:
 *  1. `startConnect` (signed in, catalog.manage): a `state` good for ten minutes, signed by this server, that names
 *     the business, the person, the provider, the shop and where the browser goes back to; and the provider's address.
 *  2. `handleCallback` (the provider sends the browser back; nobody is signed in here): the state is checked and used
 *     up, the code is exchanged, and the tokens wait, sealed, on the business's row under a one-time ticket. The
 *     browser goes back to the web or the app with that ticket. Nothing is connected yet.
 *  3. `finishConnect` (signed in again, catalog.manage, the same person who started): only now does the connection
 *     go live and the first sync start. A person talked into approving a link someone else made comes back signed in
 *     as themselves, so their account is never attached to the other's business.
 *
 * A provider that is down never breaks anything else: a sync that fails is recorded on the connection and retried by
 * the next webhook or "Sync now".
 */

const crypto = require('node:crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const tokenCrypto = require('./tokenCrypto');
const connections = require('./connections');
const engine = require('./syncEngine');
const registerPlace = require('./registerPlace');
const square = require('./squareProvider');
const shopify = require('./shopifyProvider');
const stripeProducts = require('./stripeProductsProvider');
const { PROVIDERS, LABELS, PosError, notConfigured, notConnected, needsReauth, safeSyncError, hosted } = require('./shared');

const OAUTH = { square, shopify };
const STATE_MS = 10 * 60 * 1000;
const DEBOUNCE_MS = 3000;
const APP_RETURN = 'pantopus://pos-connected';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const sameText = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ── The signed state ─────────────────────────────────────────

// States already handed back (by nonce, until they would have run out anyway), so one can't be used twice here.
const usedStates = new Map();

function signState(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', tokenCrypto.derivedKey('oauth-state')).update(body).digest('base64url');
  return `${body}.${mac}`;
}

/** The payload of a state this server signed (expired or not); null for anything else. */
function readState(value) {
  if (typeof value !== 'string' || value.length > 1500 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const [body, mac] = value.split('.');
  let key;
  try { key = tokenCrypto.derivedKey('oauth-state'); } catch (_) { return null; }
  const expected = crypto.createHmac('sha256', key).update(body).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload && UUID.test(payload.b) && UUID.test(payload.a) && Object.hasOwn(OAUTH, payload.p) && typeof payload.n === 'string'
      && Number.isFinite(payload.e) ? payload : null;
  } catch (_) { return null; }
}

/** Pantopus's own web addresses; the first is the default. */
function ownOrigins() {
  const clean = (value) => String(value || '').trim().replace(/\/+$/, '');
  const own = [clean(process.env.APP_URL), ...String(process.env.APP_URLS || '').split(',').map(clean)].filter(Boolean);
  // A hosted server with none set sends nobody anywhere; only a computer on a desk falls back to its own web.
  if (own.length) return own;
  return hosted() ? [] : ['http://localhost:3000'];
}

/** Where the browser goes after the provider: the web dashboard or the app, with what happened (addendum S2). */
function backTo(state, result, { code = null, message = null, ticket = null } = {}) {
  if (state.r === 'a') {
    const query = new URLSearchParams({ business_id: state.b, provider: state.p, result, ...(ticket ? { ticket } : {}), ...(code ? { code, message: message || 'That did not finish. Please try again.' } : {}) });
    return `${APP_RETURN}?${query}`;
  }
  const origin = ownOrigins().includes(state.o) ? state.o : ownOrigins()[0];
  if (!origin) return null;
  const query = new URLSearchParams({ tab: 'catalog', pos: result, provider: state.p, ...(ticket ? { ticket } : {}), ...(code ? { code } : {}) });
  return `${origin}/app/businesses/${state.b}/dashboard?${query}`;
}

// ── A connect waiting to be finished ─────────────────────────

const pendingBound = (businessUserId, provider, field) => `${businessUserId}:${provider}:pending_${field}`;

/**
 * Gives back a token nobody is going to use (a connect that was never finished, was replaced, or was refused). Only
 * where one token can be dropped by itself: Square. Dropping Shopify's would uninstall the app for the business that
 * has the shop connected. Not waited for and never throws.
 */
function giveBack(businessUserId, provider, pending) {
  if (provider !== 'square' || !pending?.access || !square.configured()) return;
  let accessToken;
  try { accessToken = tokenCrypto.decrypt(pending.access, pendingBound(businessUserId, provider, 'access')); } catch (_) { return; }
  square.revoke(accessToken, null, { onlyThisToken: true }).catch((err) => {
    logger.warn('posSync.pending_not_given_back', { provider, code: err.code || null });
  });
}

/** Takes an unfinished connect off the row (when it is still the one read) and gives its token back. Never throws. */
async function dropPending(row) {
  try {
    const { pending, ...rest } = connections.stateOf(row);
    if (!pending) return row;
    const next = await connections.patchIfUnchanged(row, { state: rest });
    if (!next) return row;
    giveBack(row.business_user_id, row.provider, pending);
    return next;
  } catch (err) {
    logger.warn('posSync.pending_not_dropped', { connectionId: row?.id, error: err.message });
    return row;
  }
}

/** Drops a parked connect when its ten minutes are up, without waiting for anyone to look at the business again. */
function dropPendingLater(businessUserId, provider, ticketHash) {
  const timer = setTimeout(async () => {
    const row = await connections.read(businessUserId, provider).catch(() => null);
    if (row && connections.stateOf(row).pending?.ticket === ticketHash) await dropPending(row);
  }, STATE_MS + 5000);
  if (typeof timer.unref === 'function') timer.unref();
}

// ── Reading ──────────────────────────────────────────────────

function providerOf(key) {
  if (!PROVIDERS.includes(key)) throw new PosError('NOT_FOUND', 'Not found', { status: 404 });
  return key;
}

/** Every provider as this business sees it (addendum S1), in a fixed order. */
async function listFor(businessUserId) {
  const [rows, account] = await Promise.all([connections.list(businessUserId), stripeProducts.accountOf(businessUserId).catch(() => null)]);
  const byProvider = new Map(rows.map((row) => [row.provider, row]));
  // A connect nobody finished in time and the timer missed (the server restarted): its sealed tokens don't stay.
  for (const row of rows) {
    const { pending } = connections.stateOf(row);
    if (pending && !(pending.until > Date.now())) byProvider.set(row.provider, await dropPending(row));
  }
  return Promise.all(PROVIDERS.map(async (provider) => {
    const row = byProvider.get(provider) || null;
    const configured = provider === 'stripe_products' ? Boolean(account) : OAUTH[provider].configured();
    const place = await registerPlace.view(row);
    return {
      ...connections.view(provider, row, {
        configured,
        unavailableReason: provider === 'stripe_products' ? 'payouts_not_ready' : 'not_configured',
        syncedItemsCount: connections.isLive(row) ? await engine.syncedCount(businessUserId, provider) : 0,
      }),
      ...(place ? { place } : {}),
    };
  }));
}

async function viewOf(businessUserId, provider) {
  return (await listFor(businessUserId)).find((entry) => entry.provider === provider);
}

/** The dashboard's `pos_connections_summary`: connected providers only. */
async function summaryFor(businessUserId) {
  const rows = (await connections.list(businessUserId)).filter(connections.isLive);
  return Promise.all(PROVIDERS.filter((p) => rows.some((r) => r.provider === p)).map(async (provider) => {
    const row = rows.find((r) => r.provider === provider);
    const [count, place] = await Promise.all([engine.syncedCount(businessUserId, provider), registerPlace.view(row)]);
    return { provider, status: row.status, last_synced_at: connections.isoTime(row.last_synced_at), synced_items_count: count,
      ...(place?.problem ? { place_problem: place.problem } : {}) };
  }));
}

// ── Syncing ──────────────────────────────────────────────────

const running = new Set();

async function tokenFor(row) {
  const provider = OAUTH[row.provider];
  return connections.accessToken(row, row.provider === 'shopify' ? shopify.refreshFor(row) : provider.refresh);
}

/**
 * One sync of one connection. `mode` 'full' reads everything; 'delta' reads what changed since the last sync when the
 * provider can say (else everything). Answers { created_count, updated_count, archived_count, synced_at }.
 */
async function runSync(row, { mode = 'full' } = {}) {
  if (!row || row.status === 'disconnected') throw notConnected();
  if (row.status === 'needs_reauth') throw needsReauth(row.provider);
  if (running.has(row.id)) throw new PosError('POS_SYNC_IN_PROGRESS', 'A sync is already running. Give it a moment.');
  running.add(row.id);
  try {
    const state = connections.stateOf(row);
    let current = row;
    if (row.provider === 'square' && !row.external_location_id) {
      throw new PosError('POS_LOCATION_REQUIRED', 'Choose which Square location to sync.', { details: { available_locations: state.locations || [] } });
    }
    current = await connections.patch(row, { last_sync_status: 'syncing', last_sync_error: null });
    let got;
    if (row.provider === 'stripe_products') {
      const account = await stripeProducts.accountOf(row.business_user_id);
      if (!account) throw notConfigured({ reason: 'payouts_not_ready' });
      got = await stripeProducts.snapshot(account.stripe_account_id);
    } else {
      const provider = OAUTH[row.provider];
      if (!provider.configured()) throw notConfigured();
      const accessToken = await tokenFor(current);
      got = await provider.snapshot(accessToken, current, { since: mode === 'delta' ? state.cursor || null : null });
    }
    const counts = await engine.applySnapshot({
      businessUserId: row.business_user_id, provider: row.provider, snapshot: got.snapshot,
      settings: { sync_catalog: current.sync_catalog, sync_inventory: current.sync_inventory, place: registerPlace.placeOf(current) },
    });
    const syncedAt = new Date().toISOString();
    // The owner is told when the register holds more than one sync brings over.
    const cut = counts.cut_off || (got.snapshot.full === false && !(mode === 'delta' && state.cursor));
    // The row as it is now: a token refreshed during the run is already on it, and so is a place chosen meanwhile.
    const done = await connections.patchState(row.business_user_id, row.provider, (fresh) => (connections.isLive(fresh) ? { last_synced_at: syncedAt, last_sync_status: cut ? 'error' : 'ok',
      last_sync_error: cut ? `${LABELS[row.provider]} has more items than one sync brings over, so some are missing here.` : null, state: { ...connections.stateOf(fresh), cursor: got.cursor, ...(mode === 'full' ? { full_at: syncedAt } : {}) } } : null));
    // Every item at the register's place as it is now, whatever this run began with.
    await registerPlace.settle(done);
    return { created_count: counts.created_count, updated_count: counts.updated_count, archived_count: counts.archived_count, synced_items_count: counts.synced_items_count, synced_at: syncedAt };
  } catch (err) {
    if (!(err instanceof PosError && ['POS_SYNC_IN_PROGRESS', 'POS_LOCATION_REQUIRED'].includes(err.code))) {
      const fresh = await connections.read(row.business_user_id, row.provider).catch(() => null);
      if (fresh && fresh.status === 'active') {
        await connections.patch(fresh, { last_sync_status: 'error', last_sync_error: safeSyncError(err) }).catch(() => {});
      }
      if (!(err instanceof PosError)) logger.error('posSync.sync_failed', { connectionId: row.id, provider: row.provider, error: err.message });
    }
    throw err;
  } finally {
    running.delete(row.id);
  }
}

/** A sync nobody waits for (after connecting, after a setting changed, after a webhook). Never throws. */
function syncInBackground(row, options) {
  runSync(row, options).catch((err) => {
    if (!(err instanceof PosError)) return;
    logger.info('posSync.background_sync_stopped', { connectionId: row.id, provider: row.provider, code: err.code });
  });
}

/** "Sync now". */
async function syncNow(businessUserId, provider) {
  return runSync(await connections.read(businessUserId, providerOf(provider)), { mode: 'full' });
}

const SWEEP_AFTER_MS = 20 * 60 * 60 * 1000;
const SWEEP_AT_ONCE = 200;

/**
 * Reads every register that wasn't read whole for most of a day (backend/jobs/posSyncSweep.js): a notice that was missed, or
 * came while something was down, is put right within a day. Stripe Products has no notices and syncs only when asked.
 */
async function sweep() {
  const providers = Object.keys(OAUTH).filter((key) => OAUTH[key].configured());
  if (!providers.length) return { skipped: 'no register is set up' };
  const due = [];
  // `last_synced_at` moves with every notice, so when it was read whole is kept beside the cursor.
  const wholeAt = (row) => Date.parse(connections.stateOf(row).full_at) || 0;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin.from(connections.TABLE).select('*').eq('status', 'active')
      .in('provider', providers).order('id').range(from, from + 999);
    if (error) throw new Error(error.message);
    due.push(...data.filter((row) => Date.now() - wholeAt(row) > SWEEP_AFTER_MS));
    if (data.length < 1000) break;
  }
  due.sort((a, b) => wholeAt(a) - wholeAt(b));
  let synced = 0;
  let failed = 0;
  for (const { business_user_id: businessUserId, provider } of due.slice(0, SWEEP_AT_ONCE)) {
    // As it is now: the ones before it may have taken a while.
    const row = await connections.read(businessUserId, provider).catch(() => null);
    if (row?.status !== 'active') continue;
    try {
      await runSync(row, { mode: 'full' });
      synced += 1;
    } catch (err) {
      // Said on the connection itself; one shop's trouble doesn't stop the others.
      failed += 1;
      logger.info('posSync.sweep_sync_stopped', { connectionId: row.id, provider: row.provider, code: err.code || null });
    }
  }
  return { synced, failed };
}

// ── Connecting ───────────────────────────────────────────────

async function inUseElsewhere(provider, merchantId, businessUserId) {
  return (await connections.byMerchant(provider, merchantId)).some((row) => String(row.business_user_id) !== String(businessUserId));
}

/** Step 1 (or the whole of it for Stripe Products). */
async function startConnect({ businessUserId, actorUserId, provider, shopDomain = null, returnTo = 'web', origin = null }) {
  providerOf(provider);
  if (provider === 'stripe_products') {
    const account = await stripeProducts.accountOf(businessUserId);
    if (!account) throw notConfigured({ reason: 'payouts_not_ready' });
    const existing = await connections.read(businessUserId, provider);
    const columns = {
      merchant_external_id: String(account.stripe_account_id), status: 'active', push_orders: false, connected_by_user_id: actorUserId,
      access_token_enc: null, refresh_token_enc: null, token_expires_at: null,
    };
    let row;
    if (existing) {
      row = await connections.patch(existing, { ...columns, state: { merchant_label: 'Stripe', locations: [] } });
    } else {
      const { data, error } = await supabaseAdmin.from(connections.TABLE)
        .insert({ business_user_id: businessUserId, provider, ...columns, sync_cursor: JSON.stringify({ merchant_label: 'Stripe', locations: [] }) }).select('*').single();
      if (error) throw new Error(error.message);
      row = data;
    }
    const counts = await runSync(row, { mode: 'full' });
    return { ...counts, connection: await viewOf(businessUserId, provider) };
  }

  const api = OAUTH[provider];
  if (!api.configured()) throw notConfigured();
  if (returnTo !== 'app' && !ownOrigins().length) throw notConfigured();
  let shop = null;
  if (provider === 'shopify') {
    shop = shopify.normalizeShop(shopDomain);
    if (!shop) throw new PosError('VALIDATION', "Enter your shop's myshopify.com address.", { status: 400, field: 'shop_domain' });
  }
  const expires = Date.now() + STATE_MS;
  const state = signState({
    b: String(businessUserId), a: String(actorUserId), p: provider, r: returnTo === 'app' ? 'a' : 'w',
    ...(returnTo === 'app' ? {} : { o: ownOrigins().includes(origin) ? origin : ownOrigins()[0] }),
    ...(shop ? { s: shop } : {}), n: crypto.randomBytes(16).toString('base64url'), e: expires,
  });
  return { authorize_url: api.authorizeUrl({ state, shop }), expires_at: new Date(expires).toISOString() };
}

/**
 * Step 2: where the provider sends the browser. Answers the address to go on to, or null when the state isn't ours at
 * all (the route then answers 400 in plain text).
 */
async function handleCallback(providerKey, query) {
  const state = readState(query.state);
  if (!state || state.p !== providerKey) return null;
  const fail = (code, message) => backTo(state, 'error', { code, message });

  for (const [nonce, until] of usedStates) if (until < Date.now()) usedStates.delete(nonce);
  if (state.e < Date.now() || usedStates.has(state.n)) return fail('POS_STATE_EXPIRED', 'That sign-in ran out or was already used. Please start again.');
  usedStates.set(state.n, state.e);

  const api = OAUTH[providerKey];
  if (!api.configured()) return fail('POS_NOT_CONFIGURED', "This connection isn't available here yet.");
  if (query.error) {
    return query.error === 'access_denied'
      ? fail('POS_CONNECT_CANCELLED', `You left ${LABELS[providerKey]} before it finished. Nothing changed.`)
      : fail('POS_CONNECT_FAILED', `${LABELS[providerKey]} didn't finish the sign-in. Nothing changed.`);
  }
  if (typeof query.code !== 'string' || !query.code || query.code.length > 2048) return fail('POS_CONNECT_FAILED', `${LABELS[providerKey]} didn't finish the sign-in. Nothing changed.`);

  try {
    const got = await api.exchange({ code: query.code, shop: state.s || null, query });
    if (await inUseElsewhere(providerKey, got.merchantId, state.b)) {
      // Square can drop this one token; dropping Shopify's would uninstall the app for the business that has it.
      if (providerKey === 'square') await square.revoke(got.accessToken, null, { onlyThisToken: true }).catch(() => {});
      return fail('POS_ACCOUNT_IN_USE', `That ${LABELS[providerKey]} account is already connected to another business on Pantopus.`);
    }
    const profile = await api.profile(got.accessToken, { shop: got.shopDomain });
    const ticket = crypto.randomBytes(24).toString('base64url');
    const row = await rowFor(state.b, providerKey, got.merchantId);
    // A connect parked before this one is replaced: its token is given back.
    giveBack(state.b, providerKey, connections.stateOf(row).pending);
    await connections.patch(row, {
      state: {
        ...connections.stateOf(row),
        pending: {
          ticket: hash(ticket), until: Date.now() + STATE_MS, actor: state.a,
          merchant_id: got.merchantId, shop: got.shopDomain || null, scopes: got.scopes || [], expires_at: got.expiresAt || null,
          label: profile.merchantLabel, locations: profile.locations || [],
          access: tokenCrypto.encrypt(got.accessToken, pendingBound(state.b, providerKey, 'access')),
          refresh: got.refreshToken ? tokenCrypto.encrypt(got.refreshToken, pendingBound(state.b, providerKey, 'refresh')) : null,
        },
      },
    });
    dropPendingLater(state.b, providerKey, hash(ticket));
    return backTo(state, 'connected', { ticket });
  } catch (err) {
    if (err instanceof PosError) {
      const code = ['POS_UPSTREAM_UNAVAILABLE', 'POS_NOT_CONFIGURED', 'POS_CONNECT_FAILED'].includes(err.code) ? err.code : 'POS_CONNECT_FAILED';
      return fail(code, err.message);
    }
    logger.error('posSync.callback_failed', { provider: providerKey, businessUserId: state.b, error: err.message });
    return fail('POS_CONNECT_FAILED', `${LABELS[providerKey]} couldn't be connected just now. Please try again.`);
  }
}

/** The business's row for a provider, made (disconnected, holding nothing) when there is none yet. */
async function rowFor(businessUserId, provider, merchantId) {
  const existing = await connections.read(businessUserId, provider);
  if (existing) return existing;
  const { data, error } = await supabaseAdmin.from(connections.TABLE)
    .upsert({ business_user_id: businessUserId, provider, merchant_external_id: String(merchantId), status: 'disconnected' },
      { onConflict: 'business_user_id,provider', ignoreDuplicates: true }).select('*');
  if (error) throw new Error(error.message);
  return data?.[0] || connections.read(businessUserId, provider);
}

/** Step 3: the ticket, handed in by the signed-in person who started. Answers the live connection. */
async function finishConnect({ businessUserId, actorUserId, provider, ticket }) {
  const api = OAUTH[providerOf(provider)];
  if (!api) throw new PosError('VALIDATION', 'Stripe Products connects in one step.', { status: 400 });
  if (!api.configured()) throw notConfigured();
  const expired = () => new PosError('POS_STATE_EXPIRED', 'That sign-in ran out or was already used. Please start again.');
  if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(ticket)) throw expired();
  const row = await connections.read(businessUserId, provider);
  const state = connections.stateOf(row);
  const pending = state.pending;
  if (!row || !pending || !sameText(pending.ticket, hash(ticket))) throw expired();
  if (!(pending.until > Date.now())) {
    await dropPending(row);
    throw expired();
  }
  if (String(pending.actor) !== String(actorUserId)) {
    throw new PosError('POS_OTHER_PERSON', 'That sign-in was started by someone else. Start it again from your own account.', { status: 403 });
  }
  if (await inUseElsewhere(provider, pending.merchant_id, businessUserId)) {
    await dropPending(row);
    throw new PosError('POS_ACCOUNT_IN_USE', `That ${LABELS[provider]} account is already connected to another business on Pantopus.`);
  }
  const accessToken = tokenCrypto.decrypt(pending.access, pendingBound(businessUserId, provider, 'access'));
  const refreshToken = pending.refresh ? tokenCrypto.decrypt(pending.refresh, pendingBound(businessUserId, provider, 'refresh')) : null;

  const locations = Array.isArray(pending.locations) ? pending.locations : [];
  const wasLive = connections.isLive(row);
  const sameMerchant = String(row.merchant_external_id) === String(pending.merchant_id);
  const location = locations.length === 1 ? locations[0].id
    : (sameMerchant && locations.some((l) => l.id === row.external_location_id) ? row.external_location_id : null);
  // The same register again is still at the same place, and at another of its locations it is asked again. Another account is asked about anew.
  const place = sameMerchant && state.place_id ? (location && location === row.external_location_id ? state.place_id : registerPlace.movedAnswer(state.place_id)) : null;
  // The ticket is used up in the same write that makes the connection live, and only one caller's write goes through.
  let live = await connections.patchIfUnchanged(row, {
    status: 'active', merchant_external_id: String(pending.merchant_id), shop_domain: pending.shop || null,
    scopes: pending.scopes || [], external_location_id: location, connected_by_user_id: actorUserId,
    ...connections.sealed(row, { accessToken, refreshToken, expiresAt: pending.expires_at }),
    ...(wasLive ? {} : { sync_catalog: true, sync_inventory: true, push_orders: false, last_synced_at: null }),
    last_sync_status: provider === 'square' && !location ? null : 'syncing', last_sync_error: null,
    state: { merchant_label: pending.label, locations, cursor: null, ...(place ? { place_id: place } : {}) },
  });
  if (!live) throw expired();
  // Another account than the one that was connected before: its items stay, as the business's own, and don't mix with
  // the new account's. Only now that this connect has gone through: one that lost the write above changes nothing.
  if (wasLive && !sameMerchant) await engine.detachItems({ businessUserId, provider, keepItems: true });
  // What comes next is not waited for: the shop's webhooks, then the first full sync. Each step reads the row again
  // and stops unless it is still this live connection: the owner may have disconnected meanwhile.
  const liveId = live.id;
  const stillThis = async () => {
    const now = await connections.read(businessUserId, provider).catch(() => null);
    return now && now.id === liveId && now.status === 'active' && String(now.merchant_external_id) === String(pending.merchant_id) ? now : null;
  };
  (async () => {
    try {
      const webhookId = await api.registerWebhooks(accessToken, live);
      const now = webhookId ? await stillThis() : null;
      if (now) await connections.patch(now, { webhook_id: webhookId });
    } catch (err) {
      logger.warn('posSync.webhooks_not_registered', { connectionId: liveId, provider, code: err.code || null });
    }
    const now = provider !== 'square' || location ? await stillThis() : null;
    if (now) syncInBackground(now, { mode: 'full' });
  })();
  return viewOf(businessUserId, provider);
}

// ── Settings and disconnecting ───────────────────────────────

/** What a request changes on the connection as it is: the columns to write. Throws the refusal. */
async function settingsChange(row, provider, body) {
  if (!connections.isLive(row)) throw notConnected();
  const change = {};
  for (const key of ['sync_catalog', 'sync_inventory', 'push_orders']) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') throw new PosError('VALIDATION', 'That setting is on or off.', { status: 400, field: key });
    change[key] = body[key];
  }
  if (provider === 'stripe_products' && change.push_orders === true) {
    throw new PosError('VALIDATION', "Orders can't be sent to Stripe Products.", { status: 400, field: 'push_orders' });
  }
  if (body.external_location_id !== undefined) {
    const locations = connections.stateOf(row).locations || [];
    if (!locations.some((l) => l.id === body.external_location_id)) {
      throw new PosError('VALIDATION', 'Choose one of the locations listed.', { status: 400, field: 'external_location_id' });
    }
    change.external_location_id = body.external_location_id;
  }
  const locationChanged = change.external_location_id !== undefined && change.external_location_id !== row.external_location_id;
  if (locationChanged) {
    // Another of Square's locations can be at another of the business's places: that is asked again.
    const { place_id: was, ...kept } = connections.stateOf(row);
    change.state = { ...kept, cursor: null, ...(was ? { place_id: registerPlace.movedAnswer(was) } : {}) };
    if (row.status === 'active') change.last_sync_status = 'syncing';
  }
  if (body.place_id !== undefined) {
    await registerPlace.check(row, body.place_id, body.replace_places);
    change.state = { ...(change.state || connections.stateOf(row)), place_id: body.place_id };
  }
  if (!Object.keys(change).length) throw new PosError('VALIDATION', 'Nothing to change.', { status: 400 });
  return change;
}

/**
 * Saves the settings. `place_id`: which of the business's places the register is at, or 'all'; `replace_places`: how many items set to other
 * places the shop said may be moved there (409 POS_PLACES_SET says how many there are).
 */
async function updateSettings(businessUserId, provider, body) {
  let was = null;
  const next = await connections.patchState(businessUserId, providerOf(provider), async (row) => { was = row; return settingsChange(row, provider, body); });
  if (!next) throw notConnected();
  // Also where the answer is the one there was: what stopped half-way goes on.
  if (body.place_id !== undefined) await registerPlace.follows(next, registerPlace.placeOf(was));
  if (next.external_location_id !== was.external_location_id && next.status === 'active') syncInBackground(next, { mode: 'full' });
  return viewOf(businessUserId, provider);
}

/**
 * Lets the provider go. The tokens are wiped from the row before anything else; giving the permission back at the
 * provider is tried afterwards and its failure changes nothing here.
 */
async function disconnect(businessUserId, provider, { keepItems = true } = {}) {
  const row = await connections.read(businessUserId, providerOf(provider));
  if (!row) return { disconnected: true };
  let accessToken = null;
  if (row.status === 'active' && OAUTH[provider]?.configured() && row.access_token_enc) {
    try { accessToken = tokenCrypto.decrypt(row.access_token_enc, connections.bound(row, 'access')); } catch (_) { accessToken = null; }
  }
  const wasLive = connections.isLive(row);
  await connections.wipe(row);
  if (wasLive) await engine.detachItems({ businessUserId, provider, keepItems });
  if (accessToken) {
    OAUTH[provider].revoke(accessToken, row).catch((err) => {
      logger.warn('posSync.revoke_failed', { connectionId: row.id, provider, code: err.code || null });
    });
  }
  return { disconnected: true };
}

// ── Webhooks ─────────────────────────────────────────────────

const pendingDelta = new Map();

/** A delta sync a few seconds from now, however many notices arrive meanwhile. */
function debounceDelta(row) {
  clearTimeout(pendingDelta.get(row.id));
  const timer = setTimeout(async () => {
    pendingDelta.delete(row.id);
    const fresh = await connections.read(row.business_user_id, row.provider).catch(() => null);
    if (!fresh || fresh.status !== 'active') return;
    // One already running may have read the catalog before this change: go again after it.
    if (running.has(fresh.id)) return debounceDelta(fresh);
    return syncInBackground(fresh, { mode: 'delta' });
  }, DEBOUNCE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  pendingDelta.set(row.id, timer);
}

/** Acts on one verified webhook, after the route has already answered. Never throws. */
async function handleWebhook(providerKey, event, headers) {
  try {
    const api = OAUTH[providerKey];
    const asked = api.readWebhook(event, headers);
    if (!asked.merchantId || asked.kind === 'ignore') return;
    for (const row of await connections.byMerchant(providerKey, asked.merchantId)) {
      if (asked.kind === 'revoked') {
        // The provider ended it: the tokens are dead, so they go, and the owner is asked to reconnect.
        await connections.patchState(row.business_user_id, providerKey, (now) => (String(now.merchant_external_id) !== String(asked.merchantId) ? null : {
          state: { ...connections.stateOf(now), pending: undefined },
          status: 'needs_reauth', access_token_enc: null, refresh_token_enc: null, token_expires_at: null, webhook_id: null,
          last_sync_status: 'error', last_sync_error: `Reconnect ${LABELS[providerKey]} to keep it in sync.`,
        }));
        continue;
      }
      if (row.status !== 'active') continue;
      if (asked.kind === 'catalog') {
        debounceDelta(row);
      } else if (asked.kind === 'removed' && row.sync_catalog !== false) {
        await engine.applySnapshot({ businessUserId: row.business_user_id, provider: providerKey, snapshot: { full: false, items: [], categories: [], removed: asked.removed }, settings: row });
      } else if (asked.kind === 'stock' && row.sync_inventory !== false) {
        const here = asked.stock.filter((change) => !change.location_id || change.location_id === row.external_location_id);
        const askNow = async (late) => api.stockNow(await tokenFor(row), row, late.map((change) => change.external_variation_id));
        if (here.length) await engine.applyStock({ businessUserId: row.business_user_id, provider: providerKey, changes: here, askNow });
      } else if (asked.kind === 'stock_item' && row.sync_inventory !== false) {
        const change = await shopify.stockOfInventoryItem(await tokenFor(row), row, asked.inventoryItemId);
        if (change) await engine.applyStock({ businessUserId: row.business_user_id, provider: providerKey, changes: [change] });
        else debounceDelta(row);
      }
    }
  } catch (err) {
    logger.warn('posSync.webhook_not_applied', { provider: providerKey, code: err.code || null, error: err instanceof PosError ? undefined : err.message });
  }
}

module.exports = {
  OAUTH, providerOf, listFor, viewOf, summaryFor, runSync, syncNow, sweep, startConnect, handleCallback, finishConnect, updateSettings, disconnect,
  handleWebhook, readState, tokenFor,
};
