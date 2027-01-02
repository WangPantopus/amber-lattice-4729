'use strict';

/**
 * What a poster fills in for a task's kind (care, moving, a delivery, an event, a professional's job, remote work), as one
 * list of facts that every app shows the same way: `answers: [{ key, label, value, helper_only }]`. The words are written
 * here once; an answer nobody gave isn't in the list.
 *
 * Some of it is about people and places: who is cared for, how to get in, where to pick up. The poster, whoever manages a
 * business's tasks and the picked helper read those; everybody else reads that there is more for the helper who is picked,
 * and what one needs to decide: how many, how heavy, which hours.
 */

/** The parts of the stored answers that only the poster's side and the picked helper read. */
const PRIVATE_ANSWERS = {
  care_details: ['agesOrDetails', 'specialNeeds', 'emergencyNotes', 'preferredHelperId'],
  logistics_details: ['accessInstructions'],
  event_details: ['venueDetails'],
  urgent_details: ['roadsideVehicleNotes'],
};
function hidePrivateAnswers(shown) {
  for (const [field, keys] of Object.entries(PRIVATE_ANSWERS)) {
    if (!shown[field] || typeof shown[field] !== 'object') continue;
    const open = Object.fromEntries(Object.entries(shown[field]).filter(([key]) => !keys.includes(key)));
    shown[field] = Object.keys(open).length ? open : null;
  }
}

const CARE = { child: ['child', 'children'], pet: ['pet', 'pets'], elder: ['older adult', 'older adults'] };
const STAIRS = { few_steps: 'A few steps', multiple_flights: 'More than one flight' };
const EVENTS = { party: 'Party', wedding: 'Wedding', corporate: 'Company event', community: 'Community event' };
const ROLES = { setup: 'Setting up', serving: 'Serving', bartending: 'Bartending', cleanup: 'Cleaning up', general: 'General help' };
const DELIVERABLES = { document: 'A document', design: 'A design', code: 'Code', video: 'A video' };

const words = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const list = (value) => (Array.isArray(value) ? value.map(words).filter(Boolean).join(', ') || null : null);
const number = (value, from = 1) => (Number.isFinite(Number(value)) && Number(value) >= from ? String(Number(value)) : null);
const needed = (value) => (value === true ? 'Needed' : null);

const DAY = { weekday: 'short', month: 'short', day: 'numeric' };
const TIME = { hour: 'numeric', minute: '2-digit' };
function at(value, timeZone, options) {
  try {
    return new Date(value).toLocaleString('en-US', { timeZone, ...options });
  } catch {
    return new Date(value).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', ...options });
  }
}
/** "Fri, Jan 8, 5:00 PM to 10:00 PM", by the task's own clock. */
function shift(start, end, timeZone) {
  const zone = words(timeZone) || 'America/Los_Angeles';
  const whole = { ...DAY, ...TIME };
  if (start && end) return `${at(start, zone, whole)} to ${at(end, zone, TIME)}`;
  if (start) return `From ${at(start, zone, whole)}`;
  return end ? `Until ${at(end, zone, whole)}` : null;
}
/** One thing to buy or carry. Without a name it says what else is known of it; null only when that is nothing. */
function item(one) {
  const name = words(one.name);
  const cap = words(String(one.budgetCap ?? ''));
  const store = words(one.preferredStore);
  const more = [words(one.notes), cap && `up to $${cap.replace('$', '')}`, store && `from ${store}`].filter(Boolean).join(', ');
  if (!name) return more ? more[0].toUpperCase() + more.slice(1) : null;
  return more ? `${name} (${more})` : name;
}
const lines = (values) => values.filter(Boolean).join('\n') || null;

