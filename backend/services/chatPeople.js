/**
 * How a chat names the people in it: who wrote each message, who reacted, who is in the room.
 *
 * They go by the name the chat list gives them (routes/chats.js loadLocalIdentityMapForUsers): a
 * person by their Local Profile's name, handle and photo, the way neighbors see them on posts, tasks
 * and listings; a business, or anyone without a Local Profile, by the account as before. Only those
 * three change: `id` stays the account id the apps tell their own messages and profile links by, and
 * nothing else about the person (bio, locality, badges, counts) is added.
 *
 * Shared by routes/chats.js and socket/chatSocketio.js so the REST routes and the socket name people
 * the same way. Post comments (routes/posts.js) name their writers with it too, post and connection notices
 * (routes/posts.js, routes/relationships.js) the person who acted, and the Connections lists (routes/relationships.js)
 * and follower lists (routes/users.js, listedPerson below) the people in them.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { chosenUsernameOrNull } = require('../utils/personalUsername');
const { localDisplayNamesFrom } = require('../utils/identityProfiles');
const { shownName, seesWhole, namingFor, peopleKnownTo } = require('../utils/shownNames');
const {
  serializeLocalProfileForViewer,
  serializeUserAsLocalIdentity,
  isOwnName,
} = require('../serializers/identitySerializers');

// The people loadChatPeople named by their Local Profile; the rest go by the account (see reviewerRow).
const localProfilePeople = new WeakSet();
// Each person's name as their connections and household read it, and as a stranger does (utils/shownNames.js); `known`:
// they were read for somebody who may read the whole one.
const bothNames = new WeakMap(); // person → { whole, short, known }

/**
 * The people with these account ids, by id, each as a local identity. People it can't read are
 * left out (a read error leaves them all out), and callers name them as before. With `required`, a read error is
 * thrown instead: a conversation is read again rather than showing the account names a Local Profile hides.
 * `because` names one of shownNames.WHOLE_ANYWAY, where somebody who is neither a connection nor household reads the
 * whole name all the same. `asGiven` leaves every name whole, for a search to compare what was typed with; never sent.
 *
 * @param {string[]} userIds
 * @returns {Promise<Map<string, object>>} user id → identity
 */
async function loadChatPeople(userIds, { required = false, because = null, asGiven = false } = {}) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (ids.length === 0) return new Map();
  try {
    const { users, profiles } = await readPeople(ids);
    return chatPeopleFrom(users, profiles, { because, asGiven });
  } catch (error) {
    logger.warn('chat.people_lookup_error', { error: error.message });
    if (required) throw error;
    return new Map();
  }
}

/**
 * The name a notice, a push or an email gives a person, as `readers` may read it (utils/shownNames.js): the one it goes to,
 * several who get the same words, or null for an address that has no account. `fallback` when they can't be read.
 */
function nameFor(readers, personId, fallback = 'Someone', options = {}) {
  return namingFor(readers, personId, async () => (
    (await loadChatPeople([personId], options)).get(String(personId))?.displayName || fallback));
}

/**
 * loadChatPeople's people and localDisplayNames' names (utils/identityProfiles) from one read of the same accounts and
 * Local Profiles, for a list that shows both (the household on the Home dashboard). Throws on a read error, as
 * localDisplayNames does.
 *
 * @param {string[]} userIds
 * @returns {Promise<{ people: Map<string, object>, names: Map<string, string> }>}
 */
async function loadChatPeopleAndNames(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (ids.length === 0) return { people: new Map(), names: new Map() };
  const { users, profiles } = await readPeople(ids);
  return { people: chatPeopleFrom(users, profiles), names: localDisplayNamesFrom(users, profiles) };
}

// The accounts and Local Profiles of these people. Throws on a read error.
async function readPeople(ids) {
  const users = [];
  const profiles = [];
  // Room membership can exceed both the HTTP URL limit and PostgREST's row
  // cap. Keep identity reads bounded without dropping any member's profile.
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    // Together in one read: every message names its sender this way.
    const { data, error } = await supabaseAdmin
      .from('User')
      .select('id, username, name, first_name, middle_name, last_name, profile_picture_url, account_type, '
        + 'local:LocalProfile(user_id, handle, display_name, avatar_url)')
      .in('id', batch);
    if (error) throw error;
    for (const { local, ...user } of data || []) {
      users.push(user);
      profiles.push(...[].concat(local || []));
    }
  }
  return { users, profiles };
}

function chatPeopleFrom(users, profiles, { because = null, asGiven = false } = {}) {
  const profilesByUserId = new Map();
  for (const profile of profiles) profilesByUserId.set(String(profile.user_id), profile);
  const people = new Map();
  for (const user of users) {
    const profile = user.account_type === 'business' ? null : profilesByUserId.get(String(user.id));
    const person = profile
      ? serializeLocalProfileForViewer({
        id: user.id,
        user_id: user.id,
        handle: profile.handle,
        display_name: profile.display_name,
        avatar_url: profile.avatar_url,
        user,
      }, { asGiven: true })
      : serializeUserAsLocalIdentity(user, { asGiven: true });
    const whole = person.displayName;
    const chosen = isOwnName(user, whole);
    // Nobody is `null`'s connection: the name as a stranger reads it.
    bothNames.set(person, { whole, short: shownName(null, whole, { chosen }), known: user.account_type === 'business' || seesWhole(user.id) });
    if (!asGiven) person.displayName = shownName(user.id, whole, { chosen, because });
    if (profile) localProfilePeople.add(person);
    people.set(String(user.id), person);
  }
  return people;
}

