//
//  SettingsViewModels.swift
//  Pantopus
//
//  The Settings index GroupedListDataSource — `SettingsIndexViewModel`:
//  chevron rows + Verified / Stripe status chips, routing taps via
//  `onNavigate`.
//
//  A14.5 Notification preferences and A14.7 Privacy moved to their own
//  files under `Features/Settings/{Notifications,Privacy}/`.
//

// swiftlint:disable cyclomatic_complexity

import Foundation
import Observation

// MARK: - Index

/// Top-level Settings index. Chevron rows + status chips. Read-only —
/// the only mutation is "log out" which routes via `onSignOut`.
@Observable
@MainActor
public final class SettingsIndexViewModel: GroupedListDataSource {
    public var title: String {
        "Settings"
    }

    public var footerCaption: String? {
        footer
    }

    public private(set) var state: GroupedListState = .loading

    private let api: APIClient
    private let auth: AuthManager
    /// Set by the hosting Settings screen, which keeps this model while it is open.
    @ObservationIgnored var onNavigate: @MainActor (SettingsRoute) -> Void
    private var footer: String?
    private var stripeConnected: Bool?
    /// Tri-state on purpose. `nil` = we could not read the account's real
    /// verification state, and an unknown state must never render the
    /// success chip — an unverified account seeing "Verified" on its own
    /// Settings row is a trust bug, so `nil` falls back to a plain chevron.
    private var verified: Bool?
    /// Raw `User.profile_visibility` (`public | registered | private`).
    /// `nil` when unread — the row then ships without a subtext rather
    /// than asserting a preference the user may not hold.
    private var profileVisibility: String?
    private var blockCount: Int = 0
    private var isAdmin: Bool = false
    /// What Pantopus keeps on this iPhone (Storage & data); nil until measured.
    private var storageBytes: Int?
    /// "Pulse, reinvented": the person's own Pantopus AI choice, read only while the switch is on for them.
    var pantopusAI: Bool?

    init(
        api: APIClient = .shared,
        auth: AuthManager = .shared,
        onNavigate: @escaping @MainActor (SettingsRoute) -> Void = { _ in }
    ) {
        self.api = api
        self.auth = auth
        self.onNavigate = onNavigate
    }

    public func load() async {
        // The destinations are already known. Keep them usable while their
        // optional status labels load, including when a provider is slow.
        // Identity + footer from auth state. The session `UserDTO` carries
        // no verification flag, so the chip is fetched below rather than
        // guessed from the email.
        if case let .signedIn(user) = auth.state {
            footer = "\(user.email) · ID \(String(user.id.prefix(8)))"
            isAdmin = user.isAdmin
        }
        rebuild()
        // Block count (best-effort) — both lists the Blocked users screen
        // shows: Identity Firewall profile blocks and personal blocks
        // (`GET /api/users/blocked`).
        let profileBlocksTask: Task<PrivacyBlocksResponse?, Never> = start { try await self.you(PrivacyEndpoints.blocks) }
        let personalBlocksTask: Task<UserBlocksResponse?, Never> = start { try await self.you(BlocksEndpoints.blocked) }
        // Real verification state — `GET /api/users/profile` → `user.verified`
        // (`backend/routes/users.js:1962`). Same field the Verification
        // Center sub-screen reports; on failure we stay `nil` (unknown).
        let profileTask: Task<ProfileResponse?, Never> = start { try await self.you(UsersEndpoints.profile()) }
        // "Stripe connected" chip on Payments & payouts: only when the
        // connected account can take charges and pay out. No account (404)
        // or a failed read shows the plain chevron. Payout status is
        // sensitive: always read from the server, never kept.
        let connectTask: Task<ConnectAccountStatusResponse?, Never> = start {
            try await self.api.request(ConnectEndpoints.accountStatus())
        }
        let profileBlocks = await profileBlocksTask.value
        let personalBlocks = await personalBlocksTask.value
        if profileBlocks != nil || personalBlocks != nil {
            blockCount = (profileBlocks?.blocks.count ?? 0) + (personalBlocks?.blocked.count ?? 0)
        }
        if let profile = await profileTask.value {
            verified = profile.user.verified
            profileVisibility = profile.user.profileVisibility
        } else {
            verified = nil
            profileVisibility = nil
        }
        stripeConnected = await connectTask.value.map { $0.account.chargesEnabled && $0.account.payoutsEnabled }
        storageBytes = await StorageDataViewModel.measure().total
        pantopusAI = await Self.readPantopusAI()
        rebuild()
    }

    /// Starts one best-effort read now. Reads run side by side as tasks
    /// awaited through `.value`, not `async let`: the `async let` fan-out
    /// crashed the iOS 18 test host ("freed pointer was not the last
    /// allocation").
    private func start<T: Sendable>(_ operation: @escaping @Sendable () async throws -> T) -> Task<T?, Never> {
        Task { try? await operation() }
    }

