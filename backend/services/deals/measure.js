'use strict';

/**
 * How the deal agent does, in counts (docs/product/deal-agent/design-revision-2.html page 23, and 10-learning-contract.md, section 10): for each role
 * how many instructions found something, came to terms and were finished, each beside what it is a part of, and beside what people did
 * without one. For the founder alone (GET /api/admin/deals/measure). Nobody is named, no limit, minimum or aim is read, a middle value is
 * only given for five or more, and nothing here is ever called a saving: what somebody would have paid at most is theirs. What must stay at
 * zero in a trial is compared inside the database (deal_breaches), which answers with counts alone.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { payeeKeeps, KEPT_COLUMNS } = require('../walletSettlementService');
const { canonicalGigCategory } = require('../magicTaskService');

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE = 1000;
const MOST = 5000;
const LEAST = 5;
const TOOK = ['accepted', 'completed'];
// How something that was agreed on went wrong, by the state of its payment, and by what a completed sale's record says.
const PAID_BACK = { refund_pending: 'refunded', refunded_partial: 'refunded', refunded_full: 'refunded', disputed: 'disputed', canceled: 'cancelled' };
const REVERSED = { refunded: 'refunded', part_refunded: 'refunded', disputed: 'disputed', cancelled: 'cancelled' };
// Somebody was hired, also where it was called off afterwards; a helper who was let go again leaves no such time.
const wasHired = (gig) => Boolean(gig?.accepted_at) && gig.status !== 'open';

async function all(build, what) {
  const out = [];
  for (let from = 0; from < MOST; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(`${what} read failed: ${error.message}`);
    out.push(...(data || []));
    if ((data || []).length < PAGE) break;
  }
  return out;
}
async function allIn(ids, build, what) {
  const some = [...new Set(ids.filter(Boolean))];
  const parts = [];
  for (let i = 0; i < some.length; i += 100) parts.push(some.slice(i, i + 100));
  const out = [];
  for (const part of parts) out.push(...await all(() => build(part), what));
  return out;
}
function middle(numbers) {
  if (numbers.length < LEAST) return { of: numbers.length, median: null };
  const sorted = [...numbers].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return { of: sorted.length, median: sorted.length % 2 ? sorted[half] : Math.round((sorted[half - 1] + sorted[half]) / 2) };
}
const share = (count, of) => ({ count, of, percent: of ? Math.round((count / of) * 100) : null });
const by = (rows, key) => rows.reduce((map, row) => map.set(row[key], [...(map.get(row[key]) || []), row]), new Map());

const minutesFrom = (from, to) => Math.max(0, Math.round((to - from) / 60000));
const firstOf = (rows) => rows.reduce((at, row) => Math.min(at, Date.parse(row.created_at)), Infinity);
const or = (at) => (Number.isFinite(at) ? at : null);
/** The same for what people did by themselves: tasks, or items. `made`: { taken, finished, trouble, firstAt, takenAt }. */
function byHand(made) {
  const taken = made.filter((one) => one.taken);
  const ended = (how) => taken.filter((one) => one.trouble === how).length;
  return {
    went_wrong: share(taken.filter((one) => one.trouble).length, taken.length), cancelled: ended('cancelled'), refunded: ended('refunded'), disputed: ended('disputed'),
    minutes_to_decide: middle(taken.filter((one) => one.firstAt && one.takenAt && one.firstAt <= one.takenAt).map((one) => minutesFrom(one.firstAt, one.takenAt))),
  };
}

/** One role's way from an instruction to something finished. `made`: { matched, approvedAt, finished, trouble } for each instruction; `trouble`: how it went wrong. */
function ladder(made) {
  const [matched, approved, finished] = [made.filter((one) => one.matched || one.approvedAt), made.filter((one) => one.approvedAt), made.filter((one) => one.finished)];
  const ended = (how) => approved.filter((one) => one.trouble === how).length;
  return {
    instructions: made.length, negotiating: share(made.filter((one) => one.negotiates).length, made.length), from_repeating: share(made.filter((one) => one.repeats).length, made.length), found_something: share(matched.length, made.length), came_to_terms: share(approved.length, matched.length), finished: share(finished.length, approved.length),
    went_wrong: share(approved.filter((one) => one.trouble).length, approved.length), cancelled: ended('cancelled'), refunded: ended('refunded'), disputed: ended('disputed'), minutes_to_terms: middle(approved.map((one) => minutesFrom(one.since, one.approvedAt))),
    // From the first offer or bid there was to a yes: how long a decision takes, which is what people who do it by hand have as well.
    minutes_to_decide: middle(approved.filter((one) => one.firstAt && one.firstAt <= one.approvedAt).map((one) => minutesFrom(one.firstAt, one.approvedAt))),
  };
}

