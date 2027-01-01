/**
 * Group chats people start themselves (ChatRoom type 'group'): starting one, its name, who is in it, closing it.
 *
 * Anyone in a group names it and adds people; its owner removes people and closes it. Someone adds only their own
 * connections and the people in their homes, and nobody who has blocked, or is blocked by, someone in the group. When
 * the owner leaves, whoever has been in it longest is the owner. The rules are decided in the database
 * (supabase/migrations/20261224230000_group_chats.sql), each in one step with the room locked; this file says them in
 * words. The room hears each change from the line it leaves in the chat (metadata.group_event), as it hears a message.
 *
 * Behind the switch `group_chats`: starting, naming and adding. Leaving, removing and closing always work.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const { isFeatureEnabled } = require('./featureFlagService');
const { loadChatPeople } = require('./chatPeople');
const { lookAs } = require('../utils/shownNames');
const { readChatParticipants } = require('./chatSync');

const SWITCH = 'group_chats';
/** The most people in a group, its owner included. */
const GROUP_LIMIT = 200;
const NAME_LIMIT = 100;

const refuse = (status, code, message, extra) => Object.assign(new Error(message), { status, code, extra });
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

const canStart = (user) => isFeatureEnabled(SWITCH, { id: user.id, role: user.role || null });

async function requireSwitch(user) {
  if (!await canStart(user)) throw refuse(404, 'NOT_FOUND', 'Not found');
}

/** One line of text, or null when nothing is left of it. */
function cleanName(value) {
  const name = String(value ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();
  return name ? Array.from(name).slice(0, NAME_LIMIT).join('').trim() : null;
}

/** "Priya", "Priya and Sam", "Priya, Sam and Ana", "Priya, Sam and 4 others". */
function listed(names) {
  if (names.length <= 1) return names[0] || 'someone';
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
}

async function namesOf(userIds) {
  const people = await loadChatPeople(userIds);
  return userIds.map((id) => people.get(String(id))?.displayName || 'someone');
}

/** The names a line kept in the chat gives them: everyone in the group reads it, later members too, so as strangers do. */
const namesForAll = (userIds) => lookAs(null, () => namesOf(userIds));

async function change(name, args) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  if (error) throw error;
  if (data?.ok) return data;
  const ids = data?.user_ids || [];
  switch (data?.reason) {
    case 'NOT_A_GROUP': throw refuse(403, 'NOT_A_GROUP_CHAT', 'Only a group chat can be changed this way.');
    case 'NOT_MEMBER': throw refuse(403, 'NOT_IN_GROUP', "You're not in this group.");
    case 'NOT_OWNER': throw refuse(403, 'NOT_GROUP_OWNER', "Only the group's owner can do that.");
    case 'CLOSED': throw refuse(403, 'ROOM_INACTIVE', 'This group was closed.');
    case 'NOBODY': throw refuse(400, 'GROUP_NEEDS_PEOPLE', 'Choose at least one person.');
    case 'FULL': throw refuse(409, 'GROUP_FULL', `A group can have up to ${GROUP_LIMIT} people.`, { limit: GROUP_LIMIT });
    case 'TAKEN': throw refuse(409, 'GROUP_EXISTS', "That didn't work. Please try again.");
    // Not named: whoever these ids belong to, they aren't this person's to ask about.
    case 'NOT_ALLOWED': throw refuse(403, 'GROUP_PEOPLE_NOT_ALLOWED', 'You can add your connections and the people in your home.', { user_ids: ids });
    // Their own connections, by name. Never why: a block is between the two people it is between.
    case 'BLOCKED': throw refuse(403, 'GROUP_PEOPLE_UNAVAILABLE', `${listed(await namesOf(ids))} can't be added to this group.`, { user_ids: ids });
    case 'REMOVED': throw refuse(403, 'GROUP_PEOPLE_REMOVED', `Only the group's owner can add ${listed(await namesOf(ids))} back.`, { user_ids: ids });
    default: throw new Error(`Unexpected answer from ${name}`);
  }
}

async function readRoom(roomId) {
  const { data, error } = await supabaseAdmin.from('ChatRoom').select('*').eq('id', roomId).single();
  if (error) throw error;
  return data;
}

/** `roomId`: chosen by the app, so asking again after a lost answer finds the same group. */
async function start({ user, roomId, name, description = null, memberIds }) {
  await requireSwitch(user);
  if (user.accountType && user.accountType !== 'individual') throw refuse(403, 'GROUP_NOT_AVAILABLE', "This account can't start a group.");
  const cleaned = cleanName(name);
  if (!cleaned) throw refuse(400, 'GROUP_NEEDS_NAME', 'Give the group a name.');
  const done = await change('create_group_chat', {
    p_room: roomId, p_actor: user.id, p_name: cleaned, p_description: description || null, p_members: memberIds, p_limit: GROUP_LIMIT,
  });
  return { room: await readRoom(roomId), again: Boolean(done.again), memberCount: done.member_count || (await readChatParticipants([roomId], 'user_id')).length };
}