    /// Own profile and settings through the screen store (You: 10 minutes),
    /// shared with the You screen.
    private func you<Value: Decodable & Sendable>(_ endpoint: Endpoint) async throws -> Value {
        try await ScreenStore.store(for: api).load(endpoint, as: Value.self, kind: .you, topics: [ScreenTopic.profileMe]).value
    }

    private func rebuild() {
        var groups: [GroupedListGroup?] = [
            accountGroup(),
            securityGroup(),
            privacyGroup(),
            notificationsGroup(),
            waysICanHelpGroup(),
            thisIPhoneGroup(),
            paymentsGroup(),
            supportGroup()
        ]
        if isAdmin { groups.append(adminGroup()) }
        groups.append(signOutGroup())
        state = .loaded(groups.compactMap { $0 })
    }

    private func accountGroup() -> GroupedListGroup {
        let verificationChip: RowControl = if verified == true {
            .chipStatus(label: "Verified", tone: .success, includesChevron: true)
        } else if verified == false {
            .chipStatus(label: "Unverified", tone: .warning, includesChevron: true)
        } else {
            .chevron
        }
        return GroupedListGroup(
            id: "account",
            overline: "Account",
            rows: [
                GroupedListRow(id: "editProfile", label: "Edit profile", control: .chevron),
                GroupedListRow(id: "password", label: "Password", control: .chevron),
                GroupedListRow(id: "verification", label: "Verification", control: verificationChip)
            ]
        )
    }

    /// Persistent login — trusted devices, sign out everywhere, security
    /// preferences and the security-event timeline (design §7.6 / §7.7).
    /// Mirrors Android's `security` group / `settings.devices.row`.
    private func securityGroup() -> GroupedListGroup {
        GroupedListGroup(
            id: "security",
            overline: "Security",
            rows: [
                GroupedListRow(
                    id: "devices",
                    label: "Devices & sessions",
                    subtext: "Trusted devices, sign out everywhere, security activity",
                    control: .chevron,
                    accessibilityIdentifier: "settings.devices.row"
                )
            ]
        )
    }

    private func privacyGroup() -> GroupedListGroup {
        GroupedListGroup(
            id: "privacy",
            overline: "Privacy",
            rows: [
                GroupedListRow(
                    id: "blocks",
                    label: "Blocked users",
                    subtext: blockCount > 0 ? "\(blockCount) \(blockCount == 1 ? "person" : "people")" : nil,
                    control: .chevron
                ),
                GroupedListRow(
                    id: "visibility",
                    label: "Visibility preferences",
                    subtext: Self.visibilitySubtext(profileVisibility),
                    control: .chevron
                ),
                GroupedListRow(id: "export", label: "Data export", control: .chevron),
                // What the assistant keeps for this person alone (AI phase 3 contract §5.7).
                GroupedListRow(
                    id: "memory",
                    label: "What Pantopus remembers",
                    control: .chevron,
                    accessibilityIdentifier: "settings.memory"
                ),
                // The standing rules the person turned on (AI phase 3 contract §18.5).
                GroupedListRow(
                    id: "rules",
                    label: "What Pantopus does for you",
                    control: .chevron,
                    accessibilityIdentifier: "settings.rules"
                )
            ] + pantopusAIRows + [
                // Said by its name, one tap from here: the Privacy screen at its Delete part (its own way in stays).
                GroupedListRow(
                    id: "deleteAccount",
                    label: "Delete account",
                    control: .chevron,
                    accessibilityIdentifier: "settings.deleteAccount"
                )
            ]
        )
    }

    private func notificationsGroup() -> GroupedListGroup {
        GroupedListGroup(
            id: "notifications",
            overline: "Notifications",
            rows: [
                GroupedListRow(
                    id: "notificationPreferences",
                    label: "Notification preferences",
                    subtext: "Push, email, SMS",
                    control: .chevron
                )
            ]
        )
    }

    /// Storage & data (Instant Screens contract section 7), after Notifications.
    private func thisIPhoneGroup() -> GroupedListGroup {
        let size: RowControl = storageBytes.map {
            .chipStatus(label: StorageDataViewModel.format($0), tone: .neutral, includesChevron: true)
        } ?? .chevron
        return GroupedListGroup(
            id: "thisIPhone",
            overline: "This \(DeviceWords.name)",
            rows: [
                GroupedListRow(id: "storageData", label: "Storage & data", subtext: "Photos and saved pages", control: size)
            ]
        )
    }

