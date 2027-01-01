'use strict';

/**
 * "Handle everything" for a helper's search (docs/product/deal-agent/09-commitment-contract.md, section 3), on a switch of its own: Pantopus says yes
 * to jobs at the poster's own price, or sends the bid two people settled, up to the number of jobs the helper named. It is an ordinary
 * bid that waits: the poster still picks and pays, and nobody is charged. Rules choose; the database checks it all once more and writes it,
 * or doesn't (send_bid_by_rule). Never Need now, licensed or open-ended work, nor a job that leaves anything open. What is in doubt stays a
 * match for the helper to answer.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const gigEligibility = require('../gigEligibility');
const gigPriceRules = require('../gigPriceRules');
const homes = require('../dispatch/homes');
const pauses = require('../ai/pauses');
const standing = require('../ai/rules');
const notificationService = require('../notificationService');
const { isFeatureEnabled, isFeatureEnabledOrThrow } = require('../featureFlagService');
const { loadTaskPersonName } = require('../../utils/listingCreatorIdentity');
const { DealError, dealsOn, dealsOnOrThrow } = require('./switches');
const dealStore = require('./store');
const compare = require('./compare');
const places = require('./places');
const { providerBusyIntervals } = require('../scheduling/availabilityService');
const scope = require('./scope');
const takeHome = require('./takeHome');
const words = require('./words');
const badges = require('./badge');
const work = require('./work');
const packet = require('./talk/packet');
const talks = require('./talk/talks');
const talkStore = require('./talk/store');

const AUTO = 'deal_auto_work';
const autoOn = async (user) => await dealsOn(user) && isFeatureEnabled(AUTO, user);
/** For a job: a switch that can't be read stops this run, and says nothing about the switch. */
const autoOnOrThrow = async (user) => await dealsOnOrThrow(user) && isFeatureEnabledOrThrow(AUTO, user);

