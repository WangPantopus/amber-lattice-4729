//
//  HomeDashboardView.swift
//  Pantopus
//
//  Concrete content-detail screen for a Home. Hero header + grid-tabs
//  body + FAB CTA.
//

// swiftlint:disable file_length type_body_length

import SwiftUI

/// Home Dashboard screen wired to `GET /api/homes/:id` (with public-profile fallback).
struct HomeDashboardView: View {
    @Environment(AuthManager.self) private var auth
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @State private var viewModel: HomeDashboardViewModel
    @State private var showsInviteOwner = false
    /// The invitation as a page, its fields beside what it says (`HomeSheetWay.fillsWindow`). It covers this screen, so
    /// unlike the sheet it stays when this one goes off the screen.
    @State private var invitePage: HomeFormOpening?
    @State private var isVisible = false
    /// The + stands in the bar: on a page this small it would float over the tiles (`isSmall`).
    @State private var plusInBar = false
    @State private var showsCreate = false

    private static let actionLabels: [String: String] = [
        "add_task": "Add Task",
        "track_bill": "Track Bill",
        "track_package": "Track Package",
        "add_pet": "Add Pet",
        "create_poll": "Create Poll",
        "send_mail": "Send Mail",
        "log_package": "Log a package",
        "view_packages": "Packages",
        "add_member": "Add member",
        "add_mail": "Add mail",
        "verify": "Verify home",
        "view_bills": "Bills",
        "view_polls": "Polls",
        "view_maintenance": "Maintenance",
        "pets": "Pets",
        "calendar": "Calendar",
        "view_docs": "Documents",
        "view_emergency": "Emergency info",
        "view_tasks": "Tasks",
        "access_codes": "Access codes",
        "view_claims": "Claims",
        "view_property_details": "Property details"
    ]
    private let homeId: String
    private let onBack: (() -> Void)?
    private let onClaimOwnership: (() -> Void)?
    private let onOpenClaimsList: (() -> Void)?
    /// Route to the Bills list for this home (T5.2.2).
    private let onOpenBills: (() -> Void)?
    /// Route to the Polls list for this home (T6.3e).
    private let onOpenPolls: (() -> Void)?
    /// Host-supplied navigation for actions whose dedicated screen
    /// isn't built yet (Log package, Add mail, etc). Receives the
    /// human-readable action label.
    private let onOpenPlaceholder: ((String) -> Void)?
    /// Push onto the host stack when the user taps the Pets quick-action
    /// tile. Receives this home's id so the destination can pre-fetch.
    private let onOpenPets: ((String) -> Void)?
    /// Push onto the host stack when the user taps the Calendar
    /// quick-action tile (T6.4c / P18).
    private let onOpenCalendar: ((String) -> Void)?
    /// Push onto the host stack when the user taps the Documents
    /// quick-action tile (T6.4b / P17).
    private let onOpenDocs: ((String) -> Void)?
    /// Push onto the host stack when the user taps the Emergency info
    /// quick-action tile (T6.4b / P17).
    private let onOpenEmergency: ((String) -> Void)?
    /// Push onto the host stack when the user taps the Packages
    /// quick-action tile. Receives this home's id (T6.3d / P14).
    private let onOpenPackages: ((String) -> Void)?
    /// Push onto the host stack when the user taps the Access codes
    /// onboarding step. Receives this home's id and optional display name.
    private let onOpenAccessCodes: ((String, String?) -> Void)?
    /// Pushed onto the host stack from the "Guest passes" tile.
    private let onOpenGuestPasses: ((String) -> Void)?
    /// Push onto the host stack when the user taps the Tasks (T6.3c)
    /// quick-action tile. Receives this home's id so the destination
    /// can pre-fetch.
    private let onOpenTasks: ((String) -> Void)?
    /// T6.3b / P10 - Push onto the host stack when the user taps the
    /// Maintenance quick-action tile. Receives this home's id.
    private let onOpenMaintenance: ((String) -> Void)?
    /// Push the home's issue tracker when the user taps "Issues" in the
    /// Overview section. The Home-context drawer that lists Issues is not
    /// shown in the app, so this is the dashboard's way in.
    private let onOpenIssues: ((String) -> Void)?
    /// Push onto the host stack when the user taps the Members
    /// quick-action tile or "Add member" CTA (T6.3a / P9). Receives
    /// this home's id so the destination can pre-fetch the roster.
    private let onOpenMembers: ((String) -> Void)?
    /// A.4 / A13.5 - Push onto the host stack when the user taps the
    /// "Property details" affordance in the Overview section. Receives
    /// this home's id so the destination can resolve the property.
    private let onOpenPropertyDetails: ((String) -> Void)?
    /// A14.1 (P5.1) — Push onto the host stack when the user taps the
    /// top-bar settings affordance. Routes to the per-home Settings
    /// index. Typed `@MainActor @Sendable` because the closure is
    /// captured inside the `ContentDetailTopBarAction`'s Sendable
    /// handler.
    private let onOpenSettings: (@MainActor @Sendable (String) -> Void)?
    /// H1 — "Hire help" on a seasonal-checklist item. Receives the
    /// `GigsCategory` raw value derived from the item's `gig_category`
    /// so the host can open the gig composer pre-filtered (RN routes to
    /// `/gig-v2/new?initialText=…`).
    private let onHireHelp: ((String, GigChecklistLink) -> Void)?
    /// FAB → "Add Task". Opens the household-task create form for this
    /// home. Mirrors RN `homes/[id]/index.tsx:155`
    /// (`/homes/:id/tasks?create=true`).
    private let onAddTask: ((String) -> Void)?
    /// FAB → "Track Bill" (RN `homes/[id]/index.tsx:156`).
    private let onTrackBill: ((String) -> Void)?
    /// FAB → "Track Package" (RN `homes/[id]/index.tsx:157`).
    private let onTrackPackage: ((String) -> Void)?
    /// FAB → "Send Mail" — opens the mail composer
    /// (RN `homes/[id]/index.tsx:160`).
    private let onSendMail: ((String) -> Void)?
    /// The "Ownership" tab — the host's ownership screen for this home.
    private let onOpenOwnership: ((String) -> Void)?
    /// "Your home's record" near the top — the host's record page for this home.
    private let onOpenRecord: ((String) -> Void)?
    /// "Residency status", for someone who can't open this home yet: what happens next with their request.
    private let onOpenResidencyStatus: ((String) -> Void)?
    /// After a recorded sale (VERIFY2): the leave-this-home step, and the verify sheet. Without both, the question isn't
    /// asked here.
    private let onMovedOut: ((String) -> Void)?
    private let onConfirmHome: ((String) -> Void)?
    @State private var sale: SaleQuestionModel

