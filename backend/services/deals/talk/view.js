'use strict';

/**
 * A negotiation as one of its two people reads it (docs/product/deal-agent/05-negotiation-contract.md, sections 4 and 5). Both see the same offers.
 * What is private is the reader's own: what they'd pay or take home, and what their own instruction did and why. Every sentence is
 * written here. Nothing of the other person's instruction is read, not even that there is one beyond who sent an offer.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const { hydrateTaskPeople, serializeTaskPerson } = require('../../../utils/listingCreatorIdentity');
const homes = require('../../dispatch/homes');
const gigPriceRules = require('../../gigPriceRules');
const words = require('../words');
const badges = require('../badge');
const scope = require('../scope');
const places = require('../places');
const compare = require('../compare');
const takeHome = require('../takeHome');
const dealStore = require('../store');
const packet = require('./packet');
const store = require('./store');

const { roleOf, personOn, manualAt } = store;
const LIVE = ['pending', 'countered', 'pending_payment', 'accepted', 'assigned'];
const PERSON = 'id, username, name, first_name, middle_name, last_name, profile_picture_url, account_type, average_rating, review_count';
const link = (thread) => `pantopus://gigs/${thread.subject_id}/talks/${thread.id}`;
const control = (kind, label, more = {}) => ({ kind, label, style: 'plain', enabled: true, why: null, confirm: null, ...more });
const other = (role) => (role === 'poster' ? 'helper' : 'poster');

/** These people as the other side sees them on a task: Map(id → { name, first, handle, photo_url, initials, … }). A helper's card has what a bid's has. */
async function peopleOf(ids, { gig = null } = {}) {
  const wanted = [...new Set(ids.filter(Boolean))];
  const out = new Map();
  if (!wanted.length) return out;
  const { data, error } = await supabaseAdmin.from('User').select(PERSON).in('id', wanted);
  if (error) throw new Error(`People read failed: ${error.message}`);
  const rows = (data || []).map((person) => ({ person }));
  // Only the poster sees a helper's work history. The other direction needs identity alone.
  const showHistory = gig && gigPriceRules.paidTaskCounts;
  const [paid, hired] = await Promise.all([
    showHistory ? gigPriceRules.paidTaskCounts(wanted) : new Map(),
    gig ? compare.hiredBefore(gig.user_id, wanted) : new Set(),
    hydrateTaskPeople(rows, ['person']),
  ]);
  await Promise.all(rows.map(async ({ person }) => {
    const shown = serializeTaskPerson(person);
    const [home, verified] = gig ? await Promise.all([places.homeOf(person.id).catch(() => null), homes.verifiedHomeIds(person.id).catch(() => [])]) : [null, []];
    const bidder = {
      ...shown, account_type: person.account_type,
      average_rating: person.average_rating, review_count: person.review_count,
      paid_task_count: paid.get(person.id) ?? null,
    };
    const card = compare.person({ user_id: person.id, bidder, bidder_distance_miles: home ? places.wholeMiles(places.milesBetween(home, places.shownPoint(gig))) : null, bidder_verified_home: verified.length > 0 }, hired);
    const { rating_line: rating, rating_short: short, badges, ...plain } = card;
    out.set(person.id, { user_id: person.id, ...plain, first: compare.firstName({ bidder }), ...(gig ? { rating_line: showHistory ? rating : null, rating_short: showHistory ? short : null, badges } : {}) });
  }));
  return out;
}
const NOBODY = { user_id: null, name: 'Someone', first: 'Someone', handle: null, photo_url: null, initials: '?' };

// ─── The offers ────────────────────────────────────────────────────────────

const isOffer = (step) => ['proposal', 'answer'].includes(step.intent);
const lastOffer = (steps) => [...steps].reverse().find(isOffer) || null;
/** "Pantopus, for Maya": whoever reads it always knows which offers a person didn't write. */
const byLine = (step, mine, name) => (step.origin === 'agent' ? `Pantopus, for ${mine ? 'you' : name}` : step.origin === 'bid' ? (mine ? 'Your bid' : `${name}’s bid`) : mine ? 'You' : name);

