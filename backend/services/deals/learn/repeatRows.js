'use strict';

/**
 * Something that repeats on the pages people already have (docs/product/deal-agent/10-learning-contract.md, section 8): one row on Taken care of for
 * the rule and what it started, its own page, and the seven days behind in a few lines, on that page too. No notice of its own.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const pauses = require('../../ai/pauses');
const { pastDay } = require('../../ai/plainTimes');
const { clip } = require('../../ai/assistantKit');
const dealStore = require('../store');
const words = require('../words');
const { privateOn } = require('../switches');
const { EVERY, periodAt, quietUntil } = require('./clock');
const repeats = require('./repeats');

const link = (id) => `pantopus://deals/${id}`;
const control = (kind, label, more = {}) => ({ kind, label, style: 'plain', id: null, link: null, on_row: false, confirm: null, ...more });
const DONE = { buyer: 'bought', helper: 'booked', poster: 'on the way' };
const PROMISE = { buyer: 'You make each offer and pay yourself.', helper: 'You choose which bids to send.', poster: 'You pick and pay each time.' };
const FITS = { buyer: ['fits', 'fit'], helper: ['job fits', 'jobs fit'] };

/** What a row rests on: { period, used, live, next }. */
async function factsOf(row, now) {
  const { repeat } = row.config;
  const period = periodAt(repeat, Math.max(now, Date.parse(repeat.starts)));
  const [used, children] = await Promise.all([repeats.usedIn(row, period.from.toMillis(), period.to.toMillis()), repeats.childrenOf(row.id)]);
  return { period, used, children, live: children.filter((one) => one.enabled && !dealStore.isOver(one)) };
}

function lineOf(row, { period, used, live, children }, { now, paused }) {
  const { config } = row;
  const { repeat, role, state = {} } = config;
  const until = words.at(repeat.until, repeat.zone);
  if (dealStore.isOver(row)) {
    if (row.paused_reason === 'fulfilled') return `Done: ${words.lower(repeats.count(role, repeat.most))}, as you set it up.`;
    return `Ended ${words.shortWhen(words.at(Date.parse(row.ends_at) <= now.toMillis() ? row.ends_at : row.updated_at, repeat.zone), now)}. It doesn’t go on by itself.`;
  }
  if (!row.enabled) return paused && row.paused_reason === 'review' ? 'Paused with everything else' : row.paused_reason !== 'review' ? 'You paused it.' : dealStore.REVIEW_LINE[config.review_why] ? dealStore.REVIEW_LINE[config.review_why] : 'Paused. Review it to start again.';
  const starts = words.at(repeat.starts, repeat.zone);
  if (starts > now) return `Starts ${words.shortDay(starts, now)}.`;
  const more = period.to < until ? ` Looks again ${words.shortDay(period.to, now)}.` : ` That was the last ${EVERY[repeat.every].noun === 'two weeks' ? 'time' : EVERY[repeat.every].noun}.`;
  const one = words.capital(EVERY[repeat.every].one);
  const inside = (at) => Date.parse(at) >= period.from.toMillis() && Date.parse(at) < period.to.toMillis();
  const taken = role === 'poster' ? new Set([...used.ids, ...children.filter((item) => inside(item.created_at)).map((item) => item.config.gig_id), ...(config.skipped || []).filter((item) => inside(item.at)).map((item) => item.gig_id)]).size : used.count;
  // Put on a task isn't hired for it: only that is on the way.
  if (taken >= repeat.most_each && role === 'poster' && used.count < taken) return `${one}: on ${words.numberWord(taken).toLowerCase()} of your tasks, as many as you allowed.${live.length ? ' You pick and pay.' : ''}${more}`;
  if (taken >= repeat.most_each) return `${one}: ${words.lower(repeats.count(role, taken))} ${role === 'poster' ? 'done or on the way' : DONE[role]}.${more}`;
  if (repeat.cap_cents && (repeat.cap_cents - used.cents < 100 || state.why === 'cap')) return `${one}: your ${words.dollars(repeat.cap_cents)} is used.${more}`;
  // Said at once, before the job has looked.
  if (!live.length && ((state.why === 'stopped' && state.period === period.from.toISODate()) || repeats.stoppedIn(config, children, inside))) return `You stopped ${EVERY[repeat.every].its}.${more}`;
  if (state.stuck && !live.length) return `Not started ${EVERY[repeat.every].one}. ${state.stuck}`;
  if (role !== 'poster' && !live.length && children.some((item) => !item.enabled && !dealStore.isOver(item))) return `You paused ${EVERY[repeat.every].its}. Stop it or start it on its own page.`;
  const quiet = quietUntil(repeat.quiet, repeat.zone, now.toMillis());
  const got = taken ? ` ${words.numberWord(taken)} of ${words.numberWord(repeat.most_each).toLowerCase()} ${role !== 'poster' ? DONE[role] : used.count < taken ? 'used' : 'on the way'}.` : '';
  if (role === 'poster') return live.length ? `${one}: on ${live.length === 1 ? 'one of your tasks' : `${words.numberWord(live.length).toLowerCase()} of your tasks`}. You pick and pay.` : `${one}: waiting for your next task.${got}`;
  if (!live.length) return quiet ? `Quiet until ${words.hour(words.at(quiet, repeat.zone))}.${got}` : `${one}: starting.${got}`;
  const found = live[0].config.agreed ? null : live[0].config.found || 0;
  return found === null ? `${one}: you agreed on one.${got}` : `${one}: ${found ? `${words.numberWord(found).toLowerCase()} ${words.plural(found, ...FITS[role])}` : 'nothing fits yet'}.${got}`;
}

