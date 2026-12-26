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
  // Whoever decides about somebody who asks to join, rent or manage a home, or has a place in it, reads who it is.
  askingForAHome: true,
  // A card or a letter keeps the name its sender signs with.
  signedMail: true,
  // A business reads the name on what the person made with it: a booking, a quote, a named invoice.
  madeWithABusiness: true,
});

const KEPT_MS = 30 * 1000;
const STALE_MS = 2 * 60 * 1000; // until then an older answer is used once more, while it is read again
const FAILED_MS = 5 * 1000; // a read that failed isn't asked again by every request
const PATIENCE_MS = 400; // a request waits this long to learn whom its person knows; later, it is a stranger's
const MOST_KEPT = 5000;
const BATCH = 50;
const PAGE = 1000; // the most rows one read answers
const looking = new AsyncLocalStorage();
const kept = new Map(); // looker's id → { at, failed, people: Promise<Set<string>> }

const tidy = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const NO_NAME = 'Pantopus member'; // what somebody without a name goes by: nothing to shorten
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;

/** The words of a name without "Jr." and the like at its end. */
function nameWords(name) {
  const words = tidy(name).split(' ').filter(Boolean);
  while (words.length > 2 && SUFFIX.test(words[words.length - 1])) words.pop();
  return words;
}

/** "Lena Hart" and "Lena Hart Jr." → "Lena H."; one word, or one with a single letter after it, stays. */
function shortName(name) {
  if (tidy(name) === NO_NAME) return NO_NAME;
  const words = nameWords(name);
  if (words.length < 2) return words[0] || '';
  const last = words[words.length - 1].replace(/[^\p{L}\p{N}]/gu, '');
  if (words.length === 2 && Array.from(words[1]).length === 1) return words.join(' ');
  return last ? `${words[0]} ${Array.from(last)[0].toUpperCase()}.` : words[0];
}

/**
 * Whether somebody wrote this shown name themself: it isn't the copy of their account's name (upper case and spaces aside).
 * `account` is the row it stands beside; where its names weren't read nothing can be told, and the name counts as the copy.
 */
function isWritten(name, account) {
  if (!account || ['name', 'first_name', 'last_name'].every((key) => account[key] === undefined)) return false;
  const same = (value) => tidy(value).toLowerCase();
  const parts = [account.first_name, account.middle_name, account.last_name];
  const names = [account.name, parts.filter(Boolean).join(' '), [parts[0], parts[2]].filter(Boolean).join(' '), parts[0]].map(same);
  return !names.filter(Boolean).includes(same(name));
}

/** The people whose whole name each of these may read: their connections and their household. Never rejects: nobody on a failed read. */
function knownToEach(lookerIds) {
  const ids = [...new Set(lookerIds.map(String))];
  const older = new Map();
  const missing = ids.filter((id) => {
    const known = kept.get(id);
    const age = known ? Date.now() - known.at : Infinity;
    if (known && !known.failed && age >= KEPT_MS && age < STALE_MS) older.set(id, known.people);
    return age >= (known?.failed ? FAILED_MS : KEPT_MS);
  });
  for (let from = 0; from < missing.length; from += BATCH) {
    const batch = missing.slice(from, from + BATCH);
    const entry = { at: Date.now(), failed: false };
    const read = readKnown(batch).catch((error) => {
      entry.failed = true;
      logger.warn('names.known_people_unread', { error: error.message });
      return new Map();
    });
    entry.of = (id) => read.then((people) => people.get(id) || new Set());
    for (const id of batch) {
      kept.delete(id);
      kept.set(id, Object.assign(Object.create(entry), { people: entry.of(id) }));
    }
  }
  const answers = ids.map((id) => older.get(id) || kept.get(id).people);
  while (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value);
  return Promise.all(answers).then((sets) => new Map(ids.map((id, i) => [id, sets[i]])));
}

const peopleKnownTo = async (lookerId) => (await knownToEach([lookerId])).get(String(lookerId));

