'use strict';

/**
 * Deals on the pages people already have (docs/product/deal-agent/02-pilot-contract.md, section 11): their rows and receipts on Taken care of, the
 * question before "Pause all", and what waits in Needs you. Every sentence is written here. Only the owner ever gets one of these.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { isUuid, clip } = require('../ai/assistantKit');
const logger = require('../../utils/logger');
const store = require('./store');
const terms = require('./terms');
const levels = require('./levels');
const words = require('./words');
const progress = require('./progress');
const badges = require('./badge');
const places = require('./places');
const scope = require('./scope');
const { dealsOn, itemDealsOn, scopeOn, learningOn } = require('./switches');
const { releasedGigs } = require('../gigSides');
const compare = require('./compare');
const { hasPermission } = require('../../utils/businessPermissions');
// Buying and selling items has rows of its own (items/board.js), with the same controls.
const board = require('./items/board');

const RUN_KINDS = ['deal_booked', 'deal_repeated', 'deal_found', 'deal_compared', 'deal_ended', 'deal_offered', 'deal_questioned', 'deal_settled', 'deal_passed', 'deal_left', 'deal_said_yes', 'deal_took_back', ...board.RUN_KINDS];
const link = (row) => `pantopus://deals/${row.id}`;
const control = (kind, label, more = {}) => ({ kind, label, style: 'plain', id: null, link: null, on_row: false, confirm: null, ...more });

const GIG_FIELDS = 'id, user_id, title, status, category, accepted_by, requirements, scope_version, price, pay_type, engagement_mode, schedule_type, scheduled_start, time_window_start, time_window_end, deadline, estimated_duration, approx_location';

/** What the rows rest on, read once for all of them: the tasks, their waiting bids, and the helper's bookings. */
async function readFor(rows, known = null, { telling = false } = {}) {
  const gigIds = [...new Set(rows.map((row) => row.config.gig_id).filter(isUuid))];
  const helperId = rows.find((row) => row.config.role === 'helper' && row.enabled)?.user_id;
  const plans = rows.filter((row) => row.config.plan && row.enabled && Date.parse(row.ends_at) > Date.now());
  const [gigs, bids, booked, talking, yeses, schedules] = await Promise.all([
    gigIds.length ? releasedGigs(GIG_FIELDS).in('id', gigIds) : { data: [] },
    gigIds.length ? supabaseAdmin.from('GigBid').select('id, gig_id, user_id, status, expires_at').in('gig_id', gigIds).in('status', ['pending', 'countered', 'accepted', 'pending_payment']) : { data: [] },
    helperId ? places.bookedOf(helperId) : [],
    require('./talk/brief').countsOf(rows.filter((row) => row.config.level === 'negotiate')),
    require('./accept').standingYes(rows.filter((row) => row.config.role === 'helper').map((row) => row.id)),
    // A weekend plan's row says what is booked. `known`: the page has just worked it out.
    Promise.all(plans.map(async (row) => [row.id, known || await require('./work').matchesFor(row).then((found) => found.schedule || 'no_home', (err) => { logger.warn('deals.schedule_unread', { ruleId: row.id, error: err.message }); return null; })])),
  ]);
  if (gigs.error || bids.error) throw new Error(`Deals’ tasks read failed: ${(gigs.error || bids.error).message}`);
  // Someone who no longer manages a business's tasks learns nothing more of one: its deal reads as closed, and the job ends it.
  const owners = new Map(rows.map((row) => [row.config.gig_id, row.user_id]));
  const seen = (await Promise.all((gigs.data || []).map(async (gig) => (gig.user_id === owners.get(gig.id)
    || await hasPermission(gig.user_id, owners.get(gig.id), 'gigs.manage').catch(() => false) ? gig : null)))).filter(Boolean);
  const names = await require('../../utils/identityProfiles').localDisplayNames([...new Set(seen.map((gig) => gig.accepted_by).filter(Boolean))]).catch(() => new Map());
  const live = (gigId) => (bids.data || []).filter((bid) => bid.gig_id === gigId && ['pending', 'countered'].includes(bid.status) && !(Date.parse(bid.expires_at) <= Date.now()));
  const gigOf = new Map(seen.map((gig) => [gig.id, gig]));
  // What stands on a row about what was done so far: read only where a row is drawn.
  const far = telling ? await progress.posters(rows.filter((row) => row.config.role === 'poster'), gigOf) : new Map();
  const picking = new Set(rows.filter((row) => row.config.role === 'poster' && row.enabled).map((row) => row.config.gig_id));
  const [reserved, booking] = await Promise.all([require('./reserve').linesFor(seen.filter((gig) => picking.has(gig.id))), require('./spend/taskBooking').linesFor(rows)]);
  return {
    // Whom Pantopus reserved for a poster who let it, in a sentence.
    reserved, gigOf, far,
    // And whom it may book by itself, for a poster who allowed that: when, or what it waits for.
    booking,
    waiting: (gigId) => live(gigId).length,
    // When the first of them lapses, in ms, or null.
    firstLapse: (gigId) => live(gigId).map((bid) => Date.parse(bid.expires_at)).filter(Number.isFinite).sort((a, b) => a - b)[0] || null,
    hiredName: (gig) => (gig?.accepted_by ? String(names.get(String(gig.accepted_by)) || '').split(/\s+/)[0] || null : null),
    booked, schedules: new Map(schedules),
    // What a helper's search has said yes to, and still waits for the poster.
    yeses: (row) => yeses.filter((bid) => bid.sent_by_rule === row.id && bid.status !== 'accepted'),
    // What an instruction to negotiate is in the middle of: { open, settled, name }.
    talking: (row) => talking.get(row.id) || { open: 0, settled: null, sent: false, name: null },
  };
}

