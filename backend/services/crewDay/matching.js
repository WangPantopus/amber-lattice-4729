'use strict';

/**
 * One street's request and the crews that could be asked, for whoever at Pantopus looks after it (screen 64). Staff reads how many
 * homes want the work, how big they are and which days suit them, as A, B and C: never a name, an address or a person. The
 * crews stand in the order the server asks them in, each with the reasons it knows. Nothing here says what it can't know: a
 * crew's calendar (its phone jobs are its own) or how reliable somebody is.
 *
 * Asking by hand and the daily look (requests.keepLooking) follow one rule: three crews at a time, three more after a day.
 *
 * Homes hear from us in time, also when there is no news: two days after the last thing they heard, and once they heard that there is
 * none, a week after. With CREW_DAY_NEXT_WORD=on they read that time on their page, and the clock keeps it when nobody at Pantopus did.
 * Anything else: it is staff's deadline alone, homes read no time, and nothing is sent by itself.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const crews = require('./crews');
const interest = require('./interest');
const scopes = require('./scopes');
const notices = require('./notices');
const requests = require('./requests');
const switches = require('./switches');
const offers = require('./offers');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const refuse = (code, message) => new CrewDayError(409, code, message);
const nowIso = () => new Date().toISOString();
const SHOWN = 12;
// Homes hear from us within this long of the last thing they heard.
const UPDATE_HOURS = 48;
const AGAIN_HOURS = 7 * 24;
// Between these hours, where the street is. The clock sends within the last hour before the time that was said.
const WORD = { from: 9, to: 18 };
const SEND_BEFORE_MS = 60 * 60 * 1000;
const AT_ONCE = 50;
const promises = () => switches.on('next_word');
const TELL_AGAIN_HOURS = 12;
const HEARD = ['request_created', 'offer_sent', 'offer_declined', 'offer_opened', 'request_told_homes'];

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const cap = (text) => (text ? `${text[0].toUpperCase()}${text.slice(1)}` : text);
const letter = (n) => (n < 26 ? String.fromCharCode(65 + n) : `${letter(Math.floor(n / 26) - 1)}${String.fromCharCode(65 + (n % 26))}`);
const DAYS = { any: 'Any day', weekday: 'Weekdays', weekend: 'Weekends' };

/** The homes behind a request, each address once, in the order they joined. */
// What tells the homes of a request apart first: the stories, or for work on the ground how much of it there is.
const MAIN = { pressure_washing: 'size', leaf_cleanup: 'volume' };
const mainOf = (request, fit) => (MAIN[request.service] ? scopes.words(request.service, MAIN[request.service], fit[MAIN[request.service]]) : interest.asks(request.service, 'stories') && interest.STORIES[fit.stories]) || null;

function homesOf(request, rows, key) {
  const seen = new Set([key]);
  const list = [{ fit: request.pilot?.fit || {}, months: request.request_months }];
  for (const row of rows) {
    if (seen.has(row.address_key)) continue;
    seen.add(row.address_key);
    list.push({ fit: row.fit || {}, months: row.months });
  }
  return list.map(({ fit, months }, i) => ({ label: letter(i), size_text: cap(mainOf(request, fit)) || 'Not sure', main: mainOf(request, fit),
    guards_text: !interest.asks(request.service, 'guards') ? null : fit.guards === true ? 'Gutter guards' : fit.guards === false ? 'No gutter guards' : null, details: scopes.together(request.service, [fit], ['stories', 'guards', MAIN[request.service]]).map(cap), days_text: DAYS[fit.days || 'any'], months_text: cap(interest.monthsText(months)) }));
}
function homesText(request, homes) {
  const key = MAIN[request.service];
  const sizes = key ? scopes.questions(request.service).find((one) => one.key === key).options.map(({ value }) => scopes.words(request.service, key, value)) : Object.values(interest.STORIES);
  const counted = sizes.map((size) => [homes.filter((home) => home.main === size).length, size]).filter(([n]) => n);
  const unsure = homes.length - counted.reduce((sum, [n]) => sum + n, 0);
  return `${count(homes.length, 'home')}: ${[...counted.map(([n, size]) => `${n} with ${size}`), ...(unsure ? [`${unsure} not sure`] : [])].join(', ')}`;
}