const OFFER = 'id, listing_id, status, responded_at, updated_at, completed_at, created_at, reversal, final_item_cents, final_delivery_cents, final_fee_cents';
/** What a seller was left with: said only for a sale that is over and stands. */
const leftOf = (offer) => (offer.status === 'completed' && !offer.reversal && offer.final_item_cents != null ? offer.final_item_cents + (offer.final_delivery_cents || 0) - (offer.final_fee_cents || 0) : null);
const numbers = (list) => list.filter((one) => one != null);

async function measure({ days = 30, now = Date.now() } = {}) {
  const span = Math.min(180, Math.max(1, parseInt(days, 10) || 30));
  const since = new Date(now - span * DAY_MS).toISOString();
  // Only what says how it went: no limit, minimum, aim or travel number leaves the database here.
  const rules = await all(() => supabaseAdmin.from('AgentRule').select('id, user_id, kind, enabled, paused_reason, ends_at, created_at, role:config->>role, level:config->>level, gig_id:config->>gig_id, listing_id:config->>listing_id, private_id:config->>private_id, agreed_in:config->>agreed_in, repeat_id:config->>repeat_id, found:config->>found, categories:config->categories, item_kind:config->>kind, booked:config->booked_ids, plan:config->plan->>weekend_of').in('kind', ['deal', 'deal_repeat']).gte('created_at', since).order('created_at', { ascending: true }), 'Instructions');
  const deals = rules.filter((row) => row.kind === 'deal');
  // What is private is counted nowhere, so an instruction about it would only look like one that found nothing.
  const of = (role) => deals.filter((row) => row.role === role && !row.private_id && !row.agreed_in);
  const people = (role) => [...new Set(of(role).map((row) => row.user_id))];
  const [gigs, bids, jobs, listings, bought, tasks, items, threads] = await Promise.all([
    allIn(of('poster').map((row) => row.gig_id), (ids) => supabaseAdmin.from('Gig').select('id, status, accepted_at, payment_id').in('id', ids), 'Tasks'), allIn(of('poster').map((row) => row.gig_id), (ids) => supabaseAdmin.from('GigBid').select('gig_id, created_at').in('gig_id', ids), 'Bids'),
    allIn(people('helper'), (ids) => supabaseAdmin.from('Gig').select('id, accepted_by, category, status, accepted_at, payment_id').in('accepted_by', ids).gte('accepted_at', since), 'Jobs'), allIn(of('seller').map((row) => row.listing_id), (ids) => supabaseAdmin.from('ListingOffer').select(OFFER).in('listing_id', ids), 'Offers'),
    allIn(people('buyer'), (ids) => supabaseAdmin.from('ListingOffer').select('buyer_id, status, responded_at, updated_at, completed_at, reversal, listing:listing_id(item_facts, category)').in('buyer_id', ids).in('status', TOOK).gte('updated_at', since), 'Purchases'),
    all(() => supabaseAdmin.from('Gig').select('id, status, category, accepted_at, accepted_by, payment_id, created_at').gte('created_at', since).order('created_at', { ascending: true }), 'All tasks'), all(() => supabaseAdmin.from('Listing').select('id, status, category, created_at').gte('created_at', since).order('created_at', { ascending: true }), 'All items'),
    all(() => supabaseAdmin.from('DealThread').select('id, subject_kind, state, turns_used, manual_opener_at, manual_responder_at, steps:DealProposal(origin, side, intent)').gte('created_at', since).order('created_at', { ascending: true }), 'Discussions'),
  ]);
  const [withGig, withListing] = [new Set(of('poster').map((row) => row.gig_id)), new Set(of('seller').map((row) => row.listing_id))];
  // The same kinds of work and things, by people who asked for no help with that one.
  const [workKinds, thingKinds] = [new Set(tasks.filter((gig) => withGig.has(gig.id)).map((gig) => gig.category)), new Set(items.filter((item) => withListing.has(item.id)).map((item) => item.category))];
  const [alone, aloneItems] = [tasks.filter((gig) => !withGig.has(gig.id) && workKinds.has(gig.category)), items.filter((item) => !withListing.has(item.id) && thingKinds.has(item.category))];
  const [aloneBids, aloneOffers] = await Promise.all([
    allIn(alone.filter(wasHired).map((gig) => gig.id), (ids) => supabaseAdmin.from('GigBid').select('gig_id, created_at').in('gig_id', ids), 'Bids by hand'), allIn(aloneItems.map((item) => item.id), (ids) => supabaseAdmin.from('ListingOffer').select(OFFER).in('listing_id', ids), 'Offers by hand'),
  ]);
  // The payment a task names, not one that was let go before it.
  const paid = new Map((await allIn([...gigs, ...jobs, ...alone].map((gig) => gig.payment_id), (ids) => supabaseAdmin.from('Payment').select(`id, ${KEPT_COLUMNS}`).in('id', ids), 'Payments')).map((row) => [row.id, row]));
  const receivedFor = (gig) => (gig.status === 'completed' && paid.get(gig.payment_id)?.payment_status === 'transferred' ? payeeKeeps(paid.get(gig.payment_id)) : null);
  const troubleOf = (gig) => (gig ? PAID_BACK[paid.get(gig.payment_id)?.payment_status] || (gig.status === 'cancelled' ? 'cancelled' : null) : null);
  const [gigOf, bidsOf, jobsOf, offersOf, boughtBy] = [new Map(gigs.map((gig) => [gig.id, gig])), by(bids, 'gig_id'), by(jobs, 'accepted_by'), by(listings, 'listing_id'), by(bought, 'buyer_id')];
  const made = (row, more) => ({ since: Date.parse(row.created_at), negotiates: row.level === 'negotiate', repeats: Boolean(row.repeat_id), ...more });
  const within = (row, at) => at >= Date.parse(row.created_at) && at <= Date.parse(row.ends_at) + DAY_MS;
  const firstOffer = (offers) => offers.filter((offer) => TOOK.includes(offer.status)).sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at))[0];
  const offerMade = (row, offers, found) => { const one = firstOffer(offers); return made(row, { firstAt: row.role === 'seller' ? or(firstOf(offers)) : null, matched: found, approvedAt: one ? Date.parse(one.responded_at || one.completed_at || one.updated_at) : null, finished: one?.status === 'completed' && !one.reversal, trouble: REVERSED[one?.reversal] || null }); };
  const gigMade = (row, gig, found) => { const trouble = troubleOf(gig); return made(row, { firstAt: row.role === 'poster' && gig ? or(firstOf(bidsOf.get(gig.id) || [])) : null, matched: found, approvedAt: wasHired(gig) ? Date.parse(gig.accepted_at) : null, finished: gig?.status === 'completed' && !trouble, trouble }); };
  const [handBids, handOffers, helpers] = [by(aloneBids, 'gig_id'), by(aloneOffers, 'listing_id'), new Set(people('helper'))];
  const kinds = (row) => new Set(row.categories || []);
  const helped = of('helper').map((row) => { const mine = (jobsOf.get(row.user_id) || []).filter((gig) => kinds(row).has(canonicalGigCategory(gig.category) || gig.category) && within(row, Date.parse(gig.accepted_at))).sort((a, b) => Date.parse(a.accepted_at) - Date.parse(b.accepted_at)); return gigMade(row, mine[0], Number(row.found) > 0); });
  const agentSide = (thread, side) => (thread.steps || []).some((step) => step.side === side && step.origin === 'agent');
  const spoken = threads.filter((thread) => agentSide(thread, 'opener') || agentSide(thread, 'responder'));
  const passes = spoken.flatMap((thread) => (thread.steps || []).filter((step) => step.intent === 'pass'));
  const taken = spoken.filter((thread) => (agentSide(thread, 'opener') && thread.manual_opener_at) || (agentSide(thread, 'responder') && thread.manual_responder_at));
  const asked = await all(() => supabaseAdmin.from('AIRequestLog').select('id, input_tokens, output_tokens').like('endpoint', 'deal%').gte('created_at', since).order('id', { ascending: true }), 'Model calls');
  const calls = asked.length;
  const tokens = (field) => asked.reduce((sum, one) => sum + (one[field] || 0), 0);
  const roles = {
    poster: ladder(of('poster').map((row) => gigMade(row, gigOf.get(row.gig_id), (bidsOf.get(row.gig_id) || []).length > 0))), helper: { ...ladder(helped), received_cents: middle(numbers(jobs.map(receivedFor))) },
    buyer: ladder(of('buyer').map((row) => offerMade(row, (boughtBy.get(row.user_id) || []).filter((offer) => (!row.item_kind || offer.listing?.item_facts?.kind === row.item_kind) && within(row, Date.parse(offer.updated_at))), Number(row.found) > 0))),
    seller: { ...ladder(of('seller').map((row) => offerMade(row, offersOf.get(row.listing_id) || [], (offersOf.get(row.listing_id) || []).length > 0))), received_cents: middle(numbers(listings.map(leftOf))) },
  };
  const finished = Object.values(roles).reduce((total, role) => total + role.finished.count, 0);
  return {
    days: span, since, roles,
    // Beside each number above: the same kinds of work and things, by people who asked for no help with that one.
    without_an_instruction: {
      tasks: { posted: alone.length, hired: share(alone.filter(wasHired).length, alone.length), finished: share(alone.filter((gig) => gig.status === 'completed').length, alone.filter(wasHired).length), ...byHand(alone.map((gig) => ({ taken: wasHired(gig), trouble: troubleOf(gig), firstAt: or(firstOf(handBids.get(gig.id) || [])), takenAt: Date.parse(gig.accepted_at) }))),
        // What helpers got who weren't looking with Pantopus either.
        received_cents: middle(numbers(alone.filter((gig) => !helpers.has(gig.accepted_by)).map(receivedFor))) },
      items: { posted: aloneItems.length, sold: share(aloneItems.filter((item) => item.status === 'sold').length, aloneItems.length), ...byHand(aloneItems.map((item) => { const mine = handOffers.get(item.id) || []; const one = firstOffer(mine); return { taken: Boolean(one), trouble: REVERSED[one?.reversal] || null, firstAt: or(firstOf(mine)), takenAt: one ? Date.parse(one.responded_at || one.completed_at || one.updated_at) : null }; })), received_cents: middle(numbers(aloneOffers.map(leftOf))) },
    },
    discussions: { all: threads.length, by_pantopus: share(spoken.length, threads.length), settled: share(spoken.filter((thread) => ['agreed', 'committed'].includes(thread.state)).length, spoken.length), passed: share(spoken.filter((thread) => thread.state === 'passed').length, spoken.length), passed_by_pantopus: share(passes.filter((step) => step.origin === 'agent').length, passes.length),
      // Settled, and then sent, taken and booked. The rest is what people didn't go on with once they had read it.
      went_on: share(spoken.filter((thread) => thread.state === 'committed').length, spoken.filter((thread) => ['agreed', 'committed'].includes(thread.state)).length), taken_over: share(taken.length, spoken.length), turns: middle(spoken.map((thread) => thread.turns_used)) },
    // No part of a deal asks a model today. Once one does, which deals it was asked for has to be noted before a share can be said.
    model: { calls, input_tokens: tokens('input_tokens'), output_tokens: tokens('output_tokens'), calls_per_finished: finished ? Math.round((calls / finished) * 100) / 100 : null, finished_without_one: calls ? null : share(finished, finished) },
    by_itself: await byItself(since, { paid, troubleOf }),
    must_be_zero: await breaches(since),
    learning: await learning(since, rules, { finished: [...tasks.filter((gig) => gig.status === 'completed')].length + items.filter((item) => item.status === 'sold').length }),
    // What a trial still can't say from here, and what each would need.
    not_measured: [
      'Needs people’s consent: how many taps something took, how long somebody read before deciding, which reasons they opened, and where they gave up in a sheet. Only an app sees that.',
      'Needs a note that isn’t kept today: whether the one Pantopus recommended was the one they took.',
      'Private matches: an instruction about one, or a search that came to terms on one, is left out.', 'Something private that was told to the wrong person: no count can see it. Whoever looks at problems hears of it from people.',
      'Savings: the gap to what somebody would have paid at most is private, and no saving.',
    ],
  };
}

