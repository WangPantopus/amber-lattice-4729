/**
 * Whose whole name is shown to whom (founder, December 26, 2026): "Strangers see 'Lena H.'; the whole name only for
 * connections and the household."
 *
 * One rule, asked by every place that names a person:
 *   - The person themself, their connections and the people they live with read the whole name. Everybody else, somebody
 *     signed out too, reads the first name and the last initial.
 *   - A name somebody wrote for themself (their Local Profile's, where it differs from the account's) stays as written:
 *     only the copy of the account's whole name is shortened. Businesses, Beacons and made-up names never come here.
 *   - Who is looking is known for the length of a request (`lookAs`, called by middleware/verifyToken and optionalAuth).
 *     A notice, a push or an email is read by the one it goes to, not by the one who caused it: make its words inside
 *     `namingFor(recipientId, personId, …)`; services/chatPeople.js `nameFor` gives just the name. Where nobody is known to look, and when the look at who knows whom fails, it is a stranger.
 *   - Something the same for several people (a line in a group chat, a notice to a team) carries the whole name only if
 *     every one of them may read it: `lookAs([ids], …)`.
 *
 * Three uses show the whole name to somebody who is neither. Each is one line in WHOLE_ANYWAY, asked by name.
 */

const { AsyncLocalStorage } = require('async_hooks');
const logger = require('./logger');
const { chosenUsernameOrNull } = require('./personalUsername');

const WHOLE_ANYWAY = Object.freeze({
  // Whoever decides about somebody who asks to join, rent or manage a home reads who it is.
  askingForAHome: true,
  // A card or a letter keeps the name its sender signs with.
  signedMail: true,
  // A business reads the name on what the person made with it: a booking, a quote, a named invoice.
  madeWithABusiness: true,
});

const KEPT_MS = 30 * 1000;
const MOST_KEPT = 5000;
const looking = new AsyncLocalStorage();
const kept = new Map(); // looker's id → { at, people: Promise<Set<string>> }

const tidy = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** "Lena Hart" and "Lena Hart Jr." → "Lena H."; one word, or one with a single letter after it, stays. */
function shortName(name) {
  const words = tidy(name).split(' ');
  while (words.length > 2 && /^(jr|sr|ii|iii|iv)\.?$/i.test(words[words.length - 1])) words.pop();
  if (words.length < 2) return words[0] || '';
  if (words.length === 2 && Array.from(words[1]).length === 1) return words.join(' ');
  const last = words[words.length - 1].replace(/[^\p{L}\p{N}]/gu, '');
  return last ? `${words[0]} ${Array.from(last)[0].toUpperCase()}.` : words[0];
}

/** The people whose whole name `lookerId` may read: their connections and their household. Never throws: nobody on a failed read. */
function peopleKnownTo(lookerId) {
  const id = String(lookerId);
  const known = kept.get(id);
  if (known && Date.now() - known.at < KEPT_MS) return known.people;
  const entry = { at: Date.now() };
  entry.people = readKnown(id).catch((error) => {
    if (kept.get(id) === entry) kept.delete(id);
    logger.warn('names.known_people_unread', { error: error.message });
    return new Set();
  });
  kept.delete(id);
  kept.set(id, entry);
  while (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value);
  return entry.people;
}

async function readKnown(id) {
  // Required here: both read through modules that name people themselves.
  /* eslint-disable global-require */
  const supabaseAdmin = require('../config/supabaseAdmin');
  const { householdOf } = require('./visibilityPolicy');
  /* eslint-enable global-require */
  const [connections, household] = await Promise.all([
    supabaseAdmin.from('Relationship').select('requester_id, addressee_id').eq('status', 'accepted')
      .or(`requester_id.eq.${id},addressee_id.eq.${id}`).limit(5000),
    householdOf(id),
  ]);
  if (connections.error) throw new Error(connections.error.message);
  return new Set([
    ...(connections.data || []).map((row) => String(String(row.requester_id) === id ? row.addressee_id : row.requester_id)),
    ...household.map(String),
  ]);
}

/** After a connection or a household changed: the next look reads it again. On this server only; elsewhere within KEPT_MS. */
function forgetKnown(...ids) {
  for (const id of ids) if (id) kept.delete(String(id));
}