/** One offer, as it reads: the price, the time, what is in it, and what is different from the one before. */
function offerView(gig, step, { role, name, before, now }) {
  const terms = step.terms;
  const said = compare.scopeWords(gig, packet.asBid(terms), terms.window?.zone || now.zoneName, role);
  const answered = Array.isArray(gig.requirements);
  return {
    total_cents: terms.total_cents, price_line: `${words.dollars(terms.total_cents)} total`,
    time_line: terms.window ? packet.timeWords(terms, now) : terms.duration_minutes ? words.capital(`about ${words.minutesText(terms.duration_minutes)}`) : null,
    line: answered ? said.scope_line : terms.window ? words.range(words.at(terms.window.start, terms.window.zone), words.at(terms.window.end, terms.window.zone)) : null,
    rows: answered ? said.rows : [], extras: packet.extraRows(gig, terms),
    changes: packet.differences(gig, before, terms, { reader: role, poster: name, now }), reasons: terms.reason_codes,
  };
}

function stepViews(gig, thread, steps, { role, name, now }) {
  let table = null;
  return steps.map((step) => {
    const mine = step.side === role;
    const base = {
      revision: step.revision, turn: step.turn, mine, by: byLine(step, mine, name), automatic: step.origin === 'agent', at: new Date(step.created_at).toISOString(),
      when_line: words.shortWhen(words.at(step.created_at, now.zoneName), now),
    };
    if (isOffer(step)) {
      const offer = offerView(gig, step, { role, name, before: table?.terms, now });
      const kind = step.intent === 'answer' ? 'answer' : 'offer';
      table = step;
      return { ...base, kind, title: kind === 'answer' ? `${mine ? 'You' : name} answered` : offer.price_line, offer };
    }
    if (step.intent === 'question') return { ...base, kind: 'question', title: packet.questionLine(gig, step.terms.ask, table.terms), offer: null };
    if (step.intent === 'agree') return { ...base, kind: 'agree', title: mine ? 'You like these terms' : `${name} likes these terms`, offer: null };
    return { ...base, kind: 'pass', title: mine ? 'You passed' : `${name} passed`, offer: null };
  });
}

// ─── Where it stands ───────────────────────────────────────────────────────

// An end that has no sentence here reads the same whatever it was: a bid sent or changed by hand, a closed task, a block.
const ENDED = {
  expired: ({ settled }) => (settled ? 'Time ran out before it was booked.' : 'Time ran out before you settled on terms.'),
  taken: ({ role }) => (role === 'poster' ? 'You booked someone else.' : 'This task went to someone else.'),
  booked: ({ role, name }) => (role === 'poster' ? `You booked ${name}’s bid.` : 'Your bid was booked.'),
  hours_taken: ({ role, name }) => (role === 'poster' ? `${name} isn’t free then any more.` : 'You’re booked then now.'),
  // Settled terms end when the task isn't what they were about (end_terms_of_changed_gig).
  subject_closed: ({ role, name, settled, changed }) => (!settled || !changed ? 'This discussion has ended.' : role === 'poster' ? `You changed the task after this. ${name} has to send a new bid.` : 'The task changed after this. Send a new bid instead.'),
};
/** Whether the booking a negotiation led to still stands: the task itself says so. */
const stillBooked = (gig, thread, steps) => Boolean(gig.accepted_by) && gig.accepted_by === personOn(thread, 'helper') && gig.status !== 'cancelled'
  && Math.round(Number(gig.price) * 100) === steps.find((step) => step.revision === thread.agreed_revision)?.terms.total_cents;
/** Whose turn it is, or null once it is over: 'you' or 'them'. */
const waitingOn = (thread, steps, role) => (thread.state !== 'open' ? null : steps[steps.length - 1].side === role ? 'them' : 'you');
const turnsLeft = (steps, role) => packet.TURNS / 2 - steps.filter((step) => step.side === role && step.intent === 'proposal').length;
const isLive = (thread, now) => ['open', 'agreed'].includes(thread.state) && Date.parse(thread.expires_at) > now.toMillis();

