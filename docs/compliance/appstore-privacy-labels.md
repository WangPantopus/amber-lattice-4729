# App Store Privacy "Nutrition Labels" — Pantopus iOS

**Derived from:** `docs/compliance/privacy-data-inventory.md`
**Mirrors:** `frontend/apps/ios/Pantopus/PrivacyInfo.xcprivacy`
**Bundle:** `com.pantopus.app`
**Last reviewed:** 2026-10-23 (console type names checked; underlying collection and purposes remain the founder-approved October 7 answers)

These are the answers to enter in **App Store Connect → your app → App
Privacy**. This is human/console work; this file is the script for it. Every
row here must match the inventory and the bundled `PrivacyInfo.xcprivacy`.

---

## Step 0 — Top-level questions

| Question | Answer |
|----------|--------|
| Do you or your third-party partners collect data from this app? | **Yes** |
| Is any collected data used to **track** the user? (ATT sense) | **No** — no IDFA, no ad SDK, no data-broker sharing. (`NSPrivacyTracking = false`.) |

For every data type below: **"Used to Track You" = No.** Each is **linked to
the user's identity = Yes** (we operate behind a login).

---

## Step 1 — Data types collected

Apple groups by category → type. Enter each, then pick **purposes**,
**linked = Yes**, **tracking = No**.

### Contact Info
| Type | Collected | Purpose(s) | Linked | Tracking |
|------|-----------|------------|--------|----------|
| Name | Yes | App Functionality | Yes | No |
| Email Address | Yes | App Functionality | Yes | No |
| Phone Number | Yes | App Functionality | Yes | No |
| Physical Address | Yes | App Functionality | Yes | No |

### Financial Info
| Type | Collected | Purpose(s) | Linked | Tracking |
|------|-----------|------------|--------|----------|
| Payment Info | Yes | App Functionality | Yes | No |

> Collected by Stripe's PaymentSheet on our behalf; the app never stores the
> card number. Apple still requires declaring **Payment Info**.

### Location
| Type | Collected | Purpose(s) | Linked | Tracking |
|------|-----------|------------|--------|----------|
| Precise Location | Yes | App Functionality | Yes | No |
| Coarse Location | Yes | App Functionality | Yes | No |

> Device location is wired on iOS (when-in-use only) since the September build.

### User Content
| Type | Collected | Purpose(s) | Linked | Tracking |
|------|-----------|------------|--------|----------|
| Photos or Videos | Yes | App Functionality | Yes | No |
| Audio Data | Yes | App Functionality | Yes | No |
| Emails or Text Messages | Yes | App Functionality | Yes | No |
| Other User Content (posts, listings, gigs, reviews, documents) | Yes | App Functionality | Yes | No |

> **Voice calls (2026-12-24) change no answer.** Live sound that is passed on and never kept isn't "collected" in Apple's
> sense. The line a call leaves (who, when, how long) is part of the chat: Emails or Text Messages, already Yes.

> The October 23 App Store Connect form has a separate **Emails or Text
> Messages** checkbox under User Content. Select it as well as Other User
> Content, matching the manifest's existing `EmailsOrTextMessages` and
> `OtherUserContent` entries. This corrects the console instructions, not
> the underlying data inventory or collection behavior.
>
> On the original Pantopus record, completing the data-type form says
> **Publish and Continue**, so it is not an unpublished 2.0.4 draft. Coordinate
> the label update with release and recheck the still-live 1.5.0 disclosures.
> The October 23 preparation cancelled that form without publishing changes.

### Health & Fitness
| Type | Collected | Purpose(s) | Linked | Tracking |
|------|-----------|------------|--------|----------|
| Health | Yes | App Functionality | Yes | No |

> Medical details a household can choose to enter in a home's emergency info
> (inventory §2.10). Optional; visible only to people the owner granted
> sensitive access; never shared or used for analytics.

### Identifiers
| Type | Collected | Purpose(s) | Linked | Tracking |
|------|-----------|------------|--------|----------|
| User ID | Yes | App Functionality | Yes | No |
| Device ID | Yes | App Functionality | Yes | No |