async function readKnown(ids) {
  // Required here: both read through modules that name people themselves.
  /* eslint-disable global-require */
  const supabaseAdmin = require('../config/supabaseAdmin');
  const { householdsOf } = require('./visibilityPolicy');
  /* eslint-enable global-require */
  const known = new Map(ids.map((id) => [id, new Set()]));
  const connections = async () => {
    const list = `(${ids.join(',')})`;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabaseAdmin.from('Relationship').select('requester_id, addressee_id').eq('status', 'accepted')
        .or(`requester_id.in.${list},addressee_id.in.${list}`).order('id').range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      for (const row of data || []) {
        known.get(String(row.requester_id))?.add(String(row.addressee_id));
        known.get(String(row.addressee_id))?.add(String(row.requester_id));
      }
      if (!data || data.length < PAGE) return;
    }
  };
  const [households] = await Promise.all([householdsOf(ids), connections()]);
  for (const [id, people] of households) for (const person of people) known.get(id)?.add(person);
  return known;
}

/** After a connection or a household changed: the next look reads it again. On this server only; elsewhere within STALE_MS. */
function forgetKnown(...ids) {
  for (const id of ids) if (id) kept.delete(String(id));
}

/** What `promise` answers, or `instead` when it takes longer than `ms`; the promise goes on. */
function within(ms, promise, instead) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, instead); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * Runs `work` with these people looking, and answers what it answers: one person's id, a list for words that several people
 * get alike (a whole name then shows only if every one of them may read it), or null for somebody signed out.
 */
async function lookAs(lookers, work) {
  const ids = [...new Set([].concat(lookers || []).filter(Boolean).map(String))];
  if (!ids.length) return seeingWhole([], work);
  const known = await within(PATIENCE_MS, knownToEach(ids), null);
  return looking.run({ seesWhole: (personId) => ids.every((id) => id === personId || known?.get(id)?.has(personId)) }, work);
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
 * they wrote for themself, a user name they chose, their tagline and the place they show. The last name counts only typed
 * whole, together with the first name: found by "Lena Ha", "Lena H." could be read out letter by letter.
 *
 * The search index asks the same of its own rows (person_search, supabase/migrations/20261229050400); this is asked again
 * of the rows as they are now, and where there is no index.
 *
 * @param {object} person - `account` (name, first_name, middle_name, last_name, username, account_type) and `profile`
 *   (display_name, handle, tagline, public_*), as far as they were read
 */
function mayFind(personId, typed, { account = {}, profile = null } = {}) {
  if (account.account_type === 'business' || seesWhole(personId)) return true;
  const asked = wordsOf(typed);
  if (!asked.length) return true;
  const joined = [account.first_name, account.middle_name, account.last_name].map(tidy).filter(Boolean).join(' ');
  const written = tidy(profile?.display_name);
  const wholes = [tidy(account.name), joined, written && !isWritten(written, account) ? written : '']
    .filter(Boolean).map((name) => wordsOf(nameWords(name).join(' ')));
  const typedWhole = (words) => words.length > 1 && asked.includes(words[0]) && asked.includes(words[words.length - 1])
    && asked.every((word) => words.includes(word) || SUFFIX.test(word));
  if (wholes.some(typedWhole)) return true;
  const lastNames = new Set(wholes.filter((words) => words.length > 1).map((words) => words[words.length - 1]));
  const shown = [
    ...wordsOf(shortName(account.name || joined)),
    ...wordsOf(account.first_name).filter((word) => !lastNames.has(word)),
    ...(written && isWritten(written, account) ? wordsOf(written) : []),
    ...[profile?.handle, account.username].map(chosenUsernameOrNull).filter(Boolean).flatMap((name) => [name.toLowerCase(), ...wordsOf(name)]),
    ...wordsOf(profile?.tagline),
    ...(profile?.show_neighborhood === true
      ? wordsOf([profile.public_city, profile.public_state, profile.public_neighborhood].filter(Boolean).join(' ')) : []),
  ];
  return asked.every((word) => shown.some((one) => one.includes(word) || (word.length >= 4 && one.length >= 4 && closeTo(word, one))));
}

module.exports = {
  WHOLE_ANYWAY, mayFind, isWritten, shortName, shownName, seesWhole, lookAs, seeingWhole, namingFor, knownToEach, peopleKnownTo, forgetKnown,
};
