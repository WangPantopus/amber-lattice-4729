//
//  SettingsView.swift
//  Pantopus
//
//  Settings hub. Hosts the index (`GroupedListView`) plus every
//  sub-route. P8 / T6.2c wired six previously-placeholder rows to
//  real screens (Blocked users, Password, Verification, Help, Legal,
//  About). P5.2 / A14.6 wired Payments. Data export stays on
//  `NotYetAvailableView` per Q7's "park until P8.5" decision.
//

import SwiftUI

/// Sentinel routes within the Settings stack.
public enum SettingsStackRoute: Hashable {
    case notifications
    case privacy
    /// The Privacy screen at its Delete account part.
    case deleteAccount
    case identityCenter
    case blockedUsers
    case password
    /// Persistent login — Settings → Security & devices (trusted-device
    /// registry, sign out other devices, Lockdown, security preferences,
    /// recent security events). `Features/Settings/Security/DevicesView`.
    case securityDevices
    case verification
    case help
    case legal
    case legalContent(LegalDocument)
    case about
    /// P5.2 / A14.6 — Settings → Payments (payments-out · Stripe
    /// setup · payout routing). Distinct from A10.10 Wallet
    /// (earnings-in) which lives under the Wallet tab.
    case payments
    case dataExport
    /// Privacy → "Businesses that know me" (board U1).
    case knownBusinesses
    /// Privacy → What Pantopus remembers (AI phase 3 contract §5.7).
    case assistantMemory
    /// Privacy → What Pantopus does for you (AI phase 3 contract §18.5).
    case assistantRules
    /// This iPhone → Storage & data (photos, saved pages, Clear cache).
    case storageData
    /// "Ways I Can Help" (Track A dispatch, 2B).
    case waysICanHelp
    /// One route intentionally parked until P8.5: data export wizard.
    /// See `docs/t6-open-questions-decisions.md` Q7.
    case placeholder(label: String)
}

public struct SettingsView: View {
    @Environment(AuthManager.self) private var auth
    @State private var showsSignOutConfirm = false
    @State private var path: [SettingsStackRoute] = []
    /// The index's rows, kept while Settings is open: coming back from a
    /// sub-screen shows them as they were and refreshes them quietly.
    @State private var indexModel = SettingsIndexViewModel()
    /// Set when a caller opens Settings straight on a sub-screen (e.g.
    /// Payments). Its Back then returns to that caller, not to the index.
    private let initialRoute: SettingsStackRoute?
    private let onClose: @MainActor () -> Void
    private let onEditProfile: @MainActor () -> Void
    private let onOpenVerificationHomes: @MainActor () -> Void
    private let onOpenReviewClaims: @MainActor () -> Void
    private let onOpenWallet: @MainActor () -> Void
    /// Identity Center's Public profile card. The host opens its audience
    /// profile, where setup, sharing, broadcasts and the inbox are wired.
    private let onOpenAudienceProfile: @MainActor () -> Void
    private let onSignedOut: @MainActor () -> Void

    public init(
        initialRoute: SettingsStackRoute? = nil,
        onClose: @escaping @MainActor () -> Void = {},
        onEditProfile: @escaping @MainActor () -> Void = {},
        onOpenVerificationHomes: @escaping @MainActor () -> Void = {},
        onOpenReviewClaims: @escaping @MainActor () -> Void = {},
        onOpenWallet: @escaping @MainActor () -> Void = {},
        onOpenAudienceProfile: @escaping @MainActor () -> Void = {},
        onSignedOut: @escaping @MainActor () -> Void = {}
    ) {
        _path = State(initialValue: initialRoute.map { [$0] } ?? [])
        self.initialRoute = initialRoute
        self.onClose = onClose
        self.onEditProfile = onEditProfile
        self.onOpenVerificationHomes = onOpenVerificationHomes
        self.onOpenReviewClaims = onOpenReviewClaims
        self.onOpenWallet = onOpenWallet
        self.onOpenAudienceProfile = onOpenAudienceProfile
        self.onSignedOut = onSignedOut
    }