/** Whether what a poster's deal works on is over, though the job hasn't looked yet: 'fulfilled', 'closed', 'ended' or null. */
function overNow(row, gig, now) {
  if (!row.enabled && store.OVER.includes(row.paused_reason)) return row.paused_reason;
  if (row.config.role === 'poster' && gig?.status !== 'open') return gig?.accepted_by ? 'fulfilled' : 'closed';
  return Date.parse(row.ends_at) <= now ? 'ended' : null;
}

function offLine(row, over, { gig, name, now }) {
  if (over === 'fulfilled') return name ? `You hired ${name}.` : 'You hired someone.';
  if (over === 'closed') return 'The task is closed.';
  const at = words.at(Date.parse(row.ends_at) <= now.toMillis() ? row.ends_at : row.updated_at, now.zoneName);
  if (row.config.role === 'helper') return row.config.found || row.run_count ? `Search ended ${words.shortWhen(at, now)}.` : 'Search ended. No matches.';
  return gig ? `Ended ${words.shortWhen(at, now)}.` : 'The task is gone.';
}

// A saved preference can outlive the switch or a verification. The list
// and detail page must describe what can happen now. Only the helper's
// own detail page receives the steps for completing verification.
async function helperBidStatus(user, rows, paused) {
  if (paused || !rows.some((row) => row.user_id === user.id && row.config.role === 'helper'
    && row.config.auto && row.enabled && !store.isOver(row))) return null;
  try {
    if (!(await require('./accept').autoOn(user))) {
      return { note: 'Automatic bidding is off. You choose which bids to send.', blocked: null };
    }
    const blocked = await require('./verified').refusal(user.id, 'helper');
    return {
      note: blocked
        ? 'You choose which bids to send. Automatic bidding requires a verified home and identity for both you and the poster.'
        : 'I can bid within your rules only when you and the poster each have a verified home and identity. The poster picks and pays. Your minimum and travel costs stay private.',
      blocked,
    };
  } catch (err) {
    logger.warn('deals.verified_unread', { errorCode: err?.code });
    return { note: 'I couldn’t check verification. You choose which bids to send.', blocked: null };
  }
}

