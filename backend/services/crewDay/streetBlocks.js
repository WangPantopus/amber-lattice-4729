/**
 * A street's offers across a block (docs/product/crew-day/README.md): what a home reads of a crew it blocked, or that blocked it.
 *
 *  - That crew's offers aren't there for this person alone: not in the list, the comparison, the counts or the sentences, and its offer's id names nothing.
 *  - Nobody is told, neither the crew nor the neighbors. Everybody else reads the street as before.
 *  - A choice made before the block is lifted as long as the day isn't open: the street can choose again. Once the day is open it stands, for the other homes.
 *  - A word for that crew doesn't count any more. For the others that shows at the fixed times only, like every such number (./publicly.js).
 *  - Visits go by their own rules: a block ends none.
 *
 * Blocks are read from the database each time, in both directions, never from what a server remembers.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const publicly = require('./publicly');
const store = require('./store');

const idOf = (id) => String(id || '').toLowerCase();
const pairOf = (person, crew) => `${idOf(person)}|${idOf(crew)}`;

/** The blocks between these people and these crews: { has(person, crew), since(person, crew) }, whoever blocked whom. */
async function between(people, crews) {
  const [persons, businesses] = [people, crews].map((list) => [...new Set(list.filter(Boolean).map(idOf))]);
  const found = new Map();
  if (persons.length && businesses.length) {
    const read = (person, crew) => store.inParts(persons, 50, (some) => supabaseAdmin.from('UserBlock').select('blocker_user_id, blocked_user_id, created_at').in(person, some).in(crew, businesses).limit(1000));
    const answers = await Promise.all([read('blocker_user_id', 'blocked_user_id'), read('blocked_user_id', 'blocker_user_id')]);
    for (const [i, { data, error }] of answers.entries()) {
      if (error) throw store.unavailable('street_blocks', error);
      for (const row of data) {
        const pair = i ? pairOf(row.blocked_user_id, row.blocker_user_id) : pairOf(row.blocker_user_id, row.blocked_user_id);
        if (!found.has(pair) || row.created_at < found.get(pair)) found.set(pair, row.created_at);
      }
    }
  }
  return { has: (person, crew) => found.has(pairOf(person, crew)), since: (person, crew) => found.get(pairOf(person, crew)) || null };
}
/** Whether there is a block between these two now. */
const across = async (person, crew) => Boolean(person) && (await between([person], [crew])).has(person, crew);

/** Whose blocks matter for these offers: whoever reads, whoever chose, and whoever gave a word. */
const peopleOf = (offers, rows, viewer = null) => [viewer, ...offers.map((o) => o.chosen_by), ...rows.filter((row) => row.recommends_id).map((row) => row.user_id)];

/** An offer whose choice was taken back, as it goes on: with the time it had, or ended. */
function unchosen(offer, now = Date.now()) {
  const still = Date.parse(offer.expires_at) > now;
  return { status: still ? 'pending' : 'expired', chosen_by: null, chosen_at: null, confirm_by: null, ...(still ? {} : { ended_at: new Date(now).toISOString() }) };
}
/** Chosen by a home that has a block with this crew, and not open yet. */
const isLifted = (offer, blocks) => offer.status === 'chosen' && blocks.has(offer.chosen_by, offer.business_user_id);
/** These offers as everybody reads them, also before the clock wrote it down. */
const afterBlocks = (offers, blocks) => offers.map((offer) => (isLifted(offer, blocks) ? { ...offer, ...unchosen(offer) } : offer));

/**
 * One street as this person reads it: { offers, rows, busy, lifted, story }. `offers`: without those of crews across a block. `rows`: everyone's interest rows, without
 * words that don't count any more. `busy`: a crew this person doesn't see was chosen, so the street can't choose now. `story`: without those crews.
 */
function forPerson({ request, offers, rows, story, viewer, blocks }) {
  const all = afterBlocks(offers, blocks);
  const crewOf = new Map(offers.map((o) => [String(o.id), o.business_user_id]));
  const at = publicly.lastTime(request.timezone);
  const counts = (row) => {
    const since = row.recommends_id && blocks.since(row.user_id, crewOf.get(String(row.recommends_id)));
    return !since || (idOf(row.user_id) !== idOf(viewer) && !publicly.before(since, at));
  };
  const hidden = (crew) => blocks.has(viewer, crew);
  const seen = all.filter((o) => !hidden(o.business_user_id));
  const without = (set) => new Set([...set].filter((crew) => !hidden(crew)));
  return {
    offers: seen, rows: rows.map((row) => (counts(row) ? row : { ...row, recommends_id: null })),
    busy: all.some((o) => o.status === 'chosen' && Date.parse(o.confirm_by) > Date.now() && hidden(o.business_user_id)), lifted: offers.some((o) => isLifted(o, blocks)),
    story: story && { ...story, told: without(story.told), passed: without(story.passed), offered: without(story.offered), started: new Map([...story.started].filter(([crew]) => !hidden(crew))) },
  };
}

module.exports = { between, across, peopleOf, unchosen, isLifted, afterBlocks, forPerson };
