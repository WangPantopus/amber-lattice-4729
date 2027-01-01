'use strict';

/**
 * Who hears about a step of a negotiation (docs/product/deal-agent/05-negotiation-contract.md, section 8). After the step is saved, never before;
 * each notice has an id made from the negotiation and the step, so trying again tells nobody twice. No notice names a price, a limit
 * or an address. Someone whose own instruction answers hears only when it needs them or when terms are settled.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const { hydrateListingCreatorIdentities, serializeTaskPerson } = require('../../../utils/listingCreatorIdentity');
const words = require('../words');
const places = require('../places');
const store = require('./store');

const other = (role) => (role === 'poster' ? 'helper' : 'poster');
const path = (thread) => `/gigs/${thread.subject_id}/talks/${thread.id}`;
/** What a sentence calls someone: a person by their first name, a business by its whole name. */
async function firstOf(userId) {
  const person = { user_id: userId };
  await hydrateListingCreatorIdentities(person);
  const name = serializeTaskPerson(person.creator)?.displayName;
  return !name ? 'Someone' : person.creator.account_type === 'business' ? name : name.split(/\s+/)[0];
}

/** Whether an instruction still answers for this side: only that there is one, nothing of what it says. */
async function answersFor(thread, role) {
  if (store.manualAt(thread, role)) return false;
  let ids = null;
  if (role === 'helper') {
    const { data, error } = await supabaseAdmin.from('DealProposal').select('rule_id').eq('thread_id', thread.id).eq('side', store.sideOf(thread, 'helper')).not('rule_id', 'is', null).limit(1);
    if (error) throw new Error(`Offers read failed: ${error.message}`);
    if (!data?.length) return false;
    ids = data.map((row) => row.rule_id);
  }
  let query = supabaseAdmin.from('AgentRule').select('id').eq('kind', 'deal').eq('enabled', true).eq('config->>level', 'negotiate').gt('ends_at', new Date().toISOString());
  query = ids ? query.in('id', ids) : query.eq('config->>gig_id', thread.subject_id);
  const { data, error } = await query.limit(1);
  if (error) throw new Error(`Instruction read failed: ${error.message}`);
  return Boolean(data?.length);
}

async function notice(userId, thread, key, { title, body }) {
  if (!userId) return null;
  return require('../../notificationService').createNotification({
    userId, type: 'deal_talk', title, body, icon: '💬', link: path(thread), metadata: { gig_id: thread.subject_id, talk_id: thread.id }, idempotencyKey: `deal-talk:${thread.id}:${key}:${userId}`,
    // Not saved: it isn't marked as told, and the job tries again.
    orThrow: true,
  });
}

/** One step, told to the other person; and to the owner of an instruction when it settled terms for them. */
async function step(ctx, made) {
  // Silent because an instruction answers: not told, so that a stop in the next minutes still brings it up.
  if (!(await tellStep(ctx, made))) return;
  if (ctx.thread.told_revision < made.revision) await store.told(ctx.thread.id, { told_revision: made.revision });
}
async function tellStep(ctx, made) {
  const { gig, thread } = ctx;
  const by = made.side;
  const to = other(by);
  const [name, them] = await Promise.all([firstOf(store.personOn(thread, by)), firstOf(store.personOn(thread, to))]);
  const reader = store.personOn(thread, to);
  const about = gig.title;
  const until = words.shortWhen(words.at(thread.expires_at, places.gigZone(gig)), words.at(Date.now(), places.gigZone(gig)));
  if (made.intent === 'agree') {
    const body = (role) => (role === 'helper' ? `${about}. Send your bid by ${until}. Nothing is booked yet.` : `${about}. They send the bid next. Nothing is booked yet.`);
    await notice(reader, thread, made.revision, { title: `${name} likes the terms`, body: body(to) });
    if (made.origin === 'agent') await notice(store.personOn(thread, by), thread, made.revision, { title: `Terms settled with ${them}`, body: body(by) });
    return true;
  }
  // Terms that were settled and are called off are told to whoever counted on them, also when Pantopus had settled them.
  if (made.intent === 'pass' && thread.agreed_revision) {
    await notice(reader, thread, made.revision, { title: `${name} called it off`, body: `${about}. The terms you had settled on are off. Nothing was booked.` });
    return true;
  }
  if (thread.revision !== made.revision) return true;
  // An instruction answers an offer. Nobody answers a pass: that is the end, and its owner hears of it.
  if (made.intent !== 'pass' && await answersFor(thread, to)) return false;
  // Pantopus gave up on the last terms: its owner sees them, and what else there is, and may see it differently (design, page 31).
  if (made.intent === 'pass' && made.origin === 'agent') await notice(store.personOn(thread, by), thread, made.revision, { title: `No agreement with ${them}`, body: `${about}. Open it to see the last terms.` });
  const said = {
    proposal: { title: made.turn === 1 ? `${name} suggests terms for your task` : `${name} suggests a change`, body: `${about}. For discussion: nothing is booked.` },
    question: { title: `${name} has a question`, body: `${about}. Your answer completes your offer.` },
    answer: { title: `${name} answered your question`, body: about },
    pass: { title: `${name} passed`, body: `${about}. That discussion has ended.` },
  }[made.intent];
  await notice(reader, thread, made.revision, said);
  return true;
}

/** Ends nobody tapped: settled terms that ran out, a task that closed or went to someone else, hours that were booked. Never a block. */
async function ended(gig, thread) {
  await tellEnd(gig, thread);
  await store.told(thread.id, { told_end: true });
}
async function tellEnd(gig, thread) {
  if (thread.state === 'expired' && thread.agreed_revision) {
    for (const role of ['poster', 'helper']) {
      await notice(store.personOn(thread, role), thread, 'expired', { title: `Time ran out: ${gig.title}`, body: 'The terms you both liked weren’t booked in time.' });
    }
  } else if (thread.state === 'closed' && thread.ended_reason === 'taken') {
    await notice(store.personOn(thread, 'helper'), thread, 'taken', { title: `Already taken: ${gig.title}`, body: 'The poster booked someone else, so this discussion has ended.' });
  } else if (thread.state === 'closed' && thread.ended_reason === 'subject_closed' && thread.agreed_revision) {
    await notice(store.personOn(thread, 'helper'), thread, 'closed', { title: `Terms are off: ${gig.title}`, body: gig.status === 'open' ? 'The task changed after you both liked them. Send a new bid instead.' : 'The task was closed or changed. Nothing was booked.' });
  } else if (thread.state === 'closed' && thread.ended_reason === 'hours_taken') {
    await notice(store.personOn(thread, 'poster'), thread, 'hours', { title: `${await firstOf(store.personOn(thread, 'helper'))} isn’t free any more`, body: `${gig.title}. That discussion has ended.` });
  }
}

/** Open screens of the task read it again. */
function changed(gigId) {
  require('../../notificationService').emitGigChanged(gigId, 'bid-update');
}

module.exports = { step, ended, changed, answersFor, firstOf, path };
