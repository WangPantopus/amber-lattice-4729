'use strict';

/**
 * A customer choosing who does a business's service, when it is shared out among two or more people (round robin).
 *
 * Customers are told a first name and a picture, as the person's neighbors see them, and an id made for this service
 * alone: never a staff member's account id, which nothing public gives.
 */

const crypto = require('crypto');
const logger = require('../../utils/logger');
const { businessHosts } = require('./availabilityService');
const { loadChatPeople } = require('../chatPeople');

/** The id customers know a person by on this service; the same one each time. */
function choiceId(eventTypeId, userId) {
  const h = crypto.createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY || '').update(`pantopus:service-host:v1:${eventTypeId}:${userId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * The people a customer may choose from, in the business's own order: [{ userId, view: { id, name, avatar_url } }]. Empty
 * when there is nobody to choose between.
 */
async function hostChoices(eventType) {
  if (eventType?.owner_type !== 'business' || eventType.assignment_mode !== 'round_robin') return [];
  const ids = await businessHosts(eventType.owner_id, eventType);
  if (ids.length < 2) return [];
  const people = await loadChatPeople(ids);
  const words = new Map(ids.map((id) => [id, String(people.get(String(id))?.displayName || '').trim().split(/\s+/).filter(Boolean)]));
  // Someone with no name to show can't be chosen, and one person left is no choice.
  const named = ids.filter((id) => words.get(id).length);
  if (named.length < 2) return [];
  const firsts = named.map((id) => words.get(id)[0]);
  return named.map((id) => {
    const [first, ...rest] = words.get(id);
    // Two people with one first name are told apart by an initial.
    const initial = firsts.filter((f) => f === first).length > 1 && rest.length ? ` ${rest[rest.length - 1].charAt(0).toUpperCase()}.` : '';
    return { userId: id, view: { id: choiceId(eventType.id, id), name: `${first}${initial}`, avatar_url: people.get(String(id))?.avatarUrl || null } };
  });
}

/**
 * The choices and the times as a customer gets them: `hosts`, and on each slot who is free then (`host_ids`). Times are
 * still answered, with nobody to choose, when the names can't be read.
 */
async function withHosts(eventType, slots) {
  const choices = await hostChoices(eventType).catch((err) => {
    logger.warn('hostChoice.unread', { eventTypeId: eventType.id, error: err.message });
    return [];
  });
  const idOf = new Map(choices.map((c) => [c.userId, c.view.id]));
  return {
    hosts: choices.map((c) => c.view),
    slots: slots.map((s) => ({ start: s.start, end: s.end, startLocal: s.startLocal,
      ...(choices.length ? { host_ids: (s.eligibleHosts || []).map((id) => idOf.get(id)).filter(Boolean) } : {}) })),
  };
}

/** Who a customer chose, by the id they were given. Null when they chose nobody; throws (422) when it isn't a choice here. */
async function chosenHost(eventType, requestedHostId) {
  if (!requestedHostId) return null;
  const found = (await hostChoices(eventType)).find((c) => c.view.id === String(requestedHostId).toLowerCase());
  if (found) return { userId: found.userId, name: found.view.name };
  throw Object.assign(new Error("That person isn't available for this service."), { statusCode: 422, code: 'HOST_NOT_OFFERED' });
}

module.exports = { hostChoices, withHosts, chosenHost };
