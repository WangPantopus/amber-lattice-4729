'use strict';

/**
 * A buyer's and a seller's goal on the pages people already have (docs/product/deal-agent/07-items-contract.md, section 10): their row and receipts on
 * Taken care of, their own page, what waits in Needs you, and what the job does with them. Only the owner ever gets one of these.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const stripeService = require('../../../stripe/stripeService');
const pauses = require('../../ai/pauses');
const standing = require('../../ai/rules');
const { clip } = require('../../ai/assistantKit');
const store = require('../store');
const levels = require('../levels');
const words = require('../words');
const badges = require('../badge');
const progress = require('../progress');
const { DEAL_AUTO_HOLD, DEAL_LEARNING, DEAL_PRIVATE, DISPATCH, itemsOn, itemDealsOn, privateOn, privateOnOrThrow, onNow } = require('../switches');
const { hadSince } = require('../../featureFlagService');
const facts = require('./facts');
const offers = require('./offers');
const goals = require('./goals');
const find = require('./find');
const result = require('./result');
const inbox = require('./inbox');
const evidence = require('./evidence');
const places = require('../places');
const questions = require('./questions');
// Lazily: what is private is Dispatch's, and only read where its switch is on.
const privately = () => require('./private/find');
const watches = () => require('./private/watches');
const asks = () => require('./private/asks');
const privateGoal = () => require('./private/goal');
// Lazily: a search that is shared at home (../household.js) reads this file's goals.
const household = () => require('../household');
// Lazily: discussing an item is behind a switch of its own, and its run reads this file's goals.
const talk = () => ({ talks: require('./talk/talks'), run: require('./talk/run'), store: require('./talk/store'), view: require('./talk/view'), tell: require('./talk/tell') });

const LOOK_MS = 30 * 60 * 1000;
// A search that rests on something agreed goes on resting this much longer each time it is looked at.
const RESTS_MS = 2 * 24 * 60 * 60 * 1000;
const TELL_EVERY_MS = 3 * 60 * 60 * 1000;
const BEFORE_END_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const ASKS_A_RUN = 3;
const ROLES = ['buyer', 'seller'];
// What the job keeps for itself in a goal, beside what its owner said.
const OWN_NOTES = Object.fromEntries(['card_id', 'accepted_offer', 'agreed', 'agreed_in', 'fresh', 'told', 'found', 'found_private', 'checked', 'checked_private', 'compared_at', 'best_cents', 'before', 'review_why'].map((key) => [key, undefined]));
const isItemRole = (row) => ROLES.includes(row.config?.role);
const RUN_KINDS = ['deal_item_found', 'deal_item_asked', 'deal_offers_compared', 'deal_accepted', 'deal_sent', 'deal_item_ended'];
const dealLink = (row) => `pantopus://deals/${row.id}`;
const offersLink = (listingId) => `pantopus://listings/${listingId}/offers`;
/** The one thing a seller's goal is about, public or private, and where its offers are. */
const thingId = (config) => config.listing_id || config.private_id;
const thingLink = (config) => (config.private_id ? privately().link(config.private_id) : offersLink(config.listing_id));
const control = (kind, label, more = {}) => ({ kind, label, style: 'plain', id: null, link: null, on_row: false, confirm: null, ...more });

const accountOf = (userId) => require('../talk/talks').accountOf(userId);
const NO_TALK = { open: 0, settled: null, sent: false, name: null };
/** What each instruction to negotiate is in the middle of: Map(rule id → { open, settled, sent, name }). */
async function talkingOf(rows, now = Date.now()) {
  const out = new Map();
  for (const row of rows.filter((one) => one.config.level === 'negotiate')) {
    const { run, store: talkStore, view: talkView, tell } = talk();
    const threads = (row.config.role === 'seller' ? await talkStore.ofListing(row.config.listing_id) : await run.goalThreads(row)).filter((thread) => ['open', 'agreed'].includes(thread.state) && Date.parse(thread.expires_at) > now);
    const settled = threads.find((thread) => thread.state === 'agreed') || null;
    const sent = settled ? await talkView.sentFor([settled], await talkStore.stepsOf([settled])) : new Map();
    out.set(row.id, { open: threads.length, settled, sent: Boolean(settled && sent.get(settled.id)), name: settled ? await tell.firstOf(talkStore.personOn(settled, talkStore.other(row.config.role))) : null });
  }
  return out;
}

/** What a buyer agreed on already, though the job hasn't looked since: Map(rule id → { badge, bought }), the badge of the offer itself, and whether one is theirs by now. Unread, nothing is said. */
async function tookOf(rows) {
  const out = new Map();
  await Promise.all(rows.filter((row) => row.config.role === 'buyer' && row.enabled).map(async (row) => {
    try {
      const [mine, hidden] = await Promise.all([find.offersOf(row, row.config), privately().mineOf(row)]);
      const found = { mine, private: { mine: hidden } };
      if (!find.agreedIn(found)) return;
      const offer = mine.find((one) => one.status === 'accepted');
      out.set(row.id, { badge: offer ? await badges.ofOffer(offer.listing, offer, { reader: 'buyer' }) : null, bought: Boolean(find.agreedIn(found, ['completed'])) });
    } catch (err) { logger.warn('deals.agreed_unread', { ruleId: row.id, error: err.message }); }
  }));
  return out;
}

const NOT_ALLOWED = { allowed: false, offer: null, offered: false, goes: false, asked: false };
/**
 * What Pantopus may agree to by itself in each search (../spend/permission.js), and the offer it sent there: Map(rule id → { allowed, offer, offered, goes, asked }). `goes`: that
 * offer is taken back when the search stops, as nobody holds a card for it (take_back_rule_offers). `offered`: it sent one, whatever became of it. `asked`: the bank is being asked, so it
 * goes when that has answered.
 */