const MINUTE = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE;
// A yes at once would tell a poster who tries one price after another where it begins. The same five minutes as every answer.
const WAIT_MS = 5 * MINUTE;
// A poster whose price was under the helper's minimum gets no automatic yes for a week, whatever they ask next: the helper is shown the job.
const PASSED_MS = 7 * DAY_MS;
const PASSED_KEPT = 200;
const PAGE = 100;
// The negotiations are answered after it, in the same run.
const RUN_MS = 25 * 1000;
const KEEP_MS = 15 * 1000;
const LIVE = ['pending', 'countered', 'pending_payment', 'accepted'];
// Somebody looks after a child: that is read before it is promised.
const NEVER = ['Child Care'];
// What a description asks for beyond the task's own list. Words can't all be known, so a long one is read by the helper as well.
const ASKS = /\b(?:must|have to|has to|need(?:s|ed)? to|you(?:['’]ll| will)? need|needed|requir\w*|please|bring|supply|also|plus|insur\w*|waivers?|sign(?:ed|ing)?|licen[cs]\w*|permits?|certif\w*|experienc\w*|references?|background|every|weekly|daily|monthly|each|recurring|ongoing|regular(?:ly)?|(?:two|three|four|five|[2-9]) (?:people|persons|helpers|men|women|guys|workers|movers|of you)|team|\d+[- ]?(?:year|yr|month)s?[- ]?olds?|sons?|daughters?|grand\w+|mother|father|mom|dad|elderly|disab\w*|wheelchair|pets?|dogs?|cats?|medic\w*|driv(?:e|ing)|ladders?|roofs?|gutters?|chemicals?|asbestos|mold|cash|tips?|deposit|unless|only if|if you)\b/i;
const DESCRIPTION_MOST = 240;
const CHILDREN = /\b(?:child(?:ren|care)?|kids?|toddlers?|bab(?:y|ies|ysit\w*)|infants?|newborns?)\b/i;
// The same as a negotiation's own lead (talk/run.js): time to read of it, and to get there.
const LEAD_MS = 3 * 60 * MINUTE;
// The poster can pick such a yes until this long before it begins: nobody is booked with five minutes to get there.
const PICK_BY_MS = 2 * 60 * MINUTE;

// ─── What may be said yes to ───────────────────────────────────────────────

const MORE = 'id, created_at, updated_at, requires_insurance, deposit_required, required_tools, special_instructions, recurrence, schedule_pattern, scope_description, logistics_details, items, care_details, event_details, remote_details, urgent_details, pickup_address, dropoff_address';
const said = (value) => (Array.isArray(value) ? value.length > 0 : Boolean(value && String(value).trim() && !['none', 'one_time', 'once'].includes(String(value).trim().toLowerCase())));

// What an older or another composer asks beside the list. Empty, "no", and one person say nothing.
const NOTHING = ['', 'no', 'none', 'n/a', 'na', 'not needed', '1', 'false'];
function asks(value) {
  if (value == null || value === false || value === 0 || value === 1) return false;
  if (Array.isArray(value)) return value.some(asks);
  if (typeof value === 'object') return Object.values(value).some(asks);
  return typeof value !== 'string' || !NOTHING.includes(value.trim().toLowerCase());
}
const DETAILS = ['scope_description', 'logistics_details', 'items', 'care_details', 'event_details', 'remote_details', 'urgent_details', 'pickup_address', 'dropoff_address'];

/** Why this job isn't known well enough to promise, or null: what it includes, its day and length, and nothing asked for in words alone. Pure. */
function inDoubt(gig, more, covers) {
  const style = gigPriceRules.priceStyle(gig);
  const text = `${gig.title || ''} ${gig.description || ''}`;
  const description = String(gig.description || '');
  if (CHILDREN.test(text)) return 'kind';
  if (style === 'need_now' || NEVER.includes(scope.catalogue(gig.category).category) || gigEligibility.licencesNeeded(gig)) return 'kind';
  if (!Array.isArray(gig.requirements) || (!gig.requirements.length && scope.catalogue(gig.category).items.length)) return 'scope';
  // Something its words ask for and its list doesn't: which of the two counts is the poster's to say.
  const listed = new Set(gig.requirements.map((item) => item.key));
  if (scope.catalogue(gig.category, text).items.some((item) => item.picked && !listed.has(item.key))) return 'scope';
  if (scope.asked(gig).some((item) => !covers.includes(item.key))) return 'covers';
  if (!(Number(gig.estimated_duration) > 0) || !(gig.time_window_start || gig.scheduled_start)) return 'time';
  if (description.length > DESCRIPTION_MOST || ASKS.test(description) || DETAILS.some((key) => asks(more[key]))) return 'words';
  return more.requires_insurance || more.deposit_required || said(more.required_tools) || said(more.special_instructions) || said(more.recurrence) || said(more.schedule_pattern) ? 'words' : null;
}

/** The poster can be counted on as far as we can see: an adult with a home we verified. A failed read is no yes. */
async function posterStands(userId) {
  if (await gigEligibility.adultRefusal(userId, 'post tasks')) return false;
  return (await homes.verifiedHomeIds(userId)).length > 0;
}

/** The yes to a job at its own price, as terms: everything asked for, in the first free hours. Null when it doesn't fit after all. */
function yesTo(gig, facts, config) {
  const room = facts.room(null);
  if (!room) return null;
  const terms = {
    schema: 1, currency: 'USD', total_cents: Math.round(Number(gig.price) * 100), duration_minutes: Math.round(Number(gig.estimated_duration) * 60), window: room,
    answers: gig.requirements.map((item) => ({ key: item.key, answer: item.by === 'poster' ? 'poster' : 'included' })), extras: [], reason_codes: [],
  };
  return inside(gig, terms, facts, config) ? terms : null;
}

/** Inside what the helper confirmed: their minimum after fee and travel, their hours and the search's own end. */
function inside(gig, terms, facts, config) {
  if (!terms.window || Date.parse(terms.window.start) < Date.now() + LEAD_MS || !config.min_net_cents_per_hour || !facts.pays(terms, config.min_net_cents_per_hour) || !facts.allows(terms) || Date.parse(terms.window.end) > Date.parse(config.until)) return false;
  try { scope.cleanTime(gig, terms.window.start, terms.window.end); return true; } catch (err) { if (err instanceof DealError) return false; throw err; }
}

/** The bid as it is stored, by the same rules as one sent by hand. */
async function bidOf(gig, terms, version) {
  const { bid_amount: amount, scope: given, ...time } = packet.asBid(terms);
  const clean = scope.cleanTime(gig, time.starts_at, time.ends_at);
  const until = Math.min(Date.parse(await gigPriceRules.offerExpiry(gig)), Date.parse(clean.starts_at || time.starts_at) - PICK_BY_MS);
  return {
    bid_amount: amount, ...clean, ...scope.cleanAnswers(gig, { version, ...given }, terms.total_cents), proposed_time: scope.timeText(gig, clean), expires_at: new Date(until).toISOString(),
    ...(gigPriceRules.priceStyle(gig) === 'set_price' ? { posted_price: gig.price } : {}),
  };
}

// ─── What it has said yes to already ───────────────────────────────────────

/** This instruction's own bids, newest first, each with its task. */
async function sentBy(ruleIds) {
  if (!ruleIds.length) return [];
  const { data, error } = await supabaseAdmin.from('GigBid').select('id, gig_id, status, bid_amount, posted_price, starts_at, ends_at, expires_at, created_at, sent_by_rule, user_id, scope, scope_version, gig:gig_id(id, title, status, payment_status, owner_confirmed_at, requirements, scope_version, user_id, accepted_by, scheduled_start, time_window_start, time_window_end, deadline, exact_location, approx_location)')
    .in('sent_by_rule', ruleIds).order('created_at', { ascending: false }).limit(100);
  if (error) throw new Error(`Automatic bids read failed: ${error.message}`);
  return data || [];
}
/** One that stands: it waits on a task nobody was picked for, or it is being paid for or booked. As deal_yeses_standing counts them. */
const isLive = (bid) => Boolean(bid.gig) && (['pending', 'countered'].includes(bid.status) ? bid.gig.status === 'open' && Date.parse(bid.expires_at) > Date.now() : LIVE.includes(bid.status) && bid.gig.status !== 'cancelled');

/**
 * One of these was booked and then called off by either side since the permission was given: something the helper has to look at before anything
 * else is promised. A payment that was only left, or let go for a new price they agreed on, isn't that.
 */
async function fellThrough(sent, since) {
  if (!sent.length) return null;
  const { data, error } = await supabaseAdmin.from('GigStopRequest').select('gig_id, terms').eq('state', 'completed').is('rollback_mode', null).gt('completed_at', since || new Date(0).toISOString()).in('gig_id', [...new Set(sent.map((bid) => bid.gig_id))]).limit(200);
  if (error) throw new Error(`Called-off tasks read failed: ${error.message}`);
  return sent.find((bid) => (data || []).some((stop) => stop.terms?.acceptedBidId === bid.id)) || null;
}

// ─── One instruction ───────────────────────────────────────────────────────

const STOPS = ['STOPPED', 'FULL'];
/** Asks the database to write it. Answers { bid } when it is new, else { error }. */
async function send(row, gig, updatedAt, bid, thread = null) {
  const { data, error } = await supabaseAdmin.rpc('send_bid_by_rule', { p_rule_id: row.id, p_rule_revision: row.revision, p_gig_id: gig.id, p_gig_updated_at: updatedAt, p_bid: bid, p_thread_id: thread?.id || null, p_thread_revision: thread?.agreed_revision ?? null });
  if (error) throw new Error(`Automatic bid failed: ${error.message}`);
  if (data.error) logger.info('deals.auto_work_refused', { ruleId: row.id, gigId: gig.id, kind: data.error });
  return data.reused ? { error: 'REUSED' } : data;
}

async function stillOn(row) {
  const now = await dealStore.find(row.user_id, row.id);
  return Boolean(now && now.enabled && now.revision === row.revision && now.config.auto && !dealStore.isOver(now) && !(await pauses.isPaused(row.user_id)));
}

async function moreOf(gigId) {
  const { data, error } = await supabaseAdmin.from('Gig').select(MORE).eq('id', gigId).maybeSingle();
  if (error || !data) throw new Error('Task read failed');
  return data;
}

/** The bids two people settled, where this instruction spoke for the helper: sent as they are, once nobody answered by hand for five minutes. */
async function sendSettled(row, owner, now, left) {
  const { data: spoke, error } = await supabaseAdmin.from('DealProposal').select('thread_id').eq('rule_id', row.id).order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(`Settled terms read failed: ${error.message}`);
  if (!spoke?.length || !(await talks.talkOnOrThrow(owner))) return 0;
  const { data: threads, error: threadsError } = await supabaseAdmin.from('DealThread').select(talkStore.THREAD).in('id', [...new Set(spoke.map((step) => step.thread_id))]).eq('subject_kind', 'gig').eq('state', 'agreed')
    .gt('expires_at', new Date(now).toISOString()).lte('updated_at', new Date(now - WAIT_MS).toISOString()).order('updated_at', { ascending: true }).limit(20);
  if (threadsError) throw new Error(`Settled terms read failed: ${threadsError.message}`);
  let done = 0;
  for (const thread of threads || []) {
    if (done >= left) break;
    let ctx;
    try { ctx = await talks.open(owner, thread.subject_id, thread.id); } catch (err) { if (err instanceof DealError) continue; throw err; }
    // Taken over by hand: the bid is theirs to send too.
    if (ctx.role !== 'helper' || talkStore.manualAt(ctx.thread, 'helper')) continue;
    const more = await moreOf(thread.subject_id);
    const { gig } = ctx;
    const offer = ctx.steps.find((step) => step.revision === ctx.thread.agreed_revision);
    if (!offer || offer.facts_version !== (gig.scope_version ?? 1) || offer.terms.answers.some((item) => item.answer === 'unsure')) continue;
    const covers = [...(row.config.covers || []), ...offer.terms.answers.filter((item) => item.answer !== 'included').map((item) => item.key)];
    if (inDoubt(gig, more, covers) || (await talks.helperRefusal(gig, row.user_id)) || !(await posterStands(gig.user_id))) continue;
    const { data: own, error: ownError } = await supabaseAdmin.from('GigBid').select('id').eq('gig_id', gig.id).eq('user_id', row.user_id).in('status', LIVE).limit(1);
    if (ownError) throw new Error(`Bids read failed: ${ownError.message}`);
    // A bid of their own waits there: changing it is theirs.
    if (own.length || !inside(gig, offer.terms, await helperFacts(row, gig, now, offer.terms), row.config) || !(await stillOn(row))) continue;
    const answer = await send(row, gig, more.updated_at, await bidOf(gig, offer.terms, offer.facts_version), ctx.thread);
    if (STOPS.includes(answer.error)) break;
    if (!answer.bid) continue;
    done += 1;
    await tell(row, gig, answer.bid, { settled: true });
  }
  return done;
}
// Read late: the negotiation's job reads this file too.
const helperFacts = (row, gig, now, terms) => require('./talk/run').helperFacts(row, gig, now, terms);

/** The jobs at a named price that fit, best first, and whose posters asked for less than the minimum: remembered, so that a higher price next isn't answered. */
async function candidates(row, now) {
  const { config } = row;
  const found = await work.gather(row, { now });
  if (!found.near) return { fits: [], passed: null };
  const fits = [];
  const passed = Object.fromEntries(Object.entries(config.auto_passed || {}).filter(([, at]) => at > now - PASSED_MS));
  const before = JSON.stringify(passed);
  for (const gig of found.near.filter((one) => gigPriceRules.priceStyle(one) === 'set_price')) {
    // Without the minimum first: under it is remembered, whatever else is open about the job.
    const item = work.judge(gig, { ...found, terms: { ...config, min_net_cents_per_hour: null }, now });
    if (!item || item.fit !== 'yes') continue;
    if (!takeHome.reaches(item.sums, config.min_net_cents_per_hour)) passed[gig.user_id] = now;
    else fits.push(item);
  }
  const kept = Object.fromEntries(Object.entries(passed).sort((a, b) => b[1] - a[1]).slice(0, PASSED_KEPT));
  return { fits: fits.sort(work.bestFirst), passed: kept, changed: JSON.stringify(kept) !== before };
}

/** Yes to jobs at the poster's own price. */
async function sayYes(row, sent, now, left) {
  const { fits, passed, changed } = await candidates(row, now);
  if (changed) {
    // Remembered before anything is said, or nothing is.
    const { data, error } = await supabaseAdmin.from('AgentRule').update({ config: { ...row.config, auto_passed: passed }, updated_at: new Date().toISOString() }).eq('id', row.id).eq('revision', row.revision).eq('updated_at', row.updated_at).select('config, updated_at').maybeSingle();
    if (error || !data) return 0;
    Object.assign(row, data);
  }
  const had = new Set(sent.map((bid) => bid.gig?.user_id));
  let done = 0;
  for (const { gig: { id, user_id: posterId } } of fits) {
    if (done >= left) break;
    if (had.has(posterId) || passed?.[posterId]) continue;
    const more = await moreOf(id);
    if (Math.max(Date.parse(more.created_at), Date.parse(more.updated_at)) > now - WAIT_MS) continue;
    const gig = await compare.readGig(id);
    if (gigPriceRules.priceStyle(gig) !== 'set_price' || inDoubt(gig, more, row.config.covers || [])) continue;
    // Answered by hand before, also when it was taken back: theirs.
    const { data: own, error } = await supabaseAdmin.from('GigBid').select('id').eq('gig_id', id).eq('user_id', row.user_id).limit(1);
    if (error) throw new Error(`Bids read failed: ${error.message}`);
    if (own.length || (await talks.helperRefusal(gig, row.user_id)) || !(await posterStands(posterId))) continue;
    const terms = yesTo(gig, await helperFacts(row, gig, now), row.config);
    if (!terms || !(await stillOn(row))) continue;
    const answer = await send(row, gig, more.updated_at, await bidOf(gig, terms, gig.scope_version ?? 1));
    if (STOPS.includes(answer.error)) break;
    if (!answer.bid) continue;
    had.add(posterId);
    done += 1;
    await tell(row, gig, answer.bid);
  }
  return done;
}

/** One helper's permission: settled bids first, then jobs that fit. Answers how many it sent. */
async function consider(row, now = Date.now()) {
  const { config } = row;
  if (!row.enabled || config.plan || config.auto?.rule_id !== row.id || dealStore.isOver(row) || await pauses.isPaused(row.user_id)) return 0;
  const owner = await talks.accountOf(row.user_id);
  if (!owner) throw new Error('Owner read failed');
  if (!(await autoOnOrThrow(owner))) { await withdraw(row, 'off'); return 0; }
  const sent = await sentBy([row.id]);
  const fell = await fellThrough(sent, config.auto.given_at);
  if (fell) { await withdraw(row, 'called_off', fell.gig?.title); return 0; }
  await tellLeft(row, sent, now);
  const left = config.auto.most_jobs - sent.filter(isLive).length;
  if (left <= 0) return 0;
  const settled = await sendSettled(row, owner, now, left);
  return settled + (left > settled ? await sayYes(row, sent, now, left - settled) : 0);
}

// ─── What is said about it ─────────────────────────────────────────────────

const priceOf = (bid) => words.dollars(Math.round(Number(bid.bid_amount) * 100));
function whenOf(gig, bid) {
  const zone = places.gigZone(gig);
  const [from, to, now] = [words.at(bid.starts_at, zone), words.at(bid.ends_at, zone), words.at(Date.now(), zone)];
  return `${words.longDay(from, now)}, ${words.range(from, to)}`;
}

/** A notice to the instruction's owner, the one every poster gets of a bid, and a receipt in the instruction's own history. */
async function tell(row, gig, bid, { settled = false } = {}) {
  const name = String(await loadTaskPersonName(gig.user_id, 'The poster')).split(/\s+/)[0];
  const [price, when] = [priceOf(bid), whenOf(gig, bid)];
  await standing.notify(row.user_id, {
    title: settled ? `I sent your ${price} bid` : `I said yes to a ${price} job`, body: `${gig.title}, ${when}. ${name} still picks and pays. You can withdraw it until then.`,
    link: `pantopus://gigs/${gig.id}`, key: `deal:${row.id}:yes:${bid.id}`, ruleId: row.id, kind: 'deal_said_yes', expiresAt: Date.parse(bid.expires_at),
  });
  try {
    if (gigPriceRules.priceStyle(gig) === 'set_price') await gigPriceRules.notifyOffer(gig, bid, { idempotencyKey: `bid-by-pantopus:${bid.id}` });
    else {
      const [bidderName, count] = await Promise.all([loadTaskPersonName(row.user_id, 'Someone', gig.user_id), supabaseAdmin.from('GigBid').select('id', { count: 'exact', head: true }).eq('gig_id', gig.id).in('status', ['pending', 'accepted', 'countered'])]);
      await notificationService.notifyBidReceived({ gigOwnerId: gig.user_id, bidderName, gigTitle: gig.title || 'your gig', gigId: gig.id, isFirstBid: count.count === 1, idempotencyKey: `bid-by-pantopus:${bid.id}` });
    }
  } catch (err) {
    logger.warn('deals.auto_work_poster_not_told', { gigId: gig.id, error: err.message });
  }
  // Last: without it everything above is said again (tellLeft), and each notice only counts once.
  await standing.recordRun({ ...row, kind: 'deal_said_yes' }, { ok: true, name: 'deal_said_yes', summary: `${settled ? 'Sent the settled bid' : 'Said yes'}: ${gig.title}, ${price}`, outcome: { gig_id: gig.id, bid_id: bid.id, about: gig.title, name, price, when, settled } });
}

/** The server stopped between a yes and saying so: said now, once. A yes of the last two minutes is still being said by whoever wrote it. */
async function tellLeft(row, sent, now) {
  const fresh = sent.filter((bid) => isLive(bid) && Date.parse(bid.created_at) < now - 2 * MINUTE && Date.parse(bid.created_at) > now - DAY_MS);
  if (!fresh.length) return;
  const { data, error } = await supabaseAdmin.from('AgentRequest').select('outcome').eq('rule_id', row.id).eq('kind', 'deal_said_yes').in('outcome->>bid_id', fresh.map((bid) => bid.id));
  if (error) throw new Error(`Receipts read failed: ${error.message}`);
  const told = new Set((data || []).map((run) => run.outcome?.bid_id));
  for (const bid of fresh.filter((one) => !told.has(one.id))) await tell(row, await compare.readGig(bid.gig_id), bid, { settled: bid.posted_price == null });
}

const WHY = {
  off: () => 'That isn’t available right now. I go on finding jobs, and you answer them.',
  called_off: (title) => `${title || 'A job'} was called off. Look at it, then allow it again if you still want it. I go on finding jobs.`,
};
/** The switch went off, or a booked job fell through: the permission goes and has to be given anew, so that nothing that came meanwhile is promised. */
async function withdraw(row, why, title = null) {
  // Who was passed over stays: a permission given again the next day would else answer the higher price they try next.
  if (!(await dealStore.change(row, { config: { ...row.config, auto: null } }))) return;
  await standing.notify(row.user_id, { title: 'Automatic acceptance is off', body: WHY[why](title), link: `pantopus://deals/${row.id}`, key: `deal:${row.id}:auto-off:${row.revision}`, ruleId: row.id, kind: 'deal_auto_off', expiresAt: Date.now() + DAY_MS });
}

const STANDS = 'id, gig_id, user_id, status, bid_amount, posted_price, starts_at, ends_at, scope, scope_version, created_at, updated_at, sent_by_rule, by_hand_at, gig:gig_id!inner(id, title, status, user_id, updated_at)';
const TOOK_BACK = { TASK_CHANGED: 'They changed the task after I said yes. Look at it, and answer it yourself if you want it.', HOURS_TAKEN: 'That time is taken now, so I can’t keep it.', FULL: 'You already have as many jobs as you allowed.' };
/** The yes was to a job as it was: changed since, it has to be one that would get it today, in every point the helper confirmed. */
async function stillAllowed(bid, now = Date.now()) {
  if (!(Date.parse(bid.gig.updated_at) > Date.parse(bid.created_at))) return true;
  const row = await dealStore.find(bid.user_id, bid.sent_by_rule);
  if (!row) return true;
  const [gig, more, home] = await Promise.all([compare.readGig(bid.gig_id), moreOf(bid.gig_id), places.homeOf(bid.user_id)]);
  // Its list, its day, its length or its place: the bid was for another one.
  if (bid.scope_version != null && (gig.scope_version ?? 1) !== bid.scope_version) return false;
  const terms = packet.fromBid(gig, bid);
  // What two people settled may leave some of it to the poster.
  const covers = [...(row.config.covers || []), ...terms.answers.filter((item) => item.answer === 'poster').map((item) => item.key)];
  if (inDoubt(gig, more, covers)) return false;
  const miles = places.milesBetween(home, places.shownPoint(gig));
  if (miles == null || miles > row.config.radius_miles) return false;
  return !row.config.min_net_cents_per_hour || (await helperFacts(row, gig, now)).pays(terms, row.config.min_net_cents_per_hour);
}

/**
 * A yes that stands keeps its hours, whatever became of its instruction. One whose hours were booked by something else since is taken back before the
 * poster counts on it, and both are told: nobody is promised the same hours twice. So is one whose task was changed into another one.
 */
async function keepHours(now = Date.now()) {
  const startedAt = Date.now();
  for (let after = null; Date.now() - startedAt < KEEP_MS;) {
    let query = supabaseAdmin.from('GigBid').select(STANDS).not('sent_by_rule', 'is', null).is('by_hand_at', null).in('status', ['pending', 'countered']).eq('gig.status', 'open')
      .not('starts_at', 'is', null).gt('expires_at', new Date(now).toISOString()).order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Standing yeses read failed: ${error.message}`);
    if (!data.length) return;
    const { data: held, error: heldError } = await supabaseAdmin.from('DealClaim').select('claimant_id, subject_id').eq('kind', 'slot').eq('subject_kind', 'gig').neq('state', 'released').in('subject_id', data.map((bid) => bid.gig_id));
    if (heldError) throw new Error(`Held hours read failed: ${heldError.message}`);
    const kept = new Set((held || []).map((claim) => `${claim.claimant_id}:${claim.subject_id}`));
    for (const bid of data) {
      try {
        if (!(await stillAllowed(bid, now))) await takeBack(bid, 'TASK_CHANGED');
        else if (!kept.has(`${bid.user_id}:${bid.gig_id}`)) await holdOrTakeBack(bid);
      } catch (err) {
        logger.warn('deals.auto_work_hours_not_kept', { bidId: bid.id, error: err.message });
      }
    }
    if (data.length < PAGE) return;
    after = data[data.length - 1].id;
  }
}
/** A changed bid can already be in checkout. Only a successful withdrawal settles a refusal. */
async function holdOrTakeBack(bid) {
  const { data: answer, error } = await supabaseAdmin.rpc('hold_bid_by_rule', { p_bid_id: bid.id });
  if (error) throw new Error(error.message);
  if (answer?.held === true) return 'held';
  if (answer?.error === 'OVER') return 'changed';
  if (!TOOK_BACK[answer?.error]) throw new DealError(503, 'SCHEDULE_UNAVAILABLE', 'We couldn’t check that time. Please try again.');
  return takeBack(bid, answer.error);
}
// A slot claim only protects against other claims. An appointment or a crew
// visit can have taken the time since, even when the bid still holds its slot.
async function calendarFree(bid) {
  const from = Date.parse(bid.starts_at);
  const to = Date.parse(bid.ends_at);
  const row = await dealStore.find(bid.user_id, bid.sent_by_rule);
  const gap = require('./learn/weekend').gapMs(row?.config || {});
  if (!(to > from) || !Number.isSafeInteger(gap) || gap < 0) throw new Error('Incomplete bid hours');
  const busy = await providerBusyIntervals(bid.user_id, from - gap, to + gap);
  return busy.length === 0;
}

/** Right before its poster reserves or books it: a yes whose hours went to something else in the last minutes is no yes. Throws 409 BID_CHANGED. */
async function assertStands(bidId) {
  const { data: bid, error } = await supabaseAdmin.from('GigBid').select(STANDS).eq('id', bidId).maybeSingle();
  if (error) throw new Error(`Bid read failed: ${error.message}`);
  if (!bid?.sent_by_rule || bid.by_hand_at || !bid.starts_at || !['pending', 'countered'].includes(bid.status)) return;
  let allowed;
  let free;
  try {
    allowed = await stillAllowed(bid);
    if (allowed) free = await calendarFree(bid);
  } catch {
    // A failed read proves no conflict. Keep the bid and let the poster retry.
    throw new DealError(503, 'SCHEDULE_UNAVAILABLE', 'We couldn’t check that time. Please try again.');
  }
  let outcome;
  if (!allowed) outcome = await takeBack(bid, 'TASK_CHANGED');
  else if (!free) outcome = await takeBack(bid, 'HOURS_TAKEN');
  else outcome = await holdOrTakeBack(bid);
  if (outcome === 'held') return;
  if (outcome !== 'withdrawn') {
    // A manual edit or a concurrent Pick won. Recover that operation before offering another choice.
    throw new DealError(503, 'SCHEDULE_UNAVAILABLE', 'We couldn’t confirm this offer. Check the task again.');
  }
  if (!allowed) throw new DealError(409, 'BID_CHANGED', 'You changed the task after this one was sent, so it was taken back. They can answer it again.');
  throw new DealError(409, 'BID_CHANGED', 'They can’t make that time any more. Choose someone else.', { reason: 'SCHEDULE_CHANGED' });
}
async function takeBack(bid, reason) {
  const at = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from('GigBid').update({ status: 'withdrawn', withdrawal_reason: reason === 'TASK_CHANGED' ? 'other' : 'schedule_conflict', withdrawn_at: at, updated_at: at }).eq('id', bid.id).eq('status', bid.status)
    .eq('sent_by_rule', bid.sent_by_rule).is('by_hand_at', null).eq('updated_at', bid.updated_at).select('id');
  if (error) throw new Error(`Yes not taken back: ${error.message}`);
  // Picked, or taken back by hand, in the same moment: that stands.
  if (data?.length !== 1) return 'changed';
  const title = bid.gig.title || 'a job';
  const row = await dealStore.find(bid.user_id, bid.sent_by_rule);
  if (row) await standing.recordRun({ ...row, kind: 'deal_took_back' }, { ok: true, name: 'deal_took_back', summary: `Withdrew the offer: ${title}`, outcome: { gig_id: bid.gig_id, bid_id: bid.id, about: title, price: priceOf(bid), reason } });
  await standing.notify(bid.user_id, { title: `I withdrew the offer: ${title}`, body: TOOK_BACK[reason], link: `pantopus://gigs/${bid.gig_id}`, key: `deal:${bid.id}:took-back`, ruleId: bid.sent_by_rule, kind: 'deal_took_back', expiresAt: Date.now() + DAY_MS });
  await require('../gigSides').tellPoster({ ...bid.gig, id: bid.gig_id }, { type: 'bid_withdrawn', title: `Bid withdrawn on "${title}"`, body: `${await loadTaskPersonName(bid.user_id, 'A bidder', bid.gig.user_id)} withdrew their bid.`, icon: '↩️', link: `/gigs/${bid.gig_id}`, metadata: { gig_id: bid.gig_id }, idempotencyKey: `bid-taken-back:${bid.id}` });
  return 'withdrawn';
}

/** What it has said yes to and still stands, for the deal's page: [{ gig_id, bid_id, title, line, state, state_line, link }]. */
function viewOf(bid, now = Date.now()) {
  const zone = places.gigZone(bid.gig);
  const booked = bid.status === 'accepted';
  const by = words.at(bid.expires_at, zone);
  return {
    gig_id: bid.gig_id, bid_id: bid.id, badge: badges.forBid(bid.gig, bid, { reader: 'helper', outdated: scope.isOutdated(bid.gig, bid), now }), title: bid.gig.title, line: `${priceOf(bid)} · ${whenOf(bid.gig, bid)}`, state: booked ? 'booked' : bid.status === 'countered' ? 'asked' : 'waiting',
    state_line: booked ? 'Booked.' : bid.status === 'countered' ? 'They asked for a change. Answer them yourself.' : bid.status === 'pending_payment' ? 'They’re arranging payment. Wait for the booking before you set off.' : `They pick by ${words.shortWhen(by, words.at(now, zone))}. Nothing is booked yet.`,
    link: `pantopus://gigs/${bid.gig_id}`,
  };
}
const standingYes = async (ruleIds) => (await sentBy(ruleIds)).filter(isLive);

// ─── The job ───────────────────────────────────────────────────────────────

// Where a run that ran out of time stopped: the next one goes on from there, so that no permission waits behind others for good.
let from = null;
/** Every 2 minutes, before the negotiations are answered (services/deals/talk/run.js). */
async function runAll(now = Date.now()) {
  await keepHours(now).catch((err) => logger.warn('deals.auto_work_hours_not_kept', { error: err.message }));
  const startedAt = Date.now();
  let [count, after] = [0, from];
  from = null;
  for (;;) {
    let query = supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('kind', dealStore.KIND).eq('enabled', true).eq('config->>role', 'helper').not('config->>auto', 'is', null).gt('ends_at', new Date().toISOString()).order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Permissions read failed: ${error.message}`);
    for (const row of data) {
      if (Date.now() - startedAt > RUN_MS) { from = after; return count; }
      after = row.id;
      try { count += await consider(row, now); } catch (err) { logger.warn('deals.auto_work_failed', { ruleId: row.id, error: err.message }); }
    }
    if (data.length < PAGE) return count;
  }
}

module.exports = { AUTO, WAIT_MS, autoOn, inDoubt, consider, assertStands, runAll, viewOf, standingYes };