/** One row of Taken care of, with the page about it. */
function view(row, read, { now: at, paused, bidStatus }) {
  const { config } = row;
  const now = at.setZone(config.zone);
  const helper = config.role === 'helper';
  const gig = helper ? null : read.gigOf.get(config.gig_id);
  const over = overNow(row, gig, now.toMillis());
  // Pause all stopped it, and is still on: it stands with everything else that is paused.
  const withAll = paused && !over && row.paused_reason === 'review';
  const state = over ? 'off' : withAll ? 'paused' : row.enabled ? 'on' : 'off';
  // By the clock where the work is, as on the deal's own page and in Compare bids.
  const until = words.at(config.until, config.zone);
  const title = helper ? terms.helperTitle(config) : clip(gig?.title, 80) || 'A task of yours';
  const count = helper ? 0 : read.waiting(config.gig_id);
  const word = gig ? scope.offerWord(gig) : 'bid';
  const miles = `${config.radius_miles} ${words.plural(config.radius_miles, 'mile')}`;
  const talking = read.talking(row);
  const booked = helper ? read.booked.filter((item) => item.from < until.toMillis()).length : 0;
  const yeses = helper ? read.yeses(row) : [];
  const kept = helper ? null : read.reserved.get(config.gig_id) || null;
  // What waits for this person's decision, and nothing else: a search or a comparison has no status of its own.
  const decides = state !== 'on' ? null : kept ? 'reserved' : talking.settled ? (talking.sent !== helper ? 'approval' : null) : !helper && !config.auto && !talking.open && read.far?.get(row.id)?.best ? 'approval' : null;
  let line;
  if (over) line = offLine(row, over, { gig, name: read.hiredName(gig), now });
  else if (withAll) line = 'Paused with everything else';
  else if (!row.enabled) line = row.paused_reason !== 'review' ? 'You paused it.' : store.REVIEW_LINE[config.review_why] ? store.REVIEW_LINE[config.review_why] : gig && compare.changedSince(config, gig) ? 'The task changed. Review it to start again.' : 'Paused. Review it to start again.';
  else if (kept) line = kept;
  else if (read.booking.has(row.id)) line = read.booking.get(row.id).line;
  else if (!helper && config.auto && until <= now) line = 'Choosing who to reserve. You pay to book.';
  else if (talking.settled) line = `Terms settled with ${talking.name}. ${talking.sent ? (helper ? 'They pick and pay next' : 'Their bid is in: you pick and pay') : helper ? 'Send your bid' : 'They send the bid next'}. Nothing is booked.`;
  else if (talking.open) line = `Discussing terms with ${words.numberWord(talking.open).toLowerCase()} ${helper ? words.plural(talking.open, 'poster') : words.plural(talking.open, 'helper')}. Ends ${words.shortWhen(until, now)}.${helper ? '' : config.auto ? ' You pay to book.' : ' You pick and pay.'}`;
  else if (yeses.length) line = `I said yes to ${words.numberWord(yeses.length).toLowerCase()} ${words.plural(yeses.length, 'job')}. ${yeses.length === 1 ? 'The poster picks' : 'The posters pick'}.${booked ? ` ${booked} booked.` : ''}`;
  else if (helper && config.plan) {
    const schedule = read.schedules.get(row.id);
    line = schedule === 'no_home' ? 'Add your home to plan near it.' : schedule ? require('./learn/weekend').rowLine(schedule, true) : 'Open it to see your weekend.';
  } else if (helper) {
    line = config.found ? `${words.numberWord(config.found)} ${words.plural(config.found, 'job fits', 'jobs fit')} within ${miles}.${booked ? ` ${booked} booked.` : ''}`
      : `Looking for ${terms.jobWords(config)} within ${miles}. ${booked ? `${booked} booked.` : 'No bookings yet.'}`;
  } else if (!count) line = `No ${word}s yet. Ends ${words.shortWhen(until, now)}.`;
  else line = `${count === 1 ? `One ${word} so far` : `Comparing ${words.numberWord(count).toLowerCase()} ${word}s`}. Ends ${words.shortWhen(until, now)}. ${config.auto ? 'Then I reserve the best one, and you pay to book.' : 'You pick and pay.'}`;
  const said = helper ? terms.helperWords(config, now) : gig ? terms.posterWords(gig, config, now) : null;
  const noun = config.plan ? 'plan' : helper ? 'search' : config.level === 'negotiate' ? 'negotiation' : 'comparison';
  const controls = over ? [
    control('delete_rule', 'Delete', { style: 'destructive', id: row.id, confirm: { title: 'Delete this?', body: 'Pantopus forgets what it did here. Your bids, bookings and payments stay.', yes: 'Delete', no: 'Keep it' } }),
  ] : [
    control('deal_open', config.plan ? 'See the schedule' : helper ? 'See matching jobs' : `Compare ${word}s`, { link: helper ? link(row) : `pantopus://gigs/${config.gig_id}/bids` }),
    ...(talking.settled ? [control('deal_talk', 'See the settled terms', { link: `pantopus://gigs/${talking.settled.subject_id}/talks/${talking.settled.id}`, on_row: true })] : talking.open ? [control('deal_talk', 'See the discussions', { link: link(row) })] : []),
    ...(row.enabled ? [control('deal_pause', `Pause this ${noun}`, { style: 'filled', id: row.id })] : withAll ? [] : [control('deal_resume', 'Review and start again', { style: 'filled', id: row.id, on_row: true })]),
    control('deal_edit', config.plan ? 'Change preferences' : helper ? 'Change search' : 'Change instructions', { id: row.id }),
    control('deal_end', helper ? 'Stop looking' : 'Stop comparing', { style: 'destructive', id: row.id, confirm: { title: helper ? 'Stop looking?' : 'Stop comparing?', body: helper ? `Pantopus stops this search. Bids you sent stay.${yeses.length ? ` So ${yeses.length === 1 ? 'does my yes to one job' : `do my yeses to ${words.numberWord(yeses.length).toLowerCase()} jobs`}: a poster can still book you until you withdraw ${yeses.length === 1 ? 'it' : 'them'}.` : ''}` : `The ${word}s stay on your task. You can still compare them yourself.`, yes: 'Stop', no: 'Keep it' } }),
  ];
  return {
    id: `deal:${row.id}`, kind: helper ? 'deal_work' : 'deal_bids', title, line, state, badge: decides && badges.badge(decides),
    next_at: state === 'on' && until > now ? until.toUTC().toISO() : null, progress: state !== 'on' || config.plan ? null : helper ? progress.forHelper(row, { open: talking.open, yeses: yeses.length }) : kept ? null : read.far?.has(row.id) && gig ? progress.forPoster(gig, { ...read.far.get(row.id), open: talking.open, now: now.toMillis() }) : null, why: state === 'off' ? over || (row.paused_reason === 'review' ? 'review' : 'you') : null, level: config.level || 'assist', chosen_level: levels.chosenOf(config), deal_id: row.id, revision: row.revision, link: link(row),
    detail: {
      sentence: said ? (!over && read.booking.get(row.id)?.sentence) || said.sentence : 'The task this was about is gone.',
      next: state === 'on' && until > now ? `Ends ${words.shortWhen(until, now)}` : null,
      note: over ? null : state === 'paused' ? 'It waits for you to review it once you resume.' : helper && config.auto ? (row.enabled && bidStatus ? bidStatus.note : 'Automatic bidding is paused. You choose which bids to send.') : !helper && config.auto ? read.booking.get(row.id)?.promise || 'You pay to book. Nobody sees your limit.' : config.level === 'negotiate' ? (helper ? 'You send every bid yourself. Nobody sees your minimum, or your last offer before it’s made.' : 'You pick and pay. Nobody sees your limit.') : helper ? 'You choose which bids to send. Nobody sees your minimum or your travel numbers.' : 'You pick and pay. Only you see your limit.',
    },
    lately: [], controls,
  };
}