/** Why each of these crews could be asked, in facts. */
async function reasonsOf(request, found) {
  const ids = found.map((crew) => crew.id);
  const [facts, days] = await Promise.all([store.crewFacts(ids), ids.length ? supabaseAdmin.from('CrewDay').select('business_user_id').eq('kind', 'offer').eq('status', 'done').in('business_user_id', ids).limit(1000) : { data: [] }]);
  if (days.error) throw store.unavailable('crew_days_done', days.error);
  const done = new Map();
  for (const day of days.data) done.set(String(day.business_user_id), (done.get(String(day.business_user_id)) || 0) + 1);
  const work = (rules.SERVICES[request.service] || rules.SERVICES.other).label.toLowerCase();
  return found.map((crew) => {
    const f = facts.get(crew.id);
    const lacks = [!f?.published && 'its page isn\'t published', !f?.payouts_enabled && 'it hasn\'t set up payouts', !f?.verified && 'its documents aren\'t checked'].filter(Boolean);
    const n = done.get(crew.id) || 0;
    return { id: crew.id, name: f?.name || 'A crew', distance_text: crews.distanceText(crew.meters), can_offer: !lacks.length, offer_text: lacks.length ? `Can't send an offer yet: ${lacks.join(', ')}.` : null,
      reason_text: [request.service === 'other' ? 'Does this kind of work' : crew.fit === 2 ? `Does ${work}` : 'Does work that goes with it', n ? `${count(n, 'Crew Day')} done` : 'New to Crew Days', f?.rating ? `${f.rating.average} from ${count(f.rating.count, 'review')}` : null].filter(Boolean).join('. ').concat('.') };
  });
}

/** What the homes of these requests last heard from us: request id → { at, kind }. */
async function heardOf(requests_) {
  const heard = new Map();
  const pages = await Promise.all(crews.chunks(requests_.map((r) => String(r.id)), 50).map((ids) => supabaseAdmin.from('CrewDayEvent').select('crew_day_id, kind, created_at').in('crew_day_id', ids).in('kind', HEARD).order('created_at', { ascending: false }).limit(1000)));
  for (const { error } of pages) if (error) throw store.unavailable('request_heard', error);
  for (const { crew_day_id: id, created_at: at, kind } of pages.flatMap((one) => one.data)) if (!heard.has(String(id))) heard.set(String(id), { at, kind });
  return new Map(requests_.map((r) => [String(r.id), heard.get(String(r.id)) || { at: r.created_at, kind: 'request_created' }]));
}

/** When the next word is due after the last one, never outside the hours of the day: rather earlier. */
function dueAfter({ at, kind }, timezone) {
  if (!promises()) return DateTime.fromISO(at).plus({ hours: UPDATE_HOURS });
  const due = DateTime.fromISO(at).setZone(timezone).plus({ hours: kind === 'request_told_homes' ? AGAIN_HOURS : UPDATE_HOURS });
  const evening = (day) => day.set({ hour: WORD.to, minute: 0, second: 0, millisecond: 0 });
  if (due.hour < WORD.from) return evening(due.minus({ days: 1 }));
  return due > evening(due) ? evening(due) : due;
}
/** By when its homes should hear from us again. Null once it ended, while it is for a later month, and while offers are with them: then it is their turn. */
function nextUpdate(request, live, heard) {
  if (request.status !== 'requested' || live.length || !requests.active(request)) return null;
  const at = (iso) => rules.formatDeadline(iso, request.timezone);
  const due = dueAfter(heard, request.timezone).toUTC().toISO();
  return { due_at: due, text: `Next update by ${at(due)}`, last_text: `They last heard from us ${at(heard.at)}.`, late: Date.parse(due) <= Date.now() };
}
/** The same for a list of open requests: request id → next update. */
async function nextUpdates(open) {
  const [heard, offersBy] = await Promise.all([heardOf(open), offers.rowsOf(open.map((r) => r.id))]);
  return new Map(open.map((r) => [String(r.id), nextUpdate(r, offersBy.get(String(r.id)).filter(offers.isLive), heard.get(String(r.id)))]));
}

/** For the homes themselves: request id → { by, text }, only where the clock keeps it. A time that is over is said as today, never as a promise that was missed. */
async function wordsFor(open) {
  if (!promises() || !open.length) return new Map();
  const due = await nextUpdates(open);
  return new Map(open.map((r) => {
    const next = due.get(String(r.id));
    if (!next) return [String(r.id), null];
    return [String(r.id), { by: next.due_at, text: next.late ? 'You hear from us today or tomorrow, also when there is no news.' : `You hear from us by ${rules.formatDeadline(next.due_at, r.timezone)}, also when there is no news.` }];
  }));
}