    private func paymentsGroup() -> GroupedListGroup {
        let stripeChip: RowControl =
            stripeConnected == true
                ? .chipStatus(label: "Stripe connected", tone: .success, includesChevron: true)
                : .chevron
        return GroupedListGroup(
            id: "payments",
            overline: "Payments",
            rows: [
                GroupedListRow(id: "paymentsPayouts", label: "Payments & payouts", control: stripeChip)
            ]
        )
    }

    private func supportGroup() -> GroupedListGroup {
        // A14.3 — the design JSX titles the Help/Legal/About group "About"
        // (the `id` stays "support" so routing + tests are unaffected).
        GroupedListGroup(
            id: "support",
            overline: "About",
            rows: [
                GroupedListRow(id: "help", label: "Help", control: .chevron),
                GroupedListRow(id: "legal", label: "Legal", control: .chevron),
                GroupedListRow(
                    id: "about",
                    label: "About Pantopus",
                    subtext: Self.versionString(),
                    control: .chevron
                )
            ]
        )
    }

    private func adminGroup() -> GroupedListGroup {
        GroupedListGroup(
            id: "admin",
            overline: "Admin",
            rows: [
                GroupedListRow(
                    id: "reviewClaims",
                    label: "Review claims",
                    subtext: "Home-ownership claim queue",
                    control: .chevron
                )
            ]
        )
    }

    private func signOutGroup() -> GroupedListGroup {
        GroupedListGroup(
            id: "session",
            overline: nil,
            rows: [
                GroupedListRow(id: "signOut", label: "Sign out", control: .chevron, destructive: true)
            ]
        )
    }

    public func tapRow(_ rowId: String) async {
        switch rowId {
        case "editProfile": onNavigate(.editProfile)
        case "password": onNavigate(.password)
        case "devices": onNavigate(.securityDevices)
        case "verification": onNavigate(.verification)
        case "blocks": onNavigate(.blocks)
        case "visibility": onNavigate(.privacy)
        case "notificationPreferences": onNavigate(.notifications)
        case "waysICanHelp": onNavigate(.waysICanHelp)
        case "storageData": onNavigate(.storageData)
        case "export": onNavigate(.dataExport)
        case "memory": onNavigate(.assistantMemory)
        case "rules": onNavigate(.assistantRules)
        case "deleteAccount": onNavigate(.deleteAccount)
        case "paymentsPayouts": onNavigate(.paymentsPayouts)
        case "help": onNavigate(.help)
        case "legal": onNavigate(.legal)
        case "about": onNavigate(.about)
        case "reviewClaims": onNavigate(.reviewClaims)
        case "signOut":
            // Ask first, as the You screen does; the host signs out on confirm.
            onNavigate(.confirmSignOut)
        default: break
        }
    }

    public func toggleRow(_ rowId: String, isOn: Bool) async {
        if await togglePantopusAI(rowId, isOn: isOn) { rebuild() }
    }

    public func selectRadio(_: String) async {}
    public func setSlider(_: String, index _: Int) async {}

    /// Human label for `User.profile_visibility`. Unknown / unread values
    /// return `nil` so the row omits the subtext rather than claiming a
    /// setting the account may not have.
    static func visibilitySubtext(_ raw: String?) -> String? {
        switch (raw ?? "").lowercased() {
        case "public": "Anyone"
        case "registered": "Signed-in people"
        case "private": "Only you"
        default: nil
        }
    }

    private static func versionString() -> String {
        let dict = Bundle.main.infoDictionary
        let version = dict?["CFBundleShortVersionString"] as? String ?? "?"
        let build = dict?["CFBundleVersion"] as? String ?? "?"
        return "Version \(version) (\(build))"
    }
}

/// Sentinel routes the Settings index can ask its host to push.
public enum SettingsRoute: Sendable, Hashable {
    case editProfile
    case password
    /// Settings → Security & devices (persistent login).
    case securityDevices
    case verification
    case blocks
    case notifications
    case privacy
    case dataExport
    /// Privacy → What Pantopus remembers (AI phase 3 contract §5.7).
    case assistantMemory
    /// Privacy → What Pantopus does for you (AI phase 3 contract §18.5).
    case assistantRules
    /// Privacy → Delete account: the Privacy screen at its Delete part.
    case deleteAccount
    /// This iPhone → Storage & data (Instant Screens contract section 7).
    case storageData
    case paymentsPayouts
    /// "Ways I Can Help" (Track A dispatch, 2B), while it is on for the person.
    case waysICanHelp
    case help
    case legal
    case about
    /// Admin Review-claims queue. Only emitted when the signed-in user
    /// has `isAdmin == true`; the host pushes `HubRoute.reviewClaims`.
    case reviewClaims
    /// The Log out row: the host asks "Sign out of Pantopus?" first.
    case confirmSignOut
    case didSignOut
}