async function rowFor(row, { now, paused, bidStatus, schedule = null }) {
  return view(row, await readFor([row], schedule, { telling: true }), { now, paused, bidStatus });
}

/** For Taken care of: { coming, off } rows of this person's deals. Nothing at all while the switches are off. */
async function rowsOf(user, { now, paused }) {
  const [gigs, items] = await Promise.all([dealsOn(user), itemDealsOn(user)]);
  if (!gigs && !items) return { on: false, coming: [], off: [] };
  // What repeats has one row, which speaks for what it started (services/deals/learn/repeatRows.js). Without that switch each stands by itself.
  const repeating = await learningOn(user) ? await require('./learn/repeatRows').rowsOf(user, { now, paused }) : null;
  // One that runs while the one that started it is off stands by itself: its owner started it again by hand, and has to find it, and Pause all with it.
  const speaks = new Set((repeating || []).filter((one) => one.state !== 'off').map((one) => one.deal_id));
  const every = await store.mine(user.id);
  const all = every.filter((row) => !repeating || !row.config.repeat_id || (!speaks.has(row.config.repeat_id) && row.enabled && !store.isOver(row)));
  // Those a repeating one speaks for are read as well: it carries their decision.
  const spoken = every.filter((row) => speaks.has(row.config.repeat_id) && row.enabled && !store.isOver(row));
  const drawn = [...all, ...spoken];
  const rows = gigs ? drawn.filter((row) => !board.isItemRole(row)) : [];
  const [read, bidStatus] = await Promise.all([
    rows.length ? readFor(rows, null, { telling: true }) : null,
    helperBidStatus(user, rows, paused),
  ]);
  const shown = new Map([...rows.map((row) => view(row, read, { now, paused: Boolean(paused), bidStatus })), ...(items ? await board.rowsOf(user, drawn, { now, paused: Boolean(paused) }) : [])].map((one) => [one.deal_id, one]));
  for (const row of spoken) {
    const [one, whole] = [shown.get(row.id), repeating.find((item) => item.deal_id === row.config.repeat_id)];
    if (one?.badge && (!whole.badge || one.badge.key === 'reserved')) whole.badge = one.badge;
  }
  // What others at home can see of it, and the searches of the home this person joined.
  // Unread, the page is as it is without it.
  const unread = (none) => (err) => { logger.warn('deals.home_unread', { userId: user.id, error: err.message }); return none; };
  const [shared, joined] = items ? await Promise.all([require('./household').sharedNow(user).catch(unread(new Set())), require('./household').rowsOf(user).catch(unread([]))]) : [new Set(), []];
  for (const one of shown.values()) if (shared.has(one.deal_id)) one.home_line = 'Shared with your home';
  const views = [...(repeating || []), ...all.map((row) => shown.get(row.id)).filter(Boolean), ...joined];
  return { on: true, coming: views.filter((one) => one.state !== 'off'), off: views.filter((one) => one.state === 'off') };
}

