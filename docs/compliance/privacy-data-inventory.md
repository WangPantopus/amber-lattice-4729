# Pantopus — Privacy Data Inventory

**Status:** Pre-launch (Bucket 2, Block RR-A)
**Last reviewed:** 2026-11-24 (the assistant also reads Today's Around you, Support Trains nearby and the Christmas cards, and drafts a Moment, a letter or a Christmas card for the app's own composer to open §2.11; draft for the founder's review). Before that 2026-11-14 (the assistant answers only about the home, the neighborhood and Pantopus, and looks up Mail, chats, Moments and the Wallet when asked §2.11; draft for the founder's review). Before that 2026-11-06 (AI assistant phase 3: what Pantopus remembers, check-backs, standing rules, the assistant's record, Needs you, Siri and notification buttons §2.11, §5; draft for the founder's review). Before that 2026-10-20 (AI processing by Anthropic §2.11, §4, §5), and 2026-10-06 (launch review: health details in emergency info §2.10, location wired §2.4, system boot time and App Group defaults §3)
**Owner:** Mobile / Compliance

This is the single source of truth for **what personal data the Pantopus
mobile apps collect, why, and where it goes.** It is derived from a direct
read of the iOS (`frontend/apps/ios`) and Android (`frontend/apps/android`)
code — not a guess — and it feeds three downstream artifacts that must stay
consistent with it:

| Output | File | Surface |
|--------|------|---------|
| iOS privacy **manifest** | `frontend/apps/ios/Pantopus/PrivacyInfo.xcprivacy` | Bundled in the `.app`; read by App Store static analysis |
| App Store privacy **labels** ("nutrition labels") | `docs/compliance/appstore-privacy-labels.md` | App Store Connect → App Privacy |
| Google Play **Data safety** form | `docs/compliance/play-data-safety.md` | Play Console → App content → Data safety |

> **Cross-platform note.** Both apps talk to the same backend
> (`api.pantopus.com`) and collect the same product data, so the data
> *categories* are shared. Platform-specific mechanics (APNs vs FCM tokens,
> required-reason APIs, SDK lists) are called out inline.

---

## 1. How data leaves the device

All first-party data egress flows through a small number of chokepoints:

| Chokepoint | iOS | Android | Notes |
|------------|-----|---------|-------|
| REST API | `Core/Networking/APIClient.swift` | `data/api/**` (Retrofit) | JSON over TLS to `https://api.pantopus.com`. Bearer token from secure storage. |
| File upload | `Core/Networking/MultipartUploader.swift` → `POST /api/files/upload` | mirror | Photos / documents as `multipart/form-data`. |
| Realtime | `Core/Realtime` (Socket.IO) | Socket.IO | Chat messages, presence. |
| Payments | Stripe `PaymentSheet` (`Core/Payments`) | Stripe Android SDK | Card data goes **device → Stripe**, never through our servers. |
| Crash / perf | Sentry (`Core/Observability/Observability.swift`) | `sentry-android` | PII-scrubbed before send; `sendDefaultPii = false`. |
| Push register | APNs token → `POST /api/notifications/register` (`App/AppDelegate.swift`) | FCM token → same endpoint (`push/PantopusMessagingService`) | Device token + `platform` (+ `deviceId` since 2026-08, so the token can be deleted when the device is removed). |
| Device registry (persistent login, 2026-08) | `Core/Auth/DeviceDescriptor.swift`, `AuthManager+Devices.swift` → `device` object on `/api/users/login`, `/oauth/*`, `POST /api/auth/devices/register`; `X-Device-Id` + `DPoP` headers (`Core/Networking/APIClient.swift`) | `data/auth/DeviceDescriptorProvider.kt`, `DeviceIdentity.kt`, `AuthInterceptor.kt` → same endpoints + `POST /api/auth/resume` | Client-generated device id, install id, device **public** key (JWK), device name/model/OS/app version, key backing (`secure_enclave` / `strongbox` / `tee` / `software`), has-OS-lock flag. Private keys never leave the device. |

**No advertising / cross-app tracking.** Neither app links AdSupport /
`ASIdentifierManager`, requests App Tracking Transparency, embeds an ad SDK,
or shares data with data brokers. → **iOS `NSPrivacyTracking = false`;**
Play "Data shared with third parties for advertising" = **No**.

---

## 2. Collected-data inventory

Legend — **Linked** = tied to the user's identity. **Tracking** = used to
track across apps/sites owned by other companies (always *No* here).
**Purpose** maps to Apple's purpose vocabulary (App Functionality / Analytics).

### 2.1 Contact Info — *App Functionality, Linked, not Tracking*

| Field | Evidence | Sent to |
|-------|----------|---------|
| Email address | `RegisterRequest.email`, `LoginRequest.email`, forgot/verify flows (`Core/Networking/Models/Auth/AuthDTOs.swift`); `AuthManager.signUp/signIn` | Backend; Sentry user context (`Observability.identify(userId:email:)`) |
| Name (first / middle / last, username, display name) | `RegisterRequest.firstName/middleName/lastName/username`, `AuthenticatedUser.name` | Backend |
| Phone number | `RegisterRequest.phoneNumber` | Backend |
| Physical address (street, city, state, zip) | `RegisterRequest.address/city/state/zipcode`; Homes features (address verification, property details) | Backend |

### 2.2 Other Data — *App Functionality, Linked, not Tracking*

| Field | Evidence | Sent to |
|-------|----------|---------|
| Date of birth | `RegisterRequest.dateOfBirth` (`AuthManager.signUp`) | Backend |

> Apple has no dedicated "date of birth" data type → mapped to **Other Data
> Types**. Play → **"Other info"** under Personal info (age/DOB is not its
> own Play type either).

### 2.3 Financial Info — *App Functionality, Linked, not Tracking*

