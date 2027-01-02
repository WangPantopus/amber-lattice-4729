//
//  PrivacyViewModel.swift
//  Pantopus
//
//  P7.6 / A14.7 — Privacy preferences: biometric security, search
//  privacy, a "Your data" card of leading-icon action rows and a
//  detached destructive Delete row. A dark `StealthBanner` rides above
//  the first card in the stealth frame.
//
//  Backend-backed controls (T1 parity):
//    · "Find me in search" radios + "Find me by real name" toggle read
//      `GET /api/privacy/settings` and optimistically PATCH the same
//      route, rolling back and toasting on failure — RN
//      `src/app/settings/privacy.tsx:151-191`.
//    · "Delete account" opens `AccountDeleteSheet`, obtains a step-up
//      token (password if the account has one, else the biometry-bound
//      device key — design §7.9 / CONTRACT `DELETE /api/users/account`),
//      then `DELETE /api/users/account` with `X-Step-Up` and a full
//      sign-out — RN `src/app/settings.tsx:103-119`.
//
//  The design's other cards (Profile visibility · Address on profile ·
//  Map location fuzz · Activity) have no column in `UserPrivacySettings`
//  — their four-way vocabularies don't map onto the three-way
//  `profile_default_visibility` enum — so they are not shown: controls
//  that look saved but reset, beside sample addresses and a made-up
//  "Last updated" date, misled people (UX inventory S3-29). Profile
//  visibility stays editable in Edit profile. Bring the cards back only
//  with real backend fields. Copy is the parity contract, mirrored
//  word-for-word on Android.
//
//  Two variant frames cover the design parity audit:
//    `.populated` — everyday defaults
//    `.stealth`   — the stealth banner
//

// swiftlint:disable type_body_length file_length

import Foundation
import Observation
import UIKit

@Observable
@MainActor
public final class PrivacySettingsViewModel: GroupedListDataSource {
    public var title: String {
        "Privacy"
    }

    /// No footer: there is no real "last updated" time to show.
    public var footerCaption: String? {
        nil
    }

    public private(set) var state: GroupedListState = .loading
    public var toast: ToastMessage?

    public private(set) var isStealth: Bool
    private let appLock: AppLockManager
    private let auth: AuthManager
    private let api: APIClient
    /// Search privacy as last read (You: fresh 10 minutes): the screen opens on it.
    private let store: ScreenStore

    // MARK: - Search privacy (persisted)

    /// `search_visibility` — `everyone` · `mutuals` · `nobody`.
    private var searchVisibility = "everyone"
    private var findableByName = false
    /// "Share how I use Pantopus". Nil until read, and from an older server:
    /// the row isn't shown then.
    private var usageAnalytics: Bool?
    /// `GET /api/privacy/settings` failed on the last load. RN keeps the
    /// screen up and swaps the helper line rather than blanking it.
    private var searchPrivacyLoadFailed = false
    /// A PATCH is in flight — the radios/toggle ignore taps meanwhile,
    /// matching RN's `privacySaving` guard.
    private var searchPrivacySaving = false
    private var isChangingAppLock = false
    /// Counts the changes made here, so a read that was out while one was
    /// made drops its older reply.
    private var searchPrivacyEdits = 0

    // MARK: - Account deletion

    /// Drives the `AccountDeleteSheet` presentation from `PrivacyView`.
    public var isDeleteSheetPresented = false
    /// The DELETE is in flight (after a successful re-auth).
    public private(set) var isDeletingAccount = false
    /// Re-auth or DELETE failure, rendered inside the sheet.
    public var deleteAccountError: String? {
        didSet { deletionWaitsForWallet = false }
    }

    /// The server refused because there is money in the wallet: the sheet offers the way there.
    public private(set) var deletionWaitsForWallet = false
    /// Live Support Trains the person is the primary organizer of. The sheet says
    /// what happens to them (support train organizer migration 20260930134000).
    public private(set) var organizedLiveTrainCount = 0
    /// What ends with the account today, in the server's sentences (paid memberships).
    public private(set) var leavingNotices: [String] = []

    /// The re-auth gate in front of the DELETE. Defaults to the shared
    /// `AppLockManager` device-credential check; unit tests substitute a
    /// closure so they don't depend on a provisioned enrolment. Used only
    /// when no server-verifiable step-up is available on this device.
    @ObservationIgnored
    var sensitiveActionGate: @MainActor (String) async -> SensitiveActionOutcome