/** What its homes read when staff tells them where it stands: { title, body }, true of this request now. Null when there is nothing to tell. */
function tellWords(request, { story, live }) {
  if (request.status !== 'requested' || live.length || !requests.active(request)) return null;
  const street = request.street_label;
  if (request.fulfilled_by || story.started.size) return { title: `A day for ${street} is being set up`, body: 'It isn\'t open yet and nothing is booked. We\'ll tell you as soon as it is.' };
  if (request.business_user_id) return { title: `No answer yet for ${street}`, body: 'The crew you asked hasn\'t answered yet. Nothing is booked. After 48 hours you can ask other local crews too.' };
  const title = `No crew yet for ${street}`;
  if (!story.told.size) return { title, body: 'No crew near you does this on Pantopus yet. We\'re looking for one. Nothing is booked, and we\'ll tell you as soon as one offers a day.' };
  if ([...story.told].every((id) => story.passed.has(id))) return { title, body: 'The crews we asked can\'t come this time. We\'re still looking. Nothing is booked, and we\'ll tell you as soon as one offers a day.' };
  return { title, body: 'We\'re still asking local crews. Nothing is booked, and we\'ll tell you as soon as one offers a day.' };
}

async function load(requestId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
  return request;
}

/** Everything the page and its two actions go by, read now. */
async function read(request) {
  const id = String(request.id);
  const [stories, offersBy, rows, keys, heard] = await Promise.all([requests.storiesOf([request.id]), offers.rowsOf([request.id]), interest.rowsOf([request.id]), interest.keysOf([request]), heardOf([request])]);
  const story = stories.get(id);
  const found = request.business_user_id ? [] : await crews.forRequest(request, { limit: SHOWN + new Set([...story.told, ...story.passed, ...story.offered, ...story.started.keys()]).size });
  const fresh = found.filter((crew) => !story.told.has(crew.id) && !story.passed.has(crew.id) && !story.offered.has(crew.id) && !story.started.has(crew.id)).slice(0, SHOWN);
  return { story, live: offersBy.get(id).filter(offers.isLive), offered: new Set(offersBy.get(id).map((o) => String(o.business_user_id))), rows: rows.get(id), homes: homesOf(request, rows.get(id), keys.get(id)), heard: heard.get(id), fresh };
}

/** How many more crews may be asked now, and why none when it is 0. */
function mayAsk(request, { story, live, fresh }) {
  if (request.status !== 'requested') return [0, 'This request isn\'t open any more.'];
  if (request.business_user_id) return [0, 'The home asked one crew by name. After 48 hours it can ask others itself.'];
  if (request.fulfilled_by || story.started.size) return [0, 'A crew is setting up a day.'];
  if (!requests.active(request)) return [0, `It is for later. Crews are asked from ${rules.formatDay(requests.activeFrom(request.request_months, request.timezone))}.`];
  if (live.length >= 3) return [0, 'Three offers are with the homes. That is the most at once.'];
  const room = requests.roomFor(story);
  if (!room) return [0, 'Three crews have it before them. Ask others a day after they were asked, or once one answers.'];
  if (!fresh.length) return [0, 'Every crew near here that does this work was asked.'];
  return [Math.min(room, fresh.length), null];
}

function stateOf(request, { story, live, homes, fresh }, askText) {
  const said = (tone, title, body) => ({ tone, title: `${count(homes.length, 'home')}. ${title}`, body });
  if (request.status === 'offer_ready') return said('good', 'Their day is open', null);
  if (request.status !== 'requested') return said('neutral', 'This request ended', request.review_note || null);
  if (request.fulfilled_by || story.started.size) return said('good', 'A crew is setting up a day', null);
  if (live.length) return said('info', live.length === 1 ? 'An offer is with the homes' : `${live.length} offers are with the homes`, 'They compare them and choose. Nothing is booked by that.');
  if (request.business_user_id || !requests.active(request)) return said('info', request.business_user_id ? 'One crew was asked by name' : 'Saved for later', askText);
  const waiting = [...story.told].filter((id) => !story.passed.has(id) && !story.offered.has(id));
  if (!story.told.size) return fresh.length ? said('info', 'No crew asked yet', 'Ask up to three. They hear the street and what is needed, never who asked.') : said('warn', 'No crew near here does this', 'Tell the homes, or end the request.');
  if (requests.roomFor(story) < requests.CREWS_AT_ONCE) return said('info', `${count(waiting.length, 'crew')} asked, no answer yet`, 'Three more can be asked after a day.');
  return said('warn', waiting.length ? 'No answer after 24 hours' : 'Every crew asked said no', fresh.length ? 'Ask up to three more crews, or tell the homes.' : 'No other crew near here does this. Tell the homes.');
}

