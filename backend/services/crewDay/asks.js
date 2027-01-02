'use strict';

/**
 * What a crew asks of a home while it works out its price: one more photo, or to see the address. A step of its own, with
 * an answer and an end (docs/product/crew-day/README.md).
 *
 *  - Kept as `proposal.asks` { photo, address }, each { id, state, note, count, asked_at, closed_at }. A home being priced has
 *    no other use for `proposal` than its shared address, which stays beside it.
 *  - The home decides. "No" is an answer, and the crew can always quote without. The crew's own time to answer goes on.
 *  - It is over when the price goes out, the crew takes it back, or the request ends.
 *  - A photo or an address that comes the usual way answers it too: an app that doesn't know this step leaves nobody waiting.
 */

const crypto = require('crypto');

const rules = require('./rules');

const { CrewDayError } = rules;
const TIMES = { photo: 2, address: 1 };
const nowIso = () => new Date().toISOString();
const asksOf = (b) => b.proposal?.asks || {};
const open = (b, kind) => b.status === 'price_pending' && asksOf(b)[kind]?.state === 'open';

/** Whether the crew may ask this home for it now. */
function may(b, kind) {
  if (b.status !== 'price_pending' || require('./taxAdded').waits(b) || open(b, kind) || (asksOf(b)[kind]?.count || 0) >= TIMES[kind]) return false;
  return kind === 'photo' || (Boolean(b.address_line) && b.proposal?.share_address !== true);
}

/** `proposal` while a home is priced: whether its address is shared, what it was asked, and a bank that hasn't answered yet (./walkUp.js). Null when there is none. */
function kept(b, share, asks = {}) {
  const proposal = { ...(b.proposal?.walk_unsure ? { walk_unsure: b.proposal.walk_unsure } : {}), ...(share ? { share_address: true } : {}), ...(Object.keys(asks).length ? { asks } : {}) };
  return Object.keys(proposal).length ? proposal : null;
}
/** One ask closed as `state`; one that isn't open stays as it is. */
const closed = (b, kind, state) => (open(b, kind) ? { ...asksOf(b), [kind]: { ...asksOf(b)[kind], state, closed_at: nowIso() } } : asksOf(b));

/** The home turned its address on or off. Turning it on answers the crew. */
const sharing = (b, on) => kept(b, on, on ? closed(b, 'address', 'answered') : asksOf(b));
/** New details: what was asked stays, but an ask about another address went with that address. */
function carried(b, share, sameAddress) {
  const { address, ...rest } = share ? sharing(b, true)?.asks || {} : asksOf(b);
  return kept(b, share, sameAddress && address ? { ...rest, address } : rest);
}
/** The price goes out: nothing is asked any more. */
const ended = (b) => {
  const asks = Object.fromEntries(Object.entries(asksOf(b)).map(([kind, ask]) => [kind, ask.state === 'open' ? { ...ask, state: 'ended', closed_at: nowIso() } : ask]));
  return kept(b, b.proposal?.share_address === true, asks);
};
/** Photos that came the usual way: a new one answers the crew. */
const withPhotos = (b, paths) => (open(b, 'photo') && paths.some((path) => !(b.request_photo_paths || []).includes(path)) ? { proposal: kept(b, b.proposal?.share_address === true, closed(b, 'photo', 'answered')) } : {});

// ── Asking, answering, taking back ─────────────────────────────

/** Writes to a home that may be written to at the same time: read again and tried again, a few times. */
async function change(booking, fieldsOf, { once = false } = {}) {
  const bookings = require('./bookings');
  let now = booking;
  for (let attempt = 0; ; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only after something else changed the home */
    const fields = fieldsOf(now);
    try {
      return await bookings.transition(now, [now.status], fields, (q) => q.eq('updated_at', now.updated_at));
    } catch (err) {
      if (err.code !== 'CHANGED' || once || attempt >= 3) throw err;
      now = await bookings.loadBooking(booking.id);
    }
    /* eslint-enable no-await-in-loop */
  }
}
const tell = (day, booking, actor, kind, data) => require('./store').addEvent({ day, booking, ...actor, kind, data, visibleTo: 'both' });