    /// Obtains the `X-Step-Up` token for `delete_account`. Defaults to
    /// `AuthManager.stepUp(purpose:methods:)` (password sheet / device
    /// key); unit tests substitute a closure.
    @ObservationIgnored
    var stepUpProvider: @MainActor (StepUpPurpose, [String]) async throws -> String

    public enum Variant: Sendable, Hashable { case populated, stealth }

    /// Screens the "Your data" rows open; the host pushes them.
    public enum Link: Sendable, Hashable {
        /// "Download your data" → the existing Data export screen.
        case dataExport
        /// "What we collect" → Legal › Privacy policy.
        case privacyPolicy
        /// "Businesses that know me" (board U1).
        case knownBusinesses
        /// "Open your wallet", in the delete sheet while money is left there.
        case wallet
    }

    /// `GET /api/users/me/businesses` answers (it's 404 while the feature is
    /// off): the "Businesses that know me" row shows.
    public private(set) var showsKnownBusinesses = false

    @ObservationIgnored
    private let onOpen: @MainActor (Link) -> Void

    init(
        variant: Variant = .populated,
        appLock: AppLockManager = .shared,
        auth: AuthManager = .shared,
        api: APIClient = .shared,
        onOpen: @escaping @MainActor (Link) -> Void = { _ in }
    ) {
        isStealth = (variant == .stealth)
        self.appLock = appLock
        self.auth = auth
        self.api = api
        store = ScreenStore.store(for: api)
        self.onOpen = onOpen
        sensitiveActionGate = { reason in
            await appLock.verifySensitiveAction(reason: reason)
        }
        stepUpProvider = { [auth] purpose, methods in
            try await auth.stepUp(purpose: purpose, methods: methods)
        }
    }

    // MARK: - GroupedListDataSource

    public var banner: GroupedListBanner? {
        guard isStealth else { return nil }
        return GroupedListBanner(
            icon: .eyeOff,
            title: "Stealth mode is on",
            subtitle: "Your profile is hidden from search. Existing connections still see you.",
            style: .stealth
        )
    }

    public func load() async {
        appLock.configure(userID: signedInUserID)
        appLock.refreshCapability()
        // The settings as last read show at once; the read below confirms them.
        if case .loading = state, let copy = store.peek(PrivacyEndpoints.settings, as: PrivacySettingsResponse.self) {
            apply(copy.value)
            state = .loaded(groups())
        }
        await fetchSearchPrivacy()
        state = .loaded(groups())
    }

    /// Whether to offer "Businesses that know me": shown once the list
    /// answers, hidden on its 404 (feature off); any other failure keeps the
    /// row as it was.
    public func loadKnownBusinessesRow() async {
        do {
            _ = try await api.request(BusinessMoneyEndpoints.knownBusinesses, as: KnownBusinessesResponse.self)
            showsKnownBusinesses = true
        } catch {
            if case .notFound = error as? APIError { showsKnownBusinesses = false } else { return }
        }
        if case .loaded = state { state = .loaded(groups()) }
    }

    /// `profile:me` while the screen is open (a change on another device, or
    /// this phone's own change coming back): re-read the search privacy. Not
    /// while a change saves or the account is being deleted, and a failed
    /// re-read keeps the values on screen.
    public func refreshFromSignal() async {
        guard !searchPrivacySaving, !isDeleteSheetPresented, !isDeletingAccount else { return }
        await fetchSearchPrivacy(keepsShown: !searchPrivacyLoadFailed)
        state = .loaded(groups())
    }

    /// `GET /api/privacy/settings` — `backend/routes/privacy.js:50`.
    /// A failure never blanks the screen: RN keeps every other card and
    /// swaps the search-privacy helper for the "couldn't load" line
    /// (`keepsShown`: the values on screen stay instead). A reply that a
    /// change made here meanwhile is newer than is dropped.
    private func fetchSearchPrivacy(keepsShown: Bool = false) async {
        let edits = searchPrivacyEdits
        do {
            let response = try await store.load(
                PrivacyEndpoints.settings,
                as: PrivacySettingsResponse.self,
                kind: .you,
                topics: [ScreenTopic.profileMe]
            ).value
            guard edits == searchPrivacyEdits else { return }
            apply(response)
        } catch {
            guard edits == searchPrivacyEdits, !keepsShown else { return }
            searchPrivacyLoadFailed = true
        }
    }

