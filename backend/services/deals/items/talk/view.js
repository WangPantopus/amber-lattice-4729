'use strict';

/**
 * A negotiation about an item as one of its two people reads it (docs/product/deal-agent/07-items-contract.md, section 9). Both see the same
 * offers. What is private is the reader's own: what it costs or leaves them, and what their own instruction did and why. Nothing of the
 * other person's instruction is read, and nothing of anyone else who wants the item.
 */

const supabaseAdmin = require('../../../../config/supabaseAdmin');
const { hydrateListingCreatorIdentities, serializeTaskPerson } = require('../../../../utils/listingCreatorIdentity');
const words = require('../../words');
const badges = require('../../badge');
const facts = require('../facts');
const handoff = require('../handoff');
const offers = require('../offers');
const packet = require('./packet');
const store = require('./store');

const { other, personOn } = store;
const link = (thread) => `pantopus://listings/${thread.subject_id}/talks/${thread.id}`;
const control = (kind, label, more = {}) => ({ kind, label, style: 'plain', enabled: true, why: null, confirm: null, ...more });
const NOBODY = { user_id: null, name: 'Someone', first: 'Someone', handle: null, photo_url: null, initials: '?' };

/** These people as the other side sees them on a listing: Map(id → { name, first, handle, photo_url, initials }). */
async function peopleOf(ids) {
  const wanted = [...new Set(ids.filter(Boolean))].map((id) => ({ user_id: id }));
  await hydrateListingCreatorIdentities(wanted);
  return new Map(wanted.map((one) => {
    const shown = serializeTaskPerson(one.creator);
    const name = shown?.displayName || 'Someone';
    return [one.user_id, { user_id: one.user_id, name, first: one.creator?.account_type === 'business' ? name : name.split(/\s+/)[0], handle: shown?.handle || null, photo_url: shown?.avatarUrl || null, initials: name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?' }];
  }));
}

const lastOffer = (steps) => [...steps].reverse().find((step) => step.intent === 'proposal') || null;
const byLine = (step, mine, name) => (step.origin === 'agent' ? `Pantopus, for ${mine ? 'you' : name}` : step.origin === 'bid' ? (mine ? 'Your offer' : `${name}’s offer`) : mine ? 'You' : name);

/** One offer, as it reads. */
function offerView(listing, terms, { role, before, now }) {
  return {
    total_cents: terms.total_cents, price_line: role === 'buyer' ? offers.buyerTitle(terms, now) : offers.sellerTitle(terms, now), time_line: terms.window ? offers.whenText(terms, now) : null,
    rows: offers.rowsOf(listing, terms, { reader: role, now }), changes: packet.differences(before, terms, { reader: role, now }), reasons: terms.reason_codes || [],
  };
}
function stepViews(listing, steps, { role, name, now }) {
  let table = null;
  return steps.map((step) => {
    const mine = step.side === role;
    const base = { revision: step.revision, turn: step.turn, mine, by: byLine(step, mine, name), automatic: step.origin === 'agent', at: new Date(step.created_at).toISOString(), when_line: words.shortWhen(words.at(step.created_at, now.zoneName), now) };
    if (step.intent !== 'proposal') return { ...base, kind: step.intent, title: step.intent === 'agree' ? (mine ? 'You like these terms' : `${name} likes these terms`) : mine ? 'You passed' : `${name} passed`, offer: null };
    const offer = offerView(listing, step.terms, { role, before: table, now });
    table = step.terms;
    return { ...base, kind: 'offer', title: offer.price_line, offer };
  });
}

// ─── Where it stands ───────────────────────────────────────────────────────

const isLive = (thread, now) => ['open', 'agreed'].includes(thread.state) && Date.parse(thread.expires_at) > now.toMillis();
const waitingOn = (thread, steps, role) => (thread.state !== 'open' ? null : steps[steps.length - 1].side === role ? 'them' : 'you');
const turnsLeft = (steps, role) => packet.TURNS / 2 - steps.filter((step) => step.side === role && step.intent === 'proposal').length;
/** Whether the item isn't what it was when this offer was made (deal_item_moved in the database). */
const moved = (listing, step) => facts.movedAt(listing) > step.facts_version;
// An end that has no sentence here reads the same whatever it was: an offer sent or changed by hand, a closed listing, a block.
const ENDED = {
  expired: ({ settled }) => (settled ? 'Time ran out before it was sold.' : 'Time ran out before you settled on terms.'), taken: ({ role }) => (role === 'seller' ? 'You accepted someone else’s offer.' : 'This one went to someone else.'),
  booked: ({ role, name }) => (role === 'seller' ? `You accepted ${name}’s offer.` : `${name} accepted your offer.`),
  // Settled terms end when the item isn't what they were about (end_terms_of_changed_item).
  subject_closed: ({ role, name, settled, changed }) => (!settled || !changed ? 'This discussion has ended.' : role === 'seller' ? `You changed the listing after this. ${name} has to make a new offer.` : 'The listing changed after this. Make a new offer instead.'),
};

/** { label, line } for the top. `sent`: the buyer's offer that says what was settled, or null. */
function standing(listing, thread, steps, { role, name, now, sent, on = true }) {
  const until = (iso) => words.shortWhen(words.at(iso, now.zoneName), now);
  if (thread.state === 'committed') return sent && ['accepted', 'completed'].includes(sent.status) ? { label: sent.status === 'completed' ? 'SOLD' : 'AGREED', line: role === 'seller' ? `You accepted ${name}’s offer on these terms.` : `${name} accepted your offer on these terms.` } : { label: 'ENDED', line: 'That sale has ended.' };
  if (!isLive(thread, now)) {
    const last = steps[steps.length - 1];
    if (thread.state === 'passed') return { label: 'ENDED', line: last.side === role ? 'You passed.' : `${name} passed.` };
    return { label: 'ENDED', line: (ENDED[thread.state === 'closed' ? thread.ended_reason : 'expired'] || (() => 'This discussion has ended.'))({ role, name, settled: Boolean(thread.agreed_revision), changed: listing.status === 'active' }) };
  }
  if (thread.state === 'agreed') {
    const price = words.dollars(steps.find((step) => step.revision === thread.agreed_revision).terms.total_cents);
    if (!sent && moved(listing, steps.find((step) => step.revision === thread.agreed_revision))) return { label: 'FOR DISCUSSION', line: role === 'seller' ? `You changed the listing after this. ${name} has to make a new offer.` : 'The listing changed after this. Make a new offer instead.' };
    if (sent) return { label: 'TERMS SETTLED', line: role === 'seller' ? `${name} sent the ${price} offer. You accept.` : `You sent the ${price} offer. ${name} accepts next.` };
    return { label: 'TERMS SETTLED', line: role === 'seller' ? `You both like these terms. ${name} sends the offer next, by ${until(thread.expires_at)}.` : `You both like these terms. Send your offer by ${until(thread.expires_at)}.` };
  }
  const last = steps[steps.length - 1];
  if (moved(listing, lastOffer(steps))) return { label: 'FOR DISCUSSION', line: 'The listing changed after this offer. It needs a new one.' };
  const over = Date.parse(last.expires_at) <= now.toMillis();
  if (last.side === role) return { label: 'FOR DISCUSSION', line: over ? `${name} hasn’t answered, and the time you gave is up.` : `Waiting for ${name}. Open until ${until(last.expires_at)}.` };
  if (over) return { label: 'FOR DISCUSSION', line: on && turnsLeft(steps, role) > 0 ? 'This offer’s time is up. You can still send one of your own.' : 'This offer’s time is up.' };
  return { label: 'FOR DISCUSSION', line: `${on ? 'Your answer. ' : ''}Open until ${until(last.expires_at)}.` };
}

/** What this person can do now, in order; the first one filled. Each is asked again by the server when it is tapped. */
function controls(listing, thread, steps, { role, name, now, sent, agent, on = true, sends = true }) {
  if (!isLive(thread, now)) return [];
  const settled = thread.state === 'agreed';
  const pass = control('talk_pass', settled ? 'Call it off' : 'Pass', { style: 'destructive', confirm: {
    title: settled ? 'Call it off?' : 'Pass on this?', body: `This discussion ends for good. ${name} is told that you ${settled ? 'called it off' : 'passed'}, not why.${sent && role === 'buyer' ? ' The offer you sent stays until you take it back.' : ''}`, yes: settled ? 'Call it off' : 'Pass', no: 'Keep it' } });
  const table = lastOffer(steps);
  const current = !moved(listing, table);
  const out = [];
  if (settled) {
    const price = words.dollars(steps.find((step) => step.revision === thread.agreed_revision).terms.total_cents);
    if (role === 'buyer' && !sent && sends) out.push(control('talk_send_offer', `Send ${price} offer`, { style: 'filled', enabled: current, why: current ? null : 'The listing changed after this. Make a new offer instead.' }));
    if (role === 'seller' && sent) out.push(control('talk_accept', `Accept ${price} offer`, { style: 'filled', offer_id: sent.id, terms_key: require('../../../marketplace/listingOfferService').termsKey(sent) }));
    return [...out, pass];
  }
  // With the switch off nothing new can be said here; ending it always can.
  if (!on) return [pass];
  if (waitingOn(thread, steps, role) === 'you') {
    const open = Date.parse(steps[steps.length - 1].expires_at) > now.toMillis();
    out.push(control('talk_agree', 'I like these terms', { style: 'filled', enabled: open && current && Boolean(table.terms.window), why: !current ? 'The listing changed after this offer.' : !open ? 'This offer’s time is up.' : table.terms.window ? null : 'These terms don’t say when.' }));
    if (turnsLeft(steps, role) > 0) out.push(control('talk_edit', 'Suggest a change'));
  }
  if (agent?.on) out.push(control('talk_take_over', 'I’ll do this one by hand', { confirm: { title: 'Take over?', body: 'Pantopus sends nothing more for you in this discussion. What it already sent stays.', yes: 'Take over', no: 'Keep Pantopus on it' } }));
  return [...out, pass];
}

// ─── The reader's own ──────────────────────────────────────────────────────

/** What the offer on the table comes to for this person: rows only they see. */
async function moneyFor(listing, terms, { role, deal }) {
  const config = deal?.config;
  if (role === 'buyer') {
    const limit = config?.role === 'buyer' ? config.limit_cents : null;
    const over = limit != null && terms.total_cents > limit;
    return { rows: [{ label: words.capital(facts.nounOf(listing)), value: words.dollars(terms.item_cents) }, { label: 'Delivery', value: words.dollars(terms.delivery_cents) }, { label: 'You’d pay', value: words.dollars(terms.total_cents), strong: true }],
      line: limit == null ? null : over ? `That’s ${words.dollars(terms.total_cents - limit)} over your ${words.dollars(limit)} limit.` : `Within your ${words.dollars(limit)} limit.`, tone: over ? 'warn' : 'info', warnings: offers.warningsFor(listing, terms) };
  }
  const money = await offers.sellerMoney(listing.user_id, terms.total_cents);
  const least = config?.role === 'seller' ? config.min_net_cents : null;
  // The least is for the item: what the delivery brings in is for bringing it.
  const under = least != null && offers.netFor(terms, money.fee_pct) < least;
  return { rows: [{ label: 'Offer', value: words.dollars(terms.total_cents) }, { label: 'Pantopus fee, if paid by card', value: words.dollars(money.fee_cents) }, { label: 'You receive', value: words.dollars(money.net_cents), strong: true }],
    line: least == null ? null : under ? `That’s under your ${words.dollars(least)} minimum.` : `Over your ${words.dollars(least)} minimum.`, tone: under ? 'warn' : 'info', warnings: [] };
}

/** What a new offer starts with, and what can be chosen in it: the same choices as on the offer form (offers.choices). `home`: the buyer's own, only for them. */
const formFor = (listing, terms, { role, at, home = null }) => ({
  terms: { facts_version: listing.facts_version, item_cents: terms.item_cents, handoff: terms.handoff, starts_at: terms.window?.start || null, ends_at: terms.window?.end || null, loading: terms.loading },
  ...offers.choices(listing, { reader: role, at, home }),
});

/** The buyers' offers that say exactly what was settled: Map(thread id → offer). */
async function sentFor(threads, steps) {
  const settled = threads.filter((thread) => thread.agreed_revision && ['agreed', 'committed'].includes(thread.state) && personOn(thread, 'buyer'));
  const out = new Map();
  if (!settled.length) return out;
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id, listing_id, buyer_id, seller_id, amount, terms, status, expires_at, facts_version, ending, ending_at, ending_note, handover, reversal').in('listing_id', [...new Set(settled.map((thread) => thread.subject_id))]).in('buyer_id', [...new Set(settled.map((thread) => personOn(thread, 'buyer')))])
    .in('status', ['pending', 'accepted', 'completed']).not('terms', 'is', null).limit(500);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  for (const thread of settled) {
    const agreed = steps.get(thread.id)?.find((step) => step.revision === thread.agreed_revision);
    const offer = agreed && (data || []).find((one) => one.listing_id === thread.subject_id && one.buyer_id === personOn(thread, 'buyer') && packet.digest(one.terms) === packet.digest(agreed.terms) && !(one.status === 'pending' && Date.parse(one.expires_at) <= Date.now()));
    if (offer) out.set(thread.id, offer);
  }
  return out;
}

const OFF = 'New offers and answers are off right now. You can still read this, or pass.';
/** Whose turn it is, as it is shown: an answer that can't be given while the switch is off isn't asked for. What was settled goes on. */
const turnOf = (thread, steps, role, { live, on }) => {
  const turn = live ? waitingOn(thread, steps, role) : null;
  return turn === 'you' && !on ? null : turn;
};

/**
 * GET /api/listings/:id/talks/:talkId, for one of its two sides. `agent`: this person's own instruction here, or null. `on`: this person can
 * still discuss, `sends`: and still make offers with terms (the switches).
 */
async function page({ listing, thread, steps, role, agent, why = [], on = true, sends = true, home = null, at = new Date() }) {
  const zone = handoff.zoneOf(listing);
  const now = words.at(at, zone);
  const them = (await peopleOf([personOn(thread, other(role))])).get(personOn(thread, other(role))) || NOBODY;
  const { first: name, ...card } = them;
  const sent = (await sentFor([thread], new Map([[thread.id, steps]]))).get(thread.id) || null;
  const live = isLive(thread, now);
  const agreed = thread.agreed_revision ? steps.find((step) => step.revision === thread.agreed_revision) : null;
  const table = agreed || lastOffer(steps);
  const left = turnsLeft(steps, role);
  return {
    id: thread.id, listing_id: listing.id, badge: await badgeOf(listing, thread, steps, { role, sent, on, live, at }), title: listing.title, you: role, with: card, state: live || !['open', 'agreed'].includes(thread.state) ? thread.state : 'expired', revision: thread.revision, status: standing(listing, thread, steps, { role, name, now, sent, on }),
    waiting_on: turnOf(thread, steps, role, { live, on }), answer_by: live ? new Date(thread.state === 'agreed' ? thread.expires_at : steps[steps.length - 1].expires_at).toISOString() : null, steps: stepViews(listing, steps, { role, name, now }), on_table: table.revision,
    turns: { yours_left: left, line: thread.state !== 'open' || !live ? null : !on ? OFF : left === 0 ? 'You’ve made both your offers. You can still say yes or pass.' : left === 1 ? 'You can make one more offer.' : 'Each side can make two offers.' },
    note: live ? `For discussion. Nothing is sold until ${sent ? (role === 'buyer' ? `${name} accepts your offer` : 'you accept their offer') : role === 'buyer' ? 'you send an offer and they accept it' : `${name} sends an offer and you accept it`}.` : null,
    // From here on, the reader's own.
    money: live ? await moneyFor(listing, table.terms, { role, deal: agent?.rule }) : null, form: live && on && thread.state === 'open' && left > 0 ? formFor(listing, lastOffer(steps).terms, { role, at, home }) : null,
    send: live && sends && role === 'buyer' && agreed && !sent ? { method: 'POST', path: `/api/listings/${listing.id}/offers`, body: { talk: { id: thread.id, revision: thread.agreed_revision } }, review: { title: offers.buyerTitle(agreed.terms, now), rows: offers.rowsOf(listing, agreed.terms, { reader: 'buyer', now }), note: 'If accepted, you agree to these terms. Payment is a separate step.' } } : null,
    agent: agent ? { deal_id: agent.rule.id, on: agent.on && live && thread.state === 'open', line: !live ? null : thread.state === 'agreed' ? 'The rest is yours. Pantopus never buys or accepts.' : agent.on ? 'Pantopus is handling this one inside your instructions.' : store.manualAt(thread, role) ? 'You’re doing this one by hand.' : 'Pantopus isn’t acting here now.', why } : null,
    controls: controls(listing, thread, steps, { role, name, now, sent, agent, on, sends }), link: link(thread), time_zone: zone,
  };
}

/** Where a discussion stands: once an offer came of it, that offer's own badge. */
const badgeOf = async (listing, thread, steps, { role, sent, on, live, at }) => badges.forTalk(live || !['open', 'agreed'].includes(thread.state) ? thread.state : 'expired', {
  turn: turnOf(thread, steps, role, { live, on }), first: role === 'buyer', next: sent && ['agreed', 'committed'].includes(thread.state) ? await badges.ofOffer(listing, sent, { reader: role, now: new Date(at).getTime() }) : null,
});

/** One line for a list: who, the newest offer, whose turn. */
async function listItem(listing, thread, steps, { role, them, sent = null, on = true, at }) {
  const now = words.at(at, handoff.zoneOf(listing));
  const { first: name, ...card } = them || NOBODY;
  const live = isLive(thread, now);
  return {
    id: thread.id, listing_id: listing.id, badge: await badgeOf(listing, thread, steps, { role, sent, on, live, at }), title: listing.title, with: card, state: live || !['open', 'agreed'].includes(thread.state) ? thread.state : 'expired', revision: thread.revision, waiting_on: turnOf(thread, steps, role, { live, on }),
    line: `${words.dollars(lastOffer(steps).terms.total_cents)} ${thread.state === 'agreed' ? 'settled' : live ? 'on the table' : 'was the last offer'}`, status_line: standing(listing, thread, steps, { role, name, now, sent, on }).line, link: link(thread),
  };
}

/** Whether an item can be discussed at all: for sale at a price. */
const talkable = (listing, now = Date.now()) => listing.status === 'active' && !(Date.parse(listing.expires_at) <= now) && !offers.isFree(listing) && !listing.is_wanted && listing.listing_type !== 'wanted_request' && Number(listing.price) > 0;

module.exports = { page, listItem, peopleOf, offerView, moneyFor, formFor, sentFor, lastOffer, waitingOn, turnsLeft, isLive, moved, talkable, link, NOBODY };
