//
//  AuthManager+Session.swift
//  Pantopus
//
//  Cold-start restore (L1 → L2 → L3), the "Continue as" resume, token
//  refresh with DPoP, proactive refresh, and session teardown. Design:
//  docs/persistent-login/persistent-login-design-2026-08-18.md §3, §7.2,
//  §7.3, §7.5; contract: docs/persistent-login/CONTRACT.md.
//

// swiftlint:disable file_length

import Foundation
import Logging
import UIKit
import UserNotifications

// MARK: - Presence gate

/// Result of the OS presence check that guards "Continue as X".
public enum PresenceOutcome: Sendable, Equatable {
    case verified
    case cancelled
    /// `LAContext.canEvaluatePolicy(.deviceOwnerAuthentication)` is false —
    /// no passcode and no biometrics. No OS lock ⇒ no one-tap resume (L3).
    case unavailable
    case failed(String)
}

/// Abstraction over `LAContext.evaluatePolicy(.deviceOwnerAuthentication)`
/// so `AuthManager.restoreSession()` / `resume()` are unit-testable.
protocol PresenceGate: Sendable {
    /// `LAContext.canEvaluatePolicy(.deviceOwnerAuthentication)` — false when
    /// the device has neither passcode nor biometrics. No OS lock ⇒ no
    /// one-tap resume: the cold start goes straight to L3 (design §2.2).
    var isAvailable: Bool { get }

    @MainActor
    func verify(reason: String) async -> PresenceOutcome
}

/// Production gate — delegates to `AppLockManager` so the prompt bookkeeping
/// (`isPrompting`, background-while-prompting) stays in one place.
struct LocalAuthenticationPresenceGate: PresenceGate {
    var isAvailable: Bool {
        DeviceDescriptor.hasOsLock
    }

    @MainActor
    func verify(reason: String) async -> PresenceOutcome {
        await AppLockManager.shared.verifyPresence(reason: reason)
    }
}

/// What `resume()` did — for the Continue-as card.
enum ResumeOutcome: Equatable {
    /// Presence confirmed and the session is live again.
    case signedIn
    /// The user dismissed the OS prompt; still `.resumable`.
    case cancelled
    /// The device has no passcode / biometrics: fell back to the login
    /// screen (L3) with the hint kept.
    case noOsLock
    /// The server refused the refresh (`SessionEndReason` explains why);
    /// tokens wiped, hint kept, now `.signedOut`.
    case rejected(SessionEndReason)
    /// Offline / server blip; still `.resumable`, try again.
    case transient
    /// The OS check itself failed with a message.
    case failed(String)
}

extension AuthManager {
    /// Apply the side effects of a confirmed signed-in session: publish
    /// state, identify analytics, and (re)connect the realtime socket.
    func finishSignedIn(_ user: UserDTO, token: String) {
        PlacePendingStore.bind(to: user.id)
        setState(.signedIn(user))
        Observability.shared.identify(userId: user.id, email: user.email)
        Analytics.identify(userId: user.id)
        SocketClient.shared.connect(token: token)
        if apiClient === APIClient.shared {
            ChatOutbox.shared.start(account: user.id)
            SavedDrafts.signedIn(user.id)
        }
    }

    /// Tells `PantopusNotificationService` who is signed in. `.resumable` leaves
    /// it as it was: the account is still on this phone, one gesture away.
    func publishPushAccount(_ state: State) {
        switch state {
        case let .signedIn(user):
            PushAccountMarker.write(userId: user.id)
            CallCenter.shared.accountChanged(to: user.id)
        case .signedOut:
            PushAccountMarker.write(userId: nil)
            CallCenter.shared.accountChanged(to: nil)
            // Nor does the share extension offer anyone's name, or keep what was shared.
            ShareInbox.write(account: nil)
            ShareInbox.clear()
            ShareSuggestions.forget()
        case .unknown, .resumable: break
        }
    }

    // MARK: - Session restore (cold start)