    private func apply(_ response: PrivacySettingsResponse) {
        searchVisibility = response.settings.searchVisibility ?? "everyone"
        findableByName = response.settings.findableByName ?? false
        usageAnalytics = response.settings.usageAnalytics
        if let usageAnalytics, let userId = signedInUserID {
            UsageSharing.shared.learned(usageAnalytics, for: userId)
        }
        searchPrivacyLoadFailed = false
    }

    /// A change went through: the kept settings go, so the screen never
    /// opens on the old toggle.
    private func settingsChanged() {
        store.remove(PrivacyEndpoints.settings)
    }

    public func tapRow(_ rowId: String) async {
        switch rowId {
        case "appLockOpenSettings":
            if let url = URL(string: UIApplication.openSettingsURLString) {
                await UIApplication.shared.open(url)
            }
        case "deleteAccount":
            deleteAccountError = nil
            isDeleteSheetPresented = true
            leavingNotices = []
            async let trains: Void = loadOrganizedLiveTrainCount()
            async let notices: Void = loadLeavingNotices()
            _ = await (trains, notices)
        case "downloadData":
            onOpen(.dataExport)
        case "whatWeCollect":
            onOpen(.privacyPolicy)
        case Row.knownBusinesses:
            onOpen(.knownBusinesses)
        case Row.searchPrivacyRetry:
            await load()
        default:
            break
        }
    }

    public func toggleRow(_ rowId: String, isOn: Bool) async {
        if rowId == Row.findableByName {
            await setFindableByName(isOn)
            return
        }
        if rowId == Row.usageAnalytics {
            await setUsageAnalytics(isOn)
            return
        }
        guard rowId == "appLockToggle" else { return }
        // The switch shows what's true while Face ID is up, and after a cancel.
        isChangingAppLock = true
        state = .loaded(groups())
        let changed = await appLock.setEnabled(isOn)
        isChangingAppLock = false
        if changed {
            toast = ToastMessage(
                text: isOn
                    ? "Pantopus will lock when you leave."
                    : "Pantopus won't lock when you leave.",
                kind: .success
            )
        } else if isOn {
            toast = ToastMessage(text: "App lock setup was cancelled.", kind: .neutral)
        }
        state = .loaded(groups())
    }

    public func selectRadio(_ rowId: String) async {
        if let value = rowId.dropPrefix("\(Row.searchVisibilityPrefix).") {
            await setSearchVisibility(value)
        }
    }

    public func setSlider(_: String, index _: Int) async {}

    // MARK: - Search privacy mutations (optimistic + rollback)

    /// Optimistic `PATCH /api/privacy/settings { search_visibility }`.
    /// Mirrors RN `handleSearchVisibilityChange` — flip locally, adopt
    /// the server's echoed value on success, restore the previous value
    /// and alert on failure.
    private func setSearchVisibility(_ next: String) async {
        guard next != searchVisibility, !searchPrivacySaving, !searchPrivacyLoadFailed else { return }
        let previous = searchVisibility
        searchVisibility = next
        searchPrivacySaving = true
        searchPrivacyEdits += 1
        state = .loaded(groups())
        do {
            let response: PrivacySettingsResponse = try await api.request(
                PrivacyEndpoints.updateSettings(PrivacySettingsUpdate(searchVisibility: next))
            )
            searchVisibility = response.settings.searchVisibility ?? next
            settingsChanged()
            toast = ToastMessage(text: "Search privacy updated.", kind: .success)
        } catch {
            searchVisibility = previous
            toast = ToastMessage(
                text: Self.message(for: error, fallback: "Failed to update search privacy."),
                kind: .error
            )
        }
        searchPrivacySaving = false
        state = .loaded(groups())
    }