/** { label, line } for the top of the page. */
function standing(gig, thread, steps, { role, name, now, bid, on = true }) {
  const until = (iso) => words.shortWhen(words.at(iso, now.zoneName), now);
  if (thread.state === 'committed' && !stillBooked(gig, thread, steps)) return { line: 'That booking has ended.' };
  if (thread.state === 'committed') return { line: role === 'poster' ? `You booked ${name} on these terms.` : `${name} booked you on these terms.` };
  if (!isLive(thread, now)) {
    const last = steps[steps.length - 1];
    if (thread.state === 'passed') return { line: last.side === role ? 'You passed.' : `${name} passed.` };
    return { line: (ENDED[thread.state === 'closed' ? thread.ended_reason : 'expired'] || (() => 'This discussion has ended.'))({ role, name, settled: Boolean(thread.agreed_revision), changed: gig.status === 'open' }) };
  }
  if (thread.state === 'agreed') {
    const price = words.dollars(steps.find((step) => step.revision === thread.agreed_revision).terms.total_cents);
    if (bid) return { line: role === 'poster' ? `${name} sent the ${price} bid. You pick and pay.` : `You sent the ${price} bid. ${name} picks and pays next.` };
    return { line: role === 'poster' ? `You both like these terms. ${name} sends the bid next, by ${until(thread.expires_at)}.` : `You both like these terms. Send your bid by ${until(thread.expires_at)}.` };
  }
  const last = steps[steps.length - 1];
  if (lastOffer(steps).facts_version !== (gig.scope_version ?? 1)) return { line: 'The task changed after this offer. It needs a new one.' };
  const over = Date.parse(last.expires_at) <= now.toMillis();
  if (last.side === role) return { line: over ? `${name} hasn’t answered, and the time you gave is up.` : `Waiting for ${name}. Open until ${until(last.expires_at)}.` };
  if (over) return { line: on && turnsLeft(steps, role) > 0 ? 'This offer’s time is up. You can still send one of your own.' : 'This offer’s time is up.' };
  return { line: `${on ? 'Your answer. ' : ''}Open until ${until(last.expires_at)}.` };
}

/** What this person can do now, in order; the first one filled. Each is asked again by the server when it is tapped. */
function controls(gig, thread, steps, { role, name, now, bid, waiting = null, agent, on = true }) {
  if (!isLive(thread, now)) return [];
  const table = lastOffer(steps);
  const last = steps[steps.length - 1];
  const yours = waitingOn(thread, steps, role) === 'you';
  const current = table.facts_version === (gig.scope_version ?? 1);
  const out = [];
  // The bid they settled on, or the one the discussion began from: ending the discussion touches neither.
  const stands = (bid || waiting) && words.dollars(Math.round(Number((bid || waiting).bid_amount) * 100));
  const pass = control('talk_pass', thread.state === 'agreed' ? 'Call it off' : 'Pass', { style: 'destructive', confirm: {
    title: thread.state === 'agreed' ? 'Call it off?' : 'Pass on this?', body: `This discussion ends for good. ${name} is told that you ${thread.state === 'agreed' ? 'called it off' : 'passed'}, not why.${stands ? (role === 'helper' ? ` Your ${stands} bid stays until you withdraw it.` : ` ${name}’s ${stands} bid stays on the task.`) : ''}`, yes: thread.state === 'agreed' ? 'Call it off' : 'Pass', no: 'Keep it' } });
  if (thread.state === 'agreed') {
    const price = words.dollars(steps.find((step) => step.revision === thread.agreed_revision).terms.total_cents);
    if (role === 'helper' && !bid) out.push(control('talk_send_bid', `Send ${price} bid`, { style: 'filled', enabled: current, why: current ? null : 'The task changed after this. Send a new bid instead.' }));
    if (role === 'poster' && bid) out.push(control('talk_book', `Review ${price} booking`, { style: 'filled', link: `pantopus://gigs/${gig.id}/bids/${bid.id}` }));
    return [...out, pass];
  }
  // With the switch off nothing new can be said here; ending it always can.
  if (!on) return [pass];
  if (yours && last.intent === 'question') out.push(control('talk_answer', 'Answer', { style: 'filled' }));
  else if (yours) {
    const open = Date.parse(last.expires_at) > now.toMillis();
    const said = !table.terms.answers.some((item) => item.answer === 'unsure');
    out.push(control('talk_agree', 'I like these terms', { style: 'filled', enabled: open && current && said,
      why: !current ? 'The task changed after this offer.' : !open ? 'This offer’s time is up.' : said ? null : `${name} hasn’t said what’s included yet.` }));
    if (turnsLeft(steps, role) > 0) out.push(control('talk_edit', 'Suggest a change'));
    if (current && packet.openPoints(gig, table.terms).length && !steps.some((step) => step.side === role && step.intent === 'question')) out.push(control('talk_ask', 'Ask what’s missing'));
  }
  if (agent?.on) out.push(control('talk_take_over', 'I’ll do this one by hand', { confirm: { title: 'Take over?', body: 'Pantopus sends nothing more for you in this discussion. What it already sent stays.', yes: 'Take over', no: 'Keep Pantopus on it' } }));
  return [...out, pass];
}