async function allowedFor(rows) {
  const out = new Map();
  const ids = rows.filter((row) => row.config.role === 'buyer' && row.config.level === 'negotiate').map((row) => row.id);
  if (!ids.length) return out;
  const [watches_, sent] = await Promise.all([
    supabaseAdmin.from('AgentWatch').select('user_id, created_at, expires_at, rule:permission->>rule_id, card:permission->card').in('user_id', [...new Set(rows.map((row) => row.user_id))]).eq('status', 'active').not('permission', 'is', null),
    supabaseAdmin.from('ListingOffer').select('id, listing_id, sent_by_rule, status, amount, ending, listing:listing_id(title)').in('sent_by_rule', ids),
  ]);
  if (watches_.error || sent.error) throw new Error(`Permissions of searches read failed: ${(watches_.error || sent.error).message}`);
  const open = (sent.data || []).filter((offer) => !offer.ending && ['pending', 'countered', 'accepted'].includes(offer.status));
  const yes = open.filter((offer) => offer.status === 'accepted');
  const [held, asked] = yes.length ? await Promise.all(['heldAmong', 'askedAmong'].map((name) => require('../spend/hold')[name](yes.map((offer) => offer.id)))) : [new Set(), new Set()];
  // One that they are paying for themself stays as well (take_back_rule_offers).
  await Promise.all(yes.filter((offer) => !held.has(offer.id)).map(async (offer) => { if ((await require('../../marketplace/listingOfferService').checkoutPayments(offer)).some((one) => !['canceled', 'failed'].includes(one.payment_status))) held.add(offer.id); }));
  for (const id of ids) {
    const newest = (watches_.data || []).find((one) => one.rule === id && Date.parse(one.expires_at) > Date.now());
    // (Not one from before the switch went off, also when it is on again.)
    const watch = newest && await hadSince(DEAL_AUTO_HOLD, newest.user_id, newest.created_at) ? newest : null;
    const offer = open.find((one) => one.sent_by_rule === id) || null;
    out.set(id, { allowed: Boolean(watch), offer, offered: (sent.data || []).some((one) => one.sent_by_rule === id), goes: Boolean(offer && (offer.status !== 'accepted' || (watch?.card && !held.has(offer.id)))), asked: Boolean(offer && asked.has(offer.id)) });
  }
  return out;
}
/** What a tap does to what Pantopus sent for them, read before it: their own stop cancels a yes that no card is held for, and a pause never does (17-founder-review.md, 83B). */
function endWords({ allowed, offer, goes, asked }) {
  const price = offer && words.dollars(Math.round(Number(offer.amount) * 100));
  const title = offer && `“${clip(offer.listing?.title || 'it', 60)}”`;
  const yes = offer?.status === 'accepted';
  return {
    stop: !offer ? 'Pantopus stops this search. Offers you made stay.' : !yes ? `Pantopus stops this search and takes back the ${price} offer it sent for you. Offers you made yourself stay.`
      : goes && asked ? `Pantopus stops this search. It’s asking your bank right now to hold your card for ${title}. As soon as that has answered, it lets go of the hold and cancels ${title}.`
      : goes ? `Pantopus stops this search and cancels ${title}: its seller has said yes, and nothing is held on your card for it yet.` : `Pantopus stops this search. ${title}, which it agreed on for you, stays reserved. Open it to release it yourself.`,
    pause: !allowed && !offer ? null : { title: 'Pause this search?', yes: 'Pause', no: 'Keep looking',
      body: !offer ? 'I stop looking, and what you allowed ends. Allow it anew when you go on.' : !yes ? `I stop looking, and take back the ${price} offer I sent for you. Offers you made yourself stay.`
        : goes ? `I stop looking, and don’t hold your card by myself any more. ${title} stays reserved for you: reserve it yourself, or release it.` : `I stop looking. ${title} stays reserved for you. Open it to release it yourself.` },
  };
}
const ALLOWED_SENTENCE = 'Pantopus looks for it and negotiates for you, inside your total. It may agree on one by itself, as you allowed. You’re charged only when you confirm that you have it.';

/** The items these goals are about, their open offers and what is being discussed, read once: { listingOf, offersOf, talking, took, may }. */
async function readFor(rows, { telling = false } = {}) {
  const sellers = rows.filter((row) => row.config.role === 'seller');
  const ids = [...new Set(sellers.map((row) => row.config.listing_id).filter(Boolean))];
  const found = await talkingOf(rows);
  const talking = (row) => found.get(row.id) || NO_TALK;
  const [took, allowed] = await Promise.all([telling ? tookOf(rows) : new Map(), allowedFor(rows)]);
  const may = (row) => allowed.get(row.id) || NOT_ALLOWED;
  if (!sellers.length) return { listingOf: new Map(), offersOf: () => [], talking, took, may, far: new Map() };
  const hidden = await privateGoal().readFor(sellers.filter((row) => row.config.private_id));
  const [listings, open] = !ids.length ? [{ data: [] }, { data: [] }] : await Promise.all([
    supabaseAdmin.from('Listing').select(find.FIELDS).in('id', ids), supabaseAdmin.from('ListingOffer').select('id, listing_id, buyer_id, status, expires_at').in('listing_id', ids).in('status', ['pending', 'accepted']).limit(1000),
  ]);
  if (listings.error || open.error) throw new Error(`Items of deals read failed: ${(listings.error || open.error).message}`);
  const own = new Map(rows.map((row) => [row.config.listing_id, row.user_id]));
  const listingOf = new Map([...(listings.data || []).filter((listing) => listing.user_id === own.get(listing.id)).map((listing) => [listing.id, listing]), ...hidden.things]);
  return {
    talking, took, may, listingOf, far: telling ? await progress.sellers(sellers, listingOf) : new Map(),
    offersOf: (id, status) => [...(open.data || []), ...hidden.offers].filter((offer) => offer.listing_id === id && offer.status === status && (status !== 'pending' || Date.parse(offer.expires_at) > Date.now())),
  };
}

/** Whether what a goal works on is over, though the job hasn't looked yet: 'fulfilled', 'closed', 'ended' or null. */
function overNow(row, listing, now) {
  if (!row.enabled && store.OVER.includes(row.paused_reason)) return row.paused_reason;
  if (row.config.role === 'seller') {
    if (listing?.status === 'sold') return 'fulfilled';
    if (!listing || !['active', 'pending_pickup'].includes(listing.status)) return 'closed';
  }
  return Date.parse(row.ends_at) <= now ? 'ended' : null;
}

