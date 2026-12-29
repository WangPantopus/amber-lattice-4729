'use strict';

/**
 * One street's request and the crews that could be asked, for whoever at Pantopus looks after it (screen 64). Staff reads how many
 * homes want the work, how big they are and which days suit them, as A, B and C: never a name, an address or a person. The
 * crews stand in the order the server asks them in, each with the reasons it knows. Nothing here says what it can't know: a
 * crew's calendar (its phone jobs are its own) or how reliable somebody is.
 *
 * Asking by hand and the daily look (requests.keepLooking) follow one rule: three crews at a time, three more after a day.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const crews = require('./crews');
const interest = require('./interest');
const notices = require('./notices');
const requests = require('./requests');
const offers = require('./offers');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const refuse = (code, message) => new CrewDayError(409, code, message);
const nowIso = () => new Date().toISOString();
const SHOWN = 12;
// Homes hear from us within this long of the last thing they heard.
const UPDATE_HOURS = 48;
const TELL_AGAIN_HOURS = 12;
const HEARD = ['request_created', 'offer_sent', 'offer_declined', 'offer_opened', 'request_told_homes'];

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const cap = (text) => (text ? `${text[0].toUpperCase()}${text.slice(1)}` : text);
const letter = (n) => (n < 26 ? String.fromCharCode(65 + n) : `${letter(Math.floor(n / 26) - 1)}${String.fromCharCode(65 + (n % 26))}`);
const DAYS = { any: 'Any day', weekday: 'Weekdays', weekend: 'Weekends' };

/** The homes behind a request, each address once, in the order they joined. */
function homesOf(request, rows, key) {
  const seen = new Set([key]);
  const list = [{ fit: request.pilot?.fit || {}, months: request.request_months }];
  for (const row of rows) {
    if (seen.has(row.address_key)) continue;
    seen.add(row.address_key);
    list.push({ fit: row.fit || {}, months: row.months });
  }
  return list.map(({ fit, months }, i) => ({ label: letter(i), size_text: cap(interest.STORIES[fit.stories]) || 'Not sure', stories: fit.stories || null,
    guards_text: fit.guards === true ? 'Gutter guards' : fit.guards === false ? 'No gutter guards' : null, days_text: DAYS[fit.days || 'any'], months_text: cap(interest.monthsText(months)) }));
}
function homesText(homes) {
  const sizes = [1, 2, 3].map((n) => [homes.filter((home) => home.stories === n).length, interest.STORIES[n]]).filter(([n]) => n);
  const unsure = homes.length - sizes.reduce((sum, [n]) => sum + n, 0);
  const parts = [...sizes.map(([n, size]) => `${n} with ${size}`), ...(unsure ? [`${unsure} not sure`] : [])];
  return `${count(homes.length, 'home')}: ${parts.join(', ')}`;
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

async function load(requestId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that request.");
  return request;
}

/** Everything the page and its two actions go by, read now. */
async function read(request) {
  const id = String(request.id);
  const [stories, offersBy, rows, keys, heard] = await Promise.all([requests.storiesOf([request.id]), offers.rowsOf([request.id]), interest.rowsOf([request.id]), interest.keysOf([request]),
    supabaseAdmin.from('CrewDayEvent').select('kind, created_at').eq('crew_day_id', request.id).in('kind', HEARD).order('created_at', { ascending: false }).limit(1).maybeSingle()]);
  if (heard.error) throw store.unavailable('request_heard', heard.error);
  const story = stories.get(id);
  const found = request.business_user_id ? [] : await crews.forRequest(request, { limit: SHOWN + new Set([...story.told, ...story.passed, ...story.offered, ...story.started.keys()]).size });
  const fresh = found.filter((crew) => !story.told.has(crew.id) && !story.passed.has(crew.id) && !story.offered.has(crew.id) && !story.started.has(crew.id)).slice(0, SHOWN);
  return { story, live: offersBy.get(id).filter(offers.isLive), offered: new Set(offersBy.get(id).map((o) => String(o.business_user_id))), rows: rows.get(id), homes: homesOf(request, rows.get(id), keys.get(id)), heardAt: heard.data?.created_at || request.created_at, fresh };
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
  const { story, homes, fresh, offered, heardAt } = now;
  const at = (iso) => rules.formatDeadline(iso, request.timezone);
  const [ask, askText] = mayAsk(request, now);
  const askedIds = [...story.told].sort((a, b) => String(story.toldAt.get(b)).localeCompare(String(story.toldAt.get(a))));
  const [reasons, facts] = await Promise.all([reasonsOf(request, fresh), store.crewFacts([...askedIds, ...offered])]);
  const open = request.status === 'requested';
  const due = DateTime.fromISO(heardAt).plus({ hours: UPDATE_HOURS }).toUTC().toISO();
  return {
    id: request.id, title: request.title, service_label: (rules.SERVICES[request.service] || rules.SERVICES.other).label, area_text: [request.city, request.state].filter(Boolean).join(', '),
    months_text: cap(interest.monthsText(request.request_months)), status: request.status, note: rules.withoutContact(request.request_note) || null, created_at: request.created_at,
    state: stateOf(request, now, askText), homes_text: homesText(homes), homes: homes.map(({ stories: _stories, ...home }) => home),
    next_update: open ? { due_at: due, text: `Next update by ${at(due)}`, last_text: `They last heard from us ${at(heardAt)}.`, late: Date.parse(due) <= Date.now() } : null,
    crews: open && !request.business_user_id ? reasons.map((crew, i) => ({ ...crew, suggested: i < ask })) : [],
    asked: askedIds.map((id) => {
      const state = story.passed.has(id) ? 'passed' : story.started.has(id) ? 'started' : offered.has(id) ? 'offered' : 'waiting';
      return { id, name: facts.get(id)?.name || 'A crew', state, text: `Asked ${at(story.toldAt.get(id))}. ${{ passed: 'Can\'t this time.', started: 'Sets up a day.', offered: 'Sent an offer.', waiting: 'No answer yet.' }[state]}` };
    }),
    can: { ask, tell_homes: open && Date.now() - Date.parse(await lastTold(request.id) || 0) > TELL_AGAIN_HOURS * 60 * 60 * 1000 }, ask_text: askText,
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
  const rows = (await interest.rowsOf([request.id])).get(String(request.id));
  const mine = await take(request);
  await store.addEvent({ day: mine, actorUserId: operatorId, actorRole: 'operator', kind: 'request_told_homes', data: note ? { note } : {}, visibleTo: 'operator' });
  await notices.noCrewYet(mine, [...new Set(rows.map((row) => String(row.user_id)))].filter((id) => id !== String(mine.created_by)), note).catch(() => {});
  return page(requestId);
}

module.exports = { page, askCrews, tellHomes };