    public var body: some View {
        currentView
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.Color.appBg)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("settings")
            .alert(
                "Sign out of Pantopus?",
                isPresented: $showsSignOutConfirm
            ) {
                Button("Sign out", role: .destructive) {
                    Task {
                        await auth.signOut()
                        onSignedOut()
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(
                    "You'll need to sign in again to use your account. "
                        + "Signing out removes what Pantopus saved on this \(DeviceWords.plainName)."
                )
            }
    }

    @ViewBuilder private var currentView: some View {
        if let route = path.last {
            destination(for: route)
        } else {
            indexView
        }
    }

    private var indexView: some View {
        GroupedListView(dataSource: indexModel, onBack: onClose)
            .accessibilityIdentifier("settings")
            .onAppear { indexModel.onNavigate = { route in handle(route: route) } }
            // Your profile or settings changed elsewhere (`profile:me`): the rows re-read.
            .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.profileMe) }, perform: { await indexModel.load() })
    }

    @ViewBuilder private func destination(for route: SettingsStackRoute) -> some View {
        switch route {
        case .notifications, .privacy, .deleteAccount, .knownBusinesses, .waysICanHelp:
            groupedDestination(for: route)
        case .identityCenter:
            IdentityCenterView(
                onBack: { popLast() },
                onOpenIdentity: { card in
                    if card.kind == .publicProfile {
                        onOpenAudienceProfile()
                    }
                },
                onOpenRow: { row in
                    // The rows this stack has screens for.
                    switch row.id {
                    case "blockedPersonal": path.append(.blockedUsers)
                    case "dataExport": path.append(.dataExport)
                    default: break
                    }
                }
            )
        case .legal:
            LegalIndexView(
                onBack: { popLast() },
                onSelect: { doc in path.append(.legalContent(doc)) }
            )
        case let .legalContent(doc):
            LegalContentView(document: doc) { popLast() }
        case let .placeholder(label):
            // Settings renders `path.last` without a navigation bar, so the
            // placeholder carries the Settings top bar for its way back.
            VStack(spacing: Spacing.s0) {
                SettingsTopBar(title: label) { popLast() }
                NotYetAvailableView(tabName: label, icon: .info) { popLast() }
            }
        case .blockedUsers, .password, .securityDevices, .verification, .help, .about, .payments, .dataExport, .storageData,
             .assistantMemory, .assistantRules:
            settingsDestination(for: route)
        }
    }

    @ViewBuilder private func settingsDestination(for route: SettingsStackRoute) -> some View {
        switch route {
        case .blockedUsers:
            BlockedUsersView { popLast() }
        case .password:
            PasswordChangeView { popLast() }
        case .securityDevices:
            DevicesView { popLast() }
        case .verification:
            VerificationCenterView(viewModel: VerificationCenterViewModel(onOpenClaims: onOpenVerificationHomes)) { popLast() }
        case .help:
            HelpCenterView { popLast() }
        case .about:
            AboutView { popLast() }
        case .payments:
            PaymentsView(onBack: { popLast() }, onOpenWallet: onOpenWallet)
        case .dataExport:
            DataExportView { popLast() }
        case .storageData:
            StorageDataView { popLast() }
        case .assistantMemory:
            AssistantMemoryView { popLast() }
        case .assistantRules:
            AssistantRulesView { popLast() }
        default:
            EmptyView()
        }
    }

    @ViewBuilder private func groupedDestination(for route: SettingsStackRoute) -> some View {
        switch route {
        case .notifications:
            NotificationSettingsView { popLast() }
        case .privacy, .deleteAccount:
            PrivacyView(viewModel: PrivacySettingsViewModel { link in
                switch link {
                case .dataExport: path.append(.dataExport)
                case .privacyPolicy: path.append(.legalContent(.privacy))
                case .knownBusinesses: path.append(.knownBusinesses)
                }
            }, startsAtDelete: route == .deleteAccount) { popLast() }
        case .knownBusinesses:
            KnownBusinessesView { popLast() }
        case .waysICanHelp:
            WaysICanHelpView(onBack: { popLast() }, onOpenPayouts: { path.append(.payments) })
        default:
            EmptyView()
        }
    }

    private func popLast() {
        if path.count == 1, let initialRoute, path.first == initialRoute {
            onClose()
            return
        }
        if !path.isEmpty { path.removeLast() }
    }

    private func handle(route: SettingsRoute) {
        if let stack = Self.stackRoute(for: route) {
            path.append(stack)
            return
        }
        switch route {
        case .editProfile: onEditProfile()
        case .reviewClaims: onOpenReviewClaims()
        case .confirmSignOut: showsSignOutConfirm = true
        case .didSignOut: onSignedOut()
        default: break
        }
    }

    private static func stackRoute(for route: SettingsRoute) -> SettingsStackRoute? {
        // Profiles & Privacy is the unified destination. Launch cut #2
        // (Personas): the Identity Center is hidden, so the row opens the
        // privacy settings themselves (Blocked users keeps its own row).
        if route == .privacy { return LaunchFeatures.personas ? .identityCenter : .privacy }
        return directStackRoutes[route]
    }

    /// Rows that open one sub-screen of this stack. Data export is parked
    /// until P8.5 (docs/t6-open-questions-decisions.md Q7). Payments is
    /// P5.2 / A14.6 (payments-out · Stripe setup · payout routing), distinct
    /// from A10.10 Wallet (earnings-in), which the host still surfaces via
    /// `onOpenWallet` for any tab-level entry that needs it.
    private static var directStackRoutes: [SettingsRoute: SettingsStackRoute] {
        [
            .notifications: .notifications,
            .blocks: .blockedUsers,
            .password: .password,
            .securityDevices: .securityDevices,
            .verification: .verification,
            .dataExport: .dataExport,
            .assistantMemory: .assistantMemory,
            .assistantRules: .assistantRules,
            .deleteAccount: .deleteAccount,
            .storageData: .storageData,
            .waysICanHelp: .waysICanHelp,
            .paymentsPayouts: .payments,
            .help: .help,
            .legal: .legal,
            .about: .about
        ]
    }
}

#Preview {
    SettingsView()
        .environment(AuthManager.previewSignedIn)
}