/**
 * Runs `work` with these people looking, and answers what it answers: one person's id, a list for words that several people
 * get alike (a whole name then shows only if every one of them may read it), or null for somebody signed out.
 */
async function lookAs(lookers, work) {
  const ids = [...new Set([].concat(lookers || []).filter(Boolean).map(String))];
  const known = await Promise.all(ids.map(peopleKnownTo));
  const seenBy = ids.map((id, i) => (personId) => id === personId || known[i].has(personId));
  return looking.run({ seesWhole: (personId) => ids.length > 0 && seenBy.every((sees) => sees(personId)) }, work);
}

/** Runs `work` for somebody who knows exactly these people: for a preview of how others read a page. */
function seeingWhole(ids, work) {
  const people = new Set((ids || []).filter(Boolean).map(String));
  return looking.run({ seesWhole: (personId) => people.has(personId) }, work);
}

/**
 * Runs `work` that names one person in words that go to `readers` (an id, or several who get the same words; nobody for an
 * address without an account). Read again now, since a notice often tells the very thing that changed who knows whom, and
 * from the side of the person named, so it is one look however many readers there are.
 */
async function namingFor(readers, personId, work) {
  const id = String(personId || '');
  const ids = [].concat(readers || []).filter(Boolean).map(String);
  if (id) forgetKnown(id);
  const people = id && ids.length ? await peopleKnownTo(id) : new Set();
  const whole = ids.length > 0 && ids.every((one) => one === id || people.has(one));
  return seeingWhole(whole ? [id] : [], work);
}

/** Whether whoever is looking now may read this person's whole name. */
function seesWhole(personId) {
  return Boolean(personId && looking.getStore()?.seesWhole(String(personId)));
}

/**
 * The name to show for a person. `name` is the one they go by; `chosen` says they wrote it themself (it isn't the copy of
 * the account's). `because` names one of WHOLE_ANYWAY.
 */
function shownName(personId, name, { chosen = false, because = null } = {}) {
  if (chosen || (because && WHOLE_ANYWAY[because]) || seesWhole(personId)) return tidy(name);
  return shortName(name);
}

/** "Zoë O'Neil" → ["zoe", "oneil"]. */
const wordsOf = (value) => tidy(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’.]/g, '')
  .split(/[^\p{L}\p{N}_]+/u).filter(Boolean);

/** One letter wrong, missing, too many or two swapped. */
function closeTo(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const rest = (x, y) => a.slice(i + x) === b.slice(i + y);
  return rest(1, 1) || rest(1, 0) || rest(0, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(2, 2));
}

/**
 * Whether what was typed may find this person for whoever is looking. Their connections and household find them by any
 * part of the name, as ever. A stranger finds them by what a stranger is shown: the first name, the last initial, a name
 * they wrote for themself, a user name they chose. The last name counts only typed whole, together with the first name:
 * found by "Lena Ha", "Lena H." could be read out letter by letter.
 *
 * @param {object} person - `account` (name, first_name, middle_name, last_name, username, account_type) and `profile`
 *   (display_name, handle), as far as they were read
 */
function mayFind(personId, typed, { account = {}, profile = null } = {}) {
  if (account.account_type === 'business' || seesWhole(personId)) return true;
  const asked = wordsOf(typed);
  if (!asked.length) return true;
  const whole = tidy(account.name) || [account.first_name, account.middle_name, account.last_name].map(tidy).filter(Boolean).join(' ');
  const parts = wordsOf(whole);
  if (parts.length > 1 && asked.every((word) => parts.includes(word)) && asked.includes(parts[0]) && asked.includes(parts[parts.length - 1])) return true;
  const written = tidy(profile?.display_name);
  const shown = [
    ...wordsOf(shortName(whole)),
    ...(written && written !== whole ? wordsOf(written) : []),
    ...[profile?.handle, account.username].map(chosenUsernameOrNull).filter(Boolean).map((name) => name.toLowerCase()),
  ];
  return asked.every((word) => shown.some((one) => one.includes(word) || (word.length >= 4 && one.length >= 4 && closeTo(word, one))));
}

module.exports = { WHOLE_ANYWAY, mayFind, shortName, shownName, seesWhole, lookAs, seeingWhole, namingFor, peopleKnownTo, forgetKnown };