function controlsOf(row, live, { withAll }) {
  if (dealStore.isOver(row)) {
    return [control('repeat_again', 'Read it again to go on', { id: row.id, on_row: true }), control('delete_rule', 'Delete', { style: 'destructive', id: row.id, confirm: { title: 'Delete this?', body: 'Pantopus forgets what it did here. What you bought, booked and paid stays.', yes: 'Delete', no: 'Keep it' } })];
  }
  return [
    ...(live[0] ? [control('deal_open', row.config.role === 'buyer' ? 'See what fits' : row.config.role === 'helper' ? 'See matching jobs' : 'See it', { link: row.config.role === 'poster' ? `pantopus://gigs/${live[0].config.gig_id}/bids` : link(live[0].id) })] : []),
    ...(row.enabled ? [control('deal_pause', 'Pause it', { style: 'filled', id: row.id })] : withAll ? [] : [control('repeat_resume', 'Review and start again', { style: 'filled', id: row.id, on_row: true })]),
    control('repeat_edit', 'Change it', { id: row.id }),
    control('deal_end', 'Stop repeating', { style: 'destructive', id: row.id, confirm: { title: 'Stop repeating?', body: 'The one running now stops too. What you bought, booked and paid stays.', yes: 'Stop', no: 'Keep it' } }),
  ];
}

async function view(row, { now: at, paused }) {
  const { config } = row;
  const { repeat } = config;
  const now = at.setZone(repeat.zone);
  const facts = await factsOf(row, now.toMillis());
  const over = dealStore.isOver(row);
  const withAll = Boolean(paused) && !over && !row.enabled && row.paused_reason === 'review';
  const state = over ? 'off' : withAll ? 'paused' : row.enabled ? 'on' : 'off';
  const until = words.at(repeat.until, repeat.zone);
  const next = facts.period.to < until ? facts.period.to : null;
  const ended = over ? words.at(Date.parse(row.ends_at) <= now.toMillis() ? row.ends_at : row.updated_at, repeat.zone) : null;
  return {
    id: `deal:${row.id}`, kind: 'deal_repeat', title: repeats.titleOf(config), line: lineOf(row, facts, { now, paused }), state, badge: null, next_at: state === 'on' ? (next || until).toUTC().toISO() : null, why: state === 'off' ? (over ? row.paused_reason || 'ended' : row.paused_reason === 'review' ? 'review' : 'you') : null,
    level: config.level, deal_id: row.id, revision: row.revision, link: link(row.id), often: `${EVERY[repeat.every].title}, ${over ? `ended ${ended.toFormat('LLL d')}` : `until ${until.toFormat('LLL d')}`}`,
    detail: { sentence: over ? `${EVERY[repeat.every].title}, up to ${words.lower(repeats.count(config.role, repeat.most_each))} each time. Ended ${ended.toFormat('LLLL d')}.` : `${EVERY[repeat.every].title} until ${until.toFormat('LLLL d')}: up to ${words.lower(repeats.count(config.role, repeat.most_each))} each time.`, next: state === 'on' && next ? `Next: ${words.shortDay(next, now)}` : null, note: over ? null : state === 'paused' ? 'It waits for you to review it once you resume.' : `${PROMISE[config.role]} It never goes on by itself after ${until.toFormat('LLL d')}.` },
    lately: [], controls: controlsOf(row, facts.live, { withAll }),
  };
}

/** For Taken care of: this person's rows. Empty without the switch. */
async function rowsOf(user, { now, paused }) {
  return Promise.all((await repeats.mine(user.id)).map((row) => view(row, { now, paused })));
}

async function gigTitles(ids) {
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('Gig').select('id, title').in('id', ids);
  if (error) logger.warn('repeats.titles_unread', { error: error.message });
  return new Map((data || []).map((gig) => [gig.id, clip(gig.title, 80)]));
}