// ─── The reader's own ──────────────────────────────────────────────────────

/** What the offer on the table comes to for this person: rows only they see. */
async function moneyFor(gig, terms, { role, userId, deal, at }) {
  if (role === 'poster') {
    const total = terms.total_cents + compare.POSTER_FEE_CENTS;
    const limit = deal?.config.limit_cents;
    return {
      rows: [{ label: 'Offer', value: words.dollars(terms.total_cents) }, { label: 'Poster fee', value: words.dollars(compare.POSTER_FEE_CENTS) }, { label: 'You’d pay', value: words.dollars(total), strong: true }],
      line: limit ? (total <= limit ? `Within your ${words.dollars(limit)} limit.` : `That’s ${words.dollars(total - limit)} over your ${words.dollars(limit)} limit.`) : null, tone: limit && total > limit ? 'warn' : 'info', warnings: [],
    };
  }
  // The review a helper has before a bid, on the same numbers. A time that has passed has nothing to review.
  if (terms.window && Date.parse(terms.window.start) <= at.getTime()) return null;
  const body = packet.asBid(terms);
  const prefs = deal?.config || await dealStore.helperPrefs(userId);
  // A bid carries clock times only. For a length-only offer, use the same
  // minutes as the helper's guard without changing the task or inventing a start.
  const previewGig = !terms.window && terms.duration_minutes
    ? { ...gig, estimated_duration: terms.duration_minutes / 60 }
    : gig;
  const found = await takeHome.preview({ gig: previewGig, userId, prefs, now: at, body: { ...body, scope: { version: gig.scope_version, ...body.scope } } });
  return { rows: found.money, line: found.rate ? `${found.rate.title}. ${found.rate.line}` : 'Say how long it takes to see your hourly pay.', tone: found.rate?.tone || 'info',
    // What an offer leaves out is in its rows; who left it out isn't always the helper.
    warnings: found.warnings.filter((item) => item.kind !== 'missing') };
}

/** What the form for a new offer starts with, and what can be chosen in it. */
function formFor(gig, terms, role) {
  const { from, to } = words.taskTimes(gig, places.gigZone(gig));
  return {
    terms: { scope_version: gig.scope_version ?? 1, total_cents: terms.total_cents, starts_at: terms.window?.start || null, ends_at: terms.window?.end || null, duration_minutes: terms.window ? null : terms.duration_minutes,
      answers: terms.answers.map(({ key, answer }) => ({ key, answer: answer === 'unsure' ? 'included' : answer })), extras: terms.extras.map(({ key, quantity, amount_cents: cents }) => ({ key, quantity, amount_cents: cents })) },
    rows: scope.asked(gig).map((item) => ({ key: item.key, label: item.label, kind: item.kind, choices: [
      { answer: 'included', label: item.kind === 'supply' ? (role === 'helper' ? 'I bring it' : 'They bring it') : 'Included' },
      ...(item.kind === 'supply' ? [{ answer: 'poster', label: role === 'helper' ? 'They have it' : 'I have it' }] : []), { answer: 'excluded', label: item.kind === 'supply' ? 'Not needed' : 'Not included' }] })),
    extras: scope.extrasFor(gig.category).map(({ key, label, unit, max_quantity: most }) => ({ key, label, unit, max_quantity: most })),
    window: { opens_at: from ? from.toUTC().toISO() : null, closes_at: to ? to.toUTC().toISO() : null }, time_zone: places.gigZone(gig),
  };
}

function questionFor(gig, steps) {
  const last = steps[steps.length - 1];
  if (last?.intent !== 'question') return null;
  const rows = new Map(scope.asked(gig).map((item) => [item.key, item]));
  return {
    line: packet.questionLine(gig, last.terms.ask, lastOffer(steps).terms),
    rows: last.terms.ask.filter((item) => rows.has(item.key)).map((item) => ({ key: item.key, label: rows.get(item.key).label, choices: [{ answer: 'included', label: 'Yes' }, { answer: 'excluded', label: 'No' }, { answer: 'unsure', label: 'Not sure' }] })),
    asks_time: last.terms.ask.some((item) => item.kind === 'time'), asks_length: last.terms.ask.some((item) => item.kind === 'duration'),
  };
}

