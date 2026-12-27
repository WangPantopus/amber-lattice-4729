'use strict';

process.env.DOTENV_CONFIG_QUIET = 'true';

/**
 * Plays the automatic card hold, for a thing and for a helper, against Stripe's test mode, and prints one table: what Stripe really did, what we expect of it, and whether that is the same.
 * How to run it: README.md beside this file.
 *
 * The key comes from the environment alone (STRIPE_SECRET_KEY), has to be one of Stripe's test mode, and is never printed or written anywhere. The server and the database have to be on this
 * computer, and the server one of this very checkout: else it stops before anything else. This process reaches nothing but this computer and api.stripe.com. The people, the things and the cards
 * are made up, nothing is removed, and at the end, also after a failure, no hold of this run is left at Stripe and the switches are as they were.
 */

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const BACKEND = path.resolve(__dirname, '..', '..');
/** The code of the server that this was written for: that commit, and this folder beside it. */
const FOR = '04bbe524e2';
const STEPS = ['20261229400211', '20261229400214', '20261229400220', '20261229400330', '20261229400440'];
const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const HOUR = 60 * 60 * 1000;
const BEGAN = Date.now();
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
class Stop extends Error {}
const stop = (words) => { throw new Stop(words); };

// ─── Nothing secret is printed, and nothing else is reached ────────────────

const KEY = process.env.STRIPE_SECRET_KEY || '';
const hidden = (text) => (KEY.length > 8 ? text.split(KEY).join('[key]') : text).replace(/\b(sk|rk|pk)_(test|live)_[A-Za-z0-9_*]+/g, '[key]').replace(/\bwhsec_\w+/g, '[key]').replace(/eyJ[\w-]{10,}\.[\w-]+\.[\w-]+/g, '[token]');
for (const out of [process.stdout, process.stderr]) {
  const write = out.write.bind(out);
  // (Stripe's own words about a wrong key have its last characters after some stars.)
  out.write = (text, ...rest) => write(typeof text === 'string' ? hidden(text) : text, ...rest);
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guarded(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = first && typeof first === 'object' ? first.host || (first.path ? null : 'localhost') : typeof first === 'number' ? (typeof args[1] === 'string' ? args[1] : 'localhost') : null;
  if (host && !LOCAL.has(host) && host !== 'api.stripe.com') throw new Error(`This script doesn't talk to ${host}`);
  return connect.apply(this, args);
};

// ─── The server ────────────────────────────────────────────────────────────

const run = (command, args) => { try { return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16e6 }); } catch { return ''; } };
/** What a running process was started with. Read here and kept here. */
function startedWith(pid) {
  let text = '';
  try { text = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').replace(/\0/g, '\n'); } catch { text = run('ps', ['eww', '-o', 'command=', '-p', String(pid)]).replace(/\s(?=[A-Za-z_][A-Za-z0-9_]*=)/g, '\n'); }
  return Object.fromEntries([...text.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/gm)].map(([, name, value]) => [name, value.trim()]));
}
const isTest = (key) => /^(sk|rk)_test_\w/.test(key || '');
/** The settings of the server that runs, or no go. */
function theServer() {
  const mine = process.env.STRIPE_SECRET_KEY;
  if (!mine) stop('There is no STRIPE_SECRET_KEY in the environment. See step 3 of the README.');
  if (!isTest(mine)) stop('STRIPE_SECRET_KEY isn\'t a key of Stripe\'s test mode (sk_test_ or rk_test_). Nothing was done.');
  if (/placeholder|not_real|dummy|xxxx/i.test(mine)) stop('STRIPE_SECRET_KEY is only a placeholder. See step 3 of the README.');
  const given = (process.argv.slice(2).find((one) => one.startsWith('--server=')) || '').slice('--server='.length);
  const file = path.join(BACKEND, '.env');
  if (!fs.existsSync(file)) stop('There is no backend/.env. See step 2 of the README.');
  const written = require('dotenv').parse(fs.readFileSync(file));
  const url = new URL(given || `http://localhost:${written.PORT || 8000}`);
  if (!LOCAL.has(url.hostname)) stop(`The server has to be on this computer, and this isn't: ${url.hostname}`);
  const [pid] = run('lsof', ['-nP', '-t', `-iTCP:${url.port || 80}`, '-sTCP:LISTEN']).split('\n').filter(Boolean);
  if (!pid) stop(`No server listens on ${url.host}. See step 4 of the README.`);
  const folder = (run('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn']).match(/^n(.*)$/m) || [])[1];
  if (!folder || fs.realpathSync(folder) !== fs.realpathSync(BACKEND)) stop('The server on that port was started from another folder than this checkout. Start this one, or name its address with --server=http://localhost:<port>.');
  const started = startedWith(pid);
  if (!started.PATH) stop('What the server was started with can\'t be read here, so nobody can tell which key it uses.');
  // The key of both comes from their environment, never from a file. (dotenv leaves alone what is there already.)
  if (!started.STRIPE_SECRET_KEY) stop('The server was started without STRIPE_SECRET_KEY in its environment. See step 4 of the README.');
  if (!isTest(started.STRIPE_SECRET_KEY)) stop('The server\'s Stripe key isn\'t one of the test mode. Nothing was done.');
  if (started.STRIPE_SECRET_KEY !== process.env.STRIPE_SECRET_KEY) stop('The server has another Stripe key than this script. Give both the same one.');
  const settings = { ...written, ...started };
  for (const name of ['SUPABASE_URL', 'DATABASE_URL']) if (!settings[name] || !LOCAL.has(new URL(settings[name]).hostname)) stop(`${name} has to be on this computer. Nothing was done.`);
  if (settings.SMTP_HOST && !LOCAL.has(settings.SMTP_HOST)) stop('This server could send real mail (SMTP_HOST). Take that setting out for this. Nothing was done.');
  if (!String(settings.LAUNCH_FEATURES || '').split(',').map((one) => one.trim()).includes('marketplace')) stop('The server was started without the Marketplace. See step 4 of the README.');
  return { url: url.origin, settings };
}

// ─── The table ─────────────────────────────────────────────────────────────