/** GET /requests/:id */
async function page(requestId) {
  const request = await load(requestId);
  const now = await read(request);
  const { story, live, homes, fresh, offered, heard } = now;
  const at = (iso) => rules.formatDeadline(iso, request.timezone);
  const [ask, askText] = mayAsk(request, now);
  const askedIds = [...story.told].sort((a, b) => String(story.toldAt.get(b)).localeCompare(String(story.toldAt.get(a))));
  const [reasons, facts] = await Promise.all([reasonsOf(request, fresh), store.crewFacts([...askedIds, ...offered])]);
  const open = request.status === 'requested';
  const words = tellWords(request, now);
  const [setUp, setUpText] = maySetUp(request, now);
  const near = fresh.length ? notices.requestNearWords(request, crews.distanceText(fresh[0].meters), homes.length) : null;
  return {
    id: request.id, title: request.title, service_label: (rules.SERVICES[request.service] || rules.SERVICES.other).label, area_text: [request.city, request.state].filter(Boolean).join(', '),
    months_text: cap(interest.monthsText(request.request_months)), status: request.status, note: rules.withoutContact(request.request_note) || null, created_at: request.created_at,
    state: stateOf(request, now, askText), homes_text: homesText(request, homes), homes: homes.map(({ main: _main, ...home }) => home),
    next_update: nextUpdate(request, live, heard),
    // What goes out, to read before pressing. The distance is the first crew's; each reads its own.
    tell_title: words?.title || null, tell_text: words?.body || null, ask_preview: near ? `${near.title}. ${near.body}` : null,
    set_up: setUp ? { ...offers.dayFrom(request), months: request.request_months || [] } : null, set_up_text: setUpText,
    crews: open && !request.business_user_id ? reasons.map((crew, i) => ({ ...crew, suggested: i < ask })) : [],
    asked: askedIds.map((id) => {
      const state = story.passed.has(id) ? 'passed' : story.started.has(id) ? 'started' : offered.has(id) ? 'offered' : 'waiting';
      return { id, name: facts.get(id)?.name || 'A crew', state, text: `Asked ${at(story.toldAt.get(id))}. ${{ passed: 'Can\'t this time.', started: 'Sets up a day.', offered: 'Sent an offer.', waiting: 'No answer yet.' }[state]}` };
    }),
    can: { ask, tell_homes: Boolean(words) && Date.now() - Date.parse(await lastTold(request.id) || 0) > TELL_AGAIN_HOURS * 60 * 60 * 1000 }, ask_text: askText,
  };
}

async function lastTold(requestId) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('created_at').eq('crew_day_id', requestId).eq('kind', 'request_told_homes').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable('request_told', error);
  return data?.created_at || null;
}

/** One at a time: whoever changed the request since it was read goes first, and the other sees the new page. */
async function take(request) {
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ updated_at: nowIso() }).eq('id', request.id).eq('status', 'requested').eq('updated_at', request.updated_at).select('*').maybeSingle();
  if (error) throw store.unavailable('request_take', error);
  if (!data) throw refuse('CHANGED', 'This request just changed. Look at it again.');
  return data;
}

/** POST /requests/:id { action: ask_crews, crew_ids } */
async function askCrews(requestId, operatorId, body = {}) {
  const ids = Array.isArray(body.crew_ids) ? [...new Set(body.crew_ids.map(String))] : [];
  if (!ids.length) throw invalid('Pick at least one crew.', 'crew_ids');
  if (ids.length > requests.CREWS_AT_ONCE) throw refuse('TOO_MANY', 'Three crews at most have a request before them at once.');
  const request = await load(requestId);
  const now = await read(request);
  const [room, why] = mayAsk(request, now);
  if (!room) throw refuse(request.status === 'requested' ? 'TOO_MANY' : 'NOT_OPEN', why);
  if (ids.length > room) throw refuse('TOO_MANY', `Only ${count(room, 'more crew', 'more crews')} can be asked now.`);
  const chosen = now.fresh.filter((crew) => ids.includes(crew.id));
  if (chosen.length !== ids.length) throw refuse('CHANGED', 'One of these crews was asked already, or can\'t be asked any more. Look at the list again.');
  const mine = await take(request);
  await requests.sendTo(mine, chosen, { homes: now.homes.length, byUserId: operatorId });
  return page(requestId);
}

