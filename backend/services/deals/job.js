'use strict';

/**
 * What a running deal does by itself in the pilot (docs/product/deal-agent/02-pilot-contract.md, sections 11 and 12): look, compare, tell its owner, stop when
 * it is over. It never writes to anyone else, sends a bid, hires or pays. Each row is claimed first, so two servers never run one, and the
 * pause, the switches and the row are read again right before anything is said.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const pauses = require('../ai/pauses');
const standing = require('../ai/rules');
const progress = require('./progress');
const store = require('./store');
const terms = require('./terms');
const words = require('./words');
const work = require('./work');
const scope = require('./scope');
const rows = require('./rows');
const board = require('./items/board');
const { quietFor } = require('./learn/clock');
const weekend = require('./learn/weekend');
const { dealsOnOrThrow, itemDealsOnOrThrow, learningOnOrThrow, privateOnOrThrow } = require('./switches');

const BATCH = 50;
const PAGE = 200;
const LEASE_MS = 15 * 60 * 1000;
const RUN_MS = 8 * 60 * 1000;
const LOOK_MS = 30 * 60 * 1000;
const TELL_EVERY_MS = 24 * 60 * 60 * 1000;
const BEFORE_END_MS = 3 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

async function claimDue(now) {
  const { data, error } = await pauses.dueRows('user_id', (select) => supabaseAdmin.from('AgentRule').select(select(store.FIELDS))
    .eq('kind', store.KIND).eq('enabled', true).lte('next_run_at', iso(now)).order('next_run_at', { ascending: true }).limit(BATCH));
  if (error) throw new Error(`Due deals read failed: ${error.message}`);
  const mine = [];
  for (const row of data || []) {
    const { data: claimed } = await supabaseAdmin.from('AgentRule').update({ next_run_at: iso(now + LEASE_MS) })
      .eq('id', row.id).eq('enabled', true).eq('revision', row.revision).eq('next_run_at', row.next_run_at).select('id');
    if (claimed?.length) mine.push(row);
  }
  return mine;
}

/** Written only while the deal runs and nothing else wrote to it since it was read; then the claim runs out and it is looked at again. */
async function moveOn(row, { nextMs, endsMs = null, config = null, ran = false }, now) {
  const { data, error } = await supabaseAdmin.from('AgentRule').update({
    next_run_at: iso(nextMs), ...(endsMs ? { ends_at: iso(endsMs) } : {}), ...(config ? { config: { ...row.config, ...config } } : {}), ...(ran ? { last_run_at: iso(now), run_count: (row.run_count || 0) + 1 } : {}), updated_at: new Date().toISOString(),
  }).eq('id', row.id).eq('enabled', true).eq('revision', row.revision).eq('updated_at', row.updated_at).select('config, updated_at, run_count').maybeSingle();
  if (error) throw new Error(`Deal move failed: ${error.message}`);
  if (data) Object.assign(row, data);
  return Boolean(data);
}

/** Still on, unpaused and allowed, right now. */
async function stillOn(row) {
  if (await pauses.isPaused(row.user_id)) return false;
  const { data, error } = await supabaseAdmin.from('AgentRule').select('id').eq('id', row.id).eq('enabled', true).eq('revision', row.revision).maybeSingle();
  if (error) throw new Error(`Deal read failed: ${error.message}`);
  return Boolean(data);
}

async function runRecord(row, kind, summary, outcome) {
  await standing.recordRun({ ...row, kind }, { ok: true, name: kind, summary, outcome });
}

/** The jobs already told about, from this deal's own runs. */
async function told(row) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').select('outcome, closed_at').eq('rule_id', row.id).eq('kind', 'deal_found').order('closed_at', { ascending: false }).limit(60);
  if (error) throw new Error(`Deal runs read failed: ${error.message}`);
  return { ids: new Set((data || []).flatMap((run) => run.outcome?.gig_ids || [])), lastAt: data?.[0] ? Date.parse(data[0].closed_at) : 0 };
}

/** "Negotiate for me": the first offers and questions (services/deals/talk/run.js). A failure there never holds up the rest. */
async function begin(row, now) {
  if (row.config.level !== 'negotiate') return;
  await require('./talk/run').begin(row, now).catch((err) => logger.warn('deals.talks_not_begun', { ruleId: row.id, error: err.message }));
}

