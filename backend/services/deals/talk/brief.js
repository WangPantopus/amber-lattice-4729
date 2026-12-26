'use strict';

/**
 * Negotiations on the pages people already have (docs/product/deal-agent/05-negotiation-contract.md, section 6): on a deal's own page, in its row on
 * Taken care of, and what waits in Needs you. Only ever the reader's own.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const words = require('../words');
const compare = require('../compare');
const store = require('./store');
const view = require('./view');
const talks = require('./talks');

const alive = (thread, now) => ['open', 'agreed'].includes(thread.state) && Date.parse(thread.expires_at) > now;

/** The negotiations each instruction speaks in: Map(rule id → threads). A poster's are its task's, a helper's those it began. */
async function threadsOf(rules) {
  const out = new Map(rules.map((rule) => [rule.id, []]));
  const posters = rules.filter((rule) => rule.config.role === 'poster');
  const helpers = rules.filter((rule) => rule.config.role === 'helper');
  const [byGig, began] = await Promise.all([
    posters.length ? supabaseAdmin.from('DealThread').select(store.THREAD).eq('subject_kind', 'gig').in('subject_id', posters.map((rule) => rule.config.gig_id)).limit(500) : { data: [] },
    helpers.length ? supabaseAdmin.from('DealProposal').select(`rule_id, thread:thread_id(${store.THREAD})`).in('rule_id', helpers.map((rule) => rule.id)).eq('turn', 1).order('created_at', { ascending: false }).limit(500) : { data: [] },
  ]);
  if (byGig.error || began.error) throw new Error(`Negotiations read failed: ${(byGig.error || began.error).message}`);
  for (const rule of posters) out.get(rule.id).push(...(byGig.data || []).filter((thread) => thread.subject_id === rule.config.gig_id));
  for (const row of began.data || []) out.get(row.rule_id)?.push(row.thread);
  return out;
}

/** For a row: { open, settled, sent, name } of one instruction: how many, the one that is settled, whether its bid was sent, and with whom. */
async function countsOf(rules, now = Date.now()) {
  const threads = await threadsOf(rules);
  const found = new Map();
  const agreed = [...threads.values()].flat().filter((thread) => thread.state === 'agreed' && alive(thread, now));
  const gigs = new Map(await Promise.all([...new Set(agreed.map((thread) => thread.subject_id))].map(async (id) => [id, await compare.readGig(id).catch(() => null)])));
  const bids = await view.bidsFor(gigs, agreed, await store.stepsOf(agreed));
  for (const rule of rules) {
    const live = threads.get(rule.id).filter((thread) => alive(thread, now));
    const settled = live.find((thread) => thread.state === 'agreed') || null;
    const themId = settled && store.personOn(settled, view.other(rule.config.role));
    found.set(rule.id, { open: live.length, settled, sent: Boolean(settled && talks.sentFor(bids, settled)), name: themId ? await require('./tell').firstOf(themId) : null });
  }
  return found;
}

/** For a deal's page: its negotiations, newest first, and, for a poster who only compares, what it would have offered. */
async function forDeal(user, row, { gig, at, live }) {
  if (!(await talks.talkOn(user))) return { talks: [], would: [] };
  const helper = row.config.role === 'helper';
  const threads = (await threadsOf([row])).get(row.id).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice(0, 20);
  const steps = await store.stepsOf(threads);
  const role = helper ? 'helper' : 'poster';
  const people = await view.peopleOf(threads.map((thread) => store.personOn(thread, view.other(role))), { gig: helper ? null : gig });
  const gigs = new Map(gig ? [[gig.id, gig]] : []);
  for (const id of new Set(threads.map((thread) => thread.subject_id))) if (!gigs.has(id)) gigs.set(id, await compare.readGig(id).catch(() => null));
  const bids = await view.bidsFor(gigs, threads, steps);
  return {
    talks: threads.filter((thread) => gigs.get(thread.subject_id) && steps.get(thread.id).length).map((thread) => ({
      ...view.listItem(gigs.get(thread.subject_id), thread, steps.get(thread.id), { role, them: people.get(store.personOn(thread, view.other(role))), bid: talks.sentFor(bids, thread), at }), title: gigs.get(thread.subject_id).title,
    })),
    would: !helper && live && gig && row.config.level !== 'negotiate' ? (await require('./run').wouldSend(row, gig, at.getTime())).map(({ form, ...item }) => ({ ...item, form })) : [],
  };
}

/**
 * What waits for this person: an offer or a question to answer, settled terms to send as a bid, a sent one to book. What their own
 * instruction is about to answer isn't there; what it left to them is.
 */
async function waitingFor(user, now = Date.now()) {
  const { data, error } = await supabaseAdmin.from('DealThread').select(store.THREAD).eq('subject_kind', 'gig').or(`opener_id.eq.${user.id},responder_id.eq.${user.id}`).in('state', ['open', 'agreed'])
    .gt('expires_at', new Date(now).toISOString()).order('expires_at', { ascending: true }).limit(50);
  if (error) throw new Error(`Negotiations read failed: ${error.message}`);
  if (!data?.length) return [];
  const steps = await store.stepsOf(data);
  const roleIn = (thread) => (store.personOn(thread, 'poster') === user.id ? 'poster' : 'helper');
  const last = (thread) => steps.get(thread.id).at(-1);
  // What can't be this person's to do is left out before anything more is read: also an answer, while the switch is off.
  const on = await talks.talkOn(user);
  const mine = data.filter((thread) => last(thread) && (thread.state === 'agreed' || (on && last(thread).side !== roleIn(thread) && Date.parse(last(thread).expires_at) > now)));
  const gigs = new Map(await Promise.all([...new Set(mine.map((thread) => thread.subject_id))].map(async (id) => [id, await compare.readGig(id).catch(() => null)])));
  const bids = await view.bidsFor(gigs, mine, steps);
  return (await Promise.all(mine.map(async (thread) => {
    const gig = gigs.get(thread.subject_id);
    if (!gig) return null;
    const role = roleIn(thread);
    const sent = talks.sentFor(bids, thread);
    if (thread.state === 'agreed' && (role === 'helper') === Boolean(sent)) return null;
    if (thread.state === 'open') {
      const agent = await talks.agentOf({ user, gig, thread, role });
      if (agent?.on && store.lookedAt(thread, role) < last(thread).revision) return null;
    }
    const base = { talk_id: thread.id, gig_id: gig.id, title: gig.title, name: await require('./tell').firstOf(store.personOn(thread, view.other(role))), until: thread.state === 'open' ? last(thread).expires_at : thread.expires_at, link: view.link(thread) };
    if (thread.state === 'open') return { ...base, kind: last(thread).intent === 'question' ? 'question' : 'offer' };
    const price = words.dollars(steps.get(thread.id).find((step) => step.revision === thread.agreed_revision).terms.total_cents);
    return role === 'helper' ? { ...base, kind: 'send', price } : { ...base, kind: 'book', price, link: `pantopus://gigs/${gig.id}/bids/${sent.id}` };
  }))).filter(Boolean);
}

module.exports = { countsOf, forDeal, waitingFor };