> Device ID = APNs push token registered for notifications **and, since
> 2026-08 (persistent login), the app-generated device id, install id and
> the device's public key** used to bind the sign-in session to this device,
> list it under Settings → Security → *Where you're logged in*, and let the
> user remove it. Purpose remains **App Functionality** — Apple's definition
> covers "authenticate the user … prevent fraud, implement security
> measures". Not IDFV/IDFA; never shared; never used for tracking. The
> private keys live in the Secure Enclave and never leave the device
> (inventory §2.6, §2.9).
>
> User ID also covers the server session id returned at login (`sessionId`).

### Usage Data
| Type | Collected | Purpose(s) | Linked | Tracking |
|------|-----------|------------|--------|----------|
| Product Interaction | Yes | Analytics | Yes | No |

### Diagnostics
| Type | Collected | Purpose(s) | Linked | Tracking |
|------|-----------|------------|--------|----------|
| Crash Data | Yes | App Functionality | Yes | No |
| Performance Data | Yes | App Functionality | Yes | No |

> Founder decision B (October 7): keep these declared while Sentry is off for
> the pilot. Without a Sentry key the app sends no crash or performance data,
> but the Sentry library ships in the app and its own privacy manifest lists
> crash, performance and other diagnostic data, which Apple's privacy report
> reads. Turning Sentry on later then needs no label change.

### Other Data
| Type | Collected | Purpose(s) | Linked | Tracking |
|------|-----------|------------|--------|----------|
| Other Data Types (date of birth; security-log metadata) | Yes | App Functionality | Yes | No |

> *2026-08:* "security-log metadata" = the IP address and browser/app
> user-agent the server records per session and per security event
> (sign-in, sign-out, device removed, refresh-token reuse, password change…)
> and shows back to the user under Settings → Security. Apple has no
> dedicated IP-address type; it is declared here rather than relying on the
> optional-disclosure exemption because it is recorded on every session.
> Compliance owner: confirm wording at submission.

### Not a new data type — biometrics
Face ID / Touch ID / passcode are used to gate "Continue as X" after a
reinstall and for the biometry-bound step-up key. The app receives only a
yes/no from `LocalAuthentication` and a signature from the Secure Enclave;
**no biometric data is collected**, so biometrics add nothing under Health &
Fitness or Sensitive Info. `NSFaceIDUsageDescription` mentions both app-lock
and "continue signed in".

---

## Step 2 — Not collected (explicit "No")

To avoid over-declaring, these App Store categories/types are **not**
collected: Fitness, Browsing History, Search History (search
*recents* are stored locally in UserDefaults and not sent to a server),
Contacts (address book), Purchases (no IAP), Sensitive Info (race, religion,
sexual orientation, etc.), Gameplay Content, Advertising Data.

---

## Consistency check (manifest ↔ labels ↔ inventory)

| Inventory category (§2) | This doc | `PrivacyInfo.xcprivacy` type |
|-------------------------|----------|------------------------------|
| Contact Info | ✔ Name/Email/Phone/Address | Name, EmailAddress, PhoneNumber, PhysicalAddress |
| Other Data (DOB) | ✔ Other Data Types | OtherDataTypes |
| Financial Info | ✔ Payment Info | PaymentInfo |
| Location | ✔ Precise + Coarse | PreciseLocation, CoarseLocation |
| User Content | ✔ Photos/Audio/Messages/Other | PhotosorVideos, AudioData, EmailsOrTextMessages, OtherUserContent |
| Identifiers (incl. 2026-08 device id / install id / device public key / session id) | ✔ User ID + Device ID | UserID, DeviceID |
| Security & session records (§2.9: IP + UA, security events) | ✔ Other Data Types (note) | OtherDataTypes |
| Health (§2.10, emergency info) | ✔ Health | Health |
| Diagnostics | ✔ Crash + Performance | CrashData, PerformanceData |
| Usage Data | ✔ Product Interaction | ProductInteraction |
| Tracking | ✔ No (everywhere) | `NSPrivacyTracking = false` |

If you change a row here, change the manifest and the inventory in the same
PR.