const ASK_WORDS = { time: 'What time it would be', duration: 'How long it takes' };
const askable = (gig, terms) => {
  const rows = new Map(scope.asked(gig).map((item) => [item.key, item]));
  return packet.openPoints(gig, terms).map((item) => ({ id: item.key || item.kind, label: item.key ? rows.get(item.key).label : ASK_WORDS[item.kind] }));
};

/** The helper's live bid for each settled negotiation: Map(thread id → { bid, settled }), `settled` when it says exactly what was agreed. */
async function bidsFor(gigs, threads, steps, { any = false } = {}) {
  const asked = threads.filter((thread) => thread.state === 'agreed' || (any && thread.state === 'open'));
  const out = new Map();
  if (!asked.length) return out;
  const { data, error } = await supabaseAdmin.from('GigBid').select('id, gig_id, user_id, bid_amount, status, expires_at, starts_at, ends_at, scope').in('gig_id', [...new Set(asked.map((thread) => thread.subject_id))])
    .in('user_id', [...new Set(asked.map((thread) => personOn(thread, 'helper')).filter(Boolean))]).in('status', LIVE).limit(500);
  if (error) throw new Error(`Bids read failed: ${error.message}`);
  for (const thread of asked) {
    const bid = (data || []).find((one) => one.gig_id === thread.subject_id && one.user_id === personOn(thread, 'helper') && !(one.status === 'pending' && Date.parse(one.expires_at) <= Date.now()));
    const agreed = steps.get(thread.id).find((step) => step.revision === thread.agreed_revision);
    if (bid && gigs.get(thread.subject_id)) out.set(thread.id, { bid, settled: Boolean(agreed) && sameAsAgreed(gigs.get(thread.subject_id), bid, agreed.terms) });
  }
  return out;
}
const sameAsAgreed = (gig, bid, terms) => packet.digest(packet.fromBid(gig, bid), 0) === packet.digest({ ...terms, duration_minutes: terms.window ? terms.duration_minutes : null }, 0);

const OFF = 'New offers and answers are off right now. You can still read this, or pass.';
/** Whose turn it is, as it is shown: an answer that can't be given while the switch is off isn't asked for. What was settled goes on. */
const turnOf = (thread, steps, role, { live, on }) => {
  const turn = live ? waitingOn(thread, steps, role) : null;
  return turn === 'you' && !on ? null : turn;
};

/** GET /api/gigs/:gigId/talks/:id, for one of its two sides. `agent`: this person's own instruction here, or null (talks.agentOf). `on`: this person can still discuss (the switches). */
async function page({ gig, thread, steps, role, userId, agent, why = [], on = true, at = new Date() }) {
  const zone = places.gigZone(gig);
  const now = words.at(at, zone);
  const people = await peopleOf([personOn(thread, other(role))], { gig: role === 'poster' ? gig : null });
  const them = people.get(personOn(thread, other(role))) || NOBODY;
  const name = them.first;
  const live = isLive(thread, now);
  const { bid: waiting = null, settled = false } = (await bidsFor(new Map([[gig.id, gig]]), [thread], new Map([[thread.id, steps]]), { any: true })).get(thread.id) || {};
  const agreed = thread.agreed_revision ? steps.find((step) => step.revision === thread.agreed_revision) : null;
  const bid = settled ? waiting : null;
  const table = (agreed || lastOffer(steps));
  const left = turnsLeft(steps, role);
  const turn = turnOf(thread, steps, role, { live, on });
  const yours = turn === 'you';
  const { first: _first, ...card } = them;
  const sends = live && role === 'helper' && agreed && !bid;
  const badge = badgeOf(gig, thread, steps, { role, bid, on, live, at });
  return {
    id: thread.id, gig_id: gig.id, badge, title: gig.title, you: role, with: card, state: live || !['open', 'agreed'].includes(thread.state) ? thread.state : 'expired', revision: thread.revision,
    status: { label: badge.label, line: standing(gig, thread, steps, { role, name, now, bid, on }).line }, waiting_on: turn,
    answer_by: live ? new Date(thread.state === 'agreed' ? thread.expires_at : steps[steps.length - 1].expires_at).toISOString() : null,
    steps: stepViews(gig, thread, steps, { role, name, now }), on_table: table.revision,
    turns: { yours_left: left, line: thread.state !== 'open' || !live ? null : !on ? OFF : left === 0 ? 'You’ve made both your offers. You can still say yes or pass.' : left === 1 ? 'You can make one more offer.' : 'Each side can make two offers.' },
    note: ['open', 'agreed'].includes(thread.state) && live ? bid ? `Nothing is booked until ${role === 'helper' ? 'they pick and pay' : 'you pick and pay'}.` : `For discussion. Nothing is booked until ${role === 'helper' ? 'you send a bid and they' : `${name} sends a bid and you`} pick and pay.` : null,
    // From here on, the reader's own.
    money: live ? await moneyFor(gig, table.terms, { role, userId, deal: agent?.rule, at }).catch((err) => { if (err.status && err.status < 500) return null; throw err; }) : null,
    question: yours ? questionFor(gig, steps) : null, can_ask: yours && !steps.some((step) => step.side === role && step.intent === 'question') ? askable(gig, table.terms) : [],
    form: live && on && thread.state === 'open' && left > 0 ? formFor(gig, table.terms, role) : null,
    send: sends ? { bid_id: waiting?.id || null, method: waiting ? 'PUT' : 'POST', path: `/api/gigs/${gig.id}/bids${waiting ? `/${waiting.id}` : ''}`,
      body: { ...packet.asBid(agreed.terms), scope: { version: agreed.facts_version, answers: packet.asBid(agreed.terms).scope.answers.map(({ key, answer }) => ({ key, answer })), extras: packet.asBid(agreed.terms).scope.extras }, talk: { id: thread.id, revision: thread.agreed_revision } } } : null,
    agent: agent ? { deal_id: agent.rule.id, on: agent.on && live && thread.state === 'open', line: !live ? null : thread.state === 'agreed' ? (agent.on && role === 'helper' && agent.rule.config.auto ? 'Pantopus sends this bid for you if it still fits what you allowed. You can send it yourself before that.' : 'The rest is yours. Pantopus won’t send a bid or book here.') : agent.on ? 'Pantopus is handling this one inside your instructions.' : manualAt(thread, role) ? 'You’re doing this one by hand.' : 'Pantopus isn’t acting here now.', why } : null,
    controls: controls(gig, thread, steps, { role, name, now, bid, waiting, agent, on }), link: link(thread), time_zone: zone,
  };
}