async function runsOf(ids, since = null) {
  if (!ids.length) return [];
  let query = supabaseAdmin.from('AgentRequest').select('id, rule_id, kind, summary, outcome, closed_at').in('rule_id', ids).order('closed_at', { ascending: false }).limit(200);
  if (since) query = query.gte('closed_at', new Date(since).toISOString());
  const { data, error } = await query;
  if (error) throw new Error(`Runs of a repeating deal read failed: ${error.message}`);
  return data || [];
}

/** GET /api/ai/deals/:id for something that repeats. */
async function page(user, row, at) {
  const { config } = row;
  const { repeat } = config;
  const paused = await pauses.isPaused(user.id);
  const now = words.at(at, repeat.zone);
  const [shown, children] = await Promise.all([view(row, { now, paused }), repeats.childrenOf(row.id)]);
  const runs = await runsOf([row.id, ...children.slice(0, 60).map((one) => one.id)]);
  const live = children.filter((one) => !dealStore.isOver(one));
  const state = dealStore.isOver(row) ? 'over' : shown.state === 'paused' ? 'paused' : dealStore.stateOf(row);
  const { summary } = await require('../instructions').said(row);
  // Two tasks at once are told apart by their own names.
  const names = config.role === 'poster' ? await gigTitles(live.map((one) => one.config.gig_id)) : new Map();
  return {
    id: row.id, role: config.role, repeats: true, level: config.level, state, revision: row.revision, title: shown.title, status_line: { on: 'REPEATING', paused: 'PAUSED', over: 'ENDED' }[state], line: shown.line, often: shown.often, sentence: shown.detail.sentence,
    rows: repeats.rowsOf(config.role, repeat, now), summary, promise: state === 'over' ? null : PROMISE[config.role], terms: { ...config, card_id: undefined, state: undefined, since: undefined, skipped: undefined, review_why: undefined },
    now: live.map((one) => ({ deal_id: one.id, title: names.get(one.config.gig_id) || shown.title, state: dealStore.stateOf(one), link: config.role === 'poster' ? `pantopus://gigs/${one.config.gig_id}/bids` : link(one.id), ends_line: `Until ${words.endWhen(words.at(one.ends_at, repeat.zone), now)}` })),
    controls: shown.controls, history: runs.slice(0, 10).map((run) => ({ at: new Date(run.closed_at).toISOString(), day: pastDay(words.at(run.closed_at, repeat.zone), now), line: run.kind === 'deal_repeated' ? `${run.summary}${config.role === 'poster' && run.outcome?.about ? `: ${clip(run.outcome.about, 80)}` : ''}` : run.summary })), link: null,
  };
}

/**
 * What the page of one that this started says of it: that it is one of several, and that stopping it doesn't end them all. `shown`: that page.
 */
function asOneOf(row, shown, at) {
  const { config } = row;
  const { repeat, role } = config;
  const now = words.at(at, repeat.zone);
  const every = EVERY[repeat.every];
  const next = role === 'poster' || !shown.terms.period ? null : words.at(shown.terms.period.to, repeat.zone);
  // Another comes only while the one that repeats runs, and has a time after this one.
  const comes = row.enabled && !dealStore.isOver(row) && (role === 'poster' || (next > now && next < words.at(repeat.until, repeat.zone)));
  const title = repeats.titleOf(config);
  const body = () => (role === 'poster' ? 'Pantopus stops comparing for this task. Your next one of these kinds still gets the same instructions.' : `Another one starts ${words.shortDay(next, now)}. To end them all, stop the one that repeats.`);
  return {
    ...shown, repeat: { deal_id: row.id, title, line: `One of “${title}”, ${every.title.toLowerCase()}.`, link: link(row.id) },
    ...(comes && shown.state === 'over' && role !== 'poster' ? { line: `${shown.line} The next one starts ${words.shortDay(next, now)}.` } : {}),
    controls: !comes ? shown.controls : shown.controls.map((one) => (one.kind === 'deal_end' && one.confirm ? { ...one, confirm: { ...one.confirm, title: role === 'poster' ? one.confirm.title : `Stop ${every.its}?`, body: body() } } : one)),
  };
}

// ─── The seven days behind ─────────────────────────────────────────────────