const NOUNS = { buyer: 'search', seller: 'comparison' };
/** "Three fit within 10 miles, one of them a private match." */
function foundLine({ found, found_private: hidden, radius_miles: miles }) {
  const also = !hidden ? '' : hidden === found ? (found === 1 ? ', as a private match' : ', all private matches') : `, ${words.numberWord(hidden).toLowerCase()} of them ${hidden === 1 ? 'a private match' : 'private matches'}`;
  return `${words.numberWord(found)} ${words.plural(found, 'fits', 'fit')} within ${miles} ${words.plural(miles, 'mile')}${also}.`;
}
/** One row of Taken care of, with what its page shows about it. */
function view(row, read, { now: at, paused }) {
  const { config } = row;
  const now = at.setZone(config.zone);
  const buyer = config.role === 'buyer';
  const listing = buyer ? null : read.listingOf.get(thingId(config));
  const over = overNow(row, listing, now.toMillis());
  const withAll = paused && !over && row.paused_reason === 'review';
  const state = over ? 'off' : withAll ? 'paused' : row.enabled ? 'on' : 'off';
  const until = words.at(config.until, config.zone);
  const title = buyer ? goals.buyerTitle(config) : clip(listing?.title, 80) || 'Something you sell';
  const waiting = buyer ? [] : read.offersOf(thingId(config), 'pending');
  const held = buyer ? Boolean(config.agreed || read.took.has(row.id)) : read.offersOf(thingId(config), 'accepted').length > 0;
  const { open, settled, sent, name } = read.talking(row);
  const { allowed, offer: mine, offered } = read.may(row);
  const ends = buyer ? endWords(read.may(row)) : null;
  const auto = !buyer && config.auto ? ` I say yes to ${words.dollars(config.auto.from_cents)} or more, once.` : buyer ? (allowed ? ' I may agree on one, as you allowed.' : ' You approve purchases.') : ' You accept.';
  const with_ = (n) => `Discussing terms with ${words.numberWord(n).toLowerCase()} ${buyer ? words.plural(n, 'seller') : words.plural(n, 'buyer')}. Ends ${words.shortWhen(until, now)}.${auto}`;
  // What waits for this person's decision: settled terms that are theirs to send or to accept, one they said yes to and haven't paid, or an offer that fits.
  const own = read.took.get(row.id)?.badge || null;
  const decides = state !== 'on' ? null : held ? (own && (own.key === 'approval' || (own.key === 'reserved' && own.tone === 'amber')) ? own : null)
    : (settled ? sent !== buyer : !buyer && !config.auto && !open && read.far.get(row.id)?.best) ? badges.badge('approval') : null;
  let line;
  if (over === 'fulfilled') line = buyer ? `You bought one. I stopped looking${config.saved_search_id ? ', and its alert is off' : ''}.` : 'Sold.';
  else if (over === 'closed') line = 'It isn’t for sale any more.';
  else if (over && buyer && !config.found && !row.run_count && !offered) line = 'Search ended. No matches.';
  else if (over) line = `${buyer ? 'Search ended' : 'Ended'} ${words.shortWhen(words.at(Date.parse(row.ends_at) <= now.toMillis() ? row.ends_at : row.updated_at, config.zone), now)}.`;
  else if (withAll) line = 'Paused with everything else';
  else if (!row.enabled) line = row.paused_reason !== 'review' ? 'You paused it.' : store.REVIEW_LINE[config.review_why] ? store.REVIEW_LINE[config.review_why] : 'Paused. Review it to start again.';
  // Theirs already, and the job ends it at its next look: they aren't asked again whether they have it.
  else if (buyer && read.took.get(row.id)?.bought) line = 'You bought one. I stopped looking.';
  else if (buyer && held) line = `${mine?.status === 'accepted' ? 'I agreed on one, as you allowed' : 'You agreed on one'}, so I’m not looking for others. Tell me when it’s yours.`;
  else if (!buyer && held) line = `${config.accepted_offer && read.offersOf(thingId(config), 'accepted').some((offer) => offer.id === config.accepted_offer) ? 'I accepted an offer, as you set it up.' : 'You accepted an offer.'} If it falls through, I go on comparing.`;
  else if (settled) line = `Terms settled with ${name}. ${sent ? (buyer ? 'They accept next' : 'Their offer is in: you accept') : buyer ? 'Send your offer' : 'They send the offer next'}. Nothing is ${buyer ? 'bought' : 'sold'} yet.`;
  else if (open) line = with_(open);
  else if (buyer && mine) line = `I sent an offer of ${words.dollars(Math.round(Number(mine.amount) * 100))}, as you allowed. ${mine.status === 'countered' ? 'The seller suggested another price: that one is yours to answer.' : 'The seller answers next.'}`;
  else if (buyer) line = config.found ? `${foundLine(config)} ${allowed ? 'I send an offer for one that fits what you allowed.' : 'You make the offer.'}` : `Nothing fits yet. I’ll keep looking until ${words.shortWhen(until, now)}.`;
  else line = waiting.length ? `${waiting.length === 1 ? 'One offer so far' : `Comparing ${words.numberWord(waiting.length).toLowerCase()} offers`}. Ends ${words.shortWhen(until, now)}.${auto}` : `No offers yet. Ends ${words.shortWhen(until, now)}.${config.auto ? auto : ''}`;
  const noun = config.level === 'negotiate' ? 'negotiation' : NOUNS[config.role];
  const said = buyer ? goals.buyerWords(config, now) : listing ? goals.sellerWords(listing, config, now) : null;
  const controls = over ? [
    control('delete_rule', 'Delete', { style: 'destructive', id: row.id, confirm: { title: 'Delete this?', body: 'Pantopus forgets what it did here. Your offers, sales and payments stay.', yes: 'Delete', no: 'Keep it' } }),
  ] : [
    control('deal_open', buyer ? 'See what fits' : 'See the offers', { link: buyer ? dealLink(row) : thingLink(config) }),
    ...(settled ? [control('deal_talk', 'See the settled terms', { link: `pantopus://listings/${settled.subject_id}/talks/${settled.id}`, on_row: true })] : open ? [control('deal_talk', 'See the discussions', { link: buyer ? dealLink(row) : thingLink(config) })] : []),
    ...(row.enabled ? [control('deal_pause', `Pause this ${noun}`, { style: 'filled', id: row.id, confirm: ends?.pause || null })] : withAll ? [] : [control('deal_resume', 'Review and start again', { style: 'filled', id: row.id, on_row: true })]),
    control('deal_edit', buyer ? 'Change search' : 'Change instructions', { id: row.id }),
    control('deal_end', buyer ? 'Stop looking' : 'Stop comparing', { style: 'destructive', id: row.id, confirm: { title: buyer ? 'Stop looking?' : 'Stop comparing?', body: buyer ? ends.stop : config.private_id ? 'The offers stay. You can still compare them yourself.' : 'The offers stay on your listing. You can still compare them yourself.', yes: 'Stop', no: 'Keep it' } }),
  ];
  return {
    id: `deal:${row.id}`, kind: buyer ? 'deal_buy' : 'deal_sell', title, line, state, badge: decides, next_at: state === 'on' ? until.toUTC().toISO() : null,
    progress: state !== 'on' ? null : buyer ? (held ? null : progress.forBuyer(row, { title, open })) : listing && read.far.has(row.id) ? progress.forSeller(listing, { ...read.far.get(row.id), waiting: waiting.length, open, now: now.toMillis() }) : null, why: state === 'off' ? over || (row.paused_reason === 'review' ? 'review' : 'you') : null, level: config.level, chosen_level: levels.chosenOf(config), deal_id: row.id, revision: row.revision, link: dealLink(row),
    detail: {
      sentence: said ? (allowed ? ALLOWED_SENTENCE : said.sentence) : 'The item this was about is gone.', next: state === 'on' && until > now ? `Ends ${words.shortWhen(until, now)}` : null,
      note: over ? null : state === 'paused' ? 'It waits for you to review it once you resume.' : buyer ? 'You confirm every purchase. Nobody sees your limit.' : `${config.auto ? 'I accept only what you allowed.' : 'You accept.'} Nobody sees your minimum.`,
    },
    lately: [], controls,
  };
}

