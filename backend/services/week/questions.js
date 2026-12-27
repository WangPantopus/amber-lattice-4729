'use strict';

/**
 * What Your week asks one at a time, because it sends a message (docs/product/autopilot-v2/12-your-week-contract.md, section 6).
 * Read afresh each time, so an answer given anywhere shows everywhere. Nothing here is stored.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const planActions = require('../plans/planActions');
const planRules = require('../plans/planRules');
const { areConnected } = require('../chatItems/viewer');
const { binsQuestion } = require('../homeAsks');
const { clip, firstNameOf } = require('../ai/assistantKit');
const { dayWords } = require('../ai/plainTimes');

const MOST = 3;
const listed = (words) => (words.length <= 1 ? words[0] || '' : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const onDay = (words) => (/^(today|tomorrow)$/.test(words) ? words : `on ${words}`);
const button = (kind, label, style, more = {}) => ({ kind, label, style, ...more });

/**
 * "Lee and Marcus want to join “Saturday walk” on Saturday". The answer is on the row only when the person knows everyone who asks and there is
 * nothing more to say yes to: somebody new, an address that would be shared, a price or children are looked at on the plan.
 */
async function planQuestion(user, card, now) {
  const { pending = [] } = await planActions.listRequests(user, card.id);
  if (!pending.length) return null;
  const names = pending.map((request) => clip(firstNameOf(request.user), 30) || 'Someone');
  const shown = names.length <= 3 ? listed(names) : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  const at = card.starts_at ? DateTime.fromISO(card.starts_at, { zone: 'utc' }).setZone(now.zone) : null;
  // The list leaves children out where the plan no longer welcomes them, but they keep their seats.
  const { data: rows, error } = await supabaseAdmin.from('PlanRequest').select('id, party_size, kids_count').in('id', pending.map((request) => request.id));
  if (error) throw new Error(`Requests read failed: ${error.message}`);
  const seats = rows.reduce((sum, row) => sum + planRules.seatsFor(card, row.party_size, row.kids_count), 0);
  const plain = card.place_kind !== 'home' && !card.price && !card.dates && card.kind !== 'playdate' && !pending.some((request) => request.note) && !rows.some((row) => row.kids_count > 0)
    && seats <= card.spots_left && (await Promise.all(pending.map((request) => areConnected(user.id, request.user.user_id)))).every(Boolean);
  const ids = { plan_id: card.id, request_ids: pending.map((request) => request.id) };
  return {
    id: `plan:${card.id}`,
    type: 'plan_request',
    title: `${shown} ${names.length === 1 ? 'wants' : 'want'} to join “${clip(card.title, 50)}”${at ? ` ${onDay(dayWords(at, now))}` : ''}`,
    line: plain ? `That makes ${card.going_count + seats + 1} of you. ${names.length === 1 ? `${names[0]} gets` : 'They get'} a message.` : 'There is more to look at before you say yes.',
    message: null,
    // For their pictures. Who is asked what is in the actions.
    people: pending.slice(0, 5).map(({ user: person }) => ({ user_id: person.user_id, name: clip(firstNameOf(person), 30) || 'Someone', picture_url: person.avatar_url || null })),
    actions: plain
      ? [button('plan_requests_accept', 'Say yes', 'filled', ids), button('plan_requests_decline', 'Not this time', 'plain', ids)]
      : [button('open', 'See who asked', 'filled', { link: `pantopus://plans/${card.id}/requests` })],
  };
}

/**
 * @param {object} o
 * @param {{ hosting: object[], going: object[] }} o.plans  The person's plans, as cards.
 * @param {string[]} o.settled  Questions they have closed with "I'll do it".
 * @returns {Promise<{ questions: object[], bins: object|null, partial: boolean }>}  `bins`: what sending the request rests on;
 *   `partial`: one couldn't be read just now and is left out.
 */
async function questionsFor({ user, homeId, now, dates, plans, settled }) {
  let partial = false;
  // What refuses (a plan that was just called off) has no question. Anything else that fails is said on the page.
  const orNone = (read) => read.catch((err) => {
    const status = err.status || err.statusCode;
    if (status === 403 || status === 404) return null;
    partial = true;
    logger.warn('week.question_unread', { userId: user.id, error: err.message });
    return null;
  });
  const asked = (plans.hosting || []).filter((card) => card.requests_count > 0 && ['upcoming', 'live'].includes(card.state))
    .sort((a, b) => (Date.parse(a.starts_at) || Infinity) - (Date.parse(b.starts_at) || Infinity)).slice(0, MOST);
  const [bins, ...joins] = await Promise.all([
    homeId ? orNone(binsQuestion({ homeId, userId: user.id, now, dates, plans: [...(plans.hosting || []), ...(plans.going || [])], settled })) : null,
    ...asked.map((card) => orNone(planQuestion(user, card, now))),
  ]);
  // The soonest plans first; the bins always have their place.
  const questions = joins.filter(Boolean).slice(0, bins ? MOST - 1 : MOST);
  if (bins) {
    questions.push({
      id: bins.id, type: 'ask_home', title: bins.title, line: bins.line, message: { label: `${bins.people[0].name} gets:`, text: `${bins.what} ${bins.terms}` },
      people: bins.people,
      actions: [button('week_ask', `Ask ${bins.people[0].name}`, 'filled'), button('week_mine', "I'll do it", 'plain')],
    });
  }
  return { questions, bins, partial };
}

module.exports = { questionsFor };