| Field | Evidence | Sent to |
|-------|----------|---------|
| Payment card info | Stripe `PaymentSheet` (`Core/Payments/PaymentSheetPresenter.swift`, `StripeBootstrap.swift`). Server mints the intent + ephemeral key; the SDK collects the card. | **Stripe** (the app never sees the PAN) |
| Name, email and phone number for being paid (2026-12-27) | "Add bank account" on a task, in the wallet or on the payments page (`POST /api/payments/payout-setup`, `POST /api/payments/connect/account`): filled in for the person on Stripe's own page, once they press the button. Birthday, address, the last four digits of the social security number and the bank account are typed there, during the setup, and never reach us. | **Stripe** |

> We deliberately never build a card form and never store raw card data
> (`PaymentSheetPresenter` doc-comment). Card data is collected by Stripe on
> our behalf — still declarable as **Payment Info** on both stores.

### 2.4 Location — *App Functionality, Linked, not Tracking*

| Field | Evidence | Sent to |
|-------|----------|---------|
| Coarse / precise location | Maps + "near you" surfaces (Nearby, Explore, Gigs/Tasks map, Mailbox map). iOS purpose strings `NSLocationWhenInUseUsageDescription` / `…AlwaysAndWhenInUse…` in `project.yml`. Android `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION` in `AndroidManifest.xml`. | Backend (lat/lng query params on nearby/gig reads) |

> **2026-11-06:** The apps and the web read where an attached photo or video was taken, on the device, and send it
> with a post to a place as `mediaLocations` (the capture point and time). The backend uses it for the place check and
> the post's pin, keeps `post_metadata.location_basis` and `photo_taken_at`, and keeps no other copy of the points.
> Android's post composer holds `ACCESS_MEDIA_LOCATION` only if the person allows it, and asks only after they attach
> a photo whose location Android hides. It gives the app no other photos, despite the wording of Android's prompt.
>
> **2026-12-18:** Holding two phones together in a profile handshake reads and sends no location, and adds nothing to
> declare. Android holds `NFC` (granted at install) and answers as a card only while the handshake sheet is open. Two
> iPhones find each other over the local connection under a name made up for that one sheet
> (`NSLocalNetworkUsageDescription`, `NSBonjourServices`) and measure how far apart they are with the ultra wideband
> chip (`NSNearbyInteractionUsageDescription`); an iPhone reads an Android phone by NFC (`NFCReaderUsageDescription`,
> only in builds signed with Apple's NFC Tag Reading). The distance is used on the phone and never stored or sent to the
> backend, which gets the same one-time code a camera would read.
>
> **2026-10-06:** iOS device location is wired (`Core/Location/DeviceLocationProvider.swift`
> requests when-in-use authorization for address lookup and nearby surfaces), so the
> location entries describe the shipped binary. The app never requests "always" access.

### 2.5 User Content — *App Functionality, Linked, not Tracking*

| Field | Evidence | Apple type |
|-------|----------|-----------|
| Photos / videos | Camera + photo library (profile photos, listing images, mail capture). iOS `NSCameraUsageDescription` / `NSPhotoLibraryUsageDescription`; Android `CAMERA`; photos and videos come from the system pickers, which need no media permission (the manifest removes `READ_MEDIA_IMAGES` and `READ_MEDIA_VIDEO`). `ACCESS_MEDIA_LOCATION` reads only where a picked file was taken (§2.4). Upload via `MultipartUploader`. | Photos or Videos |
| Audio (voice messages) | Chat voice messages. iOS `NSMicrophoneUsageDescription`; Android — recorded in-chat. | Audio Data |
| Voice calls (2026-12-24) | `POST /api/calls` (`backend/services/calls`), iOS `Features/Calls`, Android `ui/screens/calls`. Kept, as one chat message: who called whom, when, how it ended and how long it took. **The sound is not collected:** it is encrypted between the two devices (WebRTC, DTLS-SRTP), passes through a relay (TURN) in real time and is never stored, and neither it nor the connection details (SDP, ICE) are logged. The relay provider sees each device's internet address and how much data passes. iOS `NSMicrophoneUsageDescription`, background modes `voip` and `audio`; Android `RECORD_AUDIO`, `MANAGE_OWN_CALLS`, the `phoneCall` and `microphone` service types and `USE_FULL_SCREEN_INTENT`. | Emails or Text Messages (the call's line); the live sound is none |
| Messages (direct / chat) | `Features/Chat`, Socket.IO realtime + `ChatEndpoints` | Emails or Text Messages |
| Cards made on the website without an account (2026-12-21) | `pantopus.com/cards/<card>` signed out, and the other days' pages (`/cards/new-year`, `/cards/birthday`, `/cards/thank-you`, `/cards/weve-moved`, `/cards/valentines-day`, and since 2026-12-23 `/cards/any-occasion`, `/cards/sympathy` and `/cards/lunar-new-year`) signed in or not (2026-12-22, switch `CARD_OCCASIONS`) → `POST /api/mailbox/cards/guest` (`GuestCardMaker.tsx`; switch `CARD_GUEST_SEND`): the note, the names typed on the card (its sender's and who it is for) and a signature drawn by hand, if any. No account, email address, phone number, photo or voice, and Pantopus contacts nobody. The note and signature are kept only in the card's private copy, the names on its `Mail` row, for whoever has its link; the link stops working 90 days after the card can be opened. The link and the key to take the card back stay in the visitor's own browser. A card that waits for a day (New Year's, Valentine's Day, or the birthday its sender picks) also keeps that day; its reader's time zone answers when that is for them and isn't kept. A “We've moved” card can carry the new address its sender types: it is optional, kept in the card's private copy beside the note, shown only once the card is opened, and never on the page before that, in the link's preview, in a log or in a count. What someone types to find a card on `/cards` stays on their device; a search with no card of its own counts only which of our listed occasions it was (or "other"), with no visitor id (2026-12-23). A card for any occasion can say what it's for in its sender's own words (40 letters), kept and shown the same way as that address. The front of one of the other days' cards can be its sender's own picture (2026-12-22, `services/guestCardPhoto.js`, switch `CARD_GUEST_PHOTO`, launch key `holiday_card_memories`): it is sent with the card as it's sealed and not before, made again on the server without its location, camera or other tags (the original is never kept), stored privately in `CARD_MEDIA_BUCKET` under `card-guest-photo/`, its place and the line under it only in the card's private copy, and read only with the card's link once it can be opened, covered until its reader taps. It is removed as its sender takes the card back, and by the nightly cleanup once the 90 days are over; one on a reported card stays until then for whoever looks into it. Since 2026-12-23 the iPhone and Android apps show the same pages inside them (`CardPageView`, `CardPageScreen`), with the same data and rules: the links, take-back keys and drafts are in the app's own web storage on that phone, for that account alone, and go when the account signs out or is deleted | Other User Content; Photos or Videos |
| Other user content (posts, gigs, listings, reviews, documents, profile bio, polls, home records) | Compose flows (`Features/Compose/**`), Homes documents (`UploadDocumentFormViewModel`), posts/listings/gigs/reviews endpoints | Other User Content |