// ─── What was done ─────────────────────────────────────────────────────────

/** A run of a deal as a receipt: { kind, title, line, link }. `time`: when it was, already in words. */
function receiptOf(run, time) {
  if (board.RUN_KINDS.includes(run.kind)) return board.receiptOf(run, time);
  const about = clip(run.outcome?.about, 80) || 'your search';
  const to = run.rule_id ? `pantopus://deals/${run.rule_id}` : null;
  if (run.kind === 'deal_booked') return { kind: 'deal', title: clip(run.summary, 80) || 'Booked a helper', line: `${about} · ${time}`, link: isUuid(run.outcome?.gig_id) ? `pantopus://gigs/${run.outcome.gig_id}` : to };
  if (run.kind === 'deal_repeated') return { kind: 'deal', title: `Started again: ${about}`, line: `As you set it up · ${time}`, link: to };
  if (run.kind === 'deal_found') return { kind: 'deal', title: `Found ${run.outcome?.count === 1 ? '1 job that fits' : `${run.outcome?.count || 'some'} jobs that fit`}`, line: `${about} · ${time}`, link: to };
  if (run.kind === 'deal_compared') return { kind: 'deal', title: `Compared ${words.numberWord(run.outcome?.count || 2).toLowerCase()} ${words.plural(run.outcome?.count || 2, run.outcome?.word === 'offer' ? 'offer' : 'bid')}: ${about}`, line: time, link: isUuid(run.outcome?.gig_id) ? `pantopus://gigs/${run.outcome.gig_id}/bids` : to };
  const talk = isUuid(run.outcome?.talk_id) && isUuid(run.outcome?.listing_id) ? `pantopus://listings/${run.outcome.listing_id}/talks/${run.outcome.talk_id}` : isUuid(run.outcome?.talk_id) && isUuid(run.outcome?.gig_id) ? `pantopus://gigs/${run.outcome.gig_id}/talks/${run.outcome.talk_id}` : to;
  const name = clip(run.outcome?.name, 40) || 'someone';
  if (run.kind === 'deal_took_back') return { kind: 'deal', title: `Withdrew an offer: ${about}`, line: `${{ FULL: 'You had as many jobs as you allowed', TASK_CHANGED: 'They changed the task' }[run.outcome?.reason] || 'That time was taken'} · ${time}`, link: isUuid(run.outcome?.gig_id) ? `pantopus://gigs/${run.outcome.gig_id}` : to };
  if (run.kind === 'deal_said_yes') return { kind: 'deal', title: `${run.outcome?.settled ? 'Sent your settled bid' : 'Said yes for you'}: ${about}`, line: `${[run.outcome?.price, run.outcome?.when].filter(Boolean).join(', ')} · ${time}`, link: isUuid(run.outcome?.gig_id) ? `pantopus://gigs/${run.outcome.gig_id}` : to };
  const said = { deal_offered: `Made ${name} an offer`, deal_questioned: `Asked ${name} a question`, deal_settled: `Settled terms with ${name}`, deal_passed: `Passed on ${name}`, deal_left: `Left ${name} to you` }[run.kind];
  if (said) return { kind: 'deal', title: `${said}: ${about}`, line: run.kind === 'deal_settled' ? `Nothing is ${run.outcome?.listing_id ? 'sold' : 'booked'} · ${time}` : time, link: talk };
  return { kind: 'deal', title: `${run.outcome?.role === 'poster' ? 'Comparison' : 'Search'} ended: ${about}`, line: time, link: to };
}