/** POST /homes/:id/ask { kind, note? } */
async function ask(booking, day, userId, body = {}) {
  const kind = Object.keys(TIMES).find((one) => one === body.kind);
  if (!kind) throw new CrewDayError(422, 'VALIDATION', 'Say what you ask for: a photo or the address.', { field: 'kind' });
  if (String(body.note ?? '').length > 300) throw new CrewDayError(422, 'VALIDATION', 'Keep it to 300 characters.', { field: 'note' });
  const note = kind === 'photo' && body.note ? rules.withoutContact(String(body.note)) : null;
  const asked = await change(booking, (now) => {
    if (now.status !== 'price_pending' || require('./taxAdded').waits(now)) throw new CrewDayError(409, 'NOT_ASKABLE', "You aren't working out a price for this home now.");
    if (!may(now, kind)) {
      throw new CrewDayError(409, 'ALREADY_ASKED', open(now, kind) ? 'You already asked, and they haven\'t answered yet.'
        : kind === 'address' ? (now.proposal?.share_address === true ? 'They already share their address.' : 'You already asked for the address. You can quote without it.') : 'You asked twice. Quote with what you have, or say that you can\'t.');
    }
    return { proposal: kept(now, now.proposal?.share_address === true, { ...asksOf(now), [kind]: { id: crypto.randomUUID(), state: 'open', note, count: (asksOf(now)[kind]?.count || 0) + 1, asked_at: nowIso(), closed_at: null } }) };
  });
  await tell(day, asked, { actorUserId: userId, actorRole: 'crew' }, 'ask_sent', { kind, note });
  await require('./notices').asked(day, asked, { kind, note }).catch(() => {});
  return asked;
}

const kindOf = (b, id) => Object.keys(TIMES).find((kind) => asksOf(b)[kind]?.id === id);
const over = (state) => new CrewDayError(409, 'ASK_CLOSED', { taken_back: 'The crew took this back. You don\'t have to do anything.', answered: 'You already answered this.', refused: 'You already answered this.' }[state] || 'This is over. The crew has set your price or can\'t come.');

/** POST /visits/:id/ask-answer { id, answer: "photo" | "share" | "no", photo_paths? } */
async function answer(booking, day, who, body = {}) {
  const wanted = { photo: ['photo', 'no'], address: ['share', 'no'] };
  let same = false;
  let kind;
  const done = await change(booking, (now) => {
    kind = kindOf(now, body.id);
    if (!kind) throw new CrewDayError(409, 'ASK_CLOSED', 'The crew asked something else since. Refresh and look again.');
    if (!wanted[kind].includes(body.answer)) throw new CrewDayError(422, 'VALIDATION', 'Pick an answer.', { field: 'answer' });
    const state = body.answer === 'no' ? 'refused' : 'answered';
    const was = asksOf(now)[kind].state;
    // The same tap twice.
    same = was === state;
    if (same) return {};
    if (!open(now, kind)) throw over(was === 'open' ? 'ended' : was);
    if (body.answer !== 'photo') return { proposal: kept(now, body.answer === 'share' || now.proposal?.share_address === true, closed(now, kind, state)) };
    const paths = require('./photos').validPaths(now, 'request', body.photo_paths, { min: 1, max: 3 });
    if (!paths) throw new CrewDayError(422, 'VALIDATION', 'Send one to three photos.', { field: 'photo_paths' });
    if (!paths.some((path) => !(now.request_photo_paths || []).includes(path))) throw new CrewDayError(422, 'VALIDATION', 'Add a new photo first.', { field: 'photo_paths' });
    return { request_photo_paths: paths, proposal: kept(now, now.proposal?.share_address === true, closed(now, 'photo', 'answered')) };
  });
  if (same) return done;
  await tell(day, done, { actorUserId: who.userId || null, actorRole: 'household' }, body.answer === 'share' ? 'address_shared' : 'ask_answered', body.answer === 'share' ? {} : { kind, answer: body.answer });
  await require('./notices').askAnswered(day, done, { kind, yes: body.answer !== 'no' }).catch(() => {});
  return done;
}