/** A goal's count without the private things in it, for somebody who doesn't have them any more. */
const publicCount = (row) => (row.config.found_private || row.config.checked_private ? { ...row, config: { ...row.config, found: (row.config.found || 0) - (row.config.found_private || 0), found_private: null, checked: (row.config.checked || 0) - (row.config.checked_private || 0), checked_private: null, best_cents: row.config.found_private ? null : row.config.best_cents } } : row);
/** For Taken care of: this person's rows, or none without the switches. */
async function rowsOf(user, rows, { now, paused }) {
  const all = rows.filter(isItemRole);
  if (!all.length || !(await itemDealsOn(user))) return [];
  const mine = await privateOn(user) ? all : all.filter((row) => !row.config.private_id).map(publicCount);
  const read = await readFor(mine, { telling: true });
  return mine.map((row) => view(row, read, { now, paused }));
}

/** A run as a receipt. `time`: when it was, already in words. */
function receiptOf(run, time) {
  const about = clip(run.outcome?.about, 80) || 'your search';
  const link = run.outcome?.private_id ? privately().link(run.outcome.private_id) : run.outcome?.listing_id ? `pantopus://listings/${run.outcome.listing_id}` : run.rule_id ? `pantopus://deals/${run.rule_id}` : null;
  if (run.kind === 'deal_item_found') return { kind: 'deal', title: `Found ${run.outcome?.count === 1 ? 'one that fits' : `${words.numberWord(run.outcome?.count || 0).toLowerCase()} that fit`}`, line: `${about} · ${time}`, link: run.rule_id ? `pantopus://deals/${run.rule_id}` : null };
  if (run.kind === 'deal_item_asked') return { kind: 'deal', title: `Asked a seller: ${about}`, line: time, link };
  if (run.kind === 'deal_offers_compared') return { kind: 'deal', title: `Compared ${words.numberWord(run.outcome?.count || 2).toLowerCase()} ${words.plural(run.outcome?.count || 2, 'offer')}: ${about}`, line: time, link: run.outcome?.private_id ? privately().link(run.outcome.private_id) : run.outcome?.listing_id ? offersLink(run.outcome.listing_id) : null };
  // The offer it sent in their name, inside what they allowed (../spend/reserve.js): the same words as under "What happened" on the search's page.
  if (run.kind === 'deal_sent') return { kind: 'deal', title: `Sent ${clip(run.outcome?.name, 40) || 'a seller'} your ${run.outcome?.price ? `${run.outcome.price} ` : ''}offer: ${about}`, line: `As you allowed · ${time}`, link };
  if (run.kind === 'deal_accepted') return { kind: 'deal', title: `Accepted ${clip(run.outcome?.name, 40) || 'an'}’s ${run.outcome?.price || ''} offer: ${about}`, line: `As you set it up · ${time}`, link: run.outcome?.listing_id ? offersLink(run.outcome.listing_id) : null };
  return { kind: 'deal', title: `${run.outcome?.role === 'seller' ? 'Comparison' : 'Search'} ended: ${about}`, line: time, link: run.rule_id ? `pantopus://deals/${run.rule_id}` : null };
}

// ─── Its own page ──────────────────────────────────────────────────────────

const STATUS = { buyer: { on: 'SEARCH IN PROGRESS', paused: 'PAUSED', over: 'ENDED' }, seller: { on: 'COMPARING OFFERS', paused: 'PAUSED', over: 'ENDED' } };

/**
 * GET /api/ai/deals/:id for one of these two. `history`: what it did, from instructions.js. `all`: the app draws private matches too
 * (08-private-matches-contract.md, section 3); any other reads the public ones, as before.
 */
async function page(user, row, { at, history, all = false }) {
  const { config } = row;
  const buyer = config.role === 'buyer';
  const now = words.at(at, config.zone);
  const paused = await pauses.isPaused(user.id);
  const read = await readFor([row], { telling: true });
  let shown = view(row, read, { now, paused });
  const over = store.isOver(row) || ['ended', 'fulfilled', 'closed'].includes(shown.why);
  const listing = buyer ? null : read.listingOf.get(thingId(config)) || null;
  const live = row.enabled && !paused && !over;
  // What each amount leaves the seller, by their real fee. Unread, the amounts stand alone.
  const rate = buyer ? null : await stripeService.itemRate(row.user_id).catch(() => null);
  const sum = rate ? (cents) => offers.sumFor(cents, rate) : null;
  const said = buyer ? goals.buyerWords(config, now) : listing ? goals.sellerWords(listing, config, now, { sum }) : null;
  // When it really ended, which can be before the day it was set to end on.
  const ended = words.at(Date.parse(row.ends_at) <= now.toMillis() ? row.ends_at : row.updated_at, config.zone);
  if (said && over) said.summary = said.summary.map((item) => (item.label === 'Stop looking' ? { label: 'Search ended', value: goals.whenText(ended, now) } : item));
  const state = over ? 'over' : shown.state === 'paused' ? 'paused' : store.stateOf(row);
  const rest = buyer ? await buyerPart(user, row, { now, at, live, all, mine: read.may(row).offer, ended: over ? ended.toMillis() : null }) : await (config.private_id ? privateSellerPart : sellerPart)(row, listing, { user, at, live });
  // The line at the top counts what the list below it shows.
  const { settled } = rest;
  const bought = Boolean(settled?.bought);
  if (buyer && live) shown = view({ ...row, config: { ...config, agreed: config.agreed || settled?.agreed || false, found: rest.matches.length, found_private: rest.matches.filter((one) => one.audience === 'private').length } }, read, { now, paused });
  delete rest.settled;
  const talks = await talksOf(user, row, listing, at);
  const negotiating = config.level === 'negotiate' && state === 'on';
  const agreedOn = buyer && live && Boolean(settled?.agreed || config.agreed);
  const byMe = read.may(row).offer?.status === 'accepted';
  const accepted = !buyer && read.offersOf(thingId(config), 'accepted').length > 0;
  // What they let Pantopus agree to by itself, for the people of that switch alone (deals/spend).
  // Also after the seller's yes, as long as nothing is held for it: until then they can take it back.
  const permission = buyer && live && !settled?.bought && (!agreedOn || read.may(row).allowed) ? await require('../spend/permission').forPage(user, row) : null;
  if (permission?.take_back && rest.proposal?.kind === 'match') rest.proposal.note = 'This is the seller’s own price. I only send an offer by myself at your first offer or less, or on terms that a seller and I have settled.';
  // The asking price is the listing's, as it is now. The rest is what the seller confirmed.
  if (said && listing && !config.private_id) said.summary = said.summary.map((item) => (item.label === 'Asking price' ? { label: item.label, value: listing.price ? words.dollars(Math.round(Number(listing.price) * 100)) : 'Not said', ...(sum && listing.price ? { note: sum(Math.round(Number(listing.price) * 100)).line } : {}) } : item));
  return {
    id: row.id, role: config.role, level: config.level, chosen_level: permission?.take_back ? levels.HANDLE : levels.chosenOf(config), state, revision: row.revision, title: shown.title, status_line: buyer && state === 'on' && (bought || agreedOn) ? (bought ? 'BOUGHT' : byMe ? 'AGREED FOR YOU' : 'YOU AGREED ON ONE') : !buyer && state === 'on' && accepted ? 'WAITING FOR THE SALE' : negotiating ? 'NEGOTIATING FOR YOU' : STATUS[config.role][state], line: bought ? 'You bought one. I stopped looking.' : shown.line, progress: bought ? null : shown.progress, sentence: said && !permission?.take_back ? said.sentence : shown.detail.sentence,
    rows: said ? said.summary : [], promise: over ? null : buyer ? (permission?.take_back ? 'I agree only to what you allowed.' : 'You confirm every purchase.') : `${config.auto ? 'I accept only what you allowed.' : 'You accept.'} Your minimum stays private.`, terms: { ...config, ...OWN_NOTES }, summary: said ? said.summary : [],
    controls: shown.controls, history, talks, ...rest, ...(permission ? { permission } : {}),
  };
}
/** The discussions a goal is about, newest first: a seller's all on the item, a buyer's those it began. */
async function talksOf(user, row, listing, at) {
  const { talks, run, store: talkStore } = talk();
  if (!(await talks.talkOn(user))) return [];
  if (row.config.private_id) return [];
  const threads = (row.config.role === 'seller' ? listing ? await talkStore.ofListing(listing.id) : [] : await run.goalThreads(row)).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice(0, 20);
  const byItem = new Map();
  for (const thread of threads) byItem.set(thread.subject_id, [...(byItem.get(thread.subject_id) || []), thread]);
  const { read } = require('./listing');
  const lists = await Promise.all([...byItem].map(async ([id, some]) => { const item = listing || await read(id).catch(() => null); return item ? talks.listed(item, some, row.config.role, at) : []; }));
  const place = new Map(threads.map((thread, i) => [thread.id, i]));
  return lists.flat().sort((a, b) => place.get(a.id) - place.get(b.id));
}