/** Where a discussion stands: once a bid came of it, that bid's own badge. */
function badgeOf(gig, thread, steps, { role, bid, on, live, at }) {
  const now = new Date(at).getTime();
  const booked = thread.state === 'committed' && badges.forBid(gig, { status: stillBooked(gig, thread, steps) ? 'accepted' : gig.status === 'cancelled' ? 'accepted' : 'withdrawn' }, { reader: role, now });
  return badges.forTalk(live || !['open', 'agreed'].includes(thread.state) ? thread.state : 'expired', { turn: turnOf(thread, steps, role, { live, on }), first: role === 'helper', next: booked || (bid && thread.state === 'agreed' && live ? badges.forBid(gig, bid, { reader: role, now }) : null) });
}

/** One line for a list: who, the newest offer, whose turn. */
function listItem(gig, thread, steps, { role, them, bid = null, on = true, at }) {
  const now = words.at(at, places.gigZone(gig));
  const table = lastOffer(steps);
  const { first, ...card } = them || NOBODY;
  const said = standing(gig, thread, steps, { role, name: first, now, bid, on });
  const live = isLive(thread, now);
  return {
    id: thread.id, gig_id: gig.id, badge: badgeOf(gig, thread, steps, { role, bid, on, live, at }), with: card, state: live || !['open', 'agreed'].includes(thread.state) ? thread.state : 'expired', revision: thread.revision, waiting_on: turnOf(thread, steps, role, { live, on }),
    line: `${words.dollars(table.terms.total_cents)} ${thread.state === 'agreed' ? 'settled' : 'on the table'}`, status_line: said.line, link: link(thread),
  };
}

/** When a task stops being something to discuss: its deadline or its start, whichever is first (deal_gig_ends in the database). */
const endsAt = (gig) => Math.min(...[gig.deadline, gig.time_window_start || gig.scheduled_start].map((value) => Date.parse(value || '')).filter(Number.isFinite), Infinity);
const talkable = (gig, now = Date.now()) => gig.status === 'open' && endsAt(gig) > now && !['set_price', 'need_now'].includes(gigPriceRules.priceStyle(gig));

module.exports = { page, listItem, peopleOf, offerView, moneyFor, formFor, lastOffer, waitingOn, turnsLeft, isLive, endsAt, talkable, askable, sameAsAgreed, bidsFor, link, other, roleOf, NOBODY, LIVE };