async function runHelper(row, now) {
  const { fits, schedule = null, compared = [] } = await work.matchesFor(row, { now });
  // A weekend plan where something fell through: what fits now stands in Needs you again. No notice of its own.
  const again = Boolean(schedule) && weekend.fellThrough(schedule, row.config.booked_ids);
  const known = { ...(schedule ? { booked_ids: weekend.bookedIds(schedule) } : {}), ...(await progress.noted(row, { ids: compared }, now)) };
  const before = await told(row);
  const fresh = fits.filter((item) => !before.ids.has(item.gig.id));
  const nextMs = Math.min(now + LOOK_MS, Date.parse(row.ends_at));
  await begin(row, now);
  if (!fresh.length || now - before.lastAt < TELL_EVERY_MS) {
    await moveOn(row, { nextMs, config: { found: fits.length, fresh: Math.min(again ? fits.length : row.config.fresh || 0, fits.length) || null, ...known } }, now);
    return undefined;
  }
  if (!(await stillOn(row))) return undefined;
  const title = terms.helperTitle(row.config);
  const count = fresh.length;
  // Recorded before it is said: a stop in between costs one notice, never a second one.
  await runRecord(row, 'deal_found', `Found ${count} ${words.plural(count, 'job that fits', 'jobs that fit')}`, { count, about: title, gig_ids: fresh.map((item) => item.gig.id) });
  if (!(await moveOn(row, { nextMs, config: { found: fits.length, fresh: count, ...known }, ran: true }, now))) return undefined;
  await standing.notify(row.user_id, {
    title: `${count} ${words.plural(count, 'job fits', 'jobs fit')} your ${['Weekend work', 'Weekend plan'].includes(title) ? 'weekend' : 'search'}`, body: 'Open it to see when and how far.', link: rows.link(row),
    key: `deal:${row.id}:found:${new Date(now).toISOString().slice(0, 13)}`, ruleId: row.id, kind: 'deal_found', expiresAt: Math.min(now + TELL_EVERY_MS, Date.parse(row.ends_at)),
  });
  return 'told';
}

async function runPoster(row, now) {
  const read = await rows.readFor([row]);
  const gig = read.gigOf.get(row.config.gig_id);
  const over = rows.overNow(row, gig, now);
  if (over) return finish(row, over, gig?.title);
  // "Negotiate for me" was said about the task as it was. One that asks for something else since waits for a new look.
  if (row.config.level === 'negotiate' && (await require('./talk/run').stopIfChanged(row, gig))) return 'suspended';
  await begin(row, now);
  const ends = Date.parse(row.ends_at);
  // One that may reserve somebody by itself (autoReserve.js) says so when it does, and when it can't.
  if (row.config.auto) { await moveOn(row, { nextMs: Math.min(now + LOOK_MS, ends) }, now); return undefined; }
  const remindAt = ends - BEFORE_END_MS;
  if (now < remindAt) {
    await moveOn(row, { nextMs: Math.min(remindAt, now + LOOK_MS) }, now);
    return undefined;
  }
  const count = read.waiting(gig.id);
  if (count && !row.config.told && (await stillOn(row))) {
    const word = scope.offerWord(gig);
    await runRecord(row, 'deal_compared', `Compared ${count} ${words.plural(count, word)}`, { count, about: gig.title, gig_id: gig.id, word });
    if (!(await moveOn(row, { nextMs: Math.min(now + LOOK_MS, ends), config: { told: true }, ran: true }, now))) return undefined;
    await standing.notify(row.user_id, {
      title: `${words.numberWord(count)} ${words.plural(count, word)} to compare`, body: gig.title, link: `pantopus://gigs/${gig.id}/bids`, key: `deal:${row.id}:compare:${row.revision}`, ruleId: row.id, kind: 'deal_compared', expiresAt: ends,
    });
    return 'told';
  }
  await moveOn(row, { nextMs: Math.min(now + LOOK_MS, ends) }, now);
  return undefined;
}

async function finish(row, reason, about) {
  const done = await store.finish(row, reason);
  if (!done) return undefined;
  // One of several that repeat ends with its period: that is no news.
  if (reason === 'ended' && !row.config.repeat_id) await runRecord(row, 'deal_ended', 'Ended', { about: about || terms.helperTitle(row.config), role: row.config.role });
  return 'finished';
}

/** Whether everything an instruction rests on is on for its owner. A switch that can't be read throws, and says nothing about the switch. */
async function isAllowed(person, { kind, config }) {
  const item = board.isItemRole({ config });
  if (!(await (item ? itemDealsOnOrThrow : dealsOnOrThrow)(person))) return false;
  if ((kind !== store.KIND || config.plan || config.repeat_id) && !(await learningOnOrThrow(person))) return false;
  if (config.private_id && !(await privateOnOrThrow(person))) return false;
  return config.level !== 'negotiate' || (item ? require('./items/talk/talks') : require('./talk/talks')).talkOnOrThrow(person);
}
/**
 * A switch that went off takes the permission with it, for everybody who gave one and not only for what is due: on again, nothing that came meanwhile
 * is done by itself (design, pages 17 and 23). Each waits for its owner to read it once more. Asked before anything is done for anybody.
 */