// ─── Before Pause all ──────────────────────────────────────────────────────

/** GET /api/ai/taken-care-of/pause-preview: what stops, and what doesn't. `others`: how many other standing things there are. */
async function pausePreview(user, { others = 0, now }) {
  // A search of the home that they only joined isn't theirs to pause.
  const all = (await rowsOf(user, { now, paused: false })).coming.filter((row) => row.kind !== 'deal_home');
  const again = all.filter((row) => row.kind === 'deal_repeat').length;
  const coming = all.filter((row) => row.kind !== 'deal_repeat');
  const isSearch = (row) => ['deal_work', 'deal_buy'].includes(row.kind);
  const searches = coming.filter(isSearch).length;
  const negotiating = all.filter((row) => row.level === 'negotiate').length;
  const compares = coming.filter((row) => !isSearch(row) && row.level !== 'negotiate').length;
  const bargains = coming.length - searches - compares;
  const said = [searches ? `${words.numberWord(searches)} ${words.plural(searches, 'search', 'searches')}` : null, bargains ? `${words.numberWord(bargains)} ${words.plural(bargains, 'negotiation')}` : null, compares ? `${words.numberWord(compares)} ${words.plural(compares, 'comparison')}` : null, again ? `${words.numberWord(again)} ${words.plural(again, 'that repeats', 'that repeat')}` : null].filter(Boolean);
  const auto = coming.length ? (await store.mine(user.id)).filter((row) => row.enabled && row.config.auto) : [];
  // A poster's reserves by itself, the others' say yes.
  const kinds = [negotiating ? 'offers' : null, auto.some((row) => row.config.role !== 'poster') ? 'yeses' : null, auto.some((row) => row.config.role === 'poster') ? 'reservations' : null, 'suggestions'].filter(Boolean);
  const stay = await require('./stays').cardsFor(user, now).catch((err) => { logger.warn('deals.stays_not_read', { userId: user.id, error: err.message }); return [{ tone: 'plain', title: 'What you’ve agreed to stays', line: 'Pausing doesn’t cancel a booking, a reservation or an accepted offer.', link: null }]; });
  // An offer that Pantopus sent by itself goes with its permission: then "offers stay" is only true of what was suggested in a discussion.
  const takes = stay.some((one) => one.takes);
  const cards = said.length ? [{
    tone: 'plain', title: `${words.listed([said[0], ...said.slice(1).map(words.lower)])} will pause`,
    line: `No new ${words.listed(kinds, 'or')} from ${all.length === 1 ? 'it' : 'them'}.${negotiating ? (takes ? ' What was suggested in a discussion stays until it runs out.' : ' Offers already sent stay until they run out.') : ''}${others ? ' Other standing tasks will pause too.' : ''}`, link: null,
  }] : [{ tone: 'plain', title: 'Everything Pantopus does by itself will pause', line: 'Weekly and repeating plans, pickup reminders, reminders to order again, check-backs, plan alerts and shop watches stop.', link: null }];
  cards.push(...stay.map(({ takes: _takes, ...one }) => one));
  // Whom Pantopus booked by itself stays booked.
  for (const one of await require('./spend/taskBooking').bookedOf(user.id).catch((err) => { logger.warn('deals.bookings_not_read', { userId: user.id, error: err.message }); return []; })) cards.push({ tone: 'plain', title: `${one.name} stays booked for ${one.day}`, line: 'Pausing doesn’t cancel it. Open it to cancel it.', link: `pantopus://gigs/${one.gig_id}` });
  return { title: 'Pause automatic work?', cards, note: `Briefings stay on.${said.length ? ' Review deal permissions before restarting.' : ''}`, yes: 'Pause all now', no: 'Keep running' };
}