    init(
        homeId: String,
        onBack: (() -> Void)? = nil,
        onClaimOwnership: (() -> Void)? = nil,
        onOpenClaimsList: (() -> Void)? = nil,
        onOpenBills: (() -> Void)? = nil,
        onOpenPolls: (() -> Void)? = nil,
        onOpenPlaceholder: ((String) -> Void)? = nil,
        onOpenPets: ((String) -> Void)? = nil,
        onOpenCalendar: ((String) -> Void)? = nil,
        onOpenDocs: ((String) -> Void)? = nil,
        onOpenEmergency: ((String) -> Void)? = nil,
        onOpenPackages: ((String) -> Void)? = nil,
        onOpenAccessCodes: ((String, String?) -> Void)? = nil,
        onOpenGuestPasses: ((String) -> Void)? = nil,
        onOpenTasks: ((String) -> Void)? = nil,
        onOpenMaintenance: ((String) -> Void)? = nil,
        onOpenIssues: ((String) -> Void)? = nil,
        onOpenMembers: ((String) -> Void)? = nil,
        onOpenPropertyDetails: ((String) -> Void)? = nil,
        onOpenSettings: (@MainActor @Sendable (String) -> Void)? = nil,
        onHireHelp: ((String, GigChecklistLink) -> Void)? = nil,
        onAddTask: ((String) -> Void)? = nil,
        onTrackBill: ((String) -> Void)? = nil,
        onTrackPackage: ((String) -> Void)? = nil,
        onSendMail: ((String) -> Void)? = nil,
        onOpenOwnership: ((String) -> Void)? = nil,
        onOpenRecord: ((String) -> Void)? = nil,
        onOpenResidencyStatus: ((String) -> Void)? = nil,
        onMovedOut: ((String) -> Void)? = nil,
        onConfirmHome: ((String) -> Void)? = nil
    ) {
        _viewModel = State(initialValue: HomeDashboardViewModel(homeId: homeId))
        self.homeId = homeId
        self.onBack = onBack
        self.onClaimOwnership = onClaimOwnership
        self.onOpenClaimsList = onOpenClaimsList
        self.onOpenBills = onOpenBills
        self.onOpenPolls = onOpenPolls
        self.onOpenPlaceholder = onOpenPlaceholder
        self.onOpenPets = onOpenPets
        self.onOpenCalendar = onOpenCalendar
        self.onOpenDocs = onOpenDocs
        self.onOpenEmergency = onOpenEmergency
        self.onOpenPackages = onOpenPackages
        self.onOpenAccessCodes = onOpenAccessCodes
        self.onOpenGuestPasses = onOpenGuestPasses
        self.onOpenTasks = onOpenTasks
        self.onOpenMaintenance = onOpenMaintenance
        self.onOpenIssues = onOpenIssues
        self.onOpenMembers = onOpenMembers
        self.onOpenPropertyDetails = onOpenPropertyDetails
        self.onOpenSettings = onOpenSettings
        self.onHireHelp = onHireHelp
        self.onAddTask = onAddTask
        self.onTrackBill = onTrackBill
        self.onTrackPackage = onTrackPackage
        self.onSendMail = onSendMail
        self.onOpenOwnership = onOpenOwnership
        self.onOpenRecord = onOpenRecord
        self.onOpenResidencyStatus = onOpenResidencyStatus
        self.onMovedOut = onMovedOut
        self.onConfirmHome = onConfirmHome
        _sale = State(initialValue: SaleQuestionModel(homeId: homeId))
    }