async function suspendOff() {
  let count = 0;
  for (let after = null; ;) {
    let query = supabaseAdmin.from('AgentRule').select(store.FIELDS).in('kind', [store.KIND, 'deal_repeat']).eq('enabled', true).order('id').limit(PAGE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Running deals read failed: ${error.message}`);
    if (!data.length) break;
    const { data: people, error: peopleError } = await supabaseAdmin.from('User').select('id, role').in('id', [...new Set(data.map((row) => row.user_id))]);
    if (peopleError) throw new Error(`Owners read failed: ${peopleError.message}`);
    const byId = new Map(people.map((person) => [person.id, person]));
    for (const row of data) {
      const person = byId.get(row.user_id);
      try {
        if (person && !(await isAllowed(person, row)) && await store.change(row, { enabled: false, paused_reason: 'review' })) count += 1;
      } catch (err) {
        logger.warn('deals.switch_not_read', { ruleId: row.id, error: err.message });
      }
    }
    if (data.length < PAGE) break;
    after = data[data.length - 1].id;
  }
  if (count) logger.info('deals.suspended_by_switch', { count });
  return count;
}

/** Every 10 minutes (jobs/index.js). A switch that can't be read stops nothing for good: the claim runs out and it is tried again. */
async function runDeals({ now = Date.now() } = {}) {
  const done = { claimed: 0, told: 0, finished: 0, suspended: 0 };
  const people = new Map();
  const startedAt = Date.now();
  done.suspended += await suspendOff();
  // First what repeats, so that one it starts is looked at in the same round or the next.
  await require('./learn/repeats').runRepeats({ now }).catch((err) => logger.warn('deals.repeats_failed', { error: err.message }));
  // Batch after batch until nothing is due, well inside the lease of the first.
  while (Date.now() - startedAt < RUN_MS) {
    const due = await claimDue(now);
    done.claimed += due.length;
    await runBatch(due, { now, done, people });
    if (due.length < BATCH) break;
  }
  // What was shared at a home and ended since: it was hidden at once, and is taken away now.
  await require('./household').sweep().catch((err) => logger.warn('deals.household_failed', { error: err.message }));
  if (done.claimed) logger.info('deals.run', done);
  return done;
}

async function runBatch(due, { now, done, people }) {
  for (const row of due) {
    try {
      // Gigs and items each have their own switch: one that is off stops only its own.
      const item = board.isItemRole(row);
      const key = `${row.user_id}:${item}`;
      if (!people.has(key)) {
        const { data: person, error } = await supabaseAdmin.from('User').select('id, role').eq('id', row.user_id).maybeSingle();
        if (error || !person) throw new Error('Owner read failed');
        // Both or neither: one that can't be read is no "off", and is asked again for the next row.
        const [on, learning] = await Promise.all([(item ? itemDealsOnOrThrow : dealsOnOrThrow)(person), learningOnOrThrow(person)]);
        people.set(key, on).set(`${key}:learning`, learning);
      }
      if (!people.get(key)) { await store.suspendAll(row.user_id, item ? board.ROLES : ['poster', 'helper']); done.suspended += 1; continue; }
      if (await pauses.isPaused(row.user_id)) { await store.suspendAll(row.user_id); done.suspended += 1; continue; }
      // A weekend plan and what a repeating one started rest on a switch of their own.
      if ((row.config.plan || row.config.repeat_id) && !people.get(`${key}:learning`)) { await store.change(row, { enabled: false, paused_reason: 'review' }); done.suspended += 1; continue; }
      // One that a repeating one started keeps that one's quiet hours: it does nothing at all until they are over.
      const quiet = quietFor(row.config, now);
      if (quiet && Date.parse(row.ends_at) > now) { await moveOn(row, { nextMs: Math.min(quiet, Date.parse(row.ends_at)) }, now); continue; }
      const what = item ? await board.run(row, now, { moveOn, stillOn, runRecord }) : Date.parse(row.ends_at) <= now && row.config.role === 'helper' ? await finish(row, 'ended') : row.config.role === 'helper' ? await runHelper(row, now) : await runPoster(row, now);
      if (what === 'suspended') done.suspended += 1;
      if (what === 'told') done.told += 1;
      if (what === 'finished') done.finished += 1;
    } catch (err) {
      logger.warn('deals.run_failed', { ruleId: row.id, error: err.message });
    }
  }
}

module.exports = { runDeals, suspendOff };
