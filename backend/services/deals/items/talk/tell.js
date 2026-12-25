'use strict';

/**
 * Who hears about a step of a negotiation about an item (docs/product/deal-agent/07-items-contract.md, section 11). After it is saved, never
 * before; each notice has an id made from the negotiation and the step, so trying again tells nobody twice. No notice names a price, a
 * limit, an address or anyone else who wants the item. Someone whose own instruction answers hears only when it needs them.
 */

const supabaseAdmin = require('../../../../config/supabaseAdmin');
const words = require('../../words');
const handoff = require('../handoff');
const store = require('./store');
const { firstOf } = require('../../talk/tell');

const path = (thread) => `/listings/${thread.subject_id}/talks/${thread.id}`;

/** Whether an instruction still answers for this side: only that there is one, nothing of what it says. */
async function answersFor(thread, role) {
  if (store.manualAt(thread, role)) return false;
  let query = supabaseAdmin.from('AgentRule').select('id').eq('kind', 'deal').eq('enabled', true).eq('config->>level', 'negotiate').gt('ends_at', new Date().toISOString());
  if (role === 'buyer') {
    const { data, error } = await supabaseAdmin.from('DealProposal').select('rule_id').eq('thread_id', thread.id).eq('sender_id', store.personOn(thread, 'buyer')).not('rule_id', 'is', null).limit(1);
    if (error) throw new Error(`Offers read failed: ${error.message}`);
    if (!data?.length) return false;
    query = query.eq('id', data[0].rule_id);
  } else query = query.eq('config->>listing_id', thread.subject_id);
  const { data, error } = await query.limit(1);
  if (error) throw new Error(`Instruction read failed: ${error.message}`);
  return Boolean(data?.length);
}

async function notice(userId, thread, key, { title, body }) {
  if (!userId) return null;
  return require('../../../notificationService').createNotification({
    userId, type: 'listing_talk', title, body, icon: '💬', link: path(thread), metadata: { listing_id: thread.subject_id, talk_id: thread.id }, idempotencyKey: `item-talk:${thread.id}:${key}:${userId}`,
    // Not saved: it isn't marked as told, and the job tries again.
    orThrow: true,
  });
}

/** One step, told to the other person; and to the owner of an instruction when it settled terms for them. */
async function step(ctx, made) {
  if (!(await tellStep(ctx, made))) return;
  if (ctx.thread.told_revision < made.revision) await store.told(ctx.thread.id, { told_revision: made.revision });
}
async function tellStep({ listing, thread }, made) {
  const by = made.side;
  const to = store.other(by);
  const [name, them] = await Promise.all([firstOf(store.personOn(thread, by)), firstOf(store.personOn(thread, to))]);
  const reader = store.personOn(thread, to);
  const zone = handoff.zoneOf(listing);
  const until = words.shortWhen(words.at(thread.expires_at, zone), words.at(Date.now(), zone));
  if (made.intent === 'agree') {
    const body = (role) => (role === 'buyer' ? `${listing.title}. Send your offer by ${until}. Nothing is bought yet.` : `${listing.title}. They send the offer next. Nothing is sold yet.`);
    await notice(reader, thread, made.revision, { title: `${name} likes the terms`, body: body(to) });
    if (made.origin === 'agent') await notice(store.personOn(thread, by), thread, made.revision, { title: `Terms settled with ${them}`, body: body(by) });
    return true;
  }
  // Terms that were settled and are called off are told to whoever counted on them.
  if (made.intent === 'pass' && thread.agreed_revision) {
    await notice(reader, thread, made.revision, { title: `${name} called it off`, body: `${listing.title}. The terms you had settled on are off. Nothing was sold.` });
    return true;
  }
  if (thread.revision !== made.revision) return true;
  // Silent because an instruction answers: not told, so that a stop in the next minutes still brings it up.
  // Nobody answers a pass: that is the end, and an instruction's owner hears of it.
  if (made.intent !== 'pass' && await answersFor(thread, to)) return false;
  if (made.intent === 'pass' && made.origin === 'agent') await notice(store.personOn(thread, by), thread, made.revision, { title: `No agreement with ${them}`, body: `${listing.title}. Open it to see the last terms.` });
  await notice(reader, thread, made.revision, made.intent === 'pass' ? { title: `${name} passed`, body: `${listing.title}. That discussion has ended.` }
    : { title: made.turn === 1 ? `${name} suggests terms: ${listing.title}` : `${name} suggests a change`, body: `${made.turn === 1 ? '' : `${listing.title}. `}For discussion: nothing is sold.` });
  return true;
}

/** Ends nobody tapped: settled terms that ran out, an item that went to someone else or was taken down. Never a block. */
async function ended(listing, thread) {
  if (thread.state === 'expired' && thread.agreed_revision) {
    for (const role of ['seller', 'buyer']) await notice(store.personOn(thread, role), thread, 'expired', { title: `Time ran out: ${listing.title}`, body: 'The terms you both liked weren’t taken up in time.' });
  } else if (thread.state === 'closed' && thread.ended_reason === 'taken') {
    await notice(store.personOn(thread, 'buyer'), thread, 'taken', { title: `Already taken: ${listing.title}`, body: 'It went to someone else, so this discussion has ended.' });
  } else if (thread.state === 'closed' && thread.ended_reason === 'subject_closed' && thread.agreed_revision) {
    await notice(store.personOn(thread, 'buyer'), thread, 'closed', { title: `Terms are off: ${listing.title}`, body: listing.status === 'active' ? 'The listing changed after you both liked them. Make a new offer instead.' : 'The seller took it down. Nothing was sold.' });
  }
  await store.told(thread.id, { told_end: true });
}

module.exports = { step, ended, answersFor, firstOf, path };