/** What Pantopus promised by itself (phase 5), and what became of it. Each on its own, so that one can be widened and another held back (page 21). */
async function byItself(since, { paid, troubleOf }) {
  const [bids, said, held] = await Promise.all([
    all(() => supabaseAdmin.from('GigBid').select('id, user_id, status, gig:gig_id(id, status, accepted_by, accepted_at, payment_id)').not('sent_by_rule', 'is', null).gte('created_at', since).order('id', { ascending: true }), 'Yeses'),
    all(() => supabaseAdmin.from('AgentRequest').select('id, offer_id:outcome->>offer_id').eq('kind', 'deal_accepted').gte('created_at', since).order('id', { ascending: true }), 'Accepted offers'),
    all(() => supabaseAdmin.from('DealClaim').select('id, state, released_reason').eq('subject_kind', 'gig').not('reserved_until', 'is', null).gte('created_at', since).order('id', { ascending: true }), 'Reservations'),
  ]);
  const sold = await allIn(said.map((one) => one.offer_id), (ids) => supabaseAdmin.from('ListingOffer').select('id, status, reversal').in('id', ids), 'Sales');
  const more = (await allIn(bids.map((bid) => bid.gig?.payment_id).filter((id) => !paid.has(id)), (ids) => supabaseAdmin.from('Payment').select(`id, ${KEPT_COLUMNS}`).in('id', ids), 'Payments of yeses'));
  more.forEach((row) => paid.set(row.id, row));
  const picked = bids.filter((bid) => bid.gig?.accepted_by === bid.user_id && wasHired(bid.gig));
  const went = (list, reason) => list.filter((one) => one.released_reason === reason).length;
  return {
    yes_to_jobs: { sent: bids.length, taken_back: share(bids.filter((bid) => bid.status === 'withdrawn').length, bids.length), picked: share(picked.length, bids.length), finished: share(picked.filter((bid) => bid.gig.status === 'completed' && !troubleOf(bid.gig)).length, picked.length), went_wrong: share(picked.filter((bid) => troubleOf(bid.gig)).length, picked.length) },
    yes_to_offers: { said: sold.length, finished: share(sold.filter((offer) => offer.status === 'completed' && !offer.reversal).length, sold.length), went_wrong: share(sold.filter((offer) => offer.reversal).length, sold.length), fell_through: share(sold.filter((offer) => !TOOK.includes(offer.status)).length, sold.length) },
    reserved_tasks: { made: held.length, booked: share(held.filter((one) => one.state === 'firm').length, held.length), let_go: share(went(held, 'let_go'), held.length), ran_out: share(went(held, 'expired'), held.length) },
  };
}

