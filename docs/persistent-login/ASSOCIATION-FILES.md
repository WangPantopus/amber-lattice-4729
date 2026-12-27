# OS association files for the native apps (AASA + assetlinks.json)

Part of the persistent-login work (design §11 / Phase 0). These two files are
served by the web app from `frontend/apps/web/public/.well-known/` on
`https://pantopus.com` **and** `https://www.pantopus.com` (both apex and www,
`Content-Type: application/json` forced in `next.config.js`, no redirects).

They gate four things the design depends on:

| File | Enables | Needed by |
|---|---|---|
| `apple-app-site-association` → `applinks` | Universal Links (`https://pantopus.com/…` opens the app) | invite / verify-email / reset-password / security-email deep links |
| `apple-app-site-association` → `webcredentials` | Password AutoFill for `pantopus.com` saved passwords, passkeys, shared web credentials | L3 "the phone remembers my account" on iOS |
| `assetlinks.json` → `common.handle_all_urls` | Android App Links (`autoVerify`) | same deep links on Android |
| `assetlinks.json` → `common.get_login_creds` | Credential Manager: saved passwords / passkeys / Sign in with Google for the app are shared with the site | L3 on Android (Phase 3) |

## Current state (October 23, 2026)

The founder chose to update both original Pantopus listings under `com.pantopus.app`. Keep the `app.pantopus.ios` and `app.pantopus.android` entries for already distributed pilot builds, but the generator now defaults to the original store identities.

- iOS: `6UYZBA546R.com.pantopus.app` already has the current Universal Link paths and web credentials. The published 1.5.0 build uses the same signing team. Preserve the pilot entry as well.
- Android: the original app's Play Console Digital Asset Links snippet was rechecked October 23. Its Play-signing SHA-256 is `33:60:AE:F8:09:B6:BF:18:3F:FB:DE:4F:F7:CD:BD:68:0A:F0:2E:5F:84:61:5A:2E:9A:A0:F3:89:EF:73:02:EF`. The original statement now includes both App Links and Credential Manager relations. Keep the separate pilot statement and its existing signing history.
- A Play upload-key reset does not change the Play app-signing certificate or this production statement. Never add the upload or debug certificate to the production association to work around a signing mismatch.
- Hosted JSON and physical, store-installed app verification remain separate checks after deployment.

## What values are needed

| Variable | Where to get it |
|---|---|
| `APPLE_TEAM_ID` | Apple Developer → Membership → Team ID; must equal the team that signs `com.pantopus.app` |
| `IOS_BUNDLE_ID` | `com.pantopus.app` (default) |
| `ANDROID_PACKAGE` | `com.pantopus.app` (default; `applicationId` in `frontend/apps/android/app/build.gradle.kts`) |
| `ANDROID_SHA256_FINGERPRINTS` | Comma-separated. Use the applicable **Play app-signing certificates**: |
| | 1. **Play App Signing certificate** — Play Console → *Setup* → *App signing* → "App signing key certificate" → SHA-256. This is what production/internal-testing installs from Play are signed with. |
| | Upload certificates are for validating uploads; do not add them to the production statement. Test direct-install builds against an isolated development association instead. |
| | *(debug builds only, never in production)* the debug keystore: `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android`. Note debug builds use `applicationIdSuffix ".debug"` → package `com.pantopus.app.debug`; add a separate statement for it if you need App Links on debug builds. |

Play Console also shows the exact JSON it expects under *Grow* → *Deep links*
(or *Setup* → *App signing* → "Digital Asset Links JSON snippet"). Copy the
fingerprint from there rather than retyping it.

## Regenerate

```bash
# from the repo root; node >= 18, no deps
APPLE_TEAM_ID=6UYZBA546R \
ANDROID_SHA256_FINGERPRINTS="<play-app-signing-sha256>" \
node tools/gen-association-files.mjs

# CI / pre-commit style guard: exit 1 if the files would change
APPLE_TEAM_ID=6UYZBA546R ANDROID_SHA256_FINGERPRINTS=… node tools/gen-association-files.mjs --check
```