### 2.6 Identifiers — *App Functionality, Linked, not Tracking*

| Field | Evidence | Apple type |
|-------|----------|-----------|
| User / account ID | `AuthenticatedUser.id`, persisted to Keychain (`SecureStoreKey.userId`), set on Sentry scope | User ID |
| Push device token | APNs token (`AppDelegate.didRegisterForRemoteNotifications…`) / FCM token (Android `PantopusMessagingService`) → `registerPushToken(_:platform:)`; for voice calls, an iPhone's PushKit token → `PUT /api/calls/device` | Device ID |
| **Device ID** (client UUIDv4, generated once per hardware key) — *new 2026-08* | iOS `SecureStoreKey.deviceId` (Keychain, `afterFirstUnlockThisDeviceOnly`, non-sync; survives reinstall) / Android `device_identity` prefs `device_id` (backup-excluded; dies with uninstall). Sent as `device.deviceId` at login/OAuth/resume/register and as `X-Device-Id` on every request; stored server-side in `AuthDevice.device_id`. Purpose: bind the session to *this* device, show it in "Where you're logged in", let the user revoke it. | Device ID |
| **Install ID** (random per install; rotates on reinstall) — *new 2026-08* | iOS `Library/Application Support/.pantopus-install` (excluded from backup) + Keychain mirror `installId`; Android `device_identity` prefs `install_id`. Sent in the `device` descriptor; stored in `AuthDevice.install_id`. Purpose: detect reinstall (one-gesture "Continue as X" instead of silent restore) and dedupe new-device emails. | Device ID |
| **Device public key** (P-256 JWK + RFC 7638 thumbprint) — *new 2026-08* | Secure Enclave / Android Keystore key created by `DeviceKey.swift` / `DeviceKeyStore.kt`; only the **public** half is sent (embedded in the `DPoP` proof) and stored in `AuthDevice.public_key_jwk` / `key_thumbprint`. Optional biometry-bound step-up public key → `AuthDevice.step_key_jwk` (`POST /api/auth/step-up-key`). Not personal data on its own; declared under Device ID because it is a stable per-device identifier. | Device ID |
| **Session ID** (Supabase JWT `session_id`) — *new 2026-08* | Returned as `sessionId` by login/refresh; persisted next to the tokens (Keychain `sessionId`, Android `session_id`); server row `AuthSession`. | User ID (session of the account) |
| Device metadata (name, model, OS version, app version, key backing, has-OS-lock) — *new 2026-08* | `DeviceDescriptor` / `DeviceDescriptorProvider`; server `AuthDevice.name/model/os_version/app_version/key_backing`. Shown back to the user in Settings → Security. | (Device ID row — descriptive attributes of the same record) |

