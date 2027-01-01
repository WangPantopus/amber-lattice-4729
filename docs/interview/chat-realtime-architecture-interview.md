# Chat and Realtime Architecture Interview Notes

How chat works in this codebase and why, as answers to interview questions. Checked against the code on December 24, 2026; numbers
from that day are from a local test with 50 ms added to every database call.

The most important framing:

- Postgres is the truth for chat: rooms, members, messages, unread counts, reactions.
- Socket.IO delivers changes quickly. It is never where something is stored, and a client that missed an event reads it again.
- Postgres also carries the news between server processes: a commit announces itself with `NOTIFY`, and every process hears it.
- Limits on how fast someone may act are still counted per process. That is the main thing left before running several for good.

## Primary Code References

- `backend/app.js`: Express, the HTTP server and Socket.IO, with the web addresses that may connect.
- `backend/socket/chatSocketio.js`: signs connections in, ends them, joins rooms, typing, reactions.
- `backend/services/livePass.js` and `POST /api/auth/live-pass`: the web's one-time pass for its live connection.
- `backend/routes/chats.js`: the durable commands over REST: rooms, send, edit, delete, read, files.
- `backend/services/syncChangedService.js`: the one `LISTEN` connection; tells people's open apps what changed.
- `backend/services/chatRealtime.js`: turns a message's commit into `message:new` and the like, once per process.
- `backend/services/chatPushDelivery.js`: pushes, from a queue written in the message's own transaction.
- `backend/services/chatPresence.js`, `chatReactions.js`, `chatPeople.js`: who is online, reactions, and how people are named.
- `frontend/apps/web/src/contexts/SocketContext.tsx` and `src/lib/liveConnection.ts`: the web's connection.
- `frontend/apps/web/src/hooks/useChatMessages.ts` and `src/components/chat/chatOutbox.ts`: reading, catching up, unsent messages.

## Question 1: How Does A Live Connection Sign In?

Every client ends up with a WebSocket straight to the API.

- **The phone apps** hold their access token and present it in the connection's sign-in data (`handshake.auth.token`). iPhones
  start with requests and switch to the open connection a moment later. Until December 24, 2026 the server refused that switch,
  because the app's library names the server's own `wss://` address as its Origin, and they stayed on requests.
- **The web** can't: its token is in an httpOnly cookie, which scripts never see and the browser sends only to the web's own
  address. That address (Vercel) passes requests on but not WebSockets, so until December 24, 2026 the web lived on repeated
  requests. Now the page asks its own address for a **pass** with that cookie and presents the pass to the API.

A script that got into the page could ask for a pass too, and send it elsewhere within its 30 seconds. It would get one live
connection, until the sign-in behind it ends. That is the price of the direct connection, and why a pass is worth so little:

- It works once. It is gone as soon as anyone presents it, accepted or not.
- It lasts 30 seconds and only opens the live connection. It is a random word, so every route refuses it as a sign-in.
- It is accepted only from a page on one of our own web addresses.
- It travels in the sign-in data, never in an address, and is never logged.

Passes live in the memory of the process that made them. "Once" therefore needs no shared store: during a release, when two
processes run side by side, the other one doesn't know the pass and refuses it, and the page asks for a new one.

After that the pass is out of the picture. The server checks the token behind it exactly as it checks a phone's: signature,
expiry, the session registry (`AuthSession`) and the account's `sessions_valid_after`. A connection ends when its token
expires, and within a fraction of a second of a sign-out, a password change or a removed device, whichever process handled it.

If the direct way is closed (a network that blocks it, no pass, a preview deployment), the web goes through its own address as
before. It does so at once when a first connection fails, 15 seconds after a working one is lost, and when three in a row are cut
short.

From this Mac, the web's connection takes about 100 ms this way instead of about 195 ms, and an open, quiet tab makes no requests
instead of about 12 a minute.

## Question 2: Why Is Socket.IO State Kept In Memory?

Because it belongs to the connection. A `socket.id` means something only in the process that owns the socket, and these are
looked up on every event:

- `connectedUsers`: a person's open sockets here.
- `userRooms`: the rooms those sockets are in.
- `socketCounters`: how often a socket has typed or reacted in the last minute.

Losing them on a restart loses nothing else. A client that reconnects joins its rooms again and asks what changed since the last
revision it has.

## Question 3: What Happens With Several Backend Processes?

Messages arrive everywhere, without Redis. Triggers on the chat tables send `NOTIFY` with row ids only, inside the same
transaction as the change. Each process listens once, and on hearing of a commit it reads the message and sends it to its own
sockets. So a message sent through process A reaches a person connected to process B. The same signal ends connections of revoked
sessions, adds and removes sockets when someone joins or leaves a room, refreshes badges and wakes the push queue.