    /// Cold-start decision tree (design §3):
    ///
    /// - no tokens ⇒ `.signedOut` (L3: the login screen reads the hint);
    /// - refresh token + install marker missing/mismatched (reinstall), or
    ///   dormant > 30 d ⇒ `.resumable(hint)` (L2: one gesture, never silent,
    ///   never a wipe);
    /// - otherwise L1: proactive DPoP refresh when the access token is
    ///   missing or within 120 s of expiry, then `GET /api/users/profile`.
    ///   A 401 whose refresh also failed ends the session with the server's
    ///   reason; a transient failure keeps the cached identity (offline-first).
    ///   With a cached identity and an access token the app opens on it at
    ///   once and the restore finishes in the background. With only a refresh
    ///   token, a slow or failing server never holds the launch screen past
    ///   `launchRestoreCap`.
    func restoreSession() async {
        let access = nonEmpty(store.get(SecureStoreKey.accessToken))
        let refresh = nonEmpty(store.get(SecureStoreKey.refreshToken))
        if apiClient === APIClient.shared { SavedDrafts.appOpened() }
        guard access != nil || refresh != nil else {
            setState(.signedOut)
            return
        }
        loadSessionMetadata()

        if refresh != nil {
            switch installMarker.verdict(store: store) {
            case .reinstall:
                becomeResumable(trigger: "reinstall")
                return
            case .sameInstall, .fresh:
                break
            }
            if isDormant() {
                becomeResumable(trigger: "dormant")
                return
            }
        }

        setAccessToken(access)
        // The splash waited here for the profile read, and for a token refresh
        // first when the hour-long access token had lapsed: one or two round
        // trips on every cold launch. With the saved identity and an access
        // token the app opens on it at once, on the copies its screens saved
        // (Instant Screens). Their first reads wait for the same single-flight
        // refresh (`APIClient` renews a lapsing token before sending), and the
        // restore finishes in the background: a fresh profile replaces the
        // saved one and a rejected session still signs out.
        if access != nil, let cached = loadCachedUser() {
            setState(.signedIn(cached))
            await renewAndHydrate(hadAccessToken: true)
            return
        }
        guard loadCachedUser() != nil else {
            await renewAndHydrate(hadAccessToken: access != nil)
            return
        }
        // Each call may wait 20 s and retry twice, so an outage once meant ~100 s on the splash.
        // The splash follows `state`, so the app opens on the cached identity while this finishes:
        // after `launchRestoreCap`, or at once with no network (the screens open on the copy they
        // saved on the phone, Instant Screens M3).
        let opener = Task { [weak self] in
            let deadline = ContinuousClock.now + Self.launchRestoreCap
            while ContinuousClock.now < deadline, NetworkMonitor.shared.isOnline, !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
            }
            guard let self, !Task.isCancelled, state == .unknown, let cached = loadCachedUser() else { return }
            logger.info("Session restore still running — opening on the cached identity")
            setState(.signedIn(cached))
        }
        await renewAndHydrate(hadAccessToken: access != nil)
        opener.cancel()
    }

    /// How long launch waits for the restore before opening on the cached identity.
    static let launchRestoreCap: Duration = .seconds(5)

    /// L1: renew a missing or lapsing access token, then hydrate the profile.
    private func renewAndHydrate(hadAccessToken: Bool) async {
        let generation = requestSessionGeneration
        if !hadAccessToken || isAccessTokenExpiringSoon {
            // Only a refresh token, or an access token about to lapse:
            // renew first so the profile fetch never pays the 401 tax.
            let outcome = await refreshIfPossible()
            guard generation == requestSessionGeneration else { return }
            switch outcome {
            case .rotated:
                break
            case .authRejected:
                await handleUnauthorized()
                return
            case .transient:
                if !hadAccessToken {
                    // Nothing to hydrate with; keep the tokens for the next
                    // launch and show the cached shell if there is one.
                    if let cached = loadCachedUser() {
                        setState(.signedIn(cached))
                    } else {
                        setState(.signedOut)
                    }
                    return
                }
            }
        }
        await hydrateProfile(reinstall: false)
    }

    /// `GET /api/users/profile` → `.signedIn`, with the offline-first
    /// fallbacks. Shared by the L1 and L2 paths.
    private func hydrateProfile(reinstall: Bool) async {
        let generation = requestSessionGeneration
        let token = accessToken ?? ""
        let cached = loadCachedUser()
        // Best-effort hydration of the current user. A 401 here is recovered
        // transparently by APIClient's silent refresh; if even the refresh
        // fails it surfaces as `.unauthorized` and we end the session.
        do {
            let response: ProfileResponse = try await apiClient.request(UsersEndpoints.profile())
            try requireRequestSession(generation)
            let user = UserDTO(from: response.user)
            persistCachedUser(user)
            finishSignedIn(user, token: accessToken ?? token)
            afterSuccessfulRestore(user: user, reinstall: reinstall)
            logger.info("Session restored", metadata: ["userId": .string(user.id)])
        } catch let error as APIError {
            guard generation == requestSessionGeneration else { return }
            switch error {
            case .unauthorized:
                // The token is genuinely stale and refresh could not renew it.
                // `handleUnauthorized()` already ran inside APIClient; if the
                // state somehow still says signed in, end it here.
                if case .signedIn = state {
                    await handleUnauthorized()
                }
                logger.info("Session restore unauthorized — session ended")
            default:
                // Transient failure (offline, timeout, 5xx). Do NOT wipe the
                // session — keep the user signed in against their cached
                // identity and let each screen retry. Matches YouTube/Gmail,
                // which never sign you out over a flaky connection.
                if let cached {
                    logger.info("Session restore deferred (offline) — using cached identity")
                    finishSignedIn(cached, token: token)
                } else {
                    logger.info("Session restore deferred (offline) — no cached identity, tokens preserved")
                    setState(.signedOut)
                }
            }
        } catch {
            guard generation == requestSessionGeneration, !(error is CancellationError) else { return }
            // Non-APIError (e.g. decoding) — treat as transient, never wipe.
            if let cached {
                finishSignedIn(cached, token: token)
            } else {
                setState(.signedOut)
            }
        }
    }

    /// Bookkeeping after the server confirmed the session: marker, hint
    /// freshness, device registration (on app update, or with a push token
    /// waiting), telemetry.
    private func afterSuccessfulRestore(user: UserDTO, reinstall: Bool) {
        setSessionEndReason(nil)
        installMarker.commit(installId: pendingInstallId ?? installMarker.installIdForDescriptor(store: store), store: store)
        pendingInstallId = nil
        touchHint(for: user, method: nil)
        Observability.shared.track(
            "session_restore_ok",
            properties: ["path": reinstall ? "L2" : "L1", "reinstall": reinstall ? "1" : "0"]
        )
        // APNs usually hands over the token while the restore is still running,
        // and `pushTokenDidChange` only holds it then. Send it on every launch,
        // so a token the server lost comes back without signing in again.
        scheduleDeviceRegistration(enrolStepUpKey: false, onlyIfAppUpdated: !reinstall && pendingPushToken == nil)
    }

    /// Enter `.resumable` with the best hint we have for the stored user —
    /// or, on a device with no passcode / biometrics, fall straight to L3
    /// (`.signedOut`, hint kept, tokens left in place for a later launch
    /// once an OS lock exists): no OS lock ⇒ no one-tap resume.
    private func becomeResumable(trigger: String) {
        invalidateRequestSession()
        setAccessToken(nil)
        guard presenceGate.isAvailable else {
            setState(.signedOut)
            Observability.shared.track("session_resume_unavailable", properties: ["trigger": trigger])
            logger.info("Session resume unavailable — no OS lock, falling back to login", metadata: ["trigger": .string(trigger)])
            return
        }
        setState(.resumable(resumableHint()))
        Observability.shared.track("session_resume_prompt", properties: ["trigger": trigger])
        logger.info("Session resumable — presence required", metadata: ["trigger": .string(trigger)])
    }

    /// The hint for the account whose tokens are stored: the remembered
    /// entry, else one synthesised from the cached user (upgrade from a
    /// version without hints), else a bare user id.
    func resumableHint() -> AccountHint {
        let userId = store.get(SecureStoreKey.userId)
        if let userId, let hint = AccountHintStore.load(from: store).first(where: { $0.userId == userId }) {
            return hint
        }
        if let cached = loadCachedUser() {
            return AccountHint(user: cached, lastMethod: nil, lastSeenAt: now())
        }
        return AccountHint(userId: userId ?? "", displayName: nil, avatarUrl: nil, maskedEmail: nil, lastMethod: nil, lastSeenAt: now())
    }

    /// Dormant = the remembered `lastSeenAt` for the stored user is older
    /// than 30 d. Users without a hint (pre-feature upgrade) are not
    /// dormant — they get one L1 restore, which writes the hint.
    func isDormant() -> Bool {
        guard let userId = store.get(SecureStoreKey.userId),
              let hint = AccountHintStore.load(from: store).first(where: { $0.userId == userId }) else {
            return false
        }
        return now().timeIntervalSince(hint.lastSeenAt) > Self.dormancyWindow
    }

    // MARK: - Resume (L2)

    /// "Continue" on the Continue-as card: OS presence check, then a DPoP
    /// refresh (`{refreshToken, deviceId, sessionId}` + `rth`), then the
    /// same profile hydration as L1. Never wipes tokens on cancel / offline;
    /// wipes them (keeping the hint) only when the server rejects the
    /// refresh, publishing the reason.
    @discardableResult
    func resume(reason: String = "Continue signed in to Pantopus") async -> ResumeOutcome {
        guard case .resumable = state else { return .failed("Nothing to resume.") }
        let generation = requestSessionGeneration
        let presence = await presenceGate.verify(reason: reason)
        guard generation == requestSessionGeneration else { return .cancelled }
        switch presence {
        case .cancelled:
            Observability.shared.track("session_resume_cancel")
            return .cancelled
        case let .failed(message):
            return .failed(message)
        case .unavailable:
            // No OS lock ⇒ no one-tap resume. Fall to L3: the login screen
            // is prefilled from the hint; tokens stay for a later launch
            // once a passcode exists.
            logger.info("Resume unavailable — no device passcode/biometrics, falling back to login")
            setState(.signedOut)
            return .noOsLock
        case .verified:
            break
        }
        _ = ensureDeviceIdentity()
        let outcome = await refreshIfPossible()
        guard generation == requestSessionGeneration else { return .cancelled }
        switch outcome {
        case .rotated:
            await hydrateProfile(reinstall: true)
            return resumedOutcome(generation: generation)
        case .authRejected:
            let reason = lastRefreshRejection ?? .expired
            lastRefreshRejection = nil
            endSession(reason: reason)
            return .rejected(reason)
        case .transient:
            return .transient
        }
    }

    private func resumedOutcome(generation: Int) -> ResumeOutcome {
        if case .signedIn = state {
            guard generation == requestSessionGeneration else { return .cancelled }
            Observability.shared.track("session_resume_ok")
            return .signedIn
        }
        // The profile fetch 401'd and its own refresh was refused:
        // `handleUnauthorized()` already ended the session with the
        // server's reason. Otherwise the fetch failed transiently and
        // hydrateProfile fell back to the cached identity or
        // `.signedOut` (tokens preserved).
        if let reason = sessionEndReason {
            return .rejected(reason)
        }
        return .transient
    }

    // MARK: - Refresh

    /// `POST /api/users/refresh` (route `backend/routes/users.js:2102`) with
    /// `deviceId` / `sessionId` and a DPoP proof carrying `rth`. Uses the
    /// raw send path so the 401 body's `code` is available. On success,
    /// persists the rotated pair + expiry + session id and reconnects the
    /// socket. Classifies failures: 401 / 400 ⇒ `.authRejected` (with the
    /// reason stashed for `handleUnauthorized`); anything else (offline,
    /// timeout, 429, 5xx) ⇒ `.transient` and must not sign the user out.
    func performRefresh() async -> RefreshOutcome {
        guard !Task.isCancelled else { return .transient }
        let generation = requestSessionGeneration
        guard let stored = nonEmpty(store.get(SecureStoreKey.refreshToken)) else {
            return .authRejected
        }
        let identity = ensureDeviceIdentity()
        let endpoint = AuthEndpoints.refresh(
            refreshToken: stored,
            deviceId: identity?.deviceId,
            sessionId: sessionId ?? nonEmpty(store.get(SecureStoreKey.sessionId)),
            headers: dpopHeaders(for: "/api/users/refresh", method: "POST", refreshToken: stored, identity: identity)
        )
        let raw: APIClient.RawResponse
        do {
            raw = try await apiClient.sendRaw(endpoint)
        } catch {
            logger.warning("Refresh failed transiently", metadata: ["error": .string("\(error)")])
            return .transient
        }
        guard generation == requestSessionGeneration, !Task.isCancelled else { return .transient }
        switch raw.status {
        case 200..<300:
            return applyRefreshResponse(raw.data)
        case 401:
            let reason = SessionEndReason(code: AuthErrorBody.decode(raw.data)?.code)
            lastRefreshRejection = reason
            logger.warning("Refresh rejected by server", metadata: ["code": .string(reason.rawValue)])
            return .authRejected
        case 400:
            // Malformed / missing refresh token → unrecoverable.
            lastRefreshRejection = .expired
            return .authRejected
        case 400..<500:
            // 403, 429 (rate-limited) and any other 4xx → transient, keep session.
            return .transient
        default:
            logger.warning("Refresh failed transiently", metadata: ["status": .string("\(raw.status)")])
            return .transient
        }
    }

    private func applyRefreshResponse(_ data: Data) -> RefreshOutcome {
        let response: RefreshResponse
        do {
            response = try JSONDecoder().decode(RefreshResponse.self, from: data)
        } catch {
            // Genuinely unexpected — log + report, but keep the session
            // (transient) rather than punishing the user for our bug.
            logger.warning("Refresh response undecodable", metadata: ["error": .string("\(error)")])
            Observability.shared.capture(error)
            return .transient
        }
        guard let access = nonEmpty(response.accessToken) else { return .authRejected }
        do {
            try store.set(access, for: SecureStoreKey.accessToken)
            if let refresh = nonEmpty(response.refreshToken) {
                try store.set(refresh, for: SecureStoreKey.refreshToken)
            }
        } catch {
            logger.error("Persisting refreshed tokens failed", metadata: ["error": .string("\(error)")])
            return .transient
        }
        setAccessToken(access)
        persistSessionMetadata(
            expiresAt: response.expiresAt,
            expiresIn: response.expiresIn,
            sessionId: response.sessionId ?? response.session?.id,
            context: response.session?.context
        )
        if let userId = store.get(SecureStoreKey.userId),
           let hint = AccountHintStore.load(from: store).first(where: { $0.userId == userId }) {
            AccountHintStore.remember(hint.touched(at: now()), in: store)
        }
        SocketClient.shared.connect(token: access)
        logger.info("Access token refreshed")
        return .rotated
    }

    /// `expiresAt - now < 120 s` (and there is something to refresh with).
    /// Read by `APIClient` / `MultipartUploader` before every authenticated
    /// request; never true for the refresh endpoint's own round-trip
    /// because that goes through `sendRaw`. The expiry is checked first: the
    /// refresh token is a Keychain read on the main actor, which every request
    /// paid while the token had most of its hour left.
    var isAccessTokenExpiringSoon: Bool {
        guard accessToken != nil, let expiresAt,
              expiresAt.timeIntervalSince(now()) < Self.proactiveRefreshWindow else { return false }
        return nonEmpty(store.get(SecureStoreKey.refreshToken)) != nil
    }

    /// Foreground hook (`scenePhase == .active`): renew a token that is
    /// about to lapse so the first request after a long background is not
    /// a 401 + replay. Ends the session only on a server rejection.
    func refreshIfExpiringSoon() async {
        guard case .signedIn = state, isAccessTokenExpiringSoon else { return }
        let generation = requestSessionGeneration
        let outcome = await refreshIfPossible()
        if generation == requestSessionGeneration, outcome == .authRejected {
            await handleUnauthorized()
        }
    }

    /// The socket (or a silent push) said this session / device was revoked.
    /// Neither is the authority (design §7.7): confirm with a DPoP refresh
    /// and end the session only when the server rejects it — publishing the
    /// server's reason (`SESSION_REVOKED` / `DEVICE_REVOKED`). A transient
    /// failure or a successful rotation keeps the session.
    func confirmSessionAfterRevocationSignal() async {
        guard case .signedIn = state else { return }
        let generation = requestSessionGeneration
        let outcome = await refreshIfPossible()
        if generation == requestSessionGeneration, outcome == .authRejected {
            await handleUnauthorized()
        }
    }

    // MARK: - Session metadata

    /// Persist expiry / session id / context from a login or refresh
    /// response and publish them.
    func persistSessionMetadata(expiresAt: Int?, expiresIn: Int?, sessionId: String?, context: String?) {
        let expiry: Date? = if let expiresAt {
            Date(timeIntervalSince1970: TimeInterval(expiresAt))
        } else if let expiresIn {
            now().addingTimeInterval(TimeInterval(expiresIn))
        } else {
            nil
        }
        if let expiry {
            try? store.set(String(Int(expiry.timeIntervalSince1970)), for: SecureStoreKey.expiresAt)
        }
        if let sessionId, !sessionId.isEmpty {
            try? store.set(sessionId, for: SecureStoreKey.sessionId)
        }
        let resolvedContext = context.flatMap(SessionContext.init(rawValue:))
        if let resolvedContext {
            try? store.set(resolvedContext.rawValue, for: SecureStoreKey.sessionContext)
        }
        setSessionMetadata(
            id: (sessionId?.isEmpty == false ? sessionId : nil) ?? self.sessionId ?? nonEmpty(store.get(SecureStoreKey.sessionId)),
            context: resolvedContext ?? sessionContext ?? storedSessionContext(),
            expiresAt: expiry ?? self.expiresAt
        )
    }

    /// Hydrate the published metadata from the Keychain (cold start).
    func loadSessionMetadata() {
        let expiry = store.get(SecureStoreKey.expiresAt)
            .flatMap(Double.init)
            .map { Date(timeIntervalSince1970: $0) }
        setSessionMetadata(
            id: nonEmpty(store.get(SecureStoreKey.sessionId)),
            context: storedSessionContext(),
            expiresAt: expiry
        )
    }

    private func storedSessionContext() -> SessionContext? {
        store.get(SecureStoreKey.sessionContext).flatMap(SessionContext.init(rawValue:))
    }

    /// Refresh the remembered hint's `lastSeenAt` (and method when known) and
    /// its address, which the login form is filled in from.
    func touchHint(for user: UserDTO, method: AccountHintMethod?) {
        let existing = AccountHintStore.load(from: store).first { $0.userId == user.id }
        let hint = existing?.touched(at: now(), method: method, email: user.email)
            ?? AccountHint(user: user, lastMethod: method, lastSeenAt: now())
        AccountHintStore.remember(hint, in: store)
    }

    // MARK: - Teardown

    /// End the session because the server said so (401 code) or the token
    /// expired: wipe tokens + session metadata, keep the display hint,
    /// publish the reason. No network call — the server already knows.
    func endSession(reason: SessionEndReason) {
        let hadSession = clearLocalSession(preservingContentArrival: true)
        setSessionEndReason(reason)
        if PendingDeepLinkStore.peek() != nil {
            DeepLinkRouter.shared.requestLoginPresentation()
        }
        Observability.shared.track("session_invalidated", properties: ["code": reason.rawValue])
        if hadSession {
            Observability.shared.track("auth.signed_out", properties: ["reason": reason.rawValue])
        }
    }

    /// Wipe everything that authenticates or identifies the *session*
    /// (tokens, expiry, session id/context, cached user) and reset the
    /// in-memory state. Keeps the device identity (it is per device, not
    /// per session) and the remembered-account hints. Returns whether a
    /// session existed — several concurrent 401s can each reach here after
    /// one coalesced refresh fails; only the first fires the side effects
    /// (no suspension points, so the @MainActor serializes the reads).
    @discardableResult
    func clearLocalSession(preservingContentArrival: Bool = false, preservingLoginArrival: String? = nil) -> Bool {
        invalidateRequestSession()
        let hadSession = accessToken != nil || store.get(SecureStoreKey.accessToken) != nil
        let userID: String? = if case let .signedIn(user) = state {
            user.id
        } else {
            store.get(SecureStoreKey.userId)
        }
        if preservingContentArrival {
            // Concurrent terminal responses after the first teardown must not
            // erase the already preserved handoff when tokens are now absent.
            if hadSession { PendingDeepLinkStore.retainForReauthentication(userID: userID) }
        } else if let preservingLoginArrival, PendingDeepLinkStore.peek() == preservingLoginArrival {
            // Explicit account switching has already saved this unbound link.
            // Preserve only that exact handoff before publishing signedOut.
        } else {
            PendingDeepLinkStore.clearUnlessInvitation()
        }
        for key in [
            SecureStoreKey.accessToken, SecureStoreKey.refreshToken, SecureStoreKey.userId,
            SecureStoreKey.cachedUser, SecureStoreKey.expiresAt, SecureStoreKey.sessionId,
            SecureStoreKey.sessionContext
        ] {
            try? store.delete(key)
        }
        setAccessToken(nil)
        setSessionMetadata(id: nil, context: nil, expiresAt: nil)
        stampInteractiveSignIn(nil)
        setSessionEndReason(nil)
        pendingInstallId = nil
        setState(.signedOut)
        // Workstream 1.4 — never resume a prior user's deferred destination.
        PlacePendingStore.clear()
        DeepLinkRouter.shared.clearPending()
        // One account's client-side mutes / hides must never filter the
        // next account's feed (RN drops the provider state on sign-out).
        FeedModerationStore.shared.clear()
        // Cached reads belong to the account that made them.
        apiClient.purgeCache()
        // So do the images AsyncImage kept in the shared URL cache (chat and
        // mail photos, avatars), the widgets' snapshots of Today and nearby
        // tasks, and what this account's chat and mail badges, link previews,
        // picked photo previews, AI thread, Support Train edits and chat
        // hide/mute choices left in memory.
        URLCache.shared.removeAllCachedResponses()
        WidgetSnapshotStore.shared.clear()
        ChatBadgeStore.shared.reset()
        MailBadgeStore.shared.reset()
        LinkPreviewStore.shared.clear()
        ChatItemStore.shared.clear()
        ChatPhotoPreviews.shared.clear()
        AIConversationStore.shared.clear()
        SupportTrainReservationsStore.shared.reset()
        ChatConversationPreferences.shared.clear()
        ChatOutbox.shared.stop()
        ChatLocalStore.shared.clear()
        // A Christmas card's own photos and voice greetings this account opened or added.
        HolidayCardMediaStore.shared.clear()
        // And the card this account was writing (kept across the system closing the app), here or on a card's own page.
        HolidayCardDraftStore.clear()
        CardPageModel.signedOut(userID)
        // A Moment still posting was this account's: it stops and its files go.
        stopUploadsAndCards()
        MomentPinPictures.shared.reset()
        // The new Pulse and Moments keep what they read in memory for as long as the app runs: one account's circles
        // (their names are private), followed places, day, map pins' pictures, answers and reactions, and its Pantopus
        // AI choice, were all still there for the next account on this phone. The postcard widget's letter and its
        // private photo stayed on the Home Screen. All of it goes with the session.
        PulseReinventedFlags.shared.signedOut()
        TakenCareOfFlags.shared.signedOut()
        PostcardWidgetStore.clear()
        ReinventedCirclesModel.shared.signedOut()
        ReinventedPlacesYouFollow.shared.signedOut()
        YourDayModel.shared.signedOut()
        MomentsStudioAI.shared.signedOut()
        ReinventedPinPictures.shared.signedOut()
        ReinventedTownFilmModel.shared.signedOut()
        MomentCrowdStore.shared.signedOut()
        MomentDepthSubjects.shared.signedOut()
        PostSignalStore.shared.signedOut()
        MomentSignalStore.shared.signedOut()
        MomentPlayStore.shared.signedOut()
        MomentPinsStore.shared.signedOut()
        ReinventedMapAsk.shared.signedOut()
        ReinventedPulseFilterStore.shared.signedOut()
        // And the Moments this account had waiting to be shared later, the guess spots it was shown, a sound still
        // playing, and a viewer left open.
        MomentsScheduled.shared.moments = []
        MomentsGuessSpots.shared.signedOut()
        RelicOpenProof.clear()
        MomentSoundPlayer.shared.stop()
        closeWhatWasLeftOpen()
        // And the files opened from its chats, with the copies of photos it sent the assistant,
        // and its exported Home documents, emergency card and residency letters.
        ChatMediaURL.removeLocalFiles()
        try? HomeDocumentTemporaryFiles.clearPreviousLaunch()
        // The next person on this device must not read the last account's
        // notifications on the lock screen or in Notification Center.
        NotificationLine.removeAll()
        // Nor keep getting its pushes: the logout that deletes this phone's token
        // on the server may never get there, and a session that ended some other
        // way sends none. Dropping the token too means the next sign-in can't hand
        // the server one that's dead (`registerForPushIfAllowed` gets a live one).
        UIApplication.shared.unregisterForRemoteNotifications()
        pendingPushToken = nil
        logger.info("APNs registration dropped")
        guard hadSession else { return false }
        SocketClient.shared.disconnect()
        Observability.shared.identify(userId: nil)
        Analytics.identify(userId: nil)
        return true
    }

    /// A Moment still posting stops, and nothing of this account's stays on the Lock Screen: its posting, task and pickup
    /// order cards go (the server lets them go with the session).
    private func stopUploadsAndCards() {
        MomentsUploader.shared.reset()
        LiveCardLink.shared.stop()
        GigLiveActivityController.shared.removeAll()
        OrderLiveActivityController.shared.removeAll()
    }

    /// What the last account left open or waiting in memory, which the next one on this phone would be shown: a
    /// viewer or the Studio left open (their presenters outlive the tabs), what its Mailbox was to open at, a shared
    /// photo waiting for a card or for the Moments composer, a Moment the assistant wrote, the layers read for posts,
    /// the replies open over a Moment, and the replies half typed. A session the server ends can go while any of these
    /// is up. And two things kept on the phone: where the business map was left, and what was searched for lately.
    private func closeWhatWasLeftOpen() {
        // And a broadcast's saved draft, answers half written on cards' backs, and a post not sent yet.
        BroadcastDraftStore.clearAll()
        CardAnswerStore.clear()
        PulseUnsentPostStore.clear()
        BusinessMapModel.signedOut()
        UniversalSearchRecents.signedOut()
        ReinventedViewerPresenter.shared.close()
        ReinventedStudioPresenter.shared.abandon()
        MailboxRootViewModel.signedOut()
        ShareInCardPhoto.shared.clear()
        MomentsNavigator.shared.pendingShare = nil
        MomentsNavigator.shared.pendingDraft = nil
        ReinventedPostLayersStore.shared.signedOut()
        MomentRepliesPrompt.shared.signedOut()
        UnsentReplies.shared.signedOut()
        CustomerPapers.clear()
        CheckoutWindow.shared.closeAll()
        // What it had in its bags at businesses, and a coupon riding along with a booking.
        StorefrontBags.shared.signedOut()
        BookingCoupon.shared.signedOut()
        // And a payment a link named in a business's Money that hadn't opened yet.
        BusinessPaymentWanted.shared.payment = nil
    }

    // MARK: - Helpers

    func nonEmpty(_ value: String?) -> String? {
        guard let value, !value.isEmpty else { return nil }
        return value
    }
}