    /// Current signed-in user's email; used by the Invite Owner form
    /// to reject self-invites. Returns empty when in preview mode.
    private var currentUserEmail: String {
        if case let .signedIn(user) = auth.state { return user.email }
        return ""
    }

    var body: some View {
        Group {
            switch viewModel.state {
            case .loading:
                HomeDashboardLoadingView(onBack: onBack)
            case let .loaded(content):
                dashboardBody(for: content, brandNew: nil)
            case let .empty(brandNew):
                dashboardBody(for: brandNew.content, brandNew: brandNew)
            case let .needsAttention(content):
                dashboardBody(for: content, brandNew: nil)
            case let .error(message):
                HomeDashboardErrorView(message: message, onBack: onBack) { Task { await viewModel.refresh() } }
            case let .limited(content):
                limitedEntry(content)
            }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeDashboard")
        .onAppear { isVisible = true
            Analytics.track(.screenHomeDashboardViewed)
        }
        .task { await viewModel.activate(ifCurrent: viewModel.activationRevision) }
        // The notice about a recorded sale opens this page.
        .task {
            guard onMovedOut != nil, onConfirmHome != nil else { return }
            await sale.follow(HomeVerifyOptionsStore.shared.load(homeId: homeId))
        }
        .onDisappear { isVisible = false
            showsInviteOwner = false
            // A sub-screen on top: an owner's or household member's dashboard
            // stays as it was and is re-checked on return (decision 3).
            viewModel.suspend(keepingCopy: true)
        }
        .refreshFailureToast($viewModel.refreshFailureMessage)
        // Someone changed this Home (a task, a member, access): re-check now,
        // the copy staying on screen for owners and household roles.
        .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.home(homeId), kind: .homes) }, perform: {
            await viewModel.refresh()
        })
        .onChange(of: scenePhase) { _, phase in
            guard isVisible else { return }
            if phase == .active {
                let revision = viewModel.activationRevision
                Task {
                    guard isVisible, scenePhase == .active else { return }
                    await viewModel.activate(ifCurrent: revision)
                }
            } else { showsInviteOwner = false
                viewModel.suspend()
            }
        }
        .onChange(of: viewModel.isCurrent) { _, current in
            if !current { showsInviteOwner = false
                invitePage = nil
                viewModel.retireSession()
            }
        }
        .homeFormPage(item: $invitePage) { _ in
            InviteOwnerFormView(homeId: homeId, currentUserEmail: currentUserEmail) { invitePage = nil }
        }
        // Beside My homes the bar is that list's, with its title and Back.
        .toolbar(onBack == nil || isOpenedBesideList ? .automatic : .hidden, for: .navigationBar)
    }

    /// Room below the last card for the floating + button and its margin.
    private static let fabClearance: CGFloat = 72

    private var createActions: [FABSheetAction] {
        [
            FABSheetAction(id: "add_task", title: "Add Task", icon: .listChecks),
            FABSheetAction(id: "track_bill", title: "Track Bill", icon: .creditCard),
            FABSheetAction(id: "track_package", title: "Track Package", icon: .package),
            FABSheetAction(id: "add_pet", title: "Add Pet", icon: .pawPrint),
            FABSheetAction(id: "create_poll", title: "Create Poll", icon: .barChart3),
            FABSheetAction(id: "send_mail", title: "Send Mail", icon: .mail)
        ].filter { viewModel.canPerform($0.id) }
    }

    private func limitedEntry(_ content: HomeDashboardLimitedContent) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if let onBack, !isOpenedBesideList {
                // Back in the window's top-left corner on an iPad, where the system's bar puts it, not mid-screen at
                // the reading column's edge. The bar carries the page's margin inside it (and gives it back outside),
                // so on an iPad Back keeps that margin from the window's edge; on a phone the two cancel.
                HStack {
                    Button("Back", action: onBack)
                    Spacer(minLength: 0)
                    if isInMenu { NavigationMenuButton(accessibilityIdentifier: "homeDashboard_menu") }
                }
                .padding(.horizontal, Spacing.s4)
                .topBarSpansWindow()
                .padding(.horizontal, -Spacing.s4)
            }
            // Picked by device, which a fold doesn't change: on a big screen what it says is a card in the middle of the
            // page; phones keep the page as it is.
            if WideLayout.mayBeBigScreen {
                ScrollView {
                    limitedWords(content)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .shortPageCard(padding: Spacing.s5)
                }
                .scrollBounceBehavior(.basedOnSize)
            } else {
                limitedWords(content)
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeDashboard_limited")
    }

    private func limitedWords(_ content: HomeDashboardLimitedContent) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Text(content.title).font(.title2).bold()
            Text(content.message)
            if content.canOpenTasks {
                Button("Open your Home tasks") { if viewModel.isCurrent { onOpenTasks?(homeId) } }
                    .shortPageButton(.primary)
                    .accessibilityIdentifier("homeDashboard_limitedTasks")
            }
            if content.verificationKind == "residency", let onOpenResidencyStatus {
                Button("Residency status") { if viewModel.isCurrent { onOpenResidencyStatus(homeId) } }
                    .shortPageButton(content.canOpenTasks ? .secondary : .primary)
                    .accessibilityIdentifier("homeDashboard_residencyStatus")
            }
            if content.verificationKind == nil, let refused = content.refused, refused.waits() == nil {
                Button("Send another document") {
                    guard viewModel.isCurrent else { return }
                    if refused.isResident { onOpenResidencyStatus?(homeId) } else { onClaimOwnership?() }
                }
                .shortPageButton(.primary)
                .accessibilityIdentifier("homeDashboard_sendAnotherDocument")
            }
            if content.verificationKind == "ownership" {
                Button("Continue ownership verification") { if viewModel.isCurrent { onClaimOwnership?() } }
                    .shortPageButton(content.canOpenTasks ? .secondary : .primary)
                    .accessibilityIdentifier("homeDashboard_verifyOwnership")
                Button("View your ownership claims") { if viewModel.isCurrent { onOpenClaimsList?() } }
                    .shortPageButton()
            }
            Button("Reload current Home access") { Task { await viewModel.refresh() } }
                .shortPageButton()
                .accessibilityIdentifier("homeDashboard_accessRetry")
        }
    }

    /// This home is the one chosen in the side menu.
    private var isInMenu: Bool {
        rootTabs?.menuHomeId == homeId
    }

    /// The closed iPhone Duo's page, and the smallest iPhones': a phone's width and less than 700 pt high.
    private static func isSmall(_ page: GeometryProxy) -> Bool {
        let around = page.safeAreaInsets
        return page.size.width < 500 && page.size.height + around.top + around.bottom < 700
    }

    /// The + in the bar, where the page is too small for it to float.
    private var createAction: ContentDetailTopBarAction? {
        guard plusInBar, !createActions.isEmpty else { return nil }
        return ContentDetailTopBarAction(icon: .plus, accessibilityLabel: "Create") {
            Task { @MainActor in showsCreate = true }
        }
    }

    /// `☰`: a home's menu opens from its own page. Past the home's pages the menu is the person's own again (2026-12-26).
    private var menuAction: ContentDetailTopBarAction? {
        guard isInMenu, let rootTabs else { return nil }
        return ContentDetailTopBarAction(icon: .menu, accessibilityLabel: "Menu") {
            Task { @MainActor in rootTabs.showsNavigationMenu = true }
        }
    }

    // swiftlint:disable:next function_body_length
    private func dashboardBody(
        for content: HomeDashboardContent,
        brandNew: HomeDashboardBrandNewContent?
    ) -> some View {
        ContentDetailShell(
            title: "Home",
            onBack: onBack,
            topBarAction: onOpenSettings.map { handler in
                let id = homeId
                return ContentDetailTopBarAction(
                    icon: .slidersHorizontal,
                    accessibilityLabel: "Home settings"
                ) {
                    Task { @MainActor in handler(id) }
                }
            },
            topBarSecondaryAction: menuAction,
            topBarThirdAction: createAction,
            header: {
                HomeHeroHeader(
                    address: content.address,
                    verified: content.verified,
                    stats: content.stats
                )
            },
            body: {
                VStack(spacing: Spacing.s4) {
                    if sale.stage != .none {
                        SaleQuestionCard(model: sale, onMovedOut: { onMovedOut?(homeId) }, onConfirm: { onConfirmHome?(homeId) })
                            .padding(.horizontal, Spacing.s4)
                            .besideFold()
                    }
                    recordEntry
                    if let notice = viewModel.staleNotice {
                        RefreshNotice(text: notice) { Task { await viewModel.refresh() } }
                    }
                    if let security = content.securityBanner {
                        HomeSecurityStatusBanner(content: security) {
                            handleSecurityBannerCTA(security.action)
                        }
                        .padding(.horizontal, Spacing.s4)
                        .besideFold()
                    }
                    if let attention = content.attentionSummary {
                        NeedsAttentionBanner(summary: attention) { handleQuickAction($0) }
                            .padding(.horizontal, Spacing.s4)
                            .besideFold()
                    }
                    GridTabsBody(
                        quickActions: content.quickActions,
                        tabs: content.tabs,
                        selectedTab: Binding(
                            get: { viewModel.selectedTab },
                            set: { openTab($0) }
                        ),
                        onQuickAction: { handleQuickAction($0) },
                        overview: {
                            if let brandNew {
                                BrandNewHomeSection(brandNew: brandNew) { handleQuickAction($0) }
                            } else if WideLayout.mayBeBigScreen, showsIntelligence {
                                // On an iPad and the open Duo the home's intelligence cards and its overview sit side
                                // by side where the page holds two columns; one column, in this order, where it
                                // doesn't.
                                WideColumns {
                                    VStack(alignment: .leading, spacing: Spacing.s4) {
                                        homeIntelligenceStack
                                    }
                                    .placeColumn(.leading, order: 0)
                                    overviewSection(content)
                                        .padding(.top, Spacing.s4)
                                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                                }
                                // Only while there are two columns to fill it: the overview alone keeps a reading width.
                                .wideColumnsScreen()
                            } else {
                                VStack(alignment: .leading, spacing: Spacing.s4) {
                                    homeIntelligenceStack
                                    overviewSection(content)
                                }
                            }
                        }
                    )
                    // The last card scrolls clear of the floating + button.
                    if !createActions.isEmpty {
                        Color.clear.frame(height: Self.fabClearance)
                    }
                }
            }
        )
        // The + button floats over the page, which runs to the bottom of the
        // screen and under the tab bar (founder request 2026-11-07); a band
        // behind it took a fifth of the screen and kept the bar from sliding
        // away.
        .overlay(alignment: .bottomTrailing) {
            if !createActions.isEmpty, !plusInBar {
                FABCreateCTA(actions: createActions) { handleFabAction($0) }
                    .padding(Spacing.s4)
            }
        }
        .onGeometryChange(for: Bool.self) { Self.isSmall($0) } action: { plusInBar = $0 }
        .createSheet(isPresented: $showsCreate, actions: createActions) { handleFabAction($0) }
        .sheet(isPresented: $showsInviteOwner) {
            InviteOwnerFormView(
                homeId: homeId,
                currentUserEmail: currentUserEmail
            ) { showsInviteOwner = false }
                // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before.
                .presentationSizingPageOnIPad()
        }
    }

    private func overviewSection(_ content: HomeDashboardContent) -> some View {
        HomeOverviewSection(
            content: content,
            onOpenEmergency: { if viewModel.can("emergency.view") { onOpenEmergency?(homeId) } },
            onOpenIssues: viewModel.can("maintenance.view")
                ? onOpenIssues.map { openIssues in { openIssues(homeId) } } : nil,
            canViewActivity: viewModel.shows("security.manage"),
            canViewEmergency: viewModel.shows("emergency.view")
        )
    }

    /// "Your home's record", for anyone of this Home. It only navigates: the
    /// access it reads is already here.
    @ViewBuilder
    private var recordEntry: some View {
        if let onOpenRecord, viewModel.access?.hasAccess == true {
            HomeRecordEntryButton(
                title: "Your home's record",
                line: "What the county and federal records show"
            ) {
                if viewModel.isCurrent { onOpenRecord(homeId) }
            }
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("homeDashboard.record")
        }
    }

    /// This person has an intelligence card. Someone who may read none of them has the overview alone, rather than
    /// beside an empty column.
    private var showsIntelligence: Bool {
        if case .forbidden = viewModel.healthScore, case .forbidden = viewModel.checklist,
           case .forbidden = viewModel.billTrends, viewModel.access?.isOwner != true { return false }
        return true
    }

    /// H1 — health-score ring + seasonal checklist + property value +
    /// bill trends. Each card owns its loading / loaded / empty / error
    /// surface so one failing read can't blank the Overview.
    @ViewBuilder
    private var homeIntelligenceStack: some View {
        // The score reads bills, documents and sensitive records; a member who
        // can't read them doesn't get the card at all (as on the web and Android).
        if case .forbidden = viewModel.healthScore {} else {
            HealthScoreRingCard(
                state: viewModel.healthScore,
                onAction: { handleQuickAction($0) },
                onRetry: { Task { await viewModel.refreshHealthScore() } }
            )
        }
        SeasonalChecklistCard(
            state: viewModel.checklist,
            pendingItemIds: viewModel.pendingChecklistItemIds,
            canEdit: viewModel.checklistEditable,
            changeFailed: viewModel.checklistChangeFailed,
            onComplete: { itemId in Task { await viewModel.completeChecklistItem(itemId) } },
            onSkip: { itemId in Task { await viewModel.skipChecklistItem(itemId) } },
            onHireHelp: { item in
                onHireHelp?(
                    GigsCategory.from(backendKey: item.gigCategory).rawValue,
                    GigChecklistLink(homeId: homeId, itemId: item.id)
                )
            },
            onGenerate: { Task { await viewModel.generateChecklist() } },
            onRetry: { Task { await viewModel.generateChecklist() } }
        )
        // The Home's value is its confirmed owner's, as on Place.
        if viewModel.access?.isOwner == true {
            PropertyValueCard(
                state: viewModel.propertyValue
            ) { Task { await viewModel.retryPropertyValue() } }
        }
        BillTrendsCard(
            state: viewModel.billTrends,
            currency: viewModel.billCurrency,
            currencies: viewModel.billCurrencies,
            sharing: BillSharingState(
                canChange: viewModel.canChangeBillSharing,
                isSaving: viewModel.isSavingBillSharing,
                failed: viewModel.billSharingFailed
            ),
            onCurrencyChange: { currency in Task { await viewModel.selectBillCurrency(currency) } },
            onSharingChange: { optedIn in Task { await viewModel.setBillBenchmarkOptIn(optedIn) } },
            onRetry: { Task { await viewModel.retryBillTrends() } }
        )
    }

    /// Security-banner CTA routing. Mirrors RN's
    /// `HomeStatusBanner.tsx:53` (claim window → invite co-owner) and
    /// `:60` / `:66` (review / dispute → the home's security surface).
    private func handleSecurityBannerCTA(_ action: HomeSecurityBannerContent.Action) {
        guard viewModel.isCurrent else { return }
        switch action {
        case .inviteCoOwner:
            guard viewModel.can("ownership.manage") else { return }
            inviteOwner()
        case .openSecuritySettings:
            if let onOpenSettings {
                let id = homeId
                Task { @MainActor in onOpenSettings(id) }
            }
        case .noAction:
            break
        }
    }

    private func handleFabAction(_ action: String) {
        guard viewModel.canPerform(action) else { return }
        switch action {
        case "add_task":
            route(onAddTask, fallback: onOpenTasks, action: action)
        case "track_bill":
            if let onTrackBill { onTrackBill(homeId) } else if let onOpenBills { onOpenBills() } else {
                onOpenPlaceholder?(actionLabel(action))
            }
        case "track_package":
            route(onTrackPackage, fallback: onOpenPackages, action: action)
        case "add_pet":
            route(onOpenPets, fallback: nil, action: action)
        case "create_poll":
            if let onOpenPolls { onOpenPolls() } else { onOpenPlaceholder?(actionLabel(action)) }
        case "send_mail":
            route(onSendMail, fallback: nil, action: action)
        case "add_member":
            openMembersOrInvite()
        default:
            onOpenPlaceholder?(actionLabel(action))
        }
    }

    /// Prefer the dedicated create route, fall back to the feature's
    /// list route, and only then to the host's placeholder screen.
    private func route(
        _ primary: ((String) -> Void)?,
        fallback: ((String) -> Void)?,
        action: String
    ) {
        if let primary {
            primary(homeId)
        } else if let fallback {
            fallback(homeId)
        } else {
            onOpenPlaceholder?(actionLabel(action))
        }
    }

    /// A section tab opens that section's screen, and the strip stays on
    /// Overview. Without a wired screen it keeps the old in-place tab.
    private func openTab(_ tab: String) {
        let open: (() -> Void)? = switch tab {
        case "tasks": onOpenTasks.map { openTasks in { openTasks(homeId) } }
        case "bills": onOpenBills
        case "packages": onOpenPackages.map { openPackages in { openPackages(homeId) } }
        case "members": onOpenMembers.map { openMembers in { openMembers(homeId) } }
        case "ownership": onOpenOwnership.map { openOwnership in { openOwnership(homeId) } }
        default: nil
        }
        if let open { open() } else { viewModel.selectTab(tab) }
    }

    private func handleQuickAction(_ action: String) {
        guard viewModel.canPerform(action) else { return }
        if let handler = quickActionHandlers[action] {
            handler()
        } else {
            onOpenPlaceholder?(actionLabel(action))
        }
    }

    private var quickActionHandlers: [String: () -> Void] {
        [
            "verify": { onClaimOwnership?() },
            "add_member": { openMembersOrInvite() },
            "view_bills": { onOpenBills?() },
            "view_polls": { onOpenPolls?() },
            "view_maintenance": { onOpenMaintenance?(homeId) },
            "view_issues": { onOpenIssues?(homeId) },
            "pets": { onOpenPets?(homeId) },
            "calendar": { onOpenCalendar?(homeId) },
            "view_docs": { onOpenDocs?(homeId) },
            "view_emergency": { onOpenEmergency?(homeId) },
            "view_packages": { onOpenPackages?(homeId) },
            "access_codes": { onOpenAccessCodes?(homeId, currentAddress) },
            "guest_passes": { onOpenGuestPasses?(homeId) },
            "view_owners": { onOpenOwnership?(homeId) },
            "view_tasks": { onOpenTasks?(homeId) },
            "view_claims": { onOpenClaimsList?() },
            "view_property_details": { onOpenPropertyDetails?(homeId) }
        ]
    }

    private func inviteOwner() {
        if HomeSheetWay.fillsWindow { invitePage = HomeFormOpening() } else { showsInviteOwner = true }
    }

    private func openMembersOrInvite() {
        // Prefer the dedicated Members screen when its host wired the
        // callback. Falls back to the legacy InviteOwnerForm sheet.
        if let onOpenMembers {
            onOpenMembers(homeId)
        } else if viewModel.access?.can("ownership.manage") == true {
            inviteOwner()
        }
    }

    private func actionLabel(_ id: String) -> String {
        Self.actionLabels[id] ?? id.replacingOccurrences(of: "_", with: " ").capitalized
    }

    private var currentAddress: String? {
        switch viewModel.state {
        case let .loaded(content), let .needsAttention(content):
            content.address
        case let .empty(brandNew):
            brandNew.content.address
        case .loading, .error, .limited:
            nil
        }
    }
}

#Preview {
    HomeDashboardView(homeId: "preview")
        .environment(AuthManager.previewSignedIn)
}