/** Something private they agreed on goes on when its switch goes off, or can't be read: until it is theirs or falls through, nothing else is looked for. */
const keptBeside = (row, found) => ((!found.private || found.private.unread) && row.config.agreed_in ? privately().agreement(row) : null);

/**
 * What stands between this person and a seller while nothing is looked for: paused, their own offers as before; over, those that are still open. The question before both says
 * that such a one stays, so its page keeps the way to it.
 */
async function stillStands(user, row, { all, ended }) {
  const { config } = row;
  const shows = all && await privateOn(user);
  const [open, hidden] = await Promise.all([find.offersOf(row, config), shows ? privately().mineOf(row) : null]);
  const stays = (at) => ended == null || Date.parse(at) <= ended;
  const waits = (offer) => ended == null || offer.status !== 'completed';
  return { mine: open.filter((offer) => waits(offer) && stays(offer.created_at)), private: hidden && { mine: hidden.filter((offer) => waits(offer) && stays(offer.invite.sent_at)) } };
}

async function buyerPart(user, row, { now, at, live, all, mine = null, ended = null }) {
  const { config } = row;
  const until = words.at(config.until, config.zone);
  const found = live ? await find.matchesFor(row, { now: at.getTime(), strict: false }) : null;
  const own = found || await stillStands(user, row, { all, ended });
  const beside = all && own.private;
  // An app that doesn't draw private matches gets the public ones, and is told that there is more.
  const draws = all && found?.private;
  const fits = found ? (draws ? find.together(found, config) : found.fits) : [];
  const counts = found && { found: find.together(found, config).length, found_private: found.private?.fits.length || null, best_cents: progress.bestOf(find.together(found, config)) };
  // Seen: Needs you stops saying so, and its row has the same count. Not a change of the terms, so the revision stays.
  if (found && !found.private?.unread && (config.fresh || (config.found || 0) !== counts.found || (config.found_private || null) !== counts.found_private || (config.best_cents ?? null) !== counts.best_cents)) {
    const { error } = await supabaseAdmin.from('AgentRule').update({ config: { ...config, ...counts, fresh: null }, updated_at: new Date().toISOString() }).eq('id', row.id).eq('updated_at', row.updated_at);
    if (error) logger.warn('deals.seen_not_saved', { ruleId: row.id, error: error.message });
  }
  // Agreed on one: nothing else is proposed beside it.
  const agreed = Boolean(found && (find.agreedIn(found) || await keptBeside(row, found)));
  const shown = agreed ? [] : fits;
  const best = shown[0] || null;
  const prices = found && config.kind ? await evidence.about({ kind: config.kind, condition: config.condition || fits[0]?.listing.condition || null, point: found.home, except: { sellerId: row.user_id } }, at.getTime()) : null;
  const unseen = !all && !agreed ? found?.private?.fits.length || 0 : 0;
  const keep = `${unseen ? `${words.numberWord(unseen)} more ${words.plural(unseen, 'fits as a private match', 'fit as private matches')}. Update the app to see ${unseen === 1 ? 'it' : 'them'}. ` : ''}I’ll keep looking until ${words.longWhen(until, now)}.`;
  // Said beside a price only when there is something to say.
  const evidenceLine = prices && prices.basis !== 'none' ? prices.line : null;
  const talked = found && !agreed ? await talkedAbout(row, now, evidenceLine) : null;
  // An offer of theirs that waits can become a purchase any minute: the next one isn't put beside it. All that fits stays in the list.
  const waits = Boolean(found) && !agreed && find.waitsIn(found);
  const ask = found ? [...found.ask, ...(draws ? found.private.ask : [])] : [];
  const photos = draws ? await privately().picturesOf([...shown, ...ask].filter((item) => item.private)) : null;
  const pictures = await result.picturesOf([...shown, ...ask].filter((item) => !item.private).map((item) => item.listing.id));
  const photosOf = (item) => (item.private ? photos.get(item.row.id) : pictures.get(item.listing.id)) || [];
  // Which of the two a match is: only for an app that asked.
  const stands = new Map(await Promise.all(own.mine.map(async (offer) => [offer.id, await badges.ofOffer(offer.listing, offer, { reader: 'buyer', now: at.getTime() })])));
  const drawn = (item) => (item.private ? privately().matchView(item, config, now, { photos: photosOf(item) }) : { ...(draws ? { ref: { type: 'listing', id: item.listing.id }, audience: 'public', audience_line: null } : {}), ...find.matchView(item, config, now, { photos: photosOf(item) }) });
  const outside = found ? [...found.outside, ...(draws ? found.private.outside : [])] : [];
  const prefer = found ? find.decidedIn(found, config, { all: Boolean(draws) }) : null;
  const worth = found ? find.worthLine(found, config, { all: Boolean(draws) }) : null;
  const proposed = () => (best.private ? privately().proposalView(best, config, now, { photos: photosOf(best), why: [worth, find.cheaperLine(best, outside, config), find.preferLine(prefer), evidenceLine] }) : find.proposalView(best, { ...found, outside }, config, now, { evidenceLine, prefer, worth, photos: photosOf(best) }));
  return {
    proposal: talked || (best && !waits ? proposed() : null), matches: shown.map(drawn), ask: ask.map(drawn),
    matches_line: shown.length ? `${words.numberWord(shown.length)} ${words.plural(shown.length, 'fits', 'fit')}` : null, matches_note: waits ? `${mine && mine.status !== 'accepted' ? 'I sent an offer for you' : 'You’ve made an offer'}. I’ll suggest the next one if it isn’t accepted.` : best ? keep : null,
    // (Not while an offer waits: something did fit, and changing the search would take that offer back.)
    none: found && !best && !agreed && !talked && !waits ? { title: found.noHome ? 'Add your home to search near it.' : unseen ? 'Nothing public fits yet.' : 'Nothing fits yet.', line: keep, actions: ['Change search', 'Stop'] } : null,
    offers: [...own.mine.map((offer) => ({ ...(beside ? { ref: { type: 'listing', id: offer.listing_id }, audience: 'public', audience_line: null } : {}), id: offer.id, listing_id: offer.listing_id, title: offer.listing.title, status: offer.status, badge: stands.get(offer.id), line: offers.buyerTitle(offers.termsOf(offer), now), link: `pantopus://listings/${offer.listing_id}` })),
      ...(beside ? beside.mine.map((offer) => privately().offerView(offer, now)) : [])],
    evidence: prices, link: null, settled: { agreed, bought: Boolean(found && find.agreedIn(found, ['completed'])) }, ...(all && found?.private ? { private_line: found.private.line } : {}),
  };
}
/** What a discussion of this goal came to, before anything at a full price: settled terms, else what a seller suggested last and waits for this person. */
async function talkedAbout(row, now, evidenceLine) {
  if (row.config.level !== 'negotiate') return null;
  const { run, store: talkStore, view: talkView } = talk();
  const live = (await run.goalThreads(row)).filter((thread) => ['open', 'agreed'].includes(thread.state) && Date.parse(thread.expires_at) > now.toMillis());
  if (!live.length) return null;
  const steps = await talkStore.stepsOf(live);
  const sent = await talkView.sentFor(live, steps);
  const settled = live.find((thread) => thread.state === 'agreed' && !sent.has(thread.id));
  // One that Pantopus is about to answer itself isn't put to its owner.
  const suggested = live.filter((thread) => { const last = steps.get(thread.id).at(-1); return thread.state === 'open' && last?.side === 'seller' && Date.parse(last.expires_at) > now.toMillis() && (talkStore.manualAt(thread, 'buyer') || talkStore.lookedAt(thread, 'buyer') >= last.revision); })
    .sort((a, b) => steps.get(a.id).at(-1).terms.total_cents - steps.get(b.id).at(-1).terms.total_cents)[0];
  const thread = settled || (live.some((one) => one.state === 'agreed') ? null : suggested);
  if (!thread) return null;
  const listing = await require('./listing').read(thread.subject_id).catch(() => null);
  if (!listing || listing.status !== 'active') return null;
  const step = settled ? steps.get(thread.id).find((one) => one.revision === thread.agreed_revision) : steps.get(thread.id).at(-1);
  // The seller changed the item since: those terms are off, and the discussion's own page shows both.
  if (talkView.moved(listing, step)) return null;
  const other = find.differs(listing, step.terms, await places.homeOf(row.user_id), row.config);
  return find.talkProposal(listing, thread, step, row.config, now, { settled: Boolean(settled), until: settled ? thread.expires_at : step.expires_at, link: talkView.link(thread), evidenceLine, other, photos: (await result.picturesOf([listing.id])).get(listing.id) || [] });
}
async function sellerPart(row, listing, { at, live }) {
  const board = live && listing ? await inbox.page(listing, { deal: { id: row.id, state: 'on', revision: row.revision, terms: row.config }, at }) : null;
  return {
    listing_id: row.config.listing_id, count_line: board?.count_line || null, recommendation: board?.recommendation || null, no_pick: board?.no_pick || null, best: board?.recommendation ? board.offers.find((offer) => offer.id === board.recommendation.offer_id) : null,
    none: board && !board.offers.length ? board.empty : null, evidence: board?.evidence || null, link: listing ? offersLink(listing.id) : null,
  };
}