The process that took the message doesn't wait for its own signal: it has the whole message in hand and sends that at once
(`expectInsert`). Before that shortcut worked, the signal always won the race and the message was read again: 432 ms from send to
the other screen, against 126 ms now.

Production normally runs one API process, and two for the length of a release. What several at all times would still need:

- **Shared limits.** Request and socket limits are counted in each process, so two processes allow double.
- **Sticky routing** for clients on repeated requests, and for the web's pass: a request and the connection after it have to
  reach the same process.

## Question 4: Is There A Redis Adapter Or Shared Presence?

There is no Redis adapter for Socket.IO. Delivery between processes is the `NOTIFY` above.

Presence uses it too (`chatPresence.js`): each process announces who is connected to it with a lease that runs out by itself, so a
process that dies leaves no ghosts. Nothing about it is stored, and only people allowed to see a room's typing see who is online.

I would reach for Redis when the database's notifications or its connection count become the limit, not before.

## Question 5: How Do Room Membership Checks Work For `room:join`?

The database decides, on every join:

1. The room id has to look like one, and a socket may have at most 4 joins under way (32 for the whole process).
2. The person must have an active `ChatParticipant` row. Staff of a business may join its rooms for its inbox instead, quietly.
3. A leftover member of a task's chat, once the task has its worker, is refused.

Being in a Socket.IO room is never taken as permission later. Typing is checked again against members and blocks before each
signal. When someone is removed or blocked, their sockets leave the room at once, on every process.

## Question 6: Why Are Sends REST-Only While Delivery Is Socket.IO?

Sending is a durable command, and there is one path for it: membership, blocks, business identity, the pre-bid limit, files,
reply and topic, the client's retry key, the insert. The checks are read at the same time, and the database decides membership,
blocks, reply, topic and files again inside the insert, so nothing slips in between.

Reactions exist on both, through one function (`chatReactions.react`), so the rules can't drift.

A client keeps an unsent message on the device until the server has answered: IndexedDB on the web, encrypted storage on the
phones. A lost answer is safe because the retry carries the same key.

## Question 7: What If Delivery Works But Something After It Fails?

What must not be lost is in the message's own transaction, through triggers: unread counts, the room's revision, the push queue and
the announcement. If one of those fails, the message isn't stored and nothing is delivered.

What comes after the answer (badges, handing over pushes) can fail without harm. Badges are counted from the database again, and
pushes are taken from a queue that survives a crash.

## Question 8: What If Two Clients Use The Same `client_message_id`?

The unique index covers all messages (`idx_chat_message_client_id`), but a retry is recognized only in its own scope: same room,
same sender, same person writing. A retry gets the stored message back. The same key anywhere else gets a 409 and nothing about the
other message.

An index on room, sender and key would let two people use the same key. With random UUIDs it hasn't been worth a migration.

## Question 9: How Are Direct-Chat Races Handled?

`get_or_create_direct_chat` takes an advisory lock on the pair, whatever the order, looks again while holding it, and creates the
room only if there is none (`20261001130000_direct_chat_create_once_per_pair.sql`). The lock is in the database because two
processes could otherwise both create one. The route decides beforehand whether these two may talk; the function only makes sure
there is one room.

## Question 10: Are The Limits Enough To Protect Realtime?

For one process, yes. Per person: 120 messages a minute and 12 in 5 seconds, 60 reactions, 20 edits, 20 deletes, 10 new groups.
Per socket: 30 typing signals and 60 reactions a minute, 4 joins at a time.

Still missing: limits shared between processes, a cap on connections per person, and an upper bound on how many database calls the
server makes at once. In a burst, work waits in line at the database.

Measured on this Mac: 600 people at 85 messages a second, every message delivered, with the local database gateway as the limit.

## Question 11: How Do Chat Payloads Protect Identity?

Names and pictures come from one place, `chatPeople.js`, for REST, live events, joins and pushes alike. People appear as their Local
Profile; a member without a display name is never shown by their account's name. `actor_user_id`, who wrote for a business, is
removed from everything a client gets.

What a client puts in a message's `metadata` is reduced to plain values, so it can't make a reader's app load an address of its
own.

## Concise Interview Answer

> Chat state lives in Postgres, and Socket.IO is a fast, best-effort delivery layer on top. A message is a REST command: checks are
> read in parallel, the database decides again inside the insert, and unread counts, pushes and the announcement are part of the
> same transaction. Each API process listens for commits, so delivery works across processes without Redis, and the process that took
> the message skips the wait. Clients connect straight to the API: phones with their token, the web with a pass that works once, lasts
> 30 seconds and opens nothing else, because its token stays in a cookie scripts can't read. What I would do before running several
> processes for good is share the rate limits and make routing sticky.