    /// Optimistic `PATCH /api/privacy/settings { findable_by_name }`.
    /// Mirrors RN `handleFindableByNameChange`.
    private func setFindableByName(_ next: Bool) async {
        guard !searchPrivacySaving, !searchPrivacyLoadFailed else {
            state = .loaded(groups())
            return
        }
        let previous = findableByName
        findableByName = next
        searchPrivacySaving = true
        searchPrivacyEdits += 1
        state = .loaded(groups())
        do {
            let response: PrivacySettingsResponse = try await api.request(
                PrivacyEndpoints.updateSettings(PrivacySettingsUpdate(findableByName: next))
            )
            findableByName = response.settings.findableByName ?? next
            settingsChanged()
            toast = ToastMessage(text: "Name search privacy updated.", kind: .success)
        } catch {
            findableByName = previous
            toast = ToastMessage(
                text: Self.message(for: error, fallback: "Failed to update name search privacy."),
                kind: .error
            )
        }
        searchPrivacySaving = false
        state = .loaded(groups())
    }

    // MARK: - Usage sharing (optimistic + rollback)

    /// Optimistic `PATCH /api/privacy/settings { usage_analytics }`. Off also
    /// unlinks, on the server, what was linked while it was on.
    private func setUsageAnalytics(_ next: Bool) async {
        guard let previous = usageAnalytics, !searchPrivacySaving else {
            state = .loaded(groups())
            return
        }
        usageAnalytics = next
        searchPrivacySaving = true
        searchPrivacyEdits += 1
        state = .loaded(groups())
        do {
            let response: PrivacySettingsResponse = try await api.request(
                PrivacyEndpoints.updateSettings(PrivacySettingsUpdate(usageAnalytics: next))
            )
            let saved = response.settings.usageAnalytics ?? next
            usageAnalytics = saved
            if let userId = signedInUserID { UsageSharing.shared.learned(saved, for: userId) }
            settingsChanged()
            toast = ToastMessage(
                text: saved
                    ? "Thank you. This helps us see what to make easier."
                    : "Off. What was linked to your account no longer is.",
                kind: .success
            )
        } catch {
            usageAnalytics = previous
            toast = ToastMessage(text: Self.message(for: error, fallback: "Couldn't save that. Try again."), kind: .error)
        }
        searchPrivacySaving = false
        state = .loaded(groups())
    }

    // MARK: - Account deletion

    /// Best effort: a failed read leaves the organizer paragraph out and never
    /// blocks or delays the deletion.
    private func loadOrganizedLiveTrainCount() async {
        organizedLiveTrainCount = 0
        let live: Set<String> = ["published", "active", "paused"]
        let trains = try? await SupportTrainsEndpoints.allMine(role: .organizer) { endpoint in
            try await api.request(endpoint)
        }
        organizedLiveTrainCount = trains?.filter { train in
            train.myRole == "organizer" && live.contains(train.status ?? "")
        }.count ?? 0
    }

    /// Said when the memberships can't be read: money is involved, so it isn't left out. The website says the same.
    private static let membershipsUnread = "We couldn't check whether you have a paid membership. If you do, it ends today, "
        + "and the rest of the time you paid for isn't paid back."

    /// Never blocks or delays the deletion.
    private func loadLeavingNotices() async {
        let answer: AccountLeavingResponse? = try? await api.request(AuthMethodsEndpoints.accountLeaving)
        leavingNotices = answer?.notices ?? [Self.membershipsUnread]
    }

    public func dismissDeleteSheet() {
        guard !isDeletingAccount else { return }
        deleteAccountError = nil
        isDeleteSheetPresented = false
    }

    /// The wallet, once the delete sheet is closed.
    func openWallet() {
        onOpen(.wallet)
    }