/** The same page for something only people it fits can see: its own inbox, and no price of anybody else's (private/inbox.js). */
async function privateSellerPart(row, listing, { user, at, live }) {
  const board = live && listing ? await require('./private/inbox').page(user, listing.id, at) : null;
  return {
    listing_id: null, ref: privately().ref(row.config.private_id), audience: 'private', audience_line: 'Private match', count_line: board?.count_line || null, recommendation: board?.recommendation || null, no_pick: board?.no_pick || null, best: board?.recommendation ? board.offers.find((offer) => offer.id === board.recommendation.offer_id) : null,
    none: board && !board.offers.length ? board.empty : null, evidence: null, link: listing ? thingLink(row.config) : null,
  };
}

/** The seller's own instruction for one item, for the inbox: { id, state, revision, terms } or null. */
const dealFor = (user, listingId) => dealOf(user, () => store.forListing(user.id, listingId));
/** The owner's own instruction for one private thing. */
const dealForPrivate = (user, id) => dealOf(user, () => store.forPrivate(user.id, id));
async function dealOf(user, readRule) {
  const row = await itemDealsOn(user) ? await readRule() : null;
  if (!row) return null;
  const ended = store.isOver(row);
  const runs = row.enabled && !ended && !(await pauses.isPaused(user.id));
  return { id: row.id, state: runs ? 'on' : ended ? 'over' : 'paused', revision: row.revision, terms: row.config };
}

// ─── What waits ────────────────────────────────────────────────────────────

/** For Needs you: offers to compare, new ones that fit, and this person's own offers on items that changed: plain facts. */
async function waitingFor(user, now = Date.now()) {
  const out = { offers: [], matches: [], outdated: [], talks: [] };
  // Asked first: while it is off, nothing of a deal is read for anybody.
  if (!(await itemsOn(user))) return out;
  out.talks = await talksWaiting(user, now);
  if (await itemDealsOn(user)) {
    const rows = (await store.mine(user.id)).filter((row) => isItemRole(row) && row.enabled);
    const read = await readFor(rows);
    for (const row of rows) {
      // Offers on a private thing wait in Needs you already, from Dispatch.
      if (row.config.private_id) continue;
      const listing = row.config.role === 'seller' ? read.listingOf.get(row.config.listing_id) : null;
      if (overNow(row, listing, now)) continue;
      const waiting = listing?.status === 'active' ? read.offersOf(listing.id, 'pending') : [];
      if (waiting.length) out.offers.push({ deal_id: row.id, listing_id: listing.id, title: listing.title, count: waiting.length, until: new Date(Math.min(Date.parse(row.config.until), ...waiting.map((offer) => Date.parse(offer.expires_at)))).toISOString(), link: offersLink(listing.id) });
      if (row.config.role === 'buyer' && row.config.fresh && !row.config.agreed) out.matches.push({ deal_id: row.id, count: row.config.fresh, title: goals.buyerTitle(row.config), link: dealLink(row) });
    }
  }
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id, listing_id, status, expires_at, accepted_until, facts_version, listing:listing_id!inner(id, title, condition, item_facts, facts_version, facts_changed)').eq('buyer_id', user.id).in('status', ['pending', 'countered', 'accepted']).not('facts_version', 'is', null).limit(100);
  if (error) throw new Error(`Own offers read failed: ${error.message}`);
  for (const offer of data || []) {
    const until = offer.status === 'accepted' ? offer.accepted_until : offer.expires_at;
    if (Date.parse(until) > now && facts.isOutdated(offer.listing, offer)) out.outdated.push({ offer_id: offer.id, listing_id: offer.listing_id, title: offer.listing.title, until, link: `pantopus://listings/${offer.listing_id}` });
  }
  return out;
}