/**
 * For something that goes to several people at once, each with the names they may read: answers a function that gives a
 * person of `people` as `readerId` reads them. Reads only whom these people know (kept: utils/shownNames.js).
 */
async function asEachReads(people) {
  const ids = [...new Set((people || []).filter((person) => bothNames.has(person)).map((person) => String(person.id)))];
  const known = new Map(await Promise.all(ids.map(async (id) => [id, await peopleKnownTo(id)])));
  return (person, readerId) => {
    const names = person && bothNames.get(person);
    if (!names) return person;
    const id = String(person.id);
    const reader = String(readerId || '');
    const displayName = reader === id || known.get(id)?.has(reader) ? names.whole : names.short;
    return displayName === person.displayName ? person : { ...person, displayName };
  };
}

// The last name of the account beside a shown name, only for whoever may read the whole one.
const lastNamesFor = (user, person) => (bothNames.get(person)?.known ? {}
  : Object.fromEntries(['middle_name', 'last_name'].filter((key) => user[key]).map((key) => [key, null])));

// A row whose person couldn't be read: its name by the same rule, a business's as it is.
function unreadRow(user) {
  if (!user?.id || user.account_type === 'business' || seesWhole(user.id)) return user;
  return { ...user, ...lastNamesFor(user, null), ...(user.name ? { name: shownName(user.id, user.name) } : {}) };
}

/** A person as a raw row (id, username, name, profile_picture_url), named the same way. */
function chatPersonRow(user, people) {
  const person = user?.id ? people.get(String(user.id)) : null;
  if (!person) return unreadRow(user);
  return { ...user, ...lastNamesFor(user, person), username: person.handle || null, name: person.displayName, profile_picture_url: person.avatarUrl || null };
}

/**
 * A review's writer as the account row a review list reads (id, username, name, first_name, last_name,
 * profile_picture_url), named the same way: someone with a Local Profile gets its handle, name and photo and no first
 * or last name, which belong to the private account. A business, anyone without a Local Profile and anyone `people`
 * lacks keep the row as it is. `id` stays the account id.
 */
function reviewerRow(user, people) {
  const person = user?.id ? people.get(String(user.id)) : null;
  if (!person) return unreadRow(user);
  // Without a Local Profile the account's row stands, its name by the same rule.
  if (!localProfilePeople.has(person)) return user.account_type === 'business' ? user : { ...user, ...lastNamesFor(user, person), ...(user.name ? { name: person.displayName } : {}) };
  return {
    ...user,
    username: person.handle || null,
    name: person.displayName,
    first_name: null,
    last_name: null,
    profile_picture_url: person.avatarUrl || null,
  };
}

/**
 * The area each of these people's Local Profiles shows, by account id: its public city and state while their
 * Neighborhood setting shows them to everyone, otherwise none (the rule the Connections lists, the Local Profile overlay
 * on profiles and user search follow). Businesses go by the account and get no entry. Throws on a failed read, so a
 * list fails rather than show what a Local Profile hides.
 */
async function loadLocalProfileAreas(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabaseAdmin
    .from('LocalProfile')
    .select('user_id, public_city, public_state, show_neighborhood, owner:user_id (account_type)')
    .in('user_id', ids);
  if (error) throw new Error(error.message);
  return new Map((data || [])
    .filter((profile) => profile.owner?.account_type !== 'business')
    .map((profile) => {
      const shown = profile.show_neighborhood === true;
      return [String(profile.user_id), {
        city: shown ? (profile.public_city || null) : null,
        state: shown ? (profile.public_state || null) : null,
      }];
    }));
}

/** What a list of people needs to show them as neighbors see them: their names and their Local Profiles' areas. */
async function loadListedPeople(userIds) {
  const [people, areas] = await Promise.all([loadChatPeople(userIds), loadLocalProfileAreas(userIds)]);
  return { people, areas };
}

/**
 * A person in a list of people (an account row with id, username, name, first_name, last_name, profile_picture_url,
 * city, state), as neighbors see them. Someone with a Local Profile goes by it: its name, handle and photo, only the
 * area it shows, and no first or last name, which belong to the private account. A business, or anyone without one,
 * goes by the account. Only a username the person chose is kept (a made-up one can show part of an email address).
 * Anyone `listed` lacks keeps the account row. `id` stays the account id.
 */
function listedPerson(user, { people, areas }) {
  const named = chatPersonRow(user, people);
  const row = named ? { ...named, username: chosenUsernameOrNull(named.username) } : named;
  const area = row?.id ? areas.get(String(row.id)) : null;
  return area ? { ...row, first_name: null, last_name: null, city: area.city, state: area.state } : row;
}

module.exports = {
  // The naming rule on rows already read (services/profilePage reads them in one database call).
  chatPeopleFrom,
  loadChatPeople,
  asEachReads,
  nameFor,
  loadChatPeopleAndNames,
  chatPersonRow,
  reviewerRow,
  loadListedPeople,
  listedPerson,
};