// ─── Needs you ─────────────────────────────────────────────────────────────

/** Bids to compare, new matches, and the person's own bids on tasks that changed: plain facts, worded by needsYouToday.js. */
async function waitingFor(user, { now = Date.now() } = {}) {
  const [deals, scoped] = await Promise.all([dealsOn(user), scopeOn(user)]);
  const out = { compare: [], matches: [], outdated: [], reserved: await require('./stays').toPay(user, now), talks: scoped ? await require('./talk/brief').waitingFor(user, now) : [] };
  if (deals) {
    const rows = (await store.mine(user.id)).filter((row) => row.enabled && !board.isItemRole(row));
    const read = rows.length ? await readFor(rows) : null;
    for (const row of rows) {
      const gig = row.config.role === 'poster' ? read.gigOf.get(row.config.gig_id) : null;
      if (overNow(row, gig, now)) continue;
      if (gig && read.waiting(gig.id)) out.compare.push({ deal_id: row.id, gig_id: gig.id, title: gig.title, word: scope.offerWord(gig), count: read.waiting(gig.id), until: new Date(Math.min(Date.parse(row.config.until), read.firstLapse(gig.id) || Infinity)).toISOString() });
      if (row.config.role === 'helper' && row.config.fresh) out.matches.push({ deal_id: row.id, count: row.config.fresh, title: terms.helperTitle(row.config) });
    }
  }
  if (scoped) {
    const { data, error } = await supabaseAdmin.from('GigBid').select('id, status, scope_version, expires_at, starts_at, gig:gig_id(id, title, status, requirements, scope_version, price, pay_type, engagement_mode, deadline, scheduled_start, time_window_start, time_window_end)')
      .eq('user_id', user.id).in('status', ['pending', 'countered']).gt('expires_at', new Date(now).toISOString()).limit(50);
    if (error) throw new Error(`Own bids read failed: ${error.message}`);
    for (const bid of data || []) {
      if (bid.gig?.status !== 'open' || !scope.isOutdated(bid.gig, bid)) continue;
      // Nothing left to confirm once the task's own time is over.
      const until = compare.reviewBy(bid.gig, [bid], { now });
      if (until) out.outdated.push({ gig_id: bid.gig.id, bid_id: bid.id, title: bid.gig.title, word: scope.offerWord(bid.gig), until: new Date(until).toISOString() });
    }
  }
  return out;
}

module.exports = { RUN_KINDS, helperBidStatus, rowFor, rowsOf, receiptOf, pausePreview, waitingFor, readFor, overNow, link };