/** Offers for discussion to answer, settled terms to send, a sent one to accept. What this person's own instruction is about to answer isn't there. */
async function talksWaiting(user, now) {
  const { talks, store: talkStore, view: talkView, tell } = talk();
  // What can't be answered while the switch is off isn't asked for. What was settled is.
  const on = await talks.talkOn(user);
  const { data, error } = await supabaseAdmin.from('DealThread').select(talkStore.THREAD).eq('subject_kind', 'listing').or(`opener_id.eq.${user.id},responder_id.eq.${user.id}`).in('state', ['open', 'agreed']).gt('expires_at', new Date(now).toISOString()).order('expires_at', { ascending: true }).limit(50);
  if (error) throw new Error(`Negotiations read failed: ${error.message}`);
  if (!data?.length) return [];
  const steps = await talkStore.stepsOf(data);
  const sent = await talkView.sentFor(data, steps);
  const { read } = require('./listing');
  return (await Promise.all(data.map(async (thread) => {
    const role = talkStore.personOn(thread, 'seller') === user.id ? 'seller' : 'buyer';
    const last = steps.get(thread.id).at(-1);
    if (!last || (thread.state === 'open' ? !on || last.side === role || Date.parse(last.expires_at) <= now : (role === 'buyer') === sent.has(thread.id))) return null;
    const listing = await read(thread.subject_id).catch(() => null);
    if (!listing) return null;
    if (thread.state === 'open') {
      const agent = await talks.agentOf({ user, listing, thread, role });
      if (agent?.on && talkStore.lookedAt(thread, role) < last.revision) return null;
    }
    // Settled, and the item isn't what it was: there is nothing to send any more.
    if (thread.state === 'agreed' && role === 'buyer' && talkView.moved(listing, steps.get(thread.id).find((step) => step.revision === thread.agreed_revision))) return null;
    const price = thread.state === 'agreed' ? words.dollars(steps.get(thread.id).find((step) => step.revision === thread.agreed_revision).terms.total_cents) : null;
    return { talk_id: thread.id, listing_id: listing.id, title: listing.title, name: await tell.firstOf(talkStore.personOn(thread, talkStore.other(role))), until: thread.state === 'open' ? last.expires_at : thread.expires_at, kind: thread.state === 'open' ? 'offer' : role === 'buyer' ? 'send' : 'accept', price, link: thread.state === 'agreed' && role === 'seller' ? offersLink(listing.id) : talkView.link(thread) };
  }))).filter(Boolean);
}

// ─── The job ───────────────────────────────────────────────────────────────

/** "Negotiate for me": the first offers. A failure there never holds up the rest. */
async function begin(row, now) {
  if (row.config.level !== 'negotiate') return;
  await talk().run.begin(row, now).catch((err) => logger.warn('deals.item_talks_not_begun', { ruleId: row.id, error: err.message }));
}

/** What this goal has told its owner about: { ids, lastAt }. */
async function told(row) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').select('outcome, closed_at').eq('rule_id', row.id).eq('kind', 'deal_item_found').order('closed_at', { ascending: false }).limit(60);
  if (error) throw new Error(`Deal runs read failed: ${error.message}`);
  return { ids: new Set((data || []).flatMap((run) => [...(run.outcome?.listing_ids || []), ...(run.outcome?.private_ids || [])])), lastAt: data?.[0] ? Date.parse(data[0].closed_at) : 0 };
}

/** Asks the sellers of items that would fit what their listing doesn't say, a few at a time. Whoever can't be asked is left out. */
async function askFor(row, found, { runRecord, stillOn }) {
  if (!row.config.ask) return;
  let left = ASKS_A_RUN;
  // With their role: a switch may be on for the team alone.
  const asker = await accountOf(row.user_id);
  // What this search rests on (job.js isAllowed), asked again right before each question is stored: off is off at once. One that can't be read asks nobody, and the search is run again.
  const names = [...(row.config.repeat_id ? [DEAL_LEARNING] : []), ...(row.config.level === 'negotiate' ? [require('../talk/talks').NEGOTIATION] : [])];
  // Only a listing whose seller chose this kind has these questions, and so with a private thing.
  for (const item of [...found.ask, ...(found.private?.ask || [])].filter((one) => one.why === 'facts' && !one.asked && facts.kindOf(one.listing) === row.config.kind)) {
    if (left <= 0 || !(await stillOn(row))) return;
    try {
      if (!item.private && !(await questions.reachable(item.listing, row.user_id))) continue;
      const allowed = () => onNow(asker, item.private ? [...names, DEAL_PRIVATE, DISPATCH] : names, { item: true });
      if (!(await (item.private ? asks() : questions).ask(item.private ? asker : { id: row.user_id }, item.listing.id, item.open, { allowed }))) return;
      await runRecord(row, 'deal_item_asked', 'Asked a seller', { about: item.listing.title, ...(item.private ? { private_id: item.listing.id } : { listing_id: item.listing.id }), keys: item.open });
      left -= 1;
    } catch (err) {
      if (err.code === 'TOO_MANY_QUESTIONS') return;
      if (!err.status && !(err.statusCode < 500)) throw err;
    }
  }
}

/** What was bought, for ending what else looked for it. */
const bought = (found) => { const [one] = [...found.mine.map((offer) => ({ status: offer.status, thing: offer.listing })), ...(found.private?.mine || []).map((offer) => ({ status: offer.status, thing: offer.item.scope_packet.item_specs }))].filter((offer) => offer.status === 'completed'); return one ? { title: one.thing.title, category: one.thing.category } : null; };

/** Bought: the alerts it came from stop with it (design, page 16). */
async function met(row, found) {
  await watches().met(row, bought(found));
  if (!row.config.saved_search_id) return;
  const { error } = await supabaseAdmin.from('SavedSearch').update({ notify_new_matches: false }).eq('id', row.config.saved_search_id).eq('user_id', row.user_id);
  if (error) logger.warn('deals.alert_not_stopped', { ruleId: row.id, error: error.message });
}

