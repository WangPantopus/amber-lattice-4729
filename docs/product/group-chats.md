# Group chats people start themselves

Founder, December 24, 2026: people start a group chat, name it whatever they like and rename it, add and remove people, and
close it for good. Up to 200 people. Everything is behind the switch `group_chats` (table `FeatureFlag`), off until the
founder has seen it. This page is the one list every app is checked against.

## The rules

| | Who |
|---|---|
| Start a group | Anyone with their own account, with at least one other person |
| Name it, rename it, add people | Anyone in it |
| Remove someone, close the group | Its owner: whoever started it |
| Leave | Anyone, the owner too |

1. A group has up to **200** people, its owner included.
2. People add their own **connections and the people in their homes**, nobody else, and no business.
3. Nobody is added to a group with someone they blocked or who blocked them. The person adding reads "Priya can't be added to
   this group", never why.
4. Someone added later reads **only what comes after**: in the chat, search, files, cards, the list's last line and what the
   assistant reads. Someone who comes back keeps what they had, and catches up on what was said meanwhile.
5. When the owner leaves, whoever has been in the group longest is the owner. There is always exactly one.
6. Someone the owner removed is added back by the owner only. Someone who left can be added back by anyone who may add them.
7. Whoever leaves or is removed keeps what was said before, read-only, and the group leaves their list.
8. A closed group can be read and not written in. Each person takes it off their own list by leaving it.
9. A line about the group ("added Priya") is unread only for the people it brings in, and is never a phone notification.
10. Two people already in a group who block each other both stay in it; they get no phone notifications of each other's messages.

With the switch off, nobody starts, names or adds. A group that exists keeps working, and leaving, removing and closing do too.

## For the apps

Everything is in `backend/routes/chats.js` and `backend/services/groupChats.js`. A refusal is `{ error, code }`: show `error`
as it is.

| Request | Body | Answer |
|---|---|---|
| `GET /api/chat/group/people?roomId=` | | `{ limit, people: [{ id, name, username, avatar_url, in_group }] }`, by name, those already in the group last |
| `POST /api/chat/group` | `{ id, roomName, participantIds }` | `{ room, participantCount }` |
| `PUT /api/chat/rooms/:roomId` | `{ roomName }` | `{ room }` |
| `POST /api/chat/rooms/:roomId/participants` | `{ userIds }` | `{ participants, added, memberCount }` |
| `DELETE /api/chat/rooms/:roomId/participants/:userId` | | Your own id leaves; another removes |
| `DELETE /api/chat/rooms/:roomId` | | Closes it for everyone |

- `id` is a UUID the app makes once per new group. Sending the same request again after a lost answer finds the same group.
- A name is one line of up to 100 characters.
- `GET /api/chat/rooms/:roomId` carries `room.group`: `{ limit, member_count, role, can_rename, can_add, can_remove, can_close,
  can_leave }`. Show only what it allows. Its `participants` include people who left (`is_active: false`).
- Codes: `GROUP_FULL`, `GROUP_PEOPLE_NOT_ALLOWED`, `GROUP_PEOPLE_UNAVAILABLE` and `GROUP_PEOPLE_REMOVED` (these three with
  `user_ids`), `GROUP_NEEDS_NAME`, `GROUP_NEEDS_PEOPLE`, `NOT_GROUP_OWNER`, `NOT_IN_GROUP`, `ROOM_INACTIVE` (closed).
- Each change leaves a system line in the chat with `metadata.group_event`: `created`, `renamed` (with `name`), `added` and
  `removed` and `left` (with `user_ids`), `owner`, `closed`. An open chat reads the group again when one arrives, so the name,
  the people and what is allowed change at once.
- `GET /api/chat/unified-conversations` gives a group's row `is_active`; false is closed.
- A group's `last_message_preview`, and `preview` on a live `message:new`, say who wrote it: "Maria: See you at six", "You: On
  my way", "Maria started the group". Show them as they are.
- A line about the group ends a run of one person's messages, so the next one shows its sender's name.
- Someone who left or was removed sees "You're no longer in it" and what was said before, not who is in the group now: the
  server sends them only their own entry in `participants`, a `member_count` of 0 and `role: null`.
- A message in a group reaches a phone twice: as the message, and as a `sync:changed` that names its room. No app reads the
  group again for the second: it reads its details when a system line arrives, or once the group has been quiet for ten
  seconds (someone removed right after a message gets no line of their own).

## What 200 people cost

Measured on December 24, 2026 on a busy Mac: 200 connected people, phones that answer in 120 ms, one server process.

| | Before | Now |
|---|---|---|
| One message heard live by the other 199 | | 0.07 to 0.2 s |
| Updates sent when all 199 read it | about 40,000 (199 × 200, by the code) | about 500 |
| The same message on 199 phones | more than 2.4 s | 0.5 to 1.1 s |
| A private message's notification while 5 group messages go out to slow phones | not within 25 s | 0.9 s, as with no group at all |

- One person reading a group tells only their own devices, since a group shows nobody who has read it. Direct and task chats
  still show "Read".
- Notifications for direct and task chats go first, and a group's go out 40 at a time on one read and one write.
- A message every second, with 100 people reading each, is more than one process on that Mac keeps up with: messages still
  arrive, in 1 to 3 seconds. The hosted servers haven't been measured.