/** POST /requests/:id { action: tell_homes, note? } */
async function tellHomes(requestId, operatorId, body = {}) {
  const note = body.note == null ? null : rules.withoutContact(String(body.note).trim());
  if (note && note.length > 300) throw invalid('Keep the note to 300 characters.', 'note');
  const request = await load(requestId);
  if (request.status !== 'requested') throw refuse('NOT_OPEN', 'This request isn\'t open any more.');
  const last = await lastTold(request.id);
  if (last && Date.now() - Date.parse(last) < TELL_AGAIN_HOURS * 60 * 60 * 1000) throw refuse('TOLD_RECENTLY', `The homes heard this ${rules.formatDeadline(last, request.timezone)}. Tell them again later.`);
  const mine = await take(request);
  const now = await read(mine);
  const words = tellWords(mine, now);
  if (!words) throw refuse('NOT_OPEN', now.live.length ? 'Offers are with the homes. It is their turn.' : 'It is for later. The homes know from when crews are asked.');
  await store.addEvent({ day: mine, actorUserId: operatorId, actorRole: 'operator', kind: 'request_told_homes', data: note ? { note } : {}, visibleTo: 'operator' });
  await notices.noCrewYet(mine, [...new Set(now.rows.map((row) => String(row.user_id)))].filter((id) => id !== String(mine.created_by)), { ...words, body: note || words.body }).catch(() => {});
  return page(requestId);
}

/** The clock's run: homes whose next word is due and whom nobody at Pantopus told. Answers how many streets heard. */
async function keepWord(now = new Date()) {
  if (!promises()) return { homes_told: 0 };
  // Every open request, however many there are: the newest is owed its word as well.
  const open = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').is('fulfilled_by', null), 'request_words');
  const awake = open.filter((r) => { const { hour } = DateTime.fromJSDate(now).setZone(r.timezone); return requests.active(r) && hour >= WORD.from && hour < WORD.to; });
  const due = await nextUpdates(awake);
  const ready = awake.filter((r) => { const next = due.get(String(r.id)); return next && Date.parse(next.due_at) - now.getTime() <= SEND_BEFORE_MS; })
    .sort((a, b) => Date.parse(due.get(String(a.id)).due_at) - Date.parse(due.get(String(b.id)).due_at));
  let told = 0;
  for (const request of ready.slice(0, AT_ONCE)) {
    /* eslint-disable no-await-in-loop -- one street after the other */
    try {
      const mine = await take(request);
      const seen = await read(mine);
      const words = tellWords(mine, seen);
      if (!words) continue; // eslint-disable-line no-continue -- a crew was faster
      const again = seen.heard.kind === 'request_told_homes';
      await store.addEvent({ day: mine, actorRole: 'system', kind: 'request_told_homes', data: { by_clock: true }, visibleTo: 'operator' });
      await notices.noCrewYet(mine, [...new Set(seen.rows.map((row) => String(row.user_id)))].filter((id) => id !== String(mine.created_by)), { ...words, mail: !again }).catch(() => {});
      told += 1;
    } catch (err) {
      if (err.code !== 'CHANGED') logger.warn('crewDay.word_later', { requestId: request.id, error: err.message });
    }
    /* eslint-enable no-await-in-loop */
  }
  return { homes_told: told };
}

/** Whether staff may set up a day that answers it, and why not. */
function maySetUp(request, { story, live }) {
  if (request.status !== 'requested') return [false, 'This request isn\'t open any more.'];
  if (request.fulfilled_by || story.started.size) return [false, 'A day for it is being set up already.'];
  if (live.length) return [false, 'Offers are with the homes. They choose first.'];
  if (!requests.active(request)) return [false, `It is for later. Crews are asked from ${rules.formatDay(requests.activeFrom(request.request_months, request.timezone))}.`];
  return [true, null];
}

/**
 * Staff sets up a day for a crew that answers this request (admin.prepare): what the work is and where, as the request has it.
 * The homes get their invitation once the crew approves the day and it opens, as for a day the crew made itself.
 */
async function forDay(requestId, crewId, { service_date: date } = {}) {
  const request = await load(requestId);
  const now = await read(request);
  const [may, why] = maySetUp(request, now);
  if (!may) throw refuse('NOT_OPEN', why);
  if (request.business_user_id && String(request.business_user_id) !== crewId) throw invalid('The home asked another crew by name.', 'crew');
  if (!request.business_user_id && !(await requests.openFor(crewId)).some((one) => String(one.request.id) === String(request.id))) {
    throw invalid(now.story.passed.has(crewId) ? 'This crew said that it can\'t come.' : 'This crew can\'t answer that request: it is too far away, or doesn\'t list this work.', 'crew');
  }
  if (date && !interest.wants(request.request_months, date)) throw invalid(`This street asked for ${interest.monthsText(request.request_months)}.`, 'service_date');
  await take(request);
  return offers.dayFrom(request);
}

module.exports = { page, askCrews, tellHomes, nextUpdates, wordsFor, keepWord, forDay };