/** Every answer of a task's row, those for the helper alone marked. */
function answersOf(gig) {
  const care = gig.care_details || {};
  const move = gig.logistics_details || {};
  const event = gig.event_details || {};
  const remote = gig.remote_details || {};
  const cared = CARE[care.careType];
  const people = Number(care.count) || 1;
  const toolsToBring = [move.toolsNeeded, gig.required_tools].filter(Array.isArray).flat();
  return [
    ['scope', 'Scope of work', words(gig.scope_description)],
    ['care', 'Care for', cared ? `${people} ${cared[people === 1 ? 0 : 1]}` : null],
    ['care_about', 'About them', words(care.agesOrDetails), true],
    ['care_needs', 'Special needs', words(care.specialNeeds), true],
    ['care_language', 'Language', words(care.languagePreference)],
    ['care_emergency', 'In an emergency', words(care.emergencyNotes), true],
    ['people', 'People needed', number(move.workerCount, 2)],
    ['vehicle', 'Vehicle', move.vehicleNeeded === true ? words(move.vehicleType) || 'Needed' : null],
    ['tools', 'Tools needed', list(toolsToBring)],
    ['stairs', 'Stairs', STAIRS[move.stairsInfo] || null],
    ['heavy', 'Heavy lifting', move.heavyLifting === true ? 'Yes' : null],
    ['pets', 'Pets there', move.petsOnProperty === true ? 'Yes' : null],
    ['access', 'How to get in', lines([words(move.accessInstructions), words(gig.access_notes)]), true],
    ['pickup', 'Pick up at', words(gig.pickup_address), true],
    ['pickup_notes', 'At the pickup', words(gig.pickup_notes), true],
    ['items', 'Items', lines((normalizeGigItems(gig.items) || []).map(item))],
    ['dropoff', 'Drop off at', words(gig.dropoff_address), true],
    ['dropoff_notes', 'At the drop-off', words(gig.dropoff_notes), true],
    ['proof', 'A photo when it’s done', needed(gig.delivery_proof_required)],
    ['event', 'Event', EVENTS[event.eventType] || null],
    ['role', 'What to do there', ROLES[event.roleType] || null],
    ['shift', 'Hours', shift(event.shiftStart, event.shiftEnd, gig.time_zone)],
    ['guests', 'Guests', number(event.guestCount)],
    ['dress', 'Dress code', words(event.dressCode)],
    ['venue', 'At the venue', words(event.venueDetails), true],
    ['vehicle_there', 'About the vehicle', words(gig.urgent_details?.roadsideVehicleNotes), true],
    ['deliverable', 'What to hand in', DELIVERABLES[remote.deliverableType] || null, true],
    ['format', 'File format', words(remote.fileFormat), true],
    ['revisions', 'Revisions included', remote.deliverableType || remote.fileFormat ? number(remote.revisionCount) : null, true],
    ['remote_zone', 'Time zone', words(remote.timezone), true],
    ['call', 'A call or meeting', needed(remote.meetingRequired), true],
    ['due', 'Due', remote.dueDate ? at(remote.dueDate, 'UTC', DAY) : null, true],
    ['license', 'License', gig.requires_license === true ? words(gig.license_type) || 'Needed' : null],
    ['insurance', 'Insurance', needed(gig.requires_insurance)],
    ['special', 'Special instructions', words(gig.special_instructions), true],
  ].filter(([, , value]) => value).map(([key, label, value, helperOnly = false]) => ({ key, label, value, helper_only: helperOnly }));
}

/**
 * The list for one reader, and the line under it. `partOfIt`: the poster's side or the picked helper; `poster`: the poster's
 * side. Once a task is taken strangers read none of it, as with the rest of its arrangement.
 */
function listFor(gig, { partOfIt, poster }) {
  const all = answersOf(gig);
  const more = all.some((one) => one.helper_only);
  if (partOfIt) return { answers: all, answers_note: poster && more ? 'Only you and the helper you pick read what has a lock.' : null };
  if (gig.accepted_by) return { answers: [], answers_note: null };
  return { answers: all.filter((one) => !one.helper_only), answers_note: more ? 'The helper who is picked reads more here.' : null };
}

/**
 * For two people who aren't booked yet (services/gig/bookAgain.js): what anybody reads of a task, and never what only the picked
 * helper does, such as the addresses and how to get in. The things to buy or carry aren't a line here: they come as `items`.
 */
const openAnswers = (gig) => answersOf(gig).filter((one) => !one.helper_only && one.key !== 'items');

// `Gig.items` is jsonb. Older writers stored it as a JSON string ('[]' or '[{…}]'), which clients
// reading an array can't decode. Serve the array: a string that holds one is parsed, and any other
// value is served as no items. A missing or null value is left as it is. Of each item only what its form asks: an edit used to
// keep any other field too.
const ITEM = ['name', 'notes', 'budgetCap', 'preferredStore'];
function normalizeGigItems(items) {
  if (items == null) return items;
  let rows = items;
  if (typeof items === 'string') {
    try { rows = JSON.parse(items); } catch { return []; }
  }
  if (!Array.isArray(rows)) return [];
  return rows.filter((one) => one && typeof one === 'object' && !Array.isArray(one))
    .map((one) => Object.fromEntries(ITEM.filter((key) => one[key] !== undefined).map((key) => [key, one[key]])));
}

module.exports = { hidePrivateAnswers, listFor, openAnswers, normalizeGigItems };