    /// The sheet's "Delete My Account" CTA.
    ///
    /// Order matches RN `settings.tsx:103-119`: re-auth **first**, then
    /// `DELETE /api/users/account` (`backend/routes/users.js:4394`), then
    /// a full sign-out that drops the app back to the auth root. The
    /// backend answers 409 when the account still has in-progress gigs or
    /// escrowed payments — that message is surfaced verbatim and nothing
    /// is deleted.
    ///
    /// Persistent login: the re-auth is a server-verifiable step-up
    /// (`X-Step-Up`, purpose `delete_account`) — the password when the
    /// account has one (`GET /api/users/auth-methods` → `hasPassword`),
    /// otherwise the biometry-bound device key of an interactive session.
    /// When neither is available on this device the local device-credential
    /// gate runs instead and the request goes out without the header (the
    /// server then decides; a 403 is surfaced in the sheet).
    public func confirmDeleteAccount() async {
        guard !isDeletingAccount else { return }
        deleteAccountError = nil
        isDeletingAccount = true
        defer { isDeletingAccount = false }

        let stepUpToken: String?
        do {
            stepUpToken = try await obtainDeleteStepUp()
        } catch let error as StepUpError {
            if let message = Self.message(forStepUp: error) {
                deleteAccountError = message
            }
            return
        } catch {
            deleteAccountError = Self.message(for: error, fallback: "We couldn't verify it's you. Please try again.")
            return
        }
        if stepUpToken == nil {
            switch await sensitiveActionGate("Approve account deletion") {
            case .cancelled:
                return
            case let .failed(message):
                deleteAccountError = message
                return
            case .verified:
                break
            }
        }

        // The server revokes this account's sessions before it answers; keep
        // that from ending the session as a security sign-out.
        let deletedUserID = signedInUserID
        auth.accountDeletionInFlight = true
        defer { auth.accountDeletionInFlight = false }
        do {
            _ = try await api.request(AuthMethodsEndpoints.deleteAccount(stepUpToken: stepUpToken))
        } catch {
            if await signedOutByDeletion(despite: error) {
                // No answer confirms the deletion finished, and it can still
                // fail after the sign-out: forget the account on this device
                // and let the login screen say the deletion is unconfirmed.
                isDeleteSheetPresented = false
                if let deletedUserID {
                    await auth.removeRememberedAccount(userId: deletedUserID)
                } else {
                    await auth.signOut()
                }
                auth.setSessionEndReason(.accountDeletionUnconfirmed)
                appLock.clearTransientState()
            } else {
                deleteAccountError = Self.isWithoutAnswer(error) ? Self.unconfirmed : Self.message(
                    for: error,
                    fallback: "Failed to delete account. Please try again."
                )
                deletionWaitsForWallet = Self.isAboutWallet(error)
                // A try that stopped can have ended some of the memberships already.
                Task { await loadLeavingNotices() }
            }
            return
        }
        isDeleteSheetPresented = false
        // An explicit sign-out that also forgets the deleted account's
        // remembered "Welcome back" hint.
        if let deletedUserID {
            await auth.removeRememberedAccount(userId: deletedUserID)
        } else {
            await auth.signOut()
        }
        appLock.clearTransientState()
    }

    /// Whether the server has already signed this account out although no
    /// success came back: the DELETE's answer was lost (timeout, dropped
    /// connection) or a retry was refused as signed out. The server revokes
    /// the account's sessions before it deletes it, so a rejected refresh
    /// means the deletion started. A working session leaves it open: the
    /// server may not have come that far yet.
    private func signedOutByDeletion(despite error: any Error) async -> Bool {
        if case .unauthorized? = error as? APIError {
            return await auth.refreshIfPossible() == .authRejected
        }
        guard Self.isWithoutAnswer(error) else { return false }
        return await auth.refreshIfPossible() == .authRejected
    }