/** POST /homes/:id/ask-end { id }: the crew takes it back. */
async function takeBack(booking, body = {}) {
  return change(booking, (now) => {
    const kind = kindOf(now, body.id);
    if (kind && asksOf(now)[kind].state === 'taken_back') return {};
    if (!kind || !open(now, kind)) throw new CrewDayError(409, 'ASK_CLOSED', 'They already answered, or it is over. Refresh to see.');
    return { proposal: kept(now, now.proposal?.share_address === true, closed(now, kind, 'taken_back')) };
  });
}

// ── What each side reads ───────────────────────────────────────

const act = (key, label, style = 'secondary') => ({ key, label, style });
const HOME = {
  photo: { title: (crew) => `${crew} asks for one more photo`, text: 'Never climb for it. Crop out faces, plates and house numbers.', actions: [act('send_photo', 'Send a photo', 'primary'), act('no', 'I can\'t, quote without it', 'quiet')] },
  address: { title: (crew) => `${crew} asks to see your address`, text: 'Only they see it, and only while they work out your price. They can also quote without it.', actions: [act('share', 'Share my address', 'primary'), act('no', 'No, quote without it', 'quiet')] },
};
const CREW = {
  photo: { title: 'You asked for one more photo', text: 'You can still quote without it.' },
  address: { title: 'You asked to see the address', text: 'They decide. You can still quote without it.' },
};
const ANSWERS = {
  household: { photo: { answered: 'You sent a photo.', refused: 'You said no. They quote without it.' }, address: { answered: 'You shared your address.', refused: 'You said no. They quote without it.' }, ended: 'This is over.', taken_back: 'They took it back.' },
  crew: { photo: { answered: 'They sent a photo.', refused: 'They can\'t send one. Quote without it.' }, address: { answered: 'They shared the address.', refused: 'They\'d rather not share it. Quote without it.' }, ended: 'This is over.', taken_back: 'You took it back.' },
};

/** The asks of a home being priced as one side reads them, the open ones first. `crewName` for the household, `canEdit` for the crew. */
function view(b, day, side, { crewName = 'The crew', canEdit = false } = {}) {
  if (!rules.ASKING.includes(b.status)) return [];
  return Object.keys(TIMES).filter((kind) => asksOf(b)[kind]).map((kind) => {
    const one = asksOf(b)[kind];
    const state = one.state === 'open' && !open(b, kind) ? 'ended' : one.state;
    const words = side === 'household' ? HOME[kind] : CREW[kind];
    const due = b.reply_due_at && Date.parse(b.reply_due_at) > Date.now() ? rules.formatDeadline(b.reply_due_at, day.timezone) : null;
    return { id: one.id, kind, by: 'crew', state, title: side === 'household' ? words.title(crewName) : words.title, text: state === 'open' ? words.text : null, note: one.note,
      ends_text: state === 'open' && due ? (side === 'household' ? `${crewName} answers by ${due}, with or without it.` : `Your time to answer goes on: ${due}.`) : null,
      // An address that was shared for the price and taken back since.
      answer_text: state === 'open' ? null : kind === 'address' && state === 'answered' && b.proposal?.share_address !== true ? (side === 'household' ? 'You took your address back. They quote without it.' : 'They took the address back. You can quote without it.') : ANSWERS[side][kind][state] || ANSWERS[side][state],
      actions: state !== 'open' ? [] : side === 'household' ? HOME[kind].actions : canEdit ? [act('end', 'Take it back', 'quiet')] : [] };
  }).sort((x, y) => (y.state === 'open') - (x.state === 'open'));
}

module.exports = { change, may, sharing, carried, ended, withPhotos, ask, answer, takeBack, view };