/** Answers the ids that were added; whoever was in already is left out. */
async function add({ user, roomId, memberIds }) {
  await requireSwitch(user);
  const wanted = [...new Set(memberIds.map((id) => String(id).toLowerCase()))];
  const { data: present, error } = await supabaseAdmin.from('ChatParticipant').select('user_id')
    .eq('room_id', roomId).eq('is_active', true).in('user_id', wanted);
  if (error) throw error;
  const newcomers = wanted.filter((id) => !(present || []).some((row) => same(row.user_id, id)));
  const done = await change('add_group_chat_members', {
    p_room: roomId, p_actor: user.id, p_members: wanted, p_limit: GROUP_LIMIT, p_line: `added ${listed(await namesForAll(newcomers))}`,
  });
  return { added: done.added, memberCount: done.member_count };
}

/** The person themselves leaves; anyone else is removed, by the owner. */
async function remove({ userId, roomId, memberId }) {
  const leaving = same(userId, memberId);
  return change('remove_group_chat_member', {
    p_room: roomId, p_actor: userId, p_member: memberId,
    p_line: leaving ? 'left the group' : `removed ${(await namesForAll([memberId]))[0]}`,
  });
}

async function rename({ user, roomId, name, description }) {
  await requireSwitch(user);
  const cleaned = name === undefined ? null : cleanName(name);
  if (name !== undefined && !cleaned) throw refuse(400, 'GROUP_NEEDS_NAME', 'Give the group a name.');
  await change('rename_group_chat', { p_room: roomId, p_actor: user.id, p_name: cleaned, p_description: description ?? null });
  return readRoom(roomId);
}

const close = ({ userId, roomId }) => change('close_group_chat', { p_room: roomId, p_actor: userId });

/** The people this person may add, by name; with a group of theirs, those already in it come last, marked. */
async function people({ user, roomId = null }) {
  await requireSwitch(user);
  const { data: ids, error } = await supabaseAdmin.rpc('group_chat_people', { p_user: user.id });
  if (error) throw error;
  const inGroup = new Set(roomId ? (await readChatParticipants([roomId], 'user_id')).map((row) => String(row.user_id)) : []);
  if (roomId && !inGroup.has(String(user.id))) throw refuse(403, 'NOT_IN_GROUP', "You're not in this group.");
  const named = await loadChatPeople(ids || [], { required: true });
  return {
    limit: GROUP_LIMIT,
    people: [...named.values()].map((person) => ({
      id: person.id, name: person.displayName, username: person.handle || null, avatar_url: person.avatarUrl || null,
      in_group: inGroup.has(String(person.id)),
    })).sort((a, b) => a.in_group - b.in_group || String(a.name).localeCompare(String(b.name), 'en', { sensitivity: 'base' })),
  };
}

/**
 * "added Milo L." is written once for everybody in the group; to Milo it says "added you". The words for this reader, or null when they stay.
 * With several people: "added you and 2 others".
 */
function addedYou(message, viewerId) {
  const { group_event: event, user_ids: ids } = message?.metadata || {};
  if (!viewerId || (message.message_type ?? message.type) !== 'system' || event !== 'added' || !Array.isArray(ids) || !ids.some((id) => same(id, viewerId))) return null;
  const others = ids.length - 1;
  return others ? `added you and ${others} other${others === 1 ? '' : 's'}` : 'added you';
}

/** The same for the Messages list, whose page carries a line's words alone: the rooms whose last line says that this person was added. */
async function addedYouLines(entries, viewerId) {
  const last = new Map(entries.filter((entry) => entry.room?.type === 'group' && entry.last_message?.type === 'system'
    && /^added /.test(entry.last_message.message || '')).map((entry) => [String(entry.room.id), Date.parse(entry.last_message_at)]));
  if (!last.size) return new Map();
  const { data, error } = await supabaseAdmin.from('ChatMessage').select('room_id, type, metadata, created_at').in('room_id', [...last.keys()])
    .eq('type', 'system').contains('metadata', { group_event: 'added', user_ids: [viewerId] });
  // Without it the line keeps the words everybody reads.
  if (error) return new Map();
  return new Map(data.filter((row) => Date.parse(row.created_at) === last.get(String(row.room_id))).map((row) => [String(row.room_id), addedYou(row, viewerId)]));
}

/**
 * A group's last line as the Messages list shows it, with who wrote it: "Maria: See you at six", "Maria started the group",
 * "You: On my way". `text`: the line as any chat's list shows it. Someone whose name can't be read is left out.
 */
function listLine({ text, type, writerId, viewerId, people }) {
  if (!text) return text;
  const first = same(writerId, viewerId) ? 'You' : people.get(String(writerId))?.displayName?.trim().split(/\s+/)[0];
  if (!first) return text;
  // As the chat words a line about the group: it begins where a name should be.
  return type === 'system' ? (/^[a-z]/.test(text) ? `${first} ${text}` : text) : `${first}: ${text}`;
}

/** What a group's own page needs, for someone in it: how many people, the most there can be, and what they may do. */
async function forViewer({ user, room, participants }) {
  const active = participants.filter((person) => person.is_active !== false);
  const me = active.find((person) => same(person.user_id, user.id));
  const open = room.is_active !== false && Boolean(me);
  const switchOn = open && await canStart(user).catch(() => false);
  return {
    limit: GROUP_LIMIT,
    member_count: active.length,
    role: me?.role || null,
    can_rename: switchOn,
    can_add: switchOn && active.length < GROUP_LIMIT,
    can_remove: open && me.role === 'owner',
    can_close: open && me.role === 'owner',
    can_leave: Boolean(me),
  };
}

module.exports = { GROUP_LIMIT, NAME_LIMIT, start, add, remove, rename, close, people, forViewer, addedYou, addedYouLines, listLine };