    /// Nothing says whether the account is gone: no answer came back, or a fault on the way spoke for the server,
    /// whose own "not right now" carries a code.
    private static func isWithoutAnswer(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .transport?: true
        case let .server(_, body)?: APIError.code(in: body) == nil
        default: false
        }
    }

    /// Password-first step-up for `delete_account`; `nil` when no
    /// server-verifiable method exists on this device (`.unavailable`).
    /// Throws `.cancelled` / `.invalidPassword` / … for the caller to show.
    private func obtainDeleteStepUp() async throws -> String? {
        let methods: AuthMethodsResponse? = try? await api.request(AuthMethodsEndpoints.methods)
        // Unknown ⇒ let `AuthManager` pick (device key if enrolled, else
        // password); known password ⇒ password only (WORKLOG decision 5).
        let allowed: [String] = methods?.hasPassword == true ? [StepUpMethod.password.rawValue] : []
        do {
            return try await stepUpProvider(.deleteAccount, allowed)
        } catch StepUpError.unavailable {
            return nil
        }
    }

    /// Copy for a failed step-up; `nil` for a user cancel (nothing to say).
    static func message(forStepUp error: StepUpError) -> String? {
        switch error {
        case .cancelled: nil
        case .invalidPassword: "Incorrect password. Try again."
        case .rateLimited: "Too many attempts. Try again in a few minutes."
        case .unavailable: "We couldn't verify it's you on this device. Set a password and try again."
        case .network: "Can't reach Pantopus. Check your connection and try again."
        case let .server(message): message
        }
    }

    /// The session still works, or the phone is offline: the account may be gone, or still going. Close to what
    /// the login screen says once the session has ended.
    private static let unconfirmed =
        "We couldn't confirm your account was deleted. Check your connection, wait a moment, then try again."

    /// The server refused because there is money in the wallet.
    private static func isAboutWallet(_ error: any Error) -> Bool {
        guard case let .clientError(_, body)? = error as? APIError else { return false }
        return APIError.code(in: body) == "WALLET_NOT_EMPTY"
    }

    /// Server-supplied copy when there is one (the 409 bodies carry the
    /// only actionable explanation), otherwise `fallback`.
    private static func message(for error: any Error, fallback: String) -> String {
        guard let apiError = error as? APIError else { return fallback }
        switch apiError {
        case let .clientError(_, message):
            return APIError.friendlyClientMessage(message) ?? fallback
        case let .server(_, body) where APIError.code(in: body) != nil:
            // The server's own sentence: it can't be done right now, and which memberships have ended.
            return APIError.friendlyClientMessage(body) ?? fallback
        default:
            return apiError.errorDescription ?? fallback
        }
    }

    // MARK: - Group projection

    private func groups() -> [GroupedListGroup] {
        [
            biometricSecurityGroup(),
            searchPrivacyGroup(),
            usageGroup(),
            dataGroup(),
            deleteGroup()
        ].compactMap(\.self)
    }

    /// The website's card on Settings → Privacy says the same words
    /// (`UsageSharingCard.tsx`), and so does Android.
    private func usageGroup() -> GroupedListGroup? {
        guard let usageAnalytics else { return nil }
        return GroupedListGroup(
            id: Group.usage,
            overline: "How you use Pantopus",
            helper: "While it's off we still count how often things are used, without knowing it was you. "
                + "Error reports are separate.",
            rows: [
                GroupedListRow(
                    id: Row.usageAnalytics,
                    label: "Share how I use Pantopus",
                    subtext: "Links the screens and buttons you use to your account, so we can see what to make easier. "
                        + "Never what you write, your address or where you are.",
                    control: .toggle(isOn: usageAnalytics),
                    accessibilityIdentifier: "usage-analytics-switch"
                )
            ]
        )
    }

    private func biometricSecurityGroup() -> GroupedListGroup {
        GroupedListGroup(
            id: Group.biometricSecurity,
            overline: "BIOMETRIC SECURITY",
            rows: [
                GroupedListRow(
                    id: "appLockToggle",
                    label: "Lock Pantopus when I leave the app",
                    subtext: "Confirm it's you every time you come back. Wallet, Mail, access codes and documents always ask.",
                    control: .toggle(isOn: appLock.preferenceEnabled),
                    accessibilityIdentifier: "appLockToggle",
                    toggleEnabled: !isChangingAppLock
                ),
                GroupedListRow(
                    id: "appLockCapabilityStatus",
                    label: "Current Capability",
                    control: .chipStatus(
                        label: appLock.capability.statusText,
                        tone: appLock.capability == .available ? .success : .warning,
                        includesChevron: false
                    ),
                    accessibilityIdentifier: "appLockCapabilityStatus"
                ),
                GroupedListRow(
                    id: "appLockOpenSettings",
                    label: "Open Device Settings",
                    control: .chevron,
                    accessibilityIdentifier: "appLockOpenSettings"
                )
            ]
        )
    }

    /// The only backend-backed card on this screen —
    /// `UserPrivacySettings.search_visibility` + `.findable_by_name`.
    /// Radio labels + helper copy are RN's
    /// (`settings/privacy.tsx:20-33`, `:476-556`) word for word.
    private func searchPrivacyGroup() -> GroupedListGroup {
        var rows = Self.searchVisibilityOptions.map { option in
            GroupedListRow(
                id: "\(Row.searchVisibilityPrefix).\(option.key)",
                label: option.label,
                control: .radio(isSelected: option.key == searchVisibility),
                accessibilityIdentifier: "search-visibility-\(option.key)"
            )
        }
        if searchPrivacyLoadFailed {
            // The card has no pull-to-refresh; this row is the way back.
            rows.insert(
                GroupedListRow(
                    id: Row.searchPrivacyRetry,
                    label: "Try again",
                    control: .chevron,
                    accessibilityIdentifier: "search-privacy-retry"
                ),
                at: 0
            )
        }
        rows.append(
            GroupedListRow(
                id: Row.findableByName,
                label: "Find me by real name",
                subtext: "Let people search your account first, middle, or last name "
                    + "when your search visibility allows them.",
                control: .toggle(isOn: findableByName),
                accessibilityIdentifier: "findable-by-name-switch"
            )
        )
        return GroupedListGroup(
            id: Group.searchPrivacy,
            overline: "Find me in search",
            helper: searchPrivacyLoadFailed
                ? "Search privacy could not load. Try again before changing this setting."
                : Self.searchVisibilityHelp[searchVisibility],
            rows: rows
        )
    }

    private func dataGroup() -> GroupedListGroup {
        var rows = [
            GroupedListRow(
                id: "downloadData",
                label: "Download your data",
                // Export is by request (the Data export screen emails
                // the privacy team); there is no automated ZIP yet.
                subtext: "Request a copy by email",
                control: .chevron,
                leadingIcon: .download
            ),
            GroupedListRow(
                id: "whatWeCollect",
                label: "What we collect",
                subtext: "Full data policy & current categories",
                control: .chevron,
                leadingIcon: .fileText
            )
        ]
        if showsKnownBusinesses {
            rows.append(GroupedListRow(
                id: Row.knownBusinesses,
                label: "Businesses that know me",
                subtext: "The businesses you've paid, and hiding from one",
                control: .chevron,
                leadingIcon: .store,
                accessibilityIdentifier: "knownBusinessesRow"
            ))
        }
        return GroupedListGroup(id: Group.data, overline: "Your data", rows: rows)
    }

    private func deleteGroup() -> GroupedListGroup {
        GroupedListGroup(
            id: Group.delete,
            rows: [
                GroupedListRow(
                    id: "deleteAccount",
                    label: "Delete account",
                    // The design frame reads "Permanent. 30-day grace
                    // period." — `users.js:4394` has no grace window, it
                    // hard-deletes on the spot, so the row can't promise
                    // one. Mirrored on Android; flagged for design review.
                    subtext: "Permanent. This can't be undone.",
                    control: .chevron,
                    destructive: true
                )
            ]
        )
    }

    // MARK: - Stable identifiers

    public enum Group {
        public static let biometricSecurity = "biometricSecurity"
        public static let searchPrivacy = "searchPrivacy"
        public static let usage = "usage"
        public static let data = "data"
        public static let delete = "delete"
    }

    /// Row ids the view-model routes on by name.
    public enum Row {
        /// `searchVisibility.<everyone|mutuals|nobody>`.
        public static let searchVisibilityPrefix = "searchVisibility"
        public static let findableByName = "findableByName"
        public static let usageAnalytics = "usageAnalytics"
        public static let searchPrivacyRetry = "searchPrivacyRetry"
        public static let deleteAccount = "deleteAccount"
        public static let knownBusinesses = "knownBusinesses"
    }

    private var signedInUserID: String? {
        guard case let .signedIn(user) = auth.state else { return nil }
        return user.id
    }

    // MARK: - Seed data (parity contract — mirrored in Android)

    struct Option {
        let key: String
        let label: String
        let sub: String?
    }

    /// `search_visibility` enum values + RN's labels
    /// (`settings/privacy.tsx:20-28`). Order is RN's.
    static let searchVisibilityOptions: [Option] = [
        Option(key: "everyone", label: "Everyone", sub: nil),
        Option(key: "mutuals", label: "Connections", sub: nil),
        Option(key: "nobody", label: "Hidden", sub: nil)
    ]

    /// Helper line under the card — describes the *selected* option, as
    /// RN does (`SEARCH_VISIBILITY_HELP`, `settings/privacy.tsx:30-33`).
    static let searchVisibilityHelp: [String: String] = [
        "everyone": "Your profile can appear when people search your handle or display name.",
        "mutuals": "Only connected people can find your profile in search or open its page.",
        "nobody": "Your profile is hidden from search, and nobody else can open its page, not even your connections."
    ]
}

private extension String {
    /// Returns the remainder after `prefix`, or `nil` if the prefix
    /// doesn't match — keeps the radio-id parsing in `selectRadio` tidy.
    func dropPrefix(_ prefix: String) -> String? {
        hasPrefix(prefix) ? String(dropFirst(prefix.count)) : nil
    }
}
