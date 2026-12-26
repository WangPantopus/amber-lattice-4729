# Voice calls

Added December 24, 2026. Two people who are connected call each other from their one-to-one chat, on the web, iPhone and
Android. Voice only, two people only. The founder's steps are in [NEXT_STEPS.md](../../NEXT_STEPS.md), "Voice calls".

## How a call works

1. **Start.** The phone button asks the server (`GET /api/calls/availability`) and shows only when these two may call each
   other and a relay is set up. A start (`POST /api/calls`) checks again and writes one chat message, which *is* the call.
2. **Ring.** Every device of the other person rings: open apps over the socket, a closed iPhone by a PushKit push (CallKit
   shows it like a phone call), a closed Android phone by a high-priority push (a call notification, full screen when locked).
3. **Answer.** The first device to answer has the call; the others stop. Only then does the caller's device describe its
   connection, so nothing about a caller's network reaches someone who hasn't picked up.
4. **Talk.** The sound goes between the two devices through a relay, encrypted end to end by WebRTC. The server isn't in it, so
   a restart of the server isn't heard.
5. **End.** The message says how it went: "Voice call, 4 min", "Missed voice call". "Call back" on it calls them.

**The first call ever, answered on a locked phone.** Neither system shows its question about the microphone while the phone is
locked. An iPhone takes the call at once, so the caller sees "Connecting…"; its lock screen says "Unlock to talk to Maya", and
the sound starts when the microphone is allowed. Not unlocked within 25 seconds, the call ends as "couldn't connect", with the
reason in the app and in a notice. An Android phone asks to be unlocked first and goes on ringing until the microphone is allowed.

## Rules

- **Who may call** is one function, `backend/services/calls/callAccess.js`: two personal accounts, connected, no block either
  way. Read fresh at the start and at the answer. Widen it there.
- **Limits:** 10 starts a minute, and 5 unanswered calls to one person in 10 minutes. A ring lasts 45 seconds, a call at most 4 hours.
- **Notification choices** are the chat's. A muted conversation doesn't ring anywhere, and the caller just hears no answer. With
  push off, only an open app rings.
- **Always relayed.** A direct connection shows each person the other's internet address, which gives away roughly where they
  are, in an app about homes. A relayed minute is about 0.75 MB. `CALL_ICE_POLICY=all` would change it without an app release.
- **Never kept or logged:** the sound, and the connection details (SDP, ICE). Between two backend processes those travel
  encrypted.

## Where things are

| Part | Files |
| --- | --- |
| Server | `backend/routes/calls.js`, `backend/services/calls/`, `supabase/migrations/*_voice_calls.sql` |
| Web | `frontend/apps/web/src/components/calls/` |
| iPhone | `Features/Calls/`, `Core/Networking/Endpoints/CallsEndpoints.swift` |
| Android | `ui/screens/calls/`, `data/calls/`, `data/api/services/CallsApi.kt` |

The state of a call lives in the message's `metadata` (`kind: 'voice_call'`), changed only by the database functions
`voice_call_start`, `voice_call_answer` and `voice_call_finish`, which hold both people while they decide. Clients read it and
never write it. A device "attaches" to a call over the socket (`call:attach`); a call that no device has claimed for 45
seconds is ended by a sweep every 15 seconds.

The three apps follow the same steps to connect (`callConnection.ts`, `CallConnection.swift`, `CallConnection.kt`): the caller
makes every offer, numbered, and repeats it until it is answered; after a lost connection the caller makes a new one.

Adding video or groups later: `metadata.media` is already there, the descriptions allow one audio line only
(`backend/services/calls/signal.js`), and a group needs its own list of endpoints and a media server.

## Libraries

- iPhone: [`stasel/WebRTC`](https://github.com/stasel/WebRTC), Google's own build, BSD, a new version each month; 12.5 MB on a
  phone. The other maintained one (webrtc-sdk) is a 655 MB download for the same thing.
- Android: [`io.github.webrtc-sdk:android`](https://github.com/webrtc-sdk/android), BSD, 12 MB on a phone, built for 16 KB pages.
  Stream's package had no release since September 2025. Core-Telecom stays at 1.0.1: 1.1 needs compileSdk 36.
- Raise both every few months: they carry security fixes.

## Relay

Any TURN server works: `CALL_TURN_URLS` with `CALL_TURN_SECRET` (coturn's shared-secret scheme), or `CALL_ICE_URL` with
`CALL_ICE_TOKEN` (an address that answers `iceServers`). `backend/.env.example` shows both.

Recommended: **Cloudflare Realtime TURN**. The first 1,000 GB a month are free, then $0.05 per GB sent out
([its page](https://developers.cloudflare.com/realtime/turn/faq/), read December 24, 2026): about 1.3 million call minutes a
month for nothing. For comparison, Twilio asks $0.40 per GB in the US from the first one, and Metered $99 a month for 150 GB.

## Running it locally

```bash
docker run -d --name my-turn -p 59110:59110/udp -p 59110:59110/tcp coturn/coturn:4.6-alpine -n --listening-port=59110 \
  --fingerprint --use-auth-secret --static-auth-secret=local-check-only --realm=pantopus.local --no-cli --no-tls --no-dtls
```

Start the backend with `CALL_TURN_URLS=turn:<your Mac's LAN address>:59110?transport=udp` and
`CALL_TURN_SECRET=local-check-only`. The simulator, the emulator and a browser all reach that address. The simulator has no
CallKit screens or PushKit token, so there the app rings by itself. On a Mac without a microphone it
also has no sound: calls connect and count, but the simulator can't start its audio.