/** Agreed on one while another offer of theirs still waits: said once, because a second yes would be a second purchase. */
async function tellOther(row, found) {
  const [other] = found.mine.filter((offer) => ['pending', 'countered'].includes(offer.status));
  if (!other) return;
  await standing.notify(row.user_id, {
    title: 'You have another offer out', body: `You agreed on one. Your offer on ${clip(other.listing.title, 60)} still waits: withdraw it if you only want one.`, link: `pantopus://listings/${other.listing_id}`,
    key: `deal:${row.id}:other:${other.id}`, ruleId: row.id, kind: 'deal_other_offer', expiresAt: Date.parse(other.expires_at),
  });
}

async function runBuyer(row, now, kit) {
  const nextMs = Math.min(now + LOOK_MS, Date.parse(row.ends_at));
  const found = await find.matchesFor(row, { now });
  if (find.agreedIn(found, ['completed'])) {
    const done = await finish(row, 'fulfilled', kit);
    if (done) await met(row, found);
    return done;
  }
  const kept = await keptBeside(row, found);
  if (kept === 'completed') return finish(row, 'fulfilled', kit);
  // Agreed on one: nothing more is looked for, asked or told while that stands.
  if (kept || find.agreedIn(found)) {
    const hidden = found.private?.mine.find((offer) => offer.status === 'accepted');
    // It is met when the thing is theirs, which is often after the day they stop looking: until then it rests, and doesn't end. One of several that
    // repeat ends with its own period.
    const endsMs = row.config.repeat_id ? null : Math.max(Date.parse(row.ends_at), now + RESTS_MS);
    if (await kit.moveOn(row, { nextMs, endsMs, config: { agreed: true, agreed_in: hidden?.ref.id || (kept ? row.config.agreed_in : null), fresh: null } }, now)) await tellOther(row, found);
    await household().tellReserved(row).catch((err) => logger.warn('deals.home_not_told', { ruleId: row.id, error: err.message }));
    return undefined;
  }
  // What it rested on fell through, and the time they gave it is over.
  if (Date.parse(row.config.until) <= now) return finish(row, 'ended', kit);
  await askFor(row, found, kit);
  await begin(row, now);
  const before = await told(row);
  const fits = find.together(found, row.config);
  // A private thing they heard of from a heads-up of their own is no news.
  const heard = await privately().toldByWatch(row.user_id, fits.filter((item) => item.private && !before.ids.has(item.listing.id)).map((item) => item.listing.id));
  const fresh = fits.filter((item) => !before.ids.has(item.listing.id) && !heard.has(item.listing.id));
  const known = { ...(await progress.noted(row, { ids: found.compared, hidden: found.private?.compared || [] }, now)), best_cents: progress.bestOf(fits) };
  const quiet = { ...known, found: fits.length, found_private: found.private?.fits.length || null, agreed: false, agreed_in: null, fresh: Math.min(row.config.fresh || 0, fits.length) || null };
  if (!fresh.length || now - before.lastAt < TELL_EVERY_MS) { await kit.moveOn(row, { nextMs, config: quiet }, now); return undefined; }
  if (!(await kit.stillOn(row))) return undefined;
  const ids = (list) => list.map((item) => item.listing.id);
  // Recorded before it is said: a stop in between costs one notice, never a second one.
  await kit.runRecord(row, 'deal_item_found', `Found ${fresh.length} that ${words.plural(fresh.length, 'fits', 'fit')}`, { count: fresh.length, about: goals.buyerTitle(row.config), listing_ids: ids(fresh.filter((item) => !item.private)), private_ids: ids(fresh.filter((item) => item.private)) });
  if (!(await kit.moveOn(row, { nextMs, config: { ...quiet, fresh: fresh.length }, ran: true }, now))) return undefined;
  const at = words.at(now, row.config.zone);
  const one = fresh.length !== 1 ? null : fresh[0].private ? privately().matchView(fresh[0], row.config, at) : find.matchView(fresh[0], row.config, at);
  await standing.notify(row.user_id, {
    title: one ? one.headline : `${words.numberWord(fresh.length)} fit your search`, body: one ? `${one.title} fits what you’re looking for.${fresh[0].private ? ' It’s a private match.' : ''}` : `${goals.buyerTitle(row.config)}. Open it to see each full price.`, link: dealLink(row),
    key: `deal:${row.id}:found:${new Date(now).toISOString().slice(0, 13)}`, ruleId: row.id, kind: 'deal_item_found', expiresAt: Math.min(now + DAY_MS, Date.parse(row.ends_at)),
  });
  return 'told';
}

async function runSeller(row, now, kit) {
  const read = await readFor([row]);
  const listing = read.listingOf.get(thingId(row.config));
  const over = overNow(row, listing, now);
  if (over) return finish(row, over, kit, listing?.title);
  // "Negotiate for me" was said about the item as it was. One that changed since waits for a new look.
  if (row.config.level === 'negotiate' && (await talk().run.stopIfChanged(row, listing))) return 'suspended';
  if (listing.status === 'active') await begin(row, now);
  const ends = Date.parse(row.ends_at);
  const remindAt = ends - BEFORE_END_MS;
  const count = listing.status === 'active' ? read.offersOf(listing.id, 'pending').length : 0;
  if (now >= remindAt && count && !row.config.told && (await kit.stillOn(row))) {
    await kit.runRecord(row, 'deal_offers_compared', `Compared ${count} ${words.plural(count, 'offer')}`, { count, about: listing.title, ...(row.config.private_id ? { private_id: listing.id } : { listing_id: listing.id }) });
    if (!(await kit.moveOn(row, { nextMs: ends, config: { told: true }, ran: true }, now))) return undefined;
    await standing.notify(row.user_id, { title: `${words.numberWord(count)} ${words.plural(count, 'offer')} to compare`, body: listing.title, link: thingLink(row.config), key: `deal:${row.id}:compare:${row.revision}`, ruleId: row.id, kind: 'deal_offers_compared', expiresAt: ends });
    return 'told';
  }
  await kit.moveOn(row, { nextMs: Math.min(now < remindAt ? remindAt : ends, now + LOOK_MS) }, now);
  return undefined;
}

async function finish(row, reason, kit, about = null) {
  const done = await store.finish(row, reason);
  if (!done) return undefined;
  if (reason === 'ended' && !row.config.repeat_id) await kit.runRecord(row, 'deal_item_ended', 'Ended', { about: about || (row.config.role === 'buyer' ? goals.buyerTitle(row.config) : 'Something you sell'), role: row.config.role });
  return 'finished';
}

/** One due goal, from services/deals/job.js, which holds its lease. */
async function run(row, now, kit) {
  if (Date.parse(row.ends_at) <= now) return finish(row, 'ended', kit);
  // Without the switch for private matches, an instruction about one waits for its owner to read it again.
  if (row.config.private_id && !(await privateOnOrThrow(await accountOf(row.user_id)))) return await store.change(row, { enabled: false, paused_reason: 'review' }) ? 'suspended' : undefined;
  return row.config.role === 'buyer' ? runBuyer(row, now, kit) : runSeller(row, now, kit);
}

module.exports = { ROLES, RUN_KINDS, isItemRole, rowsOf, receiptOf, page, dealFor, dealForPrivate, waitingFor, run, view, readFor, overNow };