/**
 * What stops a trial at once when it isn't zero (page 23): Pantopus acted while an instruction or everything was paused; an offer, a yes or a reservation
 * went past what its owner allowed; two were booked or sold where one can be. `null`: it couldn't be looked at, which isn't zero.
 */
async function breaches(since) {
  const { data, error } = await supabaseAdmin.rpc('deal_breaches', { p_since: since });
  if (error) logger.warn('deals.breaches_unread', { error: error.message });
  return error ? { acted_while_off: null, over_a_limit: null, two_winners: null } : data;
}

/** What people answered and let Pantopus remember, and what repeats. */
async function learning(since, rules, { finished }) {
  const [rows, kept] = await Promise.all([
    all(() => supabaseAdmin.from('AgentRequest').select('kind, outcome').in('kind', ['deal_again', 'deal_learning']).gte('updated_at', since).order('id', { ascending: true }), 'Answers'), all(() => supabaseAdmin.from('AgentMemoryItem').select('preference:structured->>id, held:structured->held').eq('kind', 'preference').order('id', { ascending: true }), 'Preferences'),
  ]);
  const said = rows.filter((row) => row.kind === 'deal_again').map((row) => row.outcome.answer);
  const chosen = rows.filter((row) => row.kind === 'deal_learning').map((row) => row.outcome);
  const answers = chosen.flatMap((one) => Object.values(one.answers || {}).map((item) => item.answer));
  const count = (list, value) => list.filter((item) => item === value).length;
  const [repeating, plans] = [rules.filter((row) => row.kind === 'deal_repeat'), rules.filter((row) => row.plan)];
  return {
    asked_again: { answered: share(said.length, finished), yes: share(count(said, 'yes'), said.length) }, people_with_a_source_on: share(chosen.filter((one) => Object.values(one.sources || {}).some(Boolean)).length, chosen.length),
    preferences: { remembered: kept.length, put_aside: share(kept.filter((one) => one.held).length, kept.length), by_kind: Object.fromEntries([...by(kept.map((one) => ({ key: String(one.preference).split(':')[0] })), 'key')].map(([key, list]) => [key, list.length])), said_no: count(answers, 'no'), just_once: count(answers, 'once'), forgotten: count(answers, 'forgot') },
    repeating: { turned_on: repeating.length, still_on: share(repeating.filter((row) => row.enabled).length, repeating.length), started: rules.filter((row) => row.repeat_id).length }, weekend_plans: { made: plans.length, with_a_booking: share(plans.filter((row) => (row.booked || []).length).length, plans.length) },
  };
}

module.exports = { measure };