The script upserts only the native entries and preserves everything else
(legacy Expo entries, hand-added statements). It validates the Team ID shape and
each fingerprint (32 bytes, normalised to `AA:BB:…`), and refuses to run when it
has nothing to write. Optional: `AASA_PATHS="/a/*,/b"` to override the applinks
path list (default = copy of the legacy entry's paths); `WELL_KNOWN_DIR` to write
elsewhere (used by the tests/scratch runs).

## The checkout pages (`IOS_CHECKOUT_LINKS`, off)

The iPhone app opens `/pay/*`, `/book/*`, `/booking/*` and `/claim-receipt` from its December 2026 build on (Phase A). With them
come the pages that emails link to for the same things: `/app/invoice/*`, `/app/scheduling/my-bookings` and
`/app/scheduling/bookings/*`. Released builds have bookings hidden, and a bank sends someone who is paying in Safari back to their
invoice, which only the `payment_intent` rule below keeps there. They are not in the file yet, and must not be while people still have an older build: it takes the link, opens, and does nothing, and iOS does
not go back to Safari. Someone texted a payment link couldn't pay.

`IOS_CHECKOUT_LINKS=1` on the web's Vercel project adds them (`frontend/apps/web/src/app/api/ios-links/route.ts`). It is read when the
site is built, so set it and redeploy. Unset, the file above is served byte for byte.

- **When:** once the new build is out on the App Store and most people have it. The file can't tell one version from another.
- **People's own addresses too.** With it on, `pantopus.com/<username>` opens the person's profile in the iPhone app, from the first
  build after 2.3.0 (`Core/Routing/ProfileWebLink.swift`); builds 2.0.3 to 2.3.0 open and send it straight on to Safari. The rule comes last
  and leaves out the site's own one-word pages, which the route reads from `src/app` when the site is built, so a new page needs
  nothing here. Android claims every path already, so its next build opens these addresses without any change on the web.
- **Crew Day too.** With it on, `/crew-day/<code>` (a street's invitation) and `/app/crew-days/*` open in the iPhone app, from the first
  build that has Crew Day. `/crew-day/visit/<token>` stays in the browser: that link is the visit's key, and whoever holds it may
  have no account.
- **What else it changes:** the rules are also written as `components`, which iOS 13 and later read instead of `paths`. Two things
  stay in the browser: any address with `payment_intent`, which Stripe adds when a bank's own page sends someone back (the tab that
  is paying has their receipt; this covers `/plans/*` too), and `/book/<page>/packages/<id>`, which the app has no screen for.
- **How fast:** Apple's copy can take a day to follow, and a phone reads it when the app is installed or updated and now and then
  after that. Switching it off is as slow, so try it on a phone first.
- **Check:** the steps below, with `https://pantopus.com/pay/b/<username>` (opens the app) and the same address with
  `?payment_intent=x` (stays in Safari). Then `https://pantopus.com/<username>`, signed in (opens the profile), and
  `https://pantopus.com/pricing` (stays in Safari).

## Verify after deploy

**Apple (AASA)**
1. Both `https://pantopus.com/.well-known/apple-app-site-association` and
   `https://www.pantopus.com/.well-known/apple-app-site-association` return
   200, `application/json`, no redirect, < 128 KB:
   `curl -sI https://pantopus.com/.well-known/apple-app-site-association`.
2. Apple's CDN copy (what devices actually fetch; can lag up to ~24 h after
   deploy — Apple caches it):
   `curl -s https://app-site-association.cdn-apple.com/a/v1/pantopus.com | jq .`
   Look for `6UYZBA546R.com.pantopus.app` in `applinks.details[].appID` **and**
   `webcredentials.apps`.
3. On a device with the TestFlight build: Settings → Developer → *Universal
   Links* → *Diagnostics* → enter `https://pantopus.com/join/abc` → should say
   "Opens in app: Pantopus". For AutoFill: on the login screen the QuickType bar
   should offer the saved `pantopus.com` password once the entitlement
   `webcredentials:pantopus.com` ships (iOS agent's change to
   `Pantopus.entitlements` + `project.yml`).
4. Alternative-mode debugging: `swcutil dl -d pantopus.com` (macOS) or, on the
   Mac, `sudo swcutil verify -d pantopus.com -j /path/to/apple-app-site-association`.

**Android (assetlinks.json)**
1. Same hosting checks for `https://pantopus.com/.well-known/assetlinks.json`
   (both hosts, 200, `application/json`, no redirect).
2. Google's statement-list tester (checks the JSON, the fingerprint and the
   relation for a given package):
   `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://pantopus.com&relation=delegate_permission/common.handle_all_urls`
   — the response must list a statement with `target.androidApp.packageName ==
   "com.pantopus.app"` and the certificate SHA-256 you expect. Repeat with
   `relation=delegate_permission/common.get_login_creds`.
3. On a device with the Play build installed:
   `adb shell pm get-app-links com.pantopus.app` → `pantopus.com: verified`
   (`adb shell pm verify-app-links --re-verify com.pantopus.app` to force a
   re-check). If it says `legacy_failure`/`1024`, the fingerprint does not match
   the installed APK's signer: `keytool -printcert -jarfile app.apk`.
4. Play Console → *Grow* → *Deep links* shows per-domain verification status
   once the release is rolled out.

## What is NOT in this layer

- **`AndroidManifest.xml` `asset_statements` meta-data** — required for
  Credential Manager to trust the site ↔ app link
  (`<meta-data android:name="asset_statements" android:resource="@string/asset_statements"/>`
  pointing at `https://pantopus.com/.well-known/assetlinks.json`). It lands with
  the Credential Manager work (Phase 3, Android agent); the manifest is owned by
  the Android layer, not the web/docs layer.
- **iOS entitlements** (`webcredentials:pantopus.com` etc.) — iOS layer
  (`Pantopus.entitlements` **and** `project.yml`, because `make bootstrap`
  regenerates the entitlements from `project.yml`).
- Removing either original store identity or existing pilot associations — the October 23 decision retains them.

## Change control

Any change to signing (new upload key, key rotation in Play Console, new Team
ID) must be followed by rerunning the generator and redeploying the web app;
add a note to `docs/release/readiness-report.md` §deep-links. Until the Android
statement exists, `autoVerify` App Links silently fall back to the browser and
Credential Manager will not offer saved credentials to the app.