const HELD = (brand) => `requires_capture, $230 held of $230, not captured, a credit card of ${brand}; our record: authorized`;
const LENGTH = (words) => `at least ${words} (capture_before), which is what we count on, and our record has Stripe's own end`;
const GONE = 'canceled, nothing received, nothing held any more; our record: canceled, and the money free again';
const [SHORT, WEEK] = ['4 days 18 hours', '7 days'];
/** Every row there is to be, known before anything is asked: one that never got its answer reads "didn't run". */
const PLAN = [
  ...[['1.1', 'Visa', SHORT], ['1.2', 'Mastercard', WEEK], ['1.3', 'American Express', WEEK], ['1.4', 'Discover', WEEK], ['1.5', 'Diners Club', SHORT], ['1.6', 'JCB', SHORT], ['1.7', 'UnionPay', SHORT]]
    .flatMap(([point, brand, length]) => [[`${point}a`, `${brand}: held with nobody there`, HELD(brand)], [`${point}b`, `${brand}: how long the hold lasts`, LENGTH(length)]]),
  ['1.8a', 'A card that is declined', 'card_declined, nothing held, one payment that we cancel; the buyer reads that the card was declined'],
  ['1.8b', 'The same request once more under the same key', 'the same no, the same payment, one in all'],
  ['1.9', 'A card whose bank wants the person to approve it', 'authentication_required in Stripe\'s message about the refusal (the payment itself forgets it once it is canceled), nothing held, one payment that we cancel; the buyer reads that their bank wants them'],
  ['1.10', 'A debit card and a prepaid one', 'Stripe calls them debit and prepaid; neither can be allowed (CARD_NOT_CREDIT), and Stripe is never asked for a hold'],
  ['2.1', 'Canceled within the 30 minutes, without a reason', GONE],
  ['2.2', 'Canceled 45 minutes later, with a reason', GONE],
  ['2.3', 'Let go by a stop: the second look finds more than was allowed', `${GONE}; and the switch is off for everybody`],
  ['2.4', '"Take this back" while the bank is asked', `requires_capture for a moment, then ${GONE}`],
  ['2.5', 'Let go by a block', GONE],
  ['3.1', '"I have it", tapped twice in the same moment', 'succeeded, one charge, $230 received; our record: charged'],
  ['3.2', 'The seller\'s share', '$230 at Stripe; of it $14.00 (5% and $2.50) for Pantopus and $216.00 for the seller'],
  ['3.3', 'All of it given back', 'one refund, succeeded, $230, the charge reads refunded; our record: refunded'],
  ['4.1', 'The answer is lost, and it is tried again', 'one hold of $230, also when the very same request is sent again under its key; our record: first unknown, then authorized'],
  ['4.2', 'The same key for another request', 'StripeIdempotencyError 400, and nothing is made'],
  ['4.3', 'Two requests with one key in the same moment', 'one is made; the other hears of the same one, or 409 idempotency_key_in_use'],
  ['6.1a', 'A helper booked with nobody there, who has no account at Stripe', 'requires_capture, $85 held of $85, not captured, a credit card of Visa, no transfer to anybody in it; our record: authorized, and the task is booked'],
  ['6.1b', 'How long that hold lasts', LENGTH(SHORT)],
  ['6.2', 'The work is done, and "Confirm" is tapped twice in the same moment', 'succeeded, one charge, $85 received; our record: charged, $12.75 (15%) for Pantopus and $72.25 for the helper'],
  ['6.3', 'Canceled an hour after its free time: the late fee', 'succeeded, one charge of $4.25 (5%) out of the $85 held, and the other $80.75 free again; our record: the fee, and nothing else of it'],
  ['6.4', 'Canceled in its free time', `${GONE}; the task is open again`],
  ['6.5', 'The helper can\'t come', `${GONE}; the task is open again`],
  ['6.6', 'A card that is declined', 'card_declined, nothing held, one payment that we cancel; nobody is booked, the poster reads that the card was declined, and the helper hears of no booking'],
  ['6.7', 'The answer is lost, and it is looked for', 'one hold of $85; our record: first unknown and nobody booked, then authorized and booked once'],
  ['6.8', '"Take this back" while the bank is asked', `requires_capture for a moment, then ${GONE}; nobody is booked`],
  ['5.1', 'The messages Stripe makes of all this', 'for each hold payment_intent.amount_capturable_updated, for each one let go payment_intent.canceled, for the charge payment_intent.succeeded, for a refused card payment_intent.payment_failed'],
  ['5.2', 'A hold that ends at the bank: only its message tells us', 'payment_intent.canceled; our record becomes canceled by it alone, and the buyer hears it'],
  ['5.3', 'All messages late, newest first, and then again', 'all taken, the second ones known already, and no payment, hold, offer or notice changes'],
  ['5.4', 'Messages that Stripe sent by itself (only with `stripe listen`)', 'every one of them has come'],
];
const answers = new Map();
let planned = false;
let printed = false;
/** What Stripe answered to one of the rows. `same`: whether that is what was expected; null when it didn't run. */
const say = (point, real, same, ids = []) => {
  if (!PLAN.some(([one]) => one === point)) throw new Error(`No such row: ${point}`);
  answers.set(point, { real, result: same === null ? 'didn\'t run' : same ? 'same' : 'different', ids: [ids].flat().filter(Boolean) });
};
const cell = (value) => String(value ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ');
const answerTo = (point) => answers.get(point) || { real: '', result: 'didn\'t run', ids: [] };
const table = () => ['| | What | Expected | What Stripe answered | Result | Stripe\'s test ids |', '|---|---|---|---|---|---|',
  ...PLAN.map(([point, what, expected]) => { const { real, result, ids } = answerTo(point); return `| ${point} | ${cell(what)} | ${cell(expected)} | ${cell(real)} | ${result === 'different' ? '**different**' : result} | ${ids.map((id) => `\`${id}\``).join(' ')} |`; })].join('\n');
/** The table and its sum, once. Answers how it went: 0 when nothing is different and only 5.4 is missing. */
function finish() {
  const count = (result) => PLAN.filter(([point]) => answerTo(point).result === result).length;
  if (!printed) console.log(`\n${table()}\n`);
  if (!printed) console.log(`${PLAN.length} rows: ${count('same')} same, ${count('different')} different, ${count('didn\'t run')} didn't run. ${Math.round((Date.now() - BEGAN) / 1000)} seconds, ${new Date().toISOString().slice(0, 10)}.`);
  printed = true;
  return count('different') || PLAN.some(([point]) => point !== '5.4' && answerTo(point).result === 'didn\'t run') ? 1 : 0;
}
const step = (words) => console.log(`${String(Math.round((Date.now() - BEGAN) / 1000)).padStart(4)} s  ${words}`);

async function main() {
  process.chdir(BACKEND);
  const server = theServer();
  Object.assign(process.env, Object.fromEntries(Object.entries(server.settings).filter(([name]) => !['PATH', 'HOME', 'PWD', 'SHLVL', '_', 'NODE_OPTIONS'].includes(name))));

  const { Pool } = require('pg');
  const logger = require('../../utils/logger');
  logger.silent = !process.argv.includes('--log');
  const supabaseAdmin = require('../../config/supabaseAdmin');
  const stripeService = require('../../stripe/stripeService');
  const itemHold = require('../../stripe/itemHold');
  const stripe = require('../../stripe/getStripeClient').getStripeClient();
  const permission = require('../../services/deals/spend/permission');
  const hold = require('../../services/deals/spend/hold');
  const watchman = require('../../services/marketplace/holdWatchman');
  const autoReserve = require('../../services/deals/autoReserve');
  const taskHold = require('../../services/deals/spend/taskHold');
  // The founder's email about a stop is the server's to send, not this script's.
  require('../../services/adminAlerts').notifyHoldsStopped = async () => true;

  // (A restricted key may not be allowed to read the balance. What it begins with has said that it is a test one.)
  const { livemode } = await stripe.balance.retrieve().catch((err) => (err.type === 'StripePermissionError' ? { livemode: false } : stop(`Stripe doesn't take this key: ${err.message}. Nothing was done.`)));
  if (livemode !== false) stop('Stripe says that this key isn\'t one of its test mode. Nothing was done.');
  step(`the server at ${server.url}, a key of Stripe's test mode, a database on this computer`);

  // ─── The database ────────────────────────────────────────────────────────

  const pool = new Pool({ connectionString: server.settings.DATABASE_URL, max: 6 });
  const all = async (text, values = []) => (await pool.query(text, values)).rows;
  const one = async (text, values = []) => (await all(text, values))[0] || null;
  /** What no page of ours allows: time that has passed, a permission that is another one now. Without the checks that watch over these rows. */
  const behind = async (...steps) => {
    const client = await pool.connect();
    try {
      await client.query('begin; set local session_replication_role = replica');
      for (const [text, values] of steps) await client.query(text, values);
      await client.query('commit');
    } catch (err) { await client.query('rollback').catch(() => {}); throw err; } finally { client.release(); }
  };

  const applied = (await all('select version from supabase_migrations.schema_migrations where version = any($1)', [STEPS]).catch(() => [])).map((row) => row.version);
  const works = await one('select to_regprocedure(\'public.hold_switch_since(uuid, timestamptz)\') is not null and to_regprocedure(\'public.change_item_hold_hours(uuid, uuid, integer, uuid, jsonb, text, integer, jsonb)\') is not null and to_regproc(\'public.reserve_task_hold\') is not null and to_regproc(\'public.end_task_booking\') is not null as there');
  if (!works.there) stop(`This database doesn't have the steps ${STEPS.join(', ')} of this branch${applied.length ? ' complete' : ''}. See step 2 of the README.`);
  // The round that finishes a hold after a lost answer looks at everybody's. There is to be nobody else's here.
  const foreign = Number((await one(`select (select count(*) from public."AgentWatch" w where w.status = 'active' and w.permission is not null and not exists (select from public."User" u where u.id = w.user_id and u.username like 'hold\\_try\\_%'))
    + (select count(*) from public."AgentAttempt" a where a.provider_kind = 'pantopus_native' and (a.reservation_state = 'reserved' or a.dispatch_state = 'claiming') and not exists (select from public."User" u where u.id = a.user_id and u.username like 'hold\\_try\\_%'))
    + (select count(*) from public."ListingOffer" o where o.sent_by_rule is not null and o.ending is null and o.status::text in ('pending', 'accepted') and not exists (select from public."User" u where u.id = o.buyer_id and u.username like 'hold\\_try\\_%')) as n`)).n);
  if (foreign) stop('This database has automatic holds, permissions or offers of somebody else. Use one of its own: step 2 of the README.');

  // ─── The people ──────────────────────────────────────────────────────────

  const tag = crypto.randomBytes(3).toString('hex');
  const people = [];
  async function person(name, { signsIn = false, role = 'user' } = {}) {
    const email = `hold-try-${tag}-${name.toLowerCase()}@example.com`;
    const password = `Try-${crypto.randomBytes(12).toString('base64url')}`;
    const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw new Error(`Nobody could be made: ${error.message}`);
    const made = { id: data.user.id, name, email, password, token: null };
    await all('insert into public."User"(id, email, username, name, first_name, last_name, role, date_of_birth) values ($1, $2, $3, $4, $5, $6, $7, \'1985-05-05\') on conflict (id) do update set date_of_birth = excluded.date_of_birth, role = excluded.role, name = excluded.name, first_name = excluded.first_name, last_name = excluded.last_name',
      [made.id, email, `hold_try_${tag}_${name.toLowerCase()}`, `${name} Madeup`, name, 'Madeup', role]);
    if (signsIn) {
      const answer = await fetch(`${server.settings.SUPABASE_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: server.settings.SUPABASE_ANON_KEY }, body: JSON.stringify({ email, password }) });
      if (!answer.ok) throw new Error(answer.status === 429 ? 'Too many sign-ins on this local stack in five minutes. Wait that long, and run it again.' : `Sign-in failed (${answer.status})`);
      made.token = (await answer.json()).access_token;
    }
    people.push(made);
    return made;
  }
  /** Over the server's own addresses, as an app does it. */
  async function call(who, method, address, body, headers = {}) {
    if (away) throw new Error('the run was ended');
    for (let again = 0; ; again += 1) {
      const answer = await fetch(server.url + address, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${who.token}`, ...headers }, body: body ? JSON.stringify(body) : undefined });
      const words = await answer.json().catch(() => ({}));
      if (answer.status !== 429 || again > 2) return { status: answer.status, body: words };
      await wait(Math.min(Number(answer.headers.get('retry-after')) || 20, 60) * 1000);
    }
  }
  const good = async (promise) => { const answer = await promise; if (answer.status >= 300) throw new Error(`the server said ${answer.status}: ${answer.body.error || answer.body.message || JSON.stringify(answer.body)}`); return answer.body; };

  // ─── A card, a search, a permission, an offer ────────────────────────────

  /** Saved as the apps save one: Stripe's own setup, confirmed with one of its test cards. `attach`: for cards that nobody could set up without a person there. */
  async function saveCard(who, card, { attach = false } = {}) {
    const sheet = who.token ? await good(call(who, 'POST', '/api/payments/payment-sheet-add-card', {})) : await stripeService.getAddCardSheetParams(who.id);
    who.customer = sheet.customer;
    if (attach) {
      const { id } = await stripe.paymentMethods.attach(card, { customer: sheet.customer });
      return (who.token ? await good(call(who, 'POST', '/api/payments/methods', { paymentMethodId: id })) : await stripeService.attachPaymentMethod(who.id, id)).paymentMethod;
    }
    const setup = await stripe.setupIntents.confirm(sheet.setupIntentId, { payment_method: card });
    if (setup.status !== 'succeeded') throw new Error(`Stripe didn't set the card up: ${setup.status}`);
    return (who.token ? await good(call(who, 'POST', '/api/payments/payment-sheet-add-card/confirm', { setupIntentId: setup.id })) : await stripeService.confirmAddCardSetup(who.id, setup.id)).paymentMethod;
  }
  const ANY = { week: { any: true }, weekend: { any: true } };
  const ZONE = 'America/Los_Angeles';
  const CENTS = 23000;
  const WANTS = { kind: 'desk', must: [{ key: 'electric', value: 'yes' }], condition: null, handoff: 'pickup', by: null, limit_cents: 25000 };
  const pathOf = (rule) => `/api/ai/deals/${rule}/hold-permission`;
  /** A search. Made in the database, since a new person has no home to search near. */
  async function search(who) {
    const until = new Date(Date.now() + 8 * 24 * HOUR).toISOString();
    const config = { role: 'buyer', level: 'negotiate', query: 'desk', category: 'furniture', priority: 'best_value', radius_miles: 10, target_cents: 20000, zone: ZONE, until, ask: true, ...WANTS };
    return (await one('insert into public."AgentRule"(user_id, kind, summary, config, enabled, revision, ends_at) values ($1, \'deal\', \'A try of the automatic hold\', $2, true, 3, $3) returning id', [who.id, JSON.stringify(config), until])).id;
  }
  /** The words read, proved and allowed. Whoever is signed in does it over the server, everybody else through the same code. */
  async function allow(who, rule, card, most = 25000) {
    const sheet = who.token ? await good(call(who, 'GET', pathOf(rule))) : await permission.sheet(who, rule);
    const body = { revision: sheet.revision, reserve: true, hold: { card_id: card.id, per_purchase_cents: most, month_cents: 50000, hours: ANY, text_version: sheet.hold.text_version ?? sheet.text_version } };
    if (!who.token) return permission.give(who, rule, { ...body, text_key: (await permission.preview(who, rule, body)).text_key }, { method: 'password', device: null });
    const { text_key: key } = await good(call(who, 'POST', `${pathOf(rule)}/preview`, body));
    const { stepUpToken } = await good(call(who, 'POST', '/api/auth/step-up', { purpose: 'allow_item_hold', method: 'password', password: who.password }));
    return good(call(who, 'POST', pathOf(rule), { ...body, text_key: key }, { 'x-step-up': stepUpToken }));
  }
  /** Something for sale, and the offer that the search sent for it. */
  async function offerFor(who, rule, seller) {
    const now = new Date().toISOString();
    const facts = { kind: 'desk', facts: { electric: { value: 'yes', at: now, via: 'listing' }, working: { value: 'yes', at: now, via: 'listing' } } };
    const handoff = { pickup: { windows: [{ days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '23:45' }] }, delivery: null, loading: 'buyer', zone: ZONE };
    const listing = await one(`insert into public."Listing"(user_id, title, description, price, category, condition, status, layer, listing_type, latitude, longitude, location_name, expires_at, item_facts, handoff)
      values ($1, 'A made-up standing desk', 'For a try of the automatic hold.', $2, 'furniture', 'good', 'active', 'goods', 'sell_item', 45.587, -122.4, 'Camas', now() + interval '20 days', $3, $4) returning id, facts_version`, [seller.id, CENTS / 100, JSON.stringify(facts), JSON.stringify(handoff)]);
    const at = (hours) => new Date(Date.now() + hours * HOUR).toISOString();
    const terms = { total_cents: CENTS, item_cents: CENTS, delivery_cents: 0, handoff: 'pickup', loading: 'buyer', window: { start: at(26), end: at(27), zone: ZONE } };
    const offer = await one(`insert into public."ListingOffer"(sent_by_revision, sent_by_rule, listing_id, buyer_id, seller_id, amount, status, expires_at, terms, facts_version) values (3, $1, $2, $3, $4, $5, 'pending', now() + interval '1 day', $6, $7) returning id`,
      [rule, listing.id, who.id, seller.id, CENTS / 100, JSON.stringify(terms), listing.facts_version]);
    return { who, seller, rule, listing: listing.id, offer: offer.id };
  }
  const attemptOf = (deal) => one('select * from public."AgentAttempt" where provider_ref = $1', [deal.offer]);
  /** What its payment and Stripe know it by: a thing's offer, or a helper's task. */
  const about = (deal) => deal.gig || deal.offer;
  const isAbout = (metadata, deal) => (deal.gig ? metadata?.gig_id === deal.gig : metadata?.offer_id === deal.offer);
  const paymentOf = (deal) => one('select * from public."Payment" where coalesce(metadata->>\'offer_id\', gig_id::text) = $1 order by created_at desc limit 1', [about(deal)]);
  const saidTo = async (who, deal) => (await all('select title, body from public."Notification" where user_id = $1 and coalesce(metadata->>\'offerId\', metadata->>\'gig_id\') = $2 order by created_at', [who.id, about(deal)])).map((one_) => `${one_.title}: ${one_.body}`).join(' ');
  /** Waits until this is so, or gives what there is. */
  const until = async (read, isSo, ms = 20000) => { const end = Date.now() + ms; for (;;) { const now = await read(); if (isSo(now) || Date.now() > end) return now; await wait(300); } };
  const isDecided = (attempt) => Boolean(attempt) && attempt.dispatch_state !== 'claiming' && attempt.events.length > 1;
  const atStripe = (id) => stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] });
  /** Everything Stripe has of this hold: also one that we don't know of. */
  const intentsOf = async (deal) => (await stripe.paymentIntents.list({ customer: deal.who.customer, limit: 100, expand: ['data.latest_charge'] })).data.filter((intent) => isAbout(intent.metadata, deal));
  /** Why a card was refused, from Stripe's own message about it: that has the payment as it was then. */
  const refusalOf = async (id) => {
    for await (const event of stripe.events.list({ type: 'payment_intent.payment_failed', created: { gte: Math.floor(BEGAN / 1000) - 5 }, limit: 100 })) if (event.type === 'payment_intent.payment_failed' && event.data.object.id === id) return event.data.object.last_payment_error?.code || 'no reason';
    return null;
  };
  const errorOf = (intent) => intent?.last_payment_error?.code || intent?.latest_charge?.failure_code || 'no error';
  const doings = (attempt) => (attempt?.events || []).filter((event) => event.did !== 'month').map((event) => (event.why ? `${event.did} (${event.why})` : event.did)).join(', ');

  /** Everything up to the seller's yes. */
  async function ready(name, card, { seller, signsIn = false, attach = false } = {}) {
    const who = await person(name, { signsIn });
    const saved = await saveCard(who, card, { attach });
    return { who, saved, seller, go: async () => { const rule = await search(who); await allow(who, rule, saved); return offerFor(who, rule, seller); } };
  }
  /** The seller's yes over the server. When something else has the offer in that moment they are asked to try again, and do. */
  async function accept(deal) {
    for (let again = 0; ; again += 1) {
      const answer = await call(deal.seller, 'POST', `/api/listings/${deal.listing}/offers/${deal.offer}/accept`);
      if (again > 4 || ![409, 503].includes(answer.status) || !/try again/i.test(answer.body.error || '')) return good(answer);
      await wait(1000);
    }
  }
  /** The seller says yes, and the server holds the card. */
  async function held(ready_) {
    const deal = await ready_.go();
    await accept(deal);
    deal.attempt = await until(() => attemptOf(deal), isDecided);
    if (!isDecided(deal.attempt)) throw new Error(`nothing was decided about the hold: ${doings(deal.attempt) || (await saidTo(deal.who, deal)) || 'nobody was asked'}`);
    deal.payment = await paymentOf(deal);
    if (!deal.payment) throw new Error(`no card was held: ${doings(deal.attempt)}`);
    deal.id = deal.payment.stripe_payment_intent_id;
    deal.saved = ready_.saved;
    return deal;
  }
  const days = (hours) => `${Math.floor(hours / 24)} days ${Math.round((hours % 24) * 10) / 10} hours`;
  /** A hold, as Stripe has it, and how long it holds against what we count on (item_hold_length). */
  async function sayHeld(point, deal, more = async () => ['', true]) {
    const intent = await atStripe(deal.id);
    const charge = intent.latest_charge;
    const card = charge?.payment_method_details?.card || {};
    const ours = Number((await one('select extract(epoch from public.item_hold_length($1)) / 3600 as hours', [deal.saved.card_brand])).hours);
    const [also, isSo] = await more({ intent, charge });
    const real = card.capture_before ? (card.capture_before - charge.created) / 3600 : null;
    say(`${point}a`, `${intent.status}, $${intent.amount_capturable / 100} held of $${intent.amount / 100}, ${charge?.captured ? 'captured' : 'not captured'}, ${card.brand} ${card.last4} ${card.funding}; our record: ${deal.payment.payment_status}${also ? `, ${also}` : ''}`,
      intent.status === 'requires_capture' && intent.amount_capturable === (deal.cents || CENTS) && charge?.captured === false && card.brand === deal.saved.card_brand && card.last4 === deal.saved.card_last4 && card.funding === 'credit' && deal.payment.payment_status === 'authorized' && isSo, [deal.id, charge?.id]);
    const noted = deal.payment.authorization_expires_at && Math.abs(Date.parse(deal.payment.authorization_expires_at) - card.capture_before * 1000) < 2000;
    const longer = real !== null && real - ours > 0.1;
    say(`${point}b`, real === null ? 'Stripe gives no capture_before' : `${days(real)}${longer ? ` (${days(real - ours)} longer: safe)` : real < ours - 0.1 ? ` (${days(ours - real)} SHORTER than we count on)` : ''}; ${noted ? 'our record has the same end' : 'our record has another end'}`,
      real !== null && real >= ours - 0.1 && noted, [charge?.id]);
    return intent;
  }
  /** After it was let go: canceled at Stripe, nothing charged, and our record says the same. */
  async function sayGone(point, deal, more = async () => ['', true]) {
    const payment = await until(() => paymentOf(deal), (one_) => one_.payment_status === 'canceled');
    const intent = await until(() => atStripe(deal.id), (one_) => one_.status === 'canceled');
    const attempt = await until(() => attemptOf(deal), (one_) => one_.reservation_state === 'released');
    const [real, isSo] = await more({ payment, intent, attempt });
    say(point, `${intent.status}, $${intent.amount_received / 100} received, $${intent.amount_capturable / 100} held, the charge reads refunded: ${intent.latest_charge?.refunded}; our record: ${payment.payment_status}, the money ${attempt.reservation_state === 'released' ? 'free again' : attempt.reservation_state}${real ? `; ${real}` : ''}`,
      intent.status === 'canceled' && !intent.amount_received && !intent.amount_capturable && payment.payment_status === 'canceled' && attempt.reservation_state === 'released' && isSo, [deal.id]);
  }
  const letGo = (deal, body) => good(call(deal.who, 'POST', `/api/listings/${deal.listing}/offers/${deal.offer}/let-go`, body));

  // What Stripe is asked from this process, for the two cases in which something happens while it answers.
  const asked = [];
  const meanwhile = new Map();
  const create = stripe.paymentIntents.create.bind(stripe.paymentIntents);
  stripe.paymentIntents.create = async (params, options) => {
    const what_ = params.metadata?.offer_id || params.metadata?.gig_id;
    const answer = await create(params, options);
    asked.push({ about: what_, params, key: options?.idempotencyKey, id: answer.id, again: answer.lastResponse?.headers?.['idempotent-replayed'] === 'true' });
    const what = meanwhile.get(what_);
    if (!what) return answer;
    meanwhile.delete(what_);
    return what(answer);
  };
  /** The seller's yes in the database alone, so that the server doesn't ask: this process does. */
  async function placeHere(deal) {
    if (away) throw new Error('the run was ended');
    await behind(['update public."ListingOffer" set status = \'accepted\', responded_at = now(), accepted_until = now() + interval \'7 days\' where id = $1', [deal.offer]], ['update public."Listing" set status = \'pending_pickup\' where id = $1', [deal.listing]]);
    return hold.place(await one('select * from public."ListingOffer" where id = $1', [deal.offer]));
  }

  const deals = [];
  const keep = (deal) => { deals.push(deal); return deal; };
  /** Everybody with a card, by what they are for; whoever couldn't get one says why. */
  let settled = {};
  const has = (name) => { if (settled[name].failed) throw settled[name].failed; return settled[name]; };

  // ─── A task, a helper's offer, and the poster's permission ───────────────

  const TASK_CENTS = 8500;
  const WORK = ['yard_tools', 'yard_collect', 'yard_haul', 'yard_dump'];
  /** A verified home of their own, which both the poster and the helper need. Made in the database: no letter goes out for it. */
  async function giveHome(who) {
    const home = crypto.randomUUID();
    await behind(['insert into public."Home"(id, address, city, state, zipcode) values ($1, $2, \'Camas\', \'WA\', \'98607\')', [home, `${100 + people.indexOf(who)} Madeup St`]],
      ['insert into public."HomeOccupancy"(home_id, user_id, role, role_base, is_active, start_at, verification_status) values ($1, $2, \'member\', \'owner\', true, now() - interval \'30 days\', \'verified\')', [home, who.id]]);
    // Their identity, as if Stripe had confirmed it: nobody shows an ID here.
    await behind(['update public."User" set identity_verified_at = now() - interval \'1 day\', identity_check = \'{"state": "verified"}\' where id = $1', [who.id]]);
    who.home = home;
    return who;
  }
  /** Over the server, as the apps do it: a task, an offer that includes everything, "Handle everything" and "Book without asking me". Then the end they named has come. */
  async function wanted(name, { helper, inHours, policy = 'standard' }) {
    const { who, saved } = has(name);
    const start = new Date(Math.ceil((Date.now() + inHours * HOUR) / (HOUR / 4)) * (HOUR / 4)).toISOString();
    const { gig } = await good(call(who, 'POST', '/api/gigs', { title: `Leaf cleanup ${name}`, description: 'Clear the leaves and haul them away.', price: 0, category: 'Gardening', engagement_mode: 'quotes', pay_type: 'offers', estimated_duration: 1, scheduled_start: start, time_window_start: start,
      schedule_type: 'scheduled', cancellation_policy: policy, requirements: WORK.map((key) => ({ key })), location: { mode: 'address', latitude: 45.587, longitude: -122.4, address: '100 Madeup St', city: 'Camas', state: 'WA', zip: '98607' } }));
    await behind(['update public."Gig" set origin_home_id = $2 where id = $1', [gig.id, who.home]]);
    const { gig: read } = await good(call(helper, 'GET', `/api/gigs/${gig.id}`));
    const { bid } = await good(call(helper, 'POST', `/api/gigs/${gig.id}/bids`, { bid_amount: TASK_CENTS / 100, read_key: read.read_key, scope: { version: read.scope_version ?? 1, answers: WORK.map((key) => ({ key, answer: 'included' })) } }));
    const card = await good(call(who, 'POST', '/api/ai/deals/preview', { role: 'poster', subject: { type: 'gig', id: gig.id }, terms: { level: 'handle', limit_cents: 9000 } }));
    if (!card.card_id) throw new Error(`the instruction isn't complete: ${JSON.stringify(card.problems)}`);
    const { rule } = await good(call(who, 'POST', '/api/ai/rules', { card_id: card.card_id }));
    await allow(who, rule.id, saved, 9000);
    await behind(['update public."AgentRule" set config = jsonb_set(config, \'{until}\', to_jsonb(now() - interval \'1 minute\')) where id = $1', [rule.id]]);
    return keep({ who, helper, saved, gig: gig.id, offer: bid.id, rule: rule.id, cents: TASK_CENTS });
  }
  const gigOf = (deal) => one('select status, accepted_by from public."Gig" where id = $1', [deal.gig]);
  /** What the server does every two minutes, for this one instruction, right now. If the server was first, that is the same. */
  async function bookNow(deal) {
    if (away) throw new Error('the run was ended');
    await autoReserve.lookAt(deal.rule);
    deal.attempt = await until(() => attemptOf(deal), isDecided);
    return deal;
  }
  async function booked(name, options) {
    const deal = await bookNow(await wanted(name, options));
    deal.payment = await paymentOf(deal);
    if (!deal.payment || (await gigOf(deal)).status !== 'assigned') throw new Error(`nobody was booked: ${doings(deal.attempt) || (await saidTo(deal.who, deal)) || 'nobody was asked'}`);
    deal.id = deal.payment.stripe_payment_intent_id;
    return deal;
  }
  /** So many hours pass for this booking. */
  const pass = (deal, hours) => {
    const back = (names) => names.map((name) => `${name} = ${name} - make_interval(secs => $2::numeric * 3600)`).join(', ');
    const moved = ['at', 'free_until', 'address_from', 'card_until'].map((name) => `'${name}', (e->>'${name}')::timestamptz - make_interval(secs => $2::numeric * 3600)`).join(', ');
    return behind([`update public."Gig" set ${back(['accepted_at', 'address_from', 'scheduled_start', 'time_window_start', 'created_at'])} where id = $1`, [deal.gig, hours]], [`update public."GigBid" set ${back(['read_at', 'created_at'])} where gig_id = $1`, [deal.gig, hours]],
      [`update public."Payment" set ${back(['created_at', 'held_at', 'payment_succeeded_at'])} where gig_id = $1`, [deal.gig, hours]],
      [`update public."AgentAttempt" set ${back(['reserved_at', 'occurrence_start_at', 'occurrence_end_at', 'created_at'])}, events = (select jsonb_agg(e || jsonb_strip_nulls(jsonb_build_object(${moved})) order by n) from jsonb_array_elements(events) with ordinality z(e, n)) where id = $1`, [deal.attempt.id, hours]],
      [`update public."AgentWatch" set ${back(['created_at', 'updated_at'])} where id = $1`, [deal.attempt.watch_id, hours]]);
  };
  /** One of the two ends it: what the page says it costs, and their yes to exactly that. */
  async function end(who, deal, action, reason) {
    const shown = await good(call(who, 'GET', `/api/gigs/${deal.gig}/stop-preview?action=${action}`));
    return good(call(who, 'POST', `/api/gigs/${deal.gig}/stop-requests`, { action, requestId: crypto.randomUUID(), expectedTerms: shown.terms, reason, expectedActorId: who.id, expectedSessionScope: shown.sessionScope }));
  }
  const isOpenAgain = (deal) => async () => { const gig = await until(() => gigOf(deal), (one_) => one_.status === 'open', 8000); return [`the task is ${gig.status}`, gig.status === 'open' && !gig.accepted_by]; };

  // ─── What is played ──────────────────────────────────────────────────────

  /** One case, and the rows it answers. If it can't be played to its end, the rows that are left say why, and the others go on. */
  const play = async (points, what, act) => {
    let why = null;
    try { await act(); } catch (err) { why = err.message; }
    for (const point of points) if (!answers.has(point)) say(point, why || 'no answer', null);
    step(`${what}${why ? `: ${why}` : ''}`);
  };

  const SWITCHES = ['taken_care_of', 'deal_agent', 'deal_items', 'deal_negotiation', 'deal_reserve', 'deal_auto_hold', 'gig_scope', 'deal_auto_reserve', 'deal_auto_hire'];
  const before = await all('select flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids from public."FeatureFlag" where flag_name = any($1)', [SWITCHES]);
  if (before.length !== SWITCHES.length) stop('This database doesn\'t have all the switches of the automatic hold. It needs every migration of this branch.');
  // A stop is opened again only by whoever writes its time into `cleared`: here, on this computer, that is this script.
  const CLEARED = 'limits = coalesce(limits, \'{}\'::jsonb) || jsonb_strip_nulls(jsonb_build_object(\'cleared\', limits->>\'stopped_at\'))';
  const switchFor = (ids) => all(`update public."FeatureFlag" set beta_user_ids = (select array_agg(distinct one) from unnest(coalesce(beta_user_ids, '{}') || $2::uuid[]) one), ${CLEARED} where flag_name = any($1)`, [SWITCHES, ids]);
  const switchBack = async () => { for (const flag of before) await all(`update public."FeatureFlag" set enabled_globally = $2, enabled_for_internal_team = $3, beta_user_ids = $4, ${CLEARED} where flag_name = $1`, [flag.flag_name, flag.enabled_globally, flag.enabled_for_internal_team, flag.beta_user_ids]); };

  const git = (...args) => run('git', ['-C', BACKEND, ...args]).trim();
  const same = run('git', ['-C', BACKEND, 'rev-parse', '--verify', '-q', `${FOR}^{commit}`]) && !git('diff', '--name-only', FOR, '--', '.', '../supabase', ':(exclude)scripts/hold-stripe-try');
  console.log(`The table will have ${PLAN.length} rows: ${PLAN.map(([point]) => point).join(', ')}.\nServer code: ${git('rev-parse', '--short', 'HEAD') || 'unknown'}, ${same ? `the same as ${FOR}` : `NOT the same as ${FOR}, for which this was written`}.\n`);
  planned = true;

  // Once: a run that ends from outside waits for the same clearing up as one that comes to its end.
  let away = null;
  const putAway = () => { away ||= clearUp(); return away; };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { step('ended from outside: clearing up first, please wait'); putAway().catch((err) => step(err.message)).finally(() => { finish(); console.log('It was ended from outside. A row that reads "different" may only come from that.'); process.exit(130); }); });

  try {
    const [seller, blocker, admin, other, helper, leaver] = await Promise.all([person('Sella', { signsIn: true }), person('Bloca', { signsIn: true }), person('Adma', { signsIn: true, role: 'admin' }), person('Deba'), person('Hella', { signsIn: true }), person('Lea', { signsIn: true })]);
    for (const one_ of [seller, blocker]) await all('insert into public."StripeAccount"(user_id, stripe_account_id, charges_enabled, payouts_enabled) values ($1, $2, true, true)', [one_.id, `acct_holdtry${crypto.randomBytes(6).toString('hex')}`]);
    const preparing = {
      free: ready('Avis', 'pm_card_visa', { seller, signsIn: true }), late: ready('Mara', 'pm_card_mastercard', { seller, signsIn: true }), block: ready('Amos', 'pm_card_amex', { seller: blocker }), buy: ready('Disa', 'pm_card_discover', { seller, signsIn: true }),
      stopped: ready('Stef', 'pm_card_visa', { seller }), back: ready('Tabea', 'pm_card_visa', { seller, signsIn: true }), lost: ready('Lore', 'pm_card_mastercard', { seller }),
      declined: ready('Dora', 'pm_card_chargeCustomerFail', { seller, attach: true }), approve: ready('Nea', 'pm_card_authenticationRequired', { seller, attach: true }),
      diners: ready('Dina', 'pm_card_diners', { seller }), jcb: ready('Jona', 'pm_card_jcb', { seller }), unionpay: ready('Uma', 'pm_card_unionpay', { seller }),
      work: ready('Petra', 'pm_card_visa', { signsIn: true }), fee: ready('Paula', 'pm_card_visa', { signsIn: true }), early: ready('Pina', 'pm_card_mastercard', { signsIn: true }), leaves: ready('Pavla', 'pm_card_discover', { signsIn: true }),
      noBank: ready('Pia', 'pm_card_chargeCustomerFail', { signsIn: true, attach: true }), silent: ready('Polly', 'pm_card_visa', { signsIn: true }), takesBack: ready('Pella', 'pm_card_amex', { signsIn: true }),
    };
    settled = Object.fromEntries(await Promise.all(Object.entries(preparing).map(async ([name, promise]) => [name, await promise.catch((err) => ({ failed: err }))])));
    const posters = ['work', 'fee', 'early', 'leaves', 'noBank', 'silent', 'takesBack'].filter((name) => !settled[name].failed).map((name) => settled[name].who);
    for (const one_ of [helper, leaver, ...posters]) await giveHome(one_);
    step(`${people.length} made-up people, their cards saved at Stripe`);
    if (!people.some((one_) => one_.customer)) throw Object.values(settled).find((one_) => one_.failed).failed;

    await switchFor(people.map((one_) => one_.id));
    // The server remembers a switch for a minute.
    const looker = has('free').who;
    const ruleToSee = await search(looker);
    const sees = await until(() => call(looker, 'GET', pathOf(ruleToSee)), (answer) => answer.status === 200, 75000);
    if (sees.status !== 200) stop(`The server doesn't show the automatic hold to somebody who has it (${sees.status} ${sees.body.code || sees.body.error || ''}).`);
    await all('update public."AgentRule" set enabled = false, paused_reason = \'ended\', ends_at = now() where id = $1', [ruleToSee]);
    step('the switches are on for them alone');

    await Promise.all([
      play(['1.1a', '1.1b', '2.1'], 'Visa, then canceled in the first 30 minutes', async () => {
        const deal = keep(await held(has('free')));
        await sayHeld('1.1', deal);
        await letGo(deal, {});
        await sayGone('2.1', deal);
      }),
      play(['1.2a', '1.2b', '2.2'], 'Mastercard, then canceled later', async () => {
        const deal = keep(await held(has('late')));
        await sayHeld('1.2', deal);
        await behind(['update public."Payment" set held_at = now() - interval \'45 minutes\' where id = $1', [deal.payment.id]], ['update public."AgentAttempt" set events = jsonb_set(events, \'{1,at}\', to_jsonb(now() - interval \'45 minutes\')) where id = $1', [deal.attempt.id]]);
        await letGo(deal, { reason: 'changed_mind' });
        await sayGone('2.2', deal);
      }),
      play(['1.3a', '1.3b', '2.5'], 'American Express, then a block', async () => {
        const deal = keep(await held(has('block')));
        await sayHeld('1.3', deal);
        await good(call(blocker, 'POST', `/api/users/${deal.who.id}/block`, {}));
        await sayGone('2.5', deal);
      }),
      play(['1.4a', '1.4b', '3.1', '3.2', '3.3'], 'Discover, then "I have it" and a refund', async () => {
        const deal = keep(await held(has('buy')));
        await sayHeld('1.4', deal);
        // The agreed hour is ten minutes away: from half an hour before it they can say that they have it.
        await behind(['update public."ListingOffer" set terms = jsonb_set(jsonb_set(terms, \'{window,start}\', to_jsonb(now() + interval \'10 minutes\')), \'{window,end}\', to_jsonb(now() + interval \'70 minutes\')) where id = $1', [deal.offer]]);
        const mine = (await good(call(deal.who, 'GET', `/api/listings/${deal.listing}/offers`))).offers.find((one_) => one_.id === deal.offer);
        const yes = () => call(deal.who, 'POST', `/api/listings/${deal.listing}/offers/${deal.offer}/complete`, { total_cents: CENTS, terms_key: mine.checkout?.confirm?.terms_key });
        const both = await Promise.all([yes(), yes()]);
        deal.isBought = true;
        const payment = await until(() => paymentOf(deal), (one_) => one_.payment_status === 'captured_hold');
        const intent = await atStripe(deal.id);
        const charges = (await stripe.charges.list({ payment_intent: deal.id, limit: 10 })).data;
        say('3.1', `${intent.status}, ${charges.length} charge(s), $${intent.amount_received / 100} received; our record: ${payment.payment_status === 'captured_hold' ? 'charged' : payment.payment_status} (our server answered ${both.map((one_) => one_.status).join(' and ')})`,
          intent.status === 'succeeded' && charges.length === 1 && charges[0].amount_captured === CENTS && intent.amount_received === CENTS && payment.payment_status === 'captured_hold', [deal.id, charges[0]?.id]);
        say('3.2', `$${charges[0]?.amount_captured / 100} at Stripe; our record: $${(payment.amount_platform_fee / 100).toFixed(2)} and $${(payment.amount_to_payee / 100).toFixed(2)}`, payment.amount_platform_fee === 1400 && payment.amount_to_payee === 21600 && charges[0]?.amount_captured === CENTS, [charges[0]?.id]);
        const refund = await call(admin, 'POST', `/api/payments/${payment.id}/admin-refund`, { reason: 'requested_by_customer', requestId: crypto.randomUUID() });
        const after = await until(() => paymentOf(deal), (one_) => one_.payment_status === 'refunded_full');
        const refunds = (await stripe.refunds.list({ payment_intent: deal.id, limit: 10 })).data;
        const charge = await stripe.charges.retrieve(charges[0].id);
        say('3.3', `${refunds.length} refund(s), ${refunds[0]?.status}, $${(refunds[0]?.amount || 0) / 100}, the charge reads refunded: ${charge.refunded}; our record: ${after.payment_status} (our server answered ${refund.status}${refund.body.error ? `: ${refund.body.error}` : ''})`,
          refunds.length === 1 && refunds[0].status === 'succeeded' && refunds[0].amount === CENTS && charge.refunded === true && after.payment_status === 'refunded_full', [refunds[0]?.id]);
      }),
      ...[['1.5', 'Diners Club', 'diners'], ['1.6', 'JCB', 'jcb'], ['1.7', 'UnionPay', 'unionpay']].map(([point, what, name]) => play([`${point}a`, `${point}b`], what, async () => {
        const deal = keep(await held(has(name)));
        await sayHeld(point, deal);
        if (name === 'jcb') { deal.endsAtTheBank = true; return; }
        await letGoHere(deal);
      })),
      play(['1.8a', '1.8b'], 'A card that is declined', async () => {
        const deal = keep(await has('declined').go());
        await accept(deal);
        const attempt = await until(() => attemptOf(deal), isDecided);
        const [intent, ...others] = await intentsOf(deal);
        deal.refusedId = intent?.id;
        const words = await until(() => saidTo(deal.who, deal), (text) => /declined/.test(text), 8000);
        say('1.8a', `${errorOf(intent)}, ends as ${intent?.status}, $${(intent?.amount_capturable || 0) / 100} held, ${1 + others.length} payment(s); the buyer reads: “${words.split(': ').slice(1).join(': ').slice(0, 60)}…”`,
          errorOf(intent) === 'card_declined' && intent.status === 'canceled' && !others.length && !intent.amount_capturable && attempt?.reservation_state === 'released' && /Your card was declined/.test(words), [intent?.id]);
        // What a second try after a stop of the server relies on: the same key gives the same no, and no second try at the bank.
        const again = await itemHold.ask(attempt);
        const now = await intentsOf(deal);
        say('1.8b', `${again.state}${again.why ? ` (${again.why})` : ''}, ${again.intent?.id === intent?.id ? 'the same payment' : 'another payment'}, ${now.length} in all`, again.state === 'refused' && again.why === 'declined' && again.intent?.id === intent?.id && now.length === 1, [again.intent?.id]);
      }),
      play(['1.9'], 'A card whose bank wants the person', async () => {
        const deal = keep(await has('approve').go());
        await accept(deal);
        const attempt = await until(() => attemptOf(deal), isDecided);
        const [intent, ...others] = await intentsOf(deal);
        deal.refusedId = intent?.id;
        const words = await until(() => saidTo(deal.who, deal), (text) => /approve it yourself/.test(text), 8000);
        const reason = await until(() => refusalOf(intent?.id), Boolean);
        say('1.9', `${reason || 'no message about it'} (on the payment afterwards: ${errorOf(intent)}), ends as ${intent?.status}, $${(intent?.amount_capturable || 0) / 100} held, ${1 + others.length} payment(s); the buyer reads: “${words.split(': ').slice(1).join(': ').slice(0, 60)}…”`,
          reason === 'authentication_required' && intent?.status === 'canceled' && !others.length && !intent.amount_capturable && attempt?.reservation_state === 'released' && /Your bank wants you to approve it yourself/.test(words), [intent?.id]);
      }),
      play(['1.10'], 'A debit card and a prepaid one', async () => {
        const who = other;
        const cards = [];
        for (const [name, token] of [['debit', 'pm_card_visa_debit'], ['prepaid', 'pm_card_mastercard_prepaid']]) cards.push([name, await saveCard(who, token)]);
        const rule = await search(who);
        const refused = [];
        for (const [, card] of cards) refused.push(await allow(who, rule, card).then(() => 'allowed', (err) => err.code || err.message));
        const made = (await stripe.paymentIntents.list({ customer: who.customer, limit: 10 })).data;
        say('1.10', `${cards.map(([, card]) => card.card_funding).join(' and ')}; ours: ${refused.join(' and ')}; ${made.length} payments asked for`, cards.every(([name, card]) => card.card_funding === name) && refused.every((code) => code === 'CARD_NOT_CREDIT') && !made.length, cards.map(([, card]) => card.stripe_payment_method_id));
      }),
      play(['2.4'], '"Take this back" while the bank is asked', async () => {
        const deal = keep(await has('back').go());
        // Stripe has said yes, and before that is written down the buyer takes the permission back over the server.
        meanwhile.set(deal.offer, async (answer) => { deal.id = answer.id; deal.was = answer.status; await good(call(deal.who, 'DELETE', pathOf(deal.rule))); return answer; });
        await placeHere(deal);
        await sayGone('2.4', deal, async ({ attempt }) => [`it was ${deal.was} before (ours: ${doings(attempt)})`, deal.was === 'requires_capture']);
      }),
      play(['6.1a', '6.1b', '6.2'], 'A helper booked, and the work done', async () => {
        const deal = await booked('work', { helper, inHours: 28 });
        await sayHeld('6.1', deal, async ({ intent }) => {
          const gig = await gigOf(deal);
          const elsewhere = intent.transfer_data || intent.on_behalf_of || intent.application_fee_amount;
          const account = await one('select stripe_account_id from public."StripeAccount" where user_id = $1', [deal.helper.id]);
          return [`the task is ${gig.status}, the helper has ${account ? 'an' : 'no'} account at Stripe, ${elsewhere ? 'a transfer' : 'no transfer'} in it`, gig.status === 'assigned' && gig.accepted_by === deal.helper.id && !elsewhere && !account];
        });
        await good(call(deal.who, 'POST', `/api/gigs/${deal.gig}/booking-seen`));
        await pass(deal, 28);
        await good(call(helper, 'POST', `/api/gigs/${deal.gig}/start`, {}));
        await good(call(helper, 'POST', `/api/gigs/${deal.gig}/mark-completed`, { note: 'All raked' }));
        const { gig } = await good(call(deal.who, 'GET', `/api/gigs/${deal.gig}`));
        const yes = () => call(deal.who, 'POST', `/api/gigs/${deal.gig}/confirm-completion`, { expectedReview: gig.completion_review });
        const both = await Promise.all([yes(), yes()]);
        deal.isBought = true;
        const charged = ['captured_hold', 'transfer_scheduled'];
        const payment = await until(() => paymentOf(deal), (one_) => charged.includes(one_.payment_status));
        const intent = await atStripe(deal.id);
        const charges = (await stripe.charges.list({ payment_intent: deal.id, limit: 10 })).data;
        say('6.2', `${intent.status}, ${charges.length} charge(s), $${intent.amount_received / 100} received; our record: ${charged.includes(payment.payment_status) ? 'charged' : payment.payment_status}, $${(payment.amount_platform_fee / 100).toFixed(2)} and $${(payment.amount_to_payee / 100).toFixed(2)} (our server answered ${both.map((one_) => one_.status).join(' and ')})`,
          intent.status === 'succeeded' && charges.length === 1 && intent.amount_received === TASK_CENTS && charges[0].amount_captured === TASK_CENTS && charged.includes(payment.payment_status) && payment.amount_platform_fee === 1275 && payment.amount_to_payee === 7225, [deal.id, charges[0]?.id]);
      }),
      play(['6.3'], 'A helper canceled late, with the fee', async () => {
        const deal = await booked('fee', { helper, inHours: 32 });
        await pass(deal, 1.2);
        await end(deal.who, deal, 'cancel', 'changed_plans');
        deal.isBought = true;
        const payment = await until(() => paymentOf(deal), (one_) => one_.metadata.gig_fee?.state === 'captured');
        const intent = await until(() => atStripe(deal.id), (one_) => one_.status === 'succeeded');
        const charge = intent.latest_charge;
        const attempt = await attemptOf(deal);
        say('6.3', `${intent.status}, $${intent.amount_received / 100} received, $${intent.amount_capturable / 100} still held, the charge: $${charge.amount / 100} held, $${charge.amount_captured / 100} captured, $${charge.amount_refunded / 100} given back, reads refunded: ${charge.refunded}; our record: ${payment.payment_status}, a fee of $${(payment.metadata.gig_fee?.fee_cents || 0) / 100} (${payment.metadata.gig_fee?.state}), the booking ${attempt.reservation_state}`,
          intent.status === 'succeeded' && intent.amount_received === 425 && !intent.amount_capturable && charge.amount_captured === 425 && payment.metadata.gig_fee?.state === 'captured' && payment.metadata.gig_fee.fee_cents === 425, [deal.id, charge.id]);
      }),
      play(['6.4'], 'A helper canceled in the free time', async () => {
        const deal = await booked('early', { helper, inHours: 36 });
        await end(deal.who, deal, 'reopen_bidding', null);
        await sayGone('6.4', deal, isOpenAgain(deal));
      }),
      play(['6.5'], 'A helper who can\'t come', async () => {
        const deal = await booked('leaves', { helper: leaver, inHours: 40 });
        await end(deal.helper, deal, 'worker_release', 'schedule_conflict');
        await sayGone('6.5', deal, isOpenAgain(deal));
      }),
      play(['6.6'], 'A helper, and a card that is declined', async () => {
        const deal = await bookNow(await wanted('noBank', { helper, inHours: 40 }));
        const [intent, ...others] = await intentsOf(deal);
        deal.refusedId = intent?.id;
        const words = await until(() => saidTo(deal.who, deal), (text) => /declined/.test(text), 8000);
        const theirs = await saidTo(deal.helper, deal);
        const gig = await gigOf(deal);
        say('6.6', `${errorOf(intent)}, ends as ${intent?.status}, $${(intent?.amount_capturable || 0) / 100} held, ${1 + others.length} payment(s); the task is ${gig.status}; the poster reads: “${(words.match(/[^.“]*declined\./) || ['nothing of it'])[0].trim()}”, the helper ${/booked you/i.test(theirs) ? 'READS OF A BOOKING' : 'reads of no booking'}`,
          errorOf(intent) === 'card_declined' && intent.status === 'canceled' && !others.length && !intent.amount_capturable && deal.attempt?.reservation_state === 'released' && gig.status === 'open' && /Your card was declined/.test(words) && !/booked you/i.test(theirs), [intent?.id]);
      }),
      play(['6.8'], '"Take this back" while the bank is asked for a helper', async () => {
        const deal = await wanted('takesBack', { helper, inHours: 44 });
        meanwhile.set(deal.gig, async (answer) => { deal.id = answer.id; deal.was = answer.status; await good(call(deal.who, 'DELETE', pathOf(deal.rule))); return answer; });
        await bookNow(deal);
        await sayGone('6.8', deal, async ({ attempt }) => { const [words, isSo] = await isOpenAgain(deal)(); return [`it was ${deal.was} before (ours: ${doings(attempt)}); ${words}`, isSo && deal.was === 'requires_capture' && !doings(attempt).includes('booked')]; });
      }),
    ]);

    // By itself: its round for lost answers runs with a clock three minutes ahead, and would take a hold that the bank is confirming at that moment for a refused one.
    await play(['4.1', '4.2', '4.3'], 'An answer that is lost', async () => {
      const deal = keep(await has('lost').go());
      meanwhile.set(deal.offer, async (answer) => { deal.id = answer.id; throw Object.assign(new Error('the answer was lost'), { type: 'StripeConnectionError' }); });
      const first = await placeHere(deal);
      const open = await attemptOf(deal);
      // The round that finishes such holds, as if it came by three minutes later.
      await hold.sweep(Date.now() + 3 * 60 * 1000);
      const attempt = await until(() => attemptOf(deal), isDecided);
      const payment = await paymentOf(deal);
      // The server finds it in Stripe's list, and doesn't need the key for that. So the request is sent again here, as it would be with a list that comes late.
      const again = await itemHold.ask(attempt);
      const there = await intentsOf(deal);
      const tries = asked.filter((one_) => one_.about === deal.offer);
      say('4.1', `${there.length} hold(s), $${there.reduce((sum, one_) => sum + one_.amount_capturable, 0) / 100} held; sent ${tries.length} times under ${new Set(tries.map((one_) => one_.key)).size} key, the second answer is ${again.intent?.id === deal.id ? 'the same payment' : 'another payment'}${tries[1]?.again ? ', marked as repeated' : ''}; our record: first ${first}, then ${payment?.payment_status}`,
        there.length === 1 && there[0].status === 'requires_capture' && there[0].id === deal.id && again.intent?.id === deal.id && open.dispatch_state === 'claiming' && payment?.payment_status === 'authorized' && payment.stripe_payment_intent_id === deal.id && attempt.processor_payment_state === 'authorized', there.map((one_) => one_.id));
      await keys(deal, tries[0]);
      await letGoHere(deal);
    });

    // By itself: the round that looks for a lost answer looks at every booking that is on its way.
    await play(['6.7'], 'A helper, and an answer that is lost', async () => {
      const deal = await wanted('silent', { helper, inHours: 48 });
      meanwhile.set(deal.gig, async (answer) => { deal.id = answer.id; throw Object.assign(new Error('the answer was lost'), { type: 'StripeConnectionError' }); });
      await autoReserve.lookAt(deal.rule);
      const [open, before_] = [await attemptOf(deal), await gigOf(deal)];
      await taskHold.sweep(Date.now() + 3 * 60 * 1000);
      deal.attempt = await until(() => attemptOf(deal), isDecided);
      const [payment, gig, there] = [await paymentOf(deal), await gigOf(deal), await intentsOf(deal)];
      const heard = (await saidTo(deal.helper, deal)).split(/booked you/i).length - 1;
      say('6.7', `${there.length} hold(s), $${there.reduce((sum, one_) => sum + one_.amount_capturable, 0) / 100} held; our record: first ${open?.dispatch_state === 'claiming' ? 'unknown' : open?.dispatch_state} and the task ${before_.status}, then ${payment?.payment_status} and ${gig.status}; the helper hears of ${heard} booking(s)`,
        there.length === 1 && there[0].id === deal.id && there[0].status === 'requires_capture' && there[0].amount_capturable === TASK_CENTS && open?.dispatch_state === 'claiming' && before_.status === 'open' && payment?.payment_status === 'authorized' && payment.stripe_payment_intent_id === deal.id && gig.status === 'assigned' && heard === 1, there.map((one_) => one_.id));
      if (gig.status === 'assigned') await end(deal.who, deal, 'reopen_bidding', null);
    });

    // Last, as it turns the switch off for everybody.
    await play(['2.3'], 'A stop', async () => {
      const deal = keep(await held(has('stopped')));
      await behind(['update public."AgentWatch" set permission = permission || \'{"per_purchase_cents": 20000}\' where id = $1', [deal.attempt.watch_id]]);
      const answer = await watchman.look(deal.attempt.id);
      const flag = await one('select enabled_globally or enabled_for_internal_team or cardinality(beta_user_ids) > 0 as is_on, limits->>\'stopped_why\' as why from public."FeatureFlag" where flag_name = \'deal_auto_hold\'');
      await sayGone('2.3', deal, async () => [`the second look: ${answer} (${flag.why}), the switch is ${flag.is_on ? 'ON' : 'off'}`, answer === 'stopped' && flag.is_on === false]);
    });
    await play(['5.1', '5.2', '5.3', '5.4'], 'Stripe\'s messages', messages);
  } finally { await putAway(); }

  /**
   * Nothing of this run stays held at Stripe, whatever happened before, and the switches are as they were. The server may still be asking for a hold that somebody said yes to a moment ago: so it
   * looks until nothing is on its way and nothing is held, twice in a row, three seconds apart.
   */
  async function clearUp() {
    const back = await switchBack().then(() => 'the switches are as they were', (err) => `THE SWITCHES COULD NOT BE PUT BACK: ${err.message}`);
    const ids = people.map((one_) => one_.id);
    let left = [];
    let clean = 0;
    for (const end = Date.now() + 90000; clean < 2 && Date.now() < end;) {
      left = (await all('select id from public."AgentAttempt" where user_id = any($1) and dispatch_state = \'claiming\' and reserved_at > now() - interval \'20 seconds\'', [ids])).map(() => 'a hold on its way');
      for (const customer of new Set(people.map((one_) => one_.customer).filter(Boolean))) {
        try {
          for (const intent of (await stripe.paymentIntents.list({ customer, limit: 100 })).data.filter((one_) => one_.status === 'requires_capture')) {
            left.push(intent.id);
            await stripe.paymentIntents.cancel(intent.id).then(() => step(`${intent.id} was still held, and is let go`), (err) => step(`${intent.id}: ${err.message}`));
          }
        } catch (err) { left.push(customer); step(`${customer}: ${err.message}`); }
      }
      clean = left.length ? 0 : clean + 1;
      if (clean < 2) await wait(3000);
    }
    step(`${clean < 2 ? `LOOK AT STRIPE, something may still be held: ${left.join(', ')}` : 'nothing of this run is held at Stripe any more'}; ${back}`);
    await pool.end().catch(() => {});
  }

  /** Over the same code as the server's, for somebody who isn't signed in. */
  async function letGoHere(deal) {
    const sales = require('../../services/marketplace/listingOfferService');
    const done = await sales.end(deal.offer, 'let_go', { by: 'buyer', actor: deal.who.id, why: 'changed_mind' });
    if (done.ending === 'letting_go') await sales.giveBack(done.offer);
  }

  /** What our second tries rely on, asked of Stripe directly. */
  async function keys(deal, first) {
    const Stripe = require('stripe');
    const bare = typeof Stripe === 'function' ? new Stripe(server.settings.STRIPE_SECRET_KEY, { maxNetworkRetries: 0 }) : Stripe;
    const { customer, amount, currency, metadata } = first.params;
    const other = { customer, amount, currency, payment_method_types: ['card'], capture_method: 'manual', metadata: { ...metadata, closes: 'true' } };
    const no = await bare.paymentIntents.create(other, { idempotencyKey: first.key }).then((made) => ({ made: made.id }), (err) => err);
    say('4.2', no.made ? 'another payment was made' : `${no.type} ${no.statusCode ?? ''} ${no.code || ''}, nothing is made`, !no.made && no.type === 'StripeIdempotencyError', [no.made]);
    const key = `hold-try-${tag}-two`;
    const plain = { ...other, metadata: { hold_try: tag } };
    const two = await Promise.all([1, 2].map(() => bare.paymentIntents.create(plain, { idempotencyKey: key }).then((made) => ({ id: made.id }), (err) => ({ code: err.code, type: err.type, status: err.statusCode }))));
    const made = [...new Set(two.map((one_) => one_.id).filter(Boolean))];
    const busy = two.find((one_) => !one_.id);
    say('4.3', busy ? `one is made, the other hears ${busy.type} ${busy.status} ${busy.code}` : `both hear of ${made.length === 1 ? 'the same one' : `${made.length} different ones`}`, made.length === 1 && (!busy || busy.code === 'idempotency_key_in_use'), made);
    for (const id of made) await bare.paymentIntents.cancel(id).catch(() => {});
  }

  /** Stripe's own events about these payments: sent to the server late, in the wrong order and twice. */
  async function messages() {
    const secret = server.settings.STRIPE_WEBHOOK_SECRET;
    const jcb = deals.find((deal) => deal.endsAtTheBank);
    const ours = new Set(deals.flatMap((deal) => [deal.id, deal.refusedId]).filter(Boolean));
    const isOurs = (event) => ours.has(event.data.object.id) || ours.has(event.data.object.payment_intent);
    const events = async () => { const found = []; for await (const event of stripe.events.list({ created: { gte: Math.floor(BEGAN / 1000) - 5 }, limit: 100 })) if (isOurs(event)) found.push(event); return found; };
    // The bank, or somebody at Stripe, ends a hold: only a message tells us.
    if (jcb) await stripe.paymentIntents.cancel(jcb.id);
    const found = await until(events, (list) => deals.filter((deal) => deal.id).every((deal) => list.some((event) => event.data.object.id === deal.id && ['payment_intent.canceled', 'payment_intent.succeeded'].includes(event.type))), 45000);
    const kinds = [...new Set(found.map((event) => event.type))].sort();
    const has = (deal, kind) => found.some((event) => event.type === kind && event.data.object.id === deal.id);
    const missing = deals.filter((deal) => deal.id).flatMap((deal) => ['payment_intent.amount_capturable_updated', deal.isBought ? 'payment_intent.succeeded' : 'payment_intent.canceled'].filter((kind) => !has(deal, kind)).map((kind) => `${kind} of ${deal.id}`));
    for (const deal of deals.filter((one_) => one_.refusedId)) if (!found.some((event) => event.type === 'payment_intent.payment_failed' && event.data.object.id === deal.refusedId)) missing.push(`payment_intent.payment_failed of ${deal.refusedId}`);
    say('5.1', `${found.length} events of version ${[...new Set(found.map((event) => event.api_version))].join(', ')}: ${kinds.join(', ')}${missing.length ? `; missing: ${missing.join(', ')}` : ''}`, !missing.length);
    if (!secret) { for (const point of ['5.2', '5.3']) say(point, 'the server has no STRIPE_WEBHOOK_SECRET (README, step 4)', null); return; }
    const came = new Set((await all('select stripe_event_id from public."StripeWebhookEvent" where stripe_event_id = any($1)', [found.map((event) => event.id)])).map((row) => row.stripe_event_id));
    const send = async (event) => {
      const payload = JSON.stringify(event);
      const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
      const answer = await fetch(`${server.url}/api/webhooks/stripe`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, body: payload });
      return { status: answer.status, body: await answer.json().catch(() => ({})) };
    };
    if (jcb) {
      const canceled = found.find((event) => event.type === 'payment_intent.canceled' && event.data.object.id === jcb.id);
      const was = (await paymentOf(jcb)).payment_status;
      const answer = canceled ? await send(canceled) : { status: 'Stripe made no payment_intent.canceled' };
      const payment = await until(() => paymentOf(jcb), (one_) => one_.payment_status === 'canceled', 8000);
      const words = await until(() => saidTo(jcb.who, jcb), (text) => /ended|isn’t held/i.test(text), 8000);
      say('5.2', `payment_intent.canceled (reason: ${canceled?.data.object.cancellation_reason ?? 'none'}), our server answered ${answer.status}; our record was ${was} and is ${payment.payment_status}; the buyer ${/ended|isn’t held/i.test(words) ? 'hears it' : 'hears nothing'}`,
        payment.payment_status === 'canceled' && answer.status === 200 && /ended|isn’t held/i.test(words), [jcb.id, canceled?.id]);
    }
    const ids = people.map((one_) => one_.id);
    const everything = async () => JSON.stringify(await one(`select (select jsonb_agg(jsonb_build_array(id, payment_status, refunded_amount, amount_to_payee) order by id) from public."Payment" where payer_id = any($1)) as payments,
      (select jsonb_agg(jsonb_build_array(id, reservation_state, processor_payment_state, events) order by id) from public."AgentAttempt" where user_id = any($1)) as holds, (select jsonb_agg(jsonb_build_array(id, status, ending) order by id) from public."ListingOffer" where buyer_id = any($1)) as offers,
      (select jsonb_agg(jsonb_build_array(id, status, accepted_by, payment_status) order by id) from public."Gig" where user_id = any($1)) as tasks,
      (select jsonb_agg(jsonb_build_array(user_id, title, body) order by id) from public."Notification" where user_id = any($1)) as notices`, [ids]));
    await wait(2000);
    const was = await everything();
    const late = [...found].sort((a, b) => b.created - a.created || (a.id < b.id ? 1 : -1));
    const first = [];
    for (const event of late) first.push(await send(event));
    const second = await Promise.all(late.slice(0, 40).map(send));
    await wait(3000);
    const is = await everything();
    const changed = Object.keys(JSON.parse(was)).filter((name) => JSON.stringify(JSON.parse(was)[name]) !== JSON.stringify(JSON.parse(is)[name]));
    const bad = first.map((answer, i) => [late[i].type, answer.status]).filter(([, status]) => status !== 200).map(([type, status]) => `${type} ${status}`);
    say('5.3', `${first.length} sent, ${bad.length ? `not taken: ${[...new Set(bad)].join(', ')}` : 'all taken'}; again: ${second.filter((answer) => answer.body.duplicate).length} of ${second.length} known; ${changed.length ? `changed: ${changed.join(', ')}` : 'nothing changed'}`, !bad.length && !changed.length && second.every((answer) => answer.status === 200 && answer.body.duplicate));
    say('5.4', came.size ? `${came.size} of ${found.length} came` : '`stripe listen` wasn\'t running', came.size ? came.size === found.length : null);
  }

  return finish();
}

main().then((code) => process.exit(code), (err) => {
  console.error(err instanceof Stop ? `Stopped: ${err.message}` : `It broke off: ${err.stack}`);
  if (planned) finish();
  process.exit(2);
});