> **App Store label:** Device ID stays **App Functionality** (Apple's
> definition of App Functionality explicitly covers "authenticate the user…
> prevent fraud, implement security measures"). **Play:** *Device or other IDs*
> with purposes **App functionality** + **Fraud prevention, security, and
> compliance**. Both already say *Linked = Yes, Tracking = No* — the device id
> is a first-party, per-app identifier (not IDFA/AAID) and is never shared.

### 2.7 Diagnostics — *App Functionality, Linked, not Tracking*

| Field | Evidence | Apple type |
|-------|----------|-----------|
| Crash data | Sentry (`Observability.capture`, `SentrySDK.start`) | Crash Data |
| Performance data | Sentry `enableAutoPerformanceTracing`, `enableNetworkTracking` | Performance Data |

> **Linked = Yes** because `Observability.identify(userId:email:)` attaches
> the user id (and email) to the Sentry scope. Mitigations: `sendDefaultPii =
> false`, `attachScreenshot/attachViewHierarchy = false`, and an explicit PII
> scrubber (`Observability.scrubPII`) redacts email/phone/address/name/secret
> keys and email/phone-shaped strings from `extra`, breadcrumb `data`, and
> breadcrumb messages before send.

### 2.8 Usage Data — *Analytics, Linked, not Tracking*

| Field | Evidence | Apple type |
|-------|----------|-----------|
| Product interaction (screen views, CTA taps) | Typed taxonomy `Core/Analytics/Analytics.swift` → `Observability.track` (Sentry breadcrumbs today; vendor SDK later). Event names + flat string props only (no free-form PII). | Product Interaction |

### 2.9 Security & session records — *App Functionality (security), Linked, not Tracking* — *new 2026-08*

Server-side records created by the persistent-login layer
(`backend/database/migrations/160_auth_devices.sql`; design
`docs/persistent-login/persistent-login-design-2026-08-18.md` §5). Nothing
here is collected by an SDK — it is derived from the request itself.

| Field | Where | Why | Apple type / Play type |
|-------|-------|-----|------------------------|
| IP address + User-Agent per session / device (`AuthSession.last_ip`, `user_agent`; `AuthDevice.last_ip`, `last_user_agent`) | request metadata on login / refresh / register | show "last active · IP" in *Where you're logged in*, detect anomalies | Apple: **Other Data Types** (security-log metadata; ¹) · Play: **Device or other IDs** (purpose *Fraud prevention, security, and compliance*) |
| Security events (`AuthSecurityEvent`: type, timestamp, device, session, IP, UA, small `meta` JSON — e.g. `login`, `logout`, `refresh_reuse`, `device_revoked`, `revoke_all`, `password_changed`, `step_up`) | written by `backend/services/authSessionService.js` / `authDeviceService.js` | user-visible security activity (`GET /api/auth/security-events`, Settings → Security on web/iOS/Android) + new-device / device-removed emails | same as above |
| Trust level / attestation summary (`AuthDevice.trust_level`, `attestation`, `attestation_level` — stays `none` in v1) | server | grade how much to trust a device (grants, inactivity window) | (attribute of the Device ID record) |
| Security preferences (`User.security_prefs = {allowRestoreGrants, newDeviceEmail}`) | server; edited via `PATCH /api/auth/security-prefs` (step-up gated) | user choice | — (settings, not personal data) |
| Android resume grant (`AuthResumeGrant.grant_hash` = sha256 of a 32-byte random grant; 90 d; single-use) | server stores the **hash only**; the grant itself lives in the device's Block Store item | one-tap "Continue as X" after reinstall | — (credential, not personal data) |
| DPoP `jti` / step-up challenges (`AuthDpopJti`, `AuthChallenge`) | server, 10-min TTL | replay protection | — |

¹ Apple has no dedicated "IP address" type. Because IP + UA are recorded on
every authenticated session (not "infrequent"), we do **not** rely on the
optional-disclosure exemption; they are covered by the already-declared
**Other Data Types** row (see `appstore-privacy-labels.md`). Compliance owner
to confirm the wording at submission time.

**Local-only items (stored on the device, never uploaded — listed for the
Keychain/Keystore review, not for the labels):**

| Item | iOS | Android | Notes |
|------|-----|---------|-------|
| Device private key (DPoP) | Secure Enclave, blob in Keychain `deviceKey` (`afterFirstUnlockThisDeviceOnly`, `synchronizable=false`, **no** biometry gate — background refresh must work); software P-256 fallback on Simulator / no-SE hardware | Android Keystore alias `pantopus_device_key` (StrongBox when available; dies with uninstall) | non-exportable |
| Step-up private key (biometry-bound) | Secure Enclave, `SecAccessControl(.privateKeyUsage \| .biometryCurrentSet)` (passcode-fallback key `.userPresence`), Keychain `stepUpKey` | Keystore `pantopus_stepup_key`, `setUserAuthenticationRequired(true)`, `setInvalidatedByBiometricEnrollment(true)`, signed through `BiometricPrompt` `CryptoObject` | non-exportable; invalidated when biometrics are re-enrolled |
| Account hints (`userId`, `displayName`, `avatarUrl`, `maskedEmail`, `email`, `lastMethod`, `lastSeenAt`; most-recent-first, max 3) | Keychain `accountHints` (JSON, non-sync) | inside the Block Store item | pre-fill "Continue as X" (cards show the masked email; the full `email` only fills in the login form); **kept** after ordinary sign-out (non-secret), **wiped** on "Not you? Remove", account deletion, and security sign-out where required |
| Block Store item `pantopus.account_hint` (`{ v:1, accounts:[…], resumeGrant?, grantUserId?, issuedAt }`) | — | Google Play services Block Store, `setShouldBackupToCloud(false)` → same-device + device-to-device transfer only, **no cloud copy**; `deleteBytes` on remove / account deletion; no-op without GMS | ≤ 4 KB; the only place the resume grant lives |
| Install marker | `Library/Application Support/.pantopus-install` (`isExcludedFromBackup = true`) + Keychain `installId` | `device_identity` prefs `install_id` | random; not personal |
| `expiresAt`, `sessionId`, `sessionContext` | Keychain | `TokenStorage` (`expires_at`, `session_id`, `session_context`) | session bookkeeping next to the tokens |
| App-lock preference `appLockOnLeave.<uid>` | Keychain (survives reinstall) | encrypted prefs | user setting |

> **Android backup rules — action for the Android layer:** `res/xml/backup_rules.xml`
> and `data_extraction_rules.xml` must exclude `sharedpref/device_identity.xml`
> in addition to `secure_auth_tokens.xml` (`allowBackup=false` already
> covers Auto Backup; the explicit exclusion covers device-to-device transfer).
> Verify before the Phase-1 store submission.

### 2.10 Health — *App Functionality, Linked, not Tracking* — *new 2026-10*

| Field | Evidence | Sent to |
|-------|----------|---------|
| Medical details a household chooses to enter in a home's emergency info (for example conditions or medications for a family member) | Home emergency info (`backend/routes/home.js`, emergency info routes, gated by `sensitive.view`; guest passes never include medical rows) | Backend; shown only to people the owner granted sensitive access |

Optional and user-entered; never used for analytics or shared with third parties.
Apple: **Health**. Google Play: **Health info**.

### 2.11 AI processing (Anthropic) — *App Functionality, Linked, not Tracking* — *new 2026-10*

The Pantopus assistant (`POST /api/ai/chat`) and the AI drafting, photo/PDF-reading and
briefing features send data from the **backend** to **Anthropic** (Claude Sonnet 5.5,
`backend/config/anthropic.js`), which processes it on our behalf. The apps never call
Anthropic themselves; no Anthropic code ships in them.

| Data | Evidence | Sent to | Kept by Pantopus |
|------|----------|---------|------------------|
| Messages to the assistant | `backend/routes/ai.js` `/chat` → `services/ai/agentService.js` `streamChat` | Anthropic | `AIConversation.messages`, with the replies |
| Photos and PDFs attached to the assistant or a draft (a hauler's flyer, a radon lab report, a warranty) | `POST /api/upload/ai-media` → `services/ai/photos.js`; `/api/ai/draft/pickup-schedule`, `/api/ai/draft/radon-result` | Anthropic (inline) | `ai-chat/` storage objects: private and deleted right after the read; a sweep deletes leftovers older than 1 hour (#2458) |
| What was on screen when the person tapped Ask (a plan, a post, a Place section, a saved place's Place screen, Today) | `services/ai/screenContext.js`, loaded with the screen's own access checks | Anthropic | in the conversation |
| What the assistant looks up | `services/ai/readTools.js`: the person's homes, Place facts with their sources, the public area-level facts for the person's own saved places (`get_saved_place_facts`, from the stored point; label, city and state, never the point; 2026-11-24), household tasks and members' names, plans (other people's plans as an area only until accepted), Nearby posts and replies (other people's words are labeled as data), notification settings | Anthropic | in the conversation (each tool result clipped to 4,000 characters) |
| Mail, when the person asks about it (2026-11) | `services/ai/readToolsMail.js` (`find_mail`, `get_mail_item`), only with the `mailbox` launch key: the pieces in the person's own Mail and their proven homes' mail as the Home mail rule shows it to them (`utils/homeMailAccess.js`), with sender, title, dates, due date, key facts, the "Pantopus read this for you" note and one piece's text (first 6,000 characters), and what they sent. Never a piece still waiting for its round, deleted or shredded; never file links, sender addresses or the email a card went to; account, policy and card numbers in key facts keep their last four digits. Reading marks nothing opened | Anthropic | in the conversation (each tool result clipped to 4,000 characters) |
| Around you, Support Trains and what the assistant drafts to send (2026-11-24) | `services/ai/readToolsAround.js` (`find_around_you`): Today's Around you for the place Today shows, as headlines, outlet names and summaries the outlets published; never the point. `services/ai/readToolsSupportTrains.js`: the Support Trains the person organizes, receives, helps with or was invited to, the ones their organizers listed for people nearby (title, town, rough distance, open dates), and one train's title, kinds of help, household size, dietary needs and allergies as its page shows them; never the delivery address, phone numbers, private notes or other helpers' names. `services/ai/composeDrafts.js`: the Christmas card designs (ids and the words under each picture) and the person's stamp count (`find_cards`); the people the Mail compose search would show them for a name they give, with the name each shows and a town only where that search shows one (`find_recipients`); and the words of a Moment, a letter or a card's note that the assistant writes for the person, which go to the app as a draft its own composer opens. Nothing is posted, sent or spent from the chat | Anthropic | in the conversation (each tool result clipped to 4,000 characters) |
| Chats, when the person asks about one (2026-11) | `services/ai/readToolsChats.js` (`find_chats`, `read_chat`): the person's own chat list and the messages of a chat they are in (first names, text clipped to 600 characters, attachment kinds and file names without links). Only in the person's own chat turn, never in a brief, a nudge or any background call; never a business inbox; a shared location's address is left out. Other participants' messages reach Anthropic when a participant asks about that chat. Reading marks nothing read | Anthropic | in the conversation (clipped as above) |
| Moments, when the person asks about them (2026-11) | `services/ai/readToolsMoments.js` (`find_moments`, `get_moment`), only with the `moments` flag: captions, text cards, the place as the viewer is shown it (a venue, a street name or a town, never a point), times, and for the person's own Moments who watched and reacted (first names). No photos, videos, thumbnails or coordinates; no view is recorded | Anthropic | in the conversation (clipped as above) |
| Wallet and payments, when the person asks about them (2026-11) | `services/ai/readToolsWallet.js` (`get_wallet`, `find_payments`): the person's own balance, holds, pending release, wallet moves, payouts' amounts and status, and payments they made or received (amounts, status, what it was for, the other side's first name or business name). Never card brand or last four, bank details, Stripe ids or anyone's contact details; no Stripe call and no write | Anthropic | in the conversation (clipped as above) |
| City, time zone and approximate location | the context message (home city, pickup days, weather alerts) and the `[Sent: …]` / `[User location context: …]` lines | Anthropic | in the conversation |
| Briefing and local-update text | `services/context/briefingComposer.js`, `services/context/localUpdateProvider.js`: the day's facts for the home (weather, alerts, pickup days) and nearby local updates | Anthropic | the briefing itself |
| Draft requests (posts, Support Trains, tasks; property suggestions only when `PROPERTY_SUGGESTIONS_LLM=1`) | `/api/ai/draft/*`, `services/ai/supportTrainDraftService.js`, `services/magicTaskService.js`, `services/ai/propertySuggestionsService.js` | Anthropic | the draft only, if the person saves it |
| The address lookup's reading, signed out (2026-11-24) | `POST /api/public/place/reading` → `services/ai/lookupReading.js`: only with the signed ticket the lookup's own answer carried (60 minutes, holding the looked-up place, stored nowhere), or else for an address the same network or account looked up in the last ten minutes; the public facts that lookup page shows (each section's data trimmed, at most five EPA sites, no representatives' contact details), the stand-out fact, the at-a-glance checks, the area's money figures and the city and state. Never the typed address, street, house number, ZIP, coordinates or map cell, and nothing about the visitor; a fact that carries the street or ZIP in its own words stops the call | Anthropic | the reading in the server's memory for 24 hours, keyed by the map cell and a hash of the facts; one `AIRequestLog` row per model call with no user, no address and no text |
| Optional Suggestions | `services/ai/nudges/*` and `services/ai/background.js`: enabled by the account switch; one brief and up to two nudges per local day; Fewer like this mutes a kind for 30 days | Anthropic only for triggers that need a model | `Notification` and `AIConversation`; suggestion preferences and mute expirations in `UserNotificationPreferences` |
| Request log (no message content) | `AIRequestLog`: feature, model, tokens, latency, status, error message | — | kept; `user_id` set to null when the account is deleted |
| What Pantopus remembers (phase 3) | `AgentMemoryItem` via `services/ai/memory.js`: saved only from a `memory_save` card the person tapped, from the server's stored copy of that card; refuses 9 or more digits in a row and passwords, PINs and codes; at most 100 items. Each chat turn adds up to 8 items (1,500 characters); items marked sensitive come back only through `recall_memory` | Anthropic, with the chat turn | until the person deletes it (Settings → What Pantopus remembers, or Forget everything); a yearly review notification (`assistant_memory_review`); never shown to the household |
| Plans you'd like (phase 3) | `AgentMemoryItem` kind `plan_alert`; `services/ai/nudges/planAlerts.js` matches new public plans by kind, any teams the person chose and distance from their home, in code | Anthropic only as a memory item with a chat turn; the matching uses no model | as memory items |
| A person's instructions for hiring, finding work, buying and selling (deal agent, phases 1 to 5, switches `deal_agent`, `deal_negotiation`, `deal_auto_accept`, `deal_auto_work`, off) | `AgentRule` kind `deal` (`services/deals/`): what for, the kinds of work, days and distance, and the person's own private numbers: a limit or minimum, an aim, what a delivery or having it today is worth to them, travel time and cost. A preview is an `AgentRequest` kind `deal_preview`; one that the assistant drafted from words in the chat (off, `deal_card`) stands in that conversation as well, as the card that was shown. What it did is an `AgentRequest` with `origin = 'rule'` | — (never in a chat turn, no model; never in the other person's answers, a notification or a log) | the numbers, words and place 30 days after it is over (`assistantAgentPurge`), the rest with its history after a year; a preview a day; all of it when the person deletes it |
| Offers for discussion (same, `deal_negotiation`) | `DealThread` and `DealProposal`: fixed fields only (price, time, what is included, who loads), who made each and whether Pantopus did. No free text. `DealClaim`: which task, item or hours are held for whom | The other person of the two | 90 days after it ended and as long as the task or item is open; a year when it led to a booking or a sale, longer while that is disputed. With an account that goes: deleted, or its id emptied where it led to one |
| What an item is, and who wants to know (`deal_items`, off) | `Listing.item_facts`, `handoff` (weekly hours for pickup and delivery) and `facts_changed`: what the seller confirmed. A question in `ListingQuestion`: which fact, and in `wanted_by` who asked, which no app is ever answered. For a private thing the same in `Dispatch.scope_packet` | Whoever may see the item; hours only with an account | with the listing or the private thing |
| Terms, reservations and evidence on bids and offers (off) | `GigBid.scope`, hours and `sent_by_rule`; `ListingOffer.terms`, `accepted_until`, `final_item_cents`, `final_fee_cents` (the seller's alone), `payment_evidence`, `reversal`. A price is counted in a comparison only from five sellers on, without a name | The other person of the two; the comparison to anyone looking for such a thing | as the bid or offer |
| Preferences from a person's own choices (deal agent, phase 6, switch `deal_learning`, off) | `AgentMemoryItem` kind `preference` (`services/deals/learn/`): one of a fixed list, saved only by the person's tap on Remember, after a suggestion counted from sources they turned on one by one (`AgentRequest` kind `deal_learning`: sources and refusals; kind `deal_again`: "Would you choose this again?"). No item, person, price or place is kept with it | — (never in a chat turn, no model) | until the person deletes it; refusals with the account; answers a year |
| Repeating searches and the weekend plan (deal agent, phase 6, same switch) | `AgentRule` kind `deal_repeat`, and `plan` in a deal: the clock, caps, quiet hours, an earnings target. Counts are read from the person's own purchases, bookings and payments and not stored | — | until the person deletes it; a month in Off after its end |
| Check-backs (phase 3) | `AgentRequest` with `origin = 'follow_up'` (`services/ai/followUps.js`): what to check (at most 140 characters, the person's words), when (10 minutes to 30 days ahead) and the post, plan or task it is about; the job writes the notification from facts | Anthropic only when the person asks about them in chat (`list_follow_ups`); no model when it runs | as long as its conversation; deleting the conversation also cancels one still waiting |
| Standing rules (phase 3) | `AgentRule` (`services/ai/rules.js`): the rule's sentence and settings (the plan, weekday and time; or the household member and pickup kinds), turned on only from a `rule_save` card; each run is an `AgentRequest` (`origin = 'rule'`) with one `action` step | Anthropic only when the person asks about them in chat (`list_rules`); no model when one runs | until the person deletes it (Settings → What Pantopus does for you); runs kept a year |
| A search shared at home (off, `deal_household`) | `AgentRule` of kind `deal_home` (`services/deals/household.js`): that somebody shared a search for an item with the people they live with, and that somebody joined it; the ids and the home only, nothing of the search. Whoever joined sees who shared it, what is looked for and what fits, never a limit, an agreed price, an offer or a discussion, and one notice when something is reserved; the owner sees who joined, by first name. Read only by residents of that home now; the owner's row is deleted when it is taken back or over, a joined one when that person moves out or leaves it, else a month after it ended | None | `AgentRule`, and the notice in `Notification` until the sharing ends |
| The assistant's record (phase 3) | `AgentRequest` and `AgentStep` (`services/ai/agentRecord.js`): one request per chat turn, nudge or check-back; tool steps (name, status line, ok or error, time taken; never inputs or outputs); each card as it was shown, with what ran on it (`POST /api/ai/cards/:cardId/state`) so it shows as done on every device | — | cards with their conversation; tool and push steps 90 days (`assistantAgentPurge`) |
| Needs you (phase 3) | `GET /api/ai/needs-you` and the `needs_you` read tool (`services/ai/needsYou.js`), worked out when read, as the person, from the screens' own services: "Still coming?", plan requests, overdue and assigned tasks, home invitations, household and connection requests (with the senders' names), open nudge cards, answered questions | Anthropic, when the assistant's tool reads it | nothing stored |
| Siri and launcher shortcuts (phase 3) | iOS App Shortcuts in the app target; reads call `GET /api/ai/glance/:topic` (written from facts, no model, nothing stored), shown by Siri only on an unlocked iPhone (`requiresAuthentication`); writes open the assistant with the words as a normal chat turn. Apple handles the spoken request; the phrases carry no personal data. Android launcher shortcuts open the app at fixed links with nobody's words; the catch-up one also sends a fixed question as a chat turn | Anthropic only for the chat turns these start | as chat turns |
| Notification buttons (phase 3) | Mark done (`PUT /api/homes/:id/tasks/:id` with `{ status: "done" }`), Mark solved (`PATCH /api/posts/:id/solve`) and Fewer like this (`POST /api/ai/nudges/:id/fewer`) on the assistant's pushes; the push data carries the card's own request (`assistant_action`), checked by the app against a narrow allowlist | — | as the same actions in the app |

**Not sent:** passwords, card and bank details, emergency and medical info (the assistant has
no tool that reads it), chat messages outside a chat turn in which a participant asked about
that chat (never in the background), anyone's mail but the person's own and their proven
home's, and the exact address of anyone else's home. Memory items are never used in background
model calls (briefs and nudges); only the person's own chat turns use them.

> **Labels:** no new data type. Messages, photos and other user content (§2.5) and
> location (§2.4) are already declared. Anthropic is a service provider processing on
> our behalf, so Play "Data shared" stays **No** (the service-provider exemption) and
> Apple needs no tracking entry. Compliance owner to confirm at submission time.

---

## 3. Required-reason API audit (iOS — Apple "privacy-impacting" APIs)

Apple requires a declared reason for five API categories. Scanned the **app's
own** Swift (`frontend/apps/ios/Pantopus`); third-party SDKs declare their own
manifests and are **out of scope** for this file.

| Apple category | Used by app code? | Evidence | Reason code in manifest |
|----------------|-------------------|----------|-------------------------|
| **UserDefaults** (`NSPrivacyAccessedAPICategoryUserDefaults`) | **Yes** | Hub banner-dismissed flag (`Features/Hub/HubViewModel.swift`); per-surface search recents (`Features/Shared/SearchList/SearchListState.swift`, `RecentQueriesStore`); the widget snapshot in the `group.app.pantopus.ios` App Group (`Core/Widgets/GigWidgetSnapshot.swift`, read by the `PantopusWidgets` extension); which account is signed in, in the same App Group (`Core/Auth/PushAccountMarker.swift`, read by the `PantopusNotificationService` extension) | **`CA92.1`** (app only) and **`1C8F.1`** (App Group); each extension's own manifest declares `1C8F.1` |
| File timestamp (`…FileTimestamp`) | **Yes** (declared since 2026-12) | Files in the app's own folders only: the saved pages (`Core/Networking/Store/ScreenStoreDisk.swift`), pictures (`Core/Networking/Images/PantopusImagePipeline.swift`), chats (`Features/Chat/Conversation/ChatLocalStore.swift`), Moment drafts (`Features/Moments/Compose/MomentsDraftFiles.swift`) and review photos (`Features/BusinessReviews/ReviewPhotoOutbox.swift`) read a file's date to clear the oldest. A file somebody picks is asked for its `.size` only. | **`C617.1`** — files inside the app's container |
| System boot time (`…SystemBootTime`) | **Yes** (since 2026-10) | `ProcessInfo.processInfo.systemUptime` in `Core/Analytics/PilotEvents.swift` measures time between foreground and background for pilot session events. | **`35F9.1`** — time elapsed between in-app events |
| Disk space (`…DiskSpace`) | **No** | No `volumeAvailableCapacity` / `systemFreeSize` / `statfs`. (`.size` of a single picked file is not the disk-space category.) | — |
| Active keyboards (`…ActiveKeyboards`) | **No** | No `activeInputModes`. | — |

→ iOS manifest `NSPrivacyAccessedAPITypes` = **UserDefaults `CA92.1` + `1C8F.1`**, **System boot time `35F9.1`** and
**File timestamp `C617.1`**.

> **2026-08 re-check (persistent login).** The new auth code uses
> `LocalAuthentication` (`LAContext.evaluatePolicy`), `CryptoKit`
> `SecureEnclave.P256`, Keychain (`SecAccessControl`), and writes one marker
> file under `Library/Application Support` with `isExcludedFromBackup` — none
> of these is a required-reason API category. `InstallMarker` reads/writes
> file *contents* only (no `modificationDate` / `creationDate`). The app-lock
> preference migration reads `UserDefaults` — already covered by `CA92.1`.
> **No manifest change required** for the required-reason section; the
> collected-data section already lists `DeviceID` (App Functionality), which
> now also covers the device / install id (§2.6).

> Sentry and Stripe **do** use file-timestamp / boot-time / disk-space /
> UserDefaults APIs, but they ship their own `PrivacyInfo.xcprivacy` inside
> their SPM packages, which Apple aggregates automatically. Do not restate
> them in the app manifest.

---

## 4. Third-party SDKs (data processors)

| SDK | iOS | Android | Data handled | Ships own privacy manifest |
|-----|-----|---------|--------------|----------------------------|
| Stripe | `StripePaymentSheet`, `StripeApplePay` (`project.yml`) | `com.stripe:stripe-android` | Payment card info | Yes |
| Sentry | `sentry-cocoa` | `sentry-android` (+ timber, okhttp) | Crash, performance, user id/email | Yes |
| Firebase Cloud Messaging | — | `firebase-messaging` (BoM) | FCM registration token, Firebase installation id | Yes (Google) |
| Socket.IO | `socket.io-client-swift` | `socket.io` | Message transport | n/a (transport) |
| Google Maps | Apple MapKit (no key) | `com.google.android.geo` maps SDK | Map tiles; approximate location on Android | Yes (Google) |
| KeychainAccess / EncryptedSharedPreferences | Keychain | encrypted token store | Local secure token storage (not "collected") | n/a |
| Google Play services **Block Store** (`play-services-auth-blockstore`) — *2026-08* | — | `data/auth/AccountHintStore.kt` | Stores the account hint + single-use resume grant **on the device only** (`setShouldBackupToCloud(false)`); Google does not receive the bytes in a readable form and no cloud copy is made. Not "collected" by us; not "shared". | Yes (Google) |
| Apple `LocalAuthentication` / `CryptoKit` Secure Enclave; Android `BiometricPrompt` / Keystore — *2026-08* | system frameworks | system frameworks | Biometric / passcode presence check and hardware-backed keys. **Biometric templates never leave the OS**; the app only receives a yes/no and a signature. | n/a (OS) |

> **Server-side AI processor (not an SDK) — 2026-10:** **Anthropic** (Claude Sonnet 5.5)
> processes the AI features' data for the backend (§2.11), and the privacy policy names it
> (section 5). **Founder to confirm before the policy ships:** the Anthropic account's
> data-retention setting (standard retention or zero data retention), and that
> Anthropic's commercial terms (no training on API data, data processing addendum) cover
> this account. The policy's sentence on Anthropic must match both.
>
> **Founder-only, production storage:** the production bucket `pantopus-uploads` is public
> (`/storage/v1/object/public/...`). Assistant photos uploaded before #2458 sit under
> `ai-chat/` with `public, max-age=31536000, immutable` and were never deleted, so they
> may still be fetchable and cached in the CDN. Delete the old `ai-chat/` objects and
> purge them from the CDN, or move uploads to a private bucket.

---

## 5. Retention & deletion

- **Account deletion** is implemented in-app (Settings → account deletion),
  which removes the server-side account and associated personal data —
  satisfies App Store Guideline 5.1.1(v) and Play's account-deletion
  requirement. *2026-08:* deletion now requires a step-up (`X-Step-Up`,
  purpose `delete_account`); before `admin.deleteUser` the backend revokes
  every session and deletes the user's `PushToken` rows; `AuthDevice`,
  `AuthSession`, `AuthResumeGrant`, `AuthSecurityEvent` rows are
  `ON DELETE CASCADE` from `auth.users`. The clients wipe Keychain /
  `TokenStorage` **including** the account hints and install marker, and
  Android calls Block Store `deleteBytes` + `clearCredentialState`.
- **Server-side session / security records (2026-08):** `AuthSecurityEvent`
  180 days; revoked `AuthSession` / `AuthDevice` rows 90 days after
  revocation; `AuthResumeGrant` 90 days (single-use); `AuthDpopJti` /
  `AuthChallenge` 10 minutes (pruned by the existing jobs runner).
- **Local secure storage:** access/refresh tokens + user id + (2026-08)
  `expiresAt`, `sessionId`, `sessionContext`, `deviceId`, `deviceKey`,
  `stepUpKey`, `installId`, `accountHints`, `appLockOnLeave.<uid>` in the iOS
  Keychain (`KeychainStore`, `afterFirstUnlockThisDeviceOnly`,
  `synchronizable = false`) / Android encrypted store + `device_identity`
  prefs + Block Store item. On **ordinary sign-out** the tokens, `expiresAt`
  and `sessionId` are cleared and `POST /api/users/logout` revokes the
  session server-side; the device key, install marker and the *non-secret*
  account hints are **kept** so the login screen can offer "Continue as X".
  "Not you? Remove" (and account deletion) wipes the hints too. On iOS the
  Keychain items intentionally **survive uninstall** (the reinstall path
  requires the OS lock — design §2 principle 1); on Android nothing in app
  storage survives uninstall and the Block Store item is same-device only.
- **AI (2026-10):** `AIConversation` rows are deleted with the account
  (`ON DELETE CASCADE` from `User`). The apps offer Delete conversation, which
  removes all assistant conversations for that account through
  `DELETE /api/ai/conversations/:id`; saved posts, tasks and home records remain.
  `AIRequestLog` keeps no message content;
  its `user_id` becomes null when the account is deleted. Assistant photos and PDFs
  (`ai-chat/`) are deleted after the read; a periodic cleanup removes leftovers
  older than an hour (#2458), so the interval is not a strict one-hour SLA. At
  Anthropic: per the account's retention setting (founder to confirm, §4).
- **AI phase 3 (2026-11):** `AgentMemoryItem`, `AgentRequest`, `AgentStep` and
  `AgentRule` are deleted with the account (`ON DELETE CASCADE` from `User`).
  Memory items stay until the person deletes them (one item, or Forget
  everything); deleting a conversation keeps them (their `source_request_id`
  becomes null) and deletes its requests, cards and waiting check-backs
  (`AgentRequest.conversation_id ON DELETE CASCADE`). Cards (`proposal` steps)
  live as long as their conversation; tool and push steps are purged after 90
  days; a rule's runs after a year. All four tables are service-role only
  (RLS on, no policies).
- **Reports (2026-12):** a report about a post, a reply or an item for sale
  (`PostReport`, `ListingReport`) keeps the title and the first 500 characters
  of what it was about, as they were when it was reported, and who wrote it;
  under a made-up name it keeps that name, never whose it is. So a report
  stays when the post, reply or item is deleted or changed. 90 days after an
  admin has closed the report, a daily job (`closedReportsCleanup`) empties
  the title, the words and the person; the report stays with its reason, what
  the reporter wrote, and how it was decided. An open report keeps everything.
  Only admins read them. When the writer deletes their account, the reports
  about them go with it; so do the ones the deleted account made.
- **Walk-in line (2027-01; off until `WALK_IN_LINE=1`):** for somebody who waits
  at a shop's door, staff type a first name (`SchedulingWaitlist.invitee_name`, on
  rows with `line_at`). No phone, email or account is asked for. Only team members
  who manage the business's bookings read it. Calling the person books "Walk-in":
  the name isn't copied to the booking, notices, receipts or invoices. A line's
  day ends at 4 AM on the shop's clock; a daily job (`sweepOverdueInvoices`, 17:05
  UTC) deletes the rows of every day that is over, so by about 9 or 10 AM Pacific
  the day after, also while the line is switched off. Ordinary waiting-list requests aren't touched.

---

## 6. Change control

When any of the following changes, update **this file first**, then
regenerate the three outputs and re-verify they agree:

- A new field is added to `RegisterRequest` / profile DTOs.
- A new permission string (Info.plist) or `uses-permission` (manifest).
- A new SDK that collects data, or a new analytics vendor.
- A new AI feature, or new data sent to the AI processor (a new assistant
  read tool, screen context or draft type) — §2.11, and section 5 of the
  privacy policy.
- A new first-party use of a required-reason API.
- A new identifier or device/session record (e.g. the 2026-08 device id /
  install id / device public key / security events — §2.6, §2.9), a new
  Keychain / Keystore / Block Store item, or a change to backup / sync flags
  (`synchronizable`, `setShouldBackupToCloud`, backup rules). The design's
  Phase-4 "iCloud-synced display hint" is **not** approved by this inventory
  and needs its own review.

Consistency check (manifest ↔ labels ↔ this inventory) is documented at the
bottom of `appstore-privacy-labels.md` and `play-data-safety.md`.