/** Things it told its owner about and that nobody can have any more, which they had made no offer on: at most three. */
async function missed(row, runs) {
  const buyer = row.config.role === 'buyer';
  const ids = [...new Set(runs.flatMap((run) => run.outcome?.[buyer ? 'listing_ids' : 'gig_ids'] || []))].slice(0, 100);
  if (!ids.length || row.config.role === 'poster') return [];
  const [things, own] = await Promise.all([
    supabaseAdmin.from(buyer ? 'Listing' : 'Gig').select('id, title, price, status').in('id', ids),
    buyer ? supabaseAdmin.from('ListingOffer').select('listing_id').eq('buyer_id', row.user_id).in('listing_id', ids) : supabaseAdmin.from('GigBid').select('gig_id').eq('user_id', row.user_id).in('gig_id', ids),
  ]);
  if (things.error || own.error) throw new Error(`Missed ones read failed: ${(things.error || own.error).message}`);
  const theirs = new Set((own.data || []).map((one) => one.listing_id || one.gig_id));
  return (things.data || []).filter((one) => !theirs.has(one.id) && one.status !== (buyer ? 'active' : 'open')).slice(0, 3)
    .map((one) => ({ title: clip(one.title, 80), line: `${Number(one.price) > 0 ? `${words.dollars(Number(one.price) * 100)}. ` : ''}${buyer ? 'It isn’t for sale any more.' : 'It isn’t open any more.'}` }));
}

const TOOK = { buyer: (n, cents) => `You bought ${words.numberWord(n).toLowerCase()}${cents ? ` for ${words.dollars(cents)}` : ''}.`, helper: (n) => `You booked ${words.lower(repeats.count('helper', n))}.`, poster: (n) => `You hired for ${words.lower(repeats.count('poster', n))}.` };

/**
 * On Taken care of: what the last seven days came to for what repeats, once one has run that long: { title, range, rows, decide } or null.
 * `decide`: what waits for its owner and has an end. Read from what was done and stored nowhere.
 */
async function week(user, now) {
  const since = now.minus({ days: 7 });
  const rows = (await repeats.mine(user.id)).filter((row) => Date.parse(row.created_at) <= since.toMillis() && (!dealStore.isOver(row) || Date.parse(row.updated_at) > since.toMillis()));
  if (!rows.length) return null;
  const decide = [];
  // Private matches count with the public ones, for somebody who has them.
  const hidden = await privateOn(user);
  const said = await Promise.all(rows.map(async (row) => {
    const { role } = row.config;
    const children = await repeats.childrenOf(row.id);
    const [runs, used] = await Promise.all([runsOf([row.id, ...children.slice(0, 60).map((one) => one.id)], since.toMillis()), repeats.usedIn(row, since.toMillis(), now.toMillis())]);
    const told = new Set(runs.flatMap((run) => [...(run.outcome?.listing_ids || run.outcome?.gig_ids || []), ...(hidden ? run.outcome?.private_ids || [] : [])])).size;
    // What fitted the moment a search began was never told as something new, and its own page counted it.
    const counted = children.filter((one) => Date.parse(one.updated_at) > since.toMillis()).map((one) => Math.max(0, (one.config.found || 0) - (hidden ? 0 : one.config.found_private || 0)));
    const found = Math.max(told, ...counted, 0);
    const started = runs.filter((run) => run.kind === 'deal_repeated').length;
    const lines = [role === 'poster' ? (started ? `Started on ${words.lower(repeats.count(role, started))}.` : 'No new task of these kinds.') : found ? `Found ${words.numberWord(found).toLowerCase()} that ${words.plural(found, 'fits', 'fit')}.` : 'Nothing new that fits.', used.count ? TOOK[role](used.count, used.cents) : null];
    const until = words.at(row.config.repeat.until, row.config.repeat.zone);
    if (row.enabled && until > now && until < now.plus({ days: 7 })) decide.push({ title: repeats.titleOf(row.config), line: `Ends ${words.shortDay(until, now)}. Read it again if it should go on.`, link: link(row.id), until: until.toUTC().toISO() });
    return { deal_id: row.id, title: repeats.titleOf(row.config), line: lines.filter(Boolean).join(' '), missed: await missed(row, runs), link: link(row.id) };
  }));
  const { waitingFor } = require('../rows');
  const ids = new Map((await Promise.all(rows.map(async (row) => (await repeats.childrenOf(row.id)).map((one) => [one.id, row])))).flat());
  const [gigs, items] = await Promise.all([waitingFor(user, { now: now.toMillis() }), require('../items/board').waitingFor(user, now.toMillis())]);
  for (const one of [...gigs.compare, ...items.offers].filter((item) => ids.has(item.deal_id))) decide.push({ title: one.title, line: `${words.numberWord(one.count)} ${words.plural(one.count, one.word || 'offer')} to compare. Review by ${words.dueWhen(words.at(one.until, now.zoneName), now)}.`, link: one.link || `pantopus://gigs/${one.gig_id}/bids`, until: one.until });
  return { title: 'Your last seven days', range: `${since.toFormat('LLL d')}–${now.hasSame(since, 'month') ? now.toFormat('d') : now.toFormat('LLL d')}`, rows: said, decide: decide.sort((a, b) => Date.parse(a.until) - Date.parse(b.until)).slice(0, 5) };
}

module.exports = { rowsOf, view, page, asOneOf, week };
