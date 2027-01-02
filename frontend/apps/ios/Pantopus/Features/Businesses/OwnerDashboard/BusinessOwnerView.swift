//
//  BusinessOwnerView.swift
//  Pantopus
//
//  A10.7 — the single-business owner dashboard, the owner-facing twin of
//  A10.6. Two in-screen frames toggled instantly:
//    · OWNER / EDIT — owner chrome (top bar, live bar, header with edit
//      fabs), insight tiles, a profile-strength card, edit-affordance
//      sections that open Edit Business Page (A13.10), a per-review reply
//      composer, and a "Preview · Edit page" dock.
//    · PREVIEW AS NEIGHBOR — the EXACT A10.6 public render (B3.1's
//      `BusinessProfileLoadedView`) wrapped in a dark `PreviewBar`; no owner
//      affordances leak through.
//
//  Owner ↔ preview is an in-screen, instant toggle (no navigation). Business
//  violet identity throughout; loading uses shimmer skeletons.
//
//  Design reference: `docs/designs/A10/business-owner-frames.jsx`
//  (FrameOwnerEdit + FramePreviewPublic) and
//  `docs/new-design-parity-batch2.md` § A10.7.
//
// swiftlint:disable file_length type_body_length

import SwiftUI

/// Top-level entry point for the Business owner dashboard.
@MainActor
public struct BusinessOwnerView: View {
    @State private var viewModel: BusinessOwnerViewModel
    @State private var mode: OwnerViewMode = .owner
    @Environment(\.scenePhase) private var scenePhase
    @State private var isVisible = false
    @State private var wasInBackground = false
    @State private var claimFlags = BusinessClaimFlags.shared
    /// Wave E — "Mail & Offers" and "Scan coupon" show only while `business_mail_campaigns` is on for the person.
    @State private var mailFlags = MailCampaignFlags.shared
    @State private var scansCoupon = false
    @State private var momentComposer: MomentsComposerModel?
    /// What a notice opened this view on, until the dashboard is there to show it.
    @State private var opening: BusinessOwnerOpening?
    /// The dashboard scrolls to its reviews when it shows.
    @State private var showsReviews = false
    /// The inbox frame's first section: Mentions when it opens from a Pulse ask.
    @State private var inboxSection: BusinessInboxSection = .messages
    /// The server lists this business among those the person may post Moments for (verified, with a public storefront).
    @State private var canShareMoment = false
    /// The business's punch card (Phase C1), once read; nil (no row) on a server without them or without the permission.
    @State private var punchCard: LoyaltyOverviewDTO?

    private let businessId: String
    private let onBack: @MainActor () -> Void
    /// Opens Edit Business Page (A13.10) — the "Edit page" primary + every
    /// owner edit affordance.
    private let onEditPage: @MainActor () -> Void
    private let onOpenSettings: @MainActor () -> Void
    /// B2C — opens the Team & roles management screen.
    private let onOpenTeam: @MainActor () -> Void
    /// C4 — opens the custom Pages CMS (block builder + revision history).
    private let onOpenPages: @MainActor () -> Void
    /// C3 — owner money + legal surfaces: Stripe Connect payouts, invoicing,
    /// and the private legal record + verification.
    private let onOpenPayments: @MainActor () -> Void
    private let onOpenInvoices: @MainActor () -> Void
    private let onOpenLegal: @MainActor () -> Void
    /// Wave A — the Money hub (shown when the server's money switches say
    /// this member can see the business's money).
    private let onOpenMoney: @MainActor () -> Void
    /// Wave F — "People you know", straight from the dashboard (`insights.view`, `business_insights_v2` on); nil
    /// hides its row.
    private let onOpenCustomers: (@MainActor () -> Void)?
    /// Find your business and prove it's yours (`business_claim`), for an unverified page.
    private let onOpenClaim: (@MainActor () -> Void)?
    /// "Your business file" (`business_file`).
    private let onOpenFile: (@MainActor () -> Void)?
    /// "Locations & Hours"; nil hides its row.
    private let onOpenLocations: (@MainActor () -> Void)?
    /// The business's bookings, and setting up what can be booked, while online booking is in this build; nil hides
    /// the rows.
    private let onOpenBookings: (@MainActor () -> Void)?
    private let onOpenBookingSetup: (@MainActor () -> Void)?
    /// Business-inbox row taps — opens a chat room (`roomId`, counterpart
    /// name, counterpart handle) or a matched neighborhood post.
    private let onOpenChatRoom: @MainActor (String, String, String) -> Void
    private let onOpenPost: @MainActor (String) -> Void
    /// Business Mode's Home (2026-12-20, spec 3.2): ☰ in place of Back, and the command center on top; nil is the
    /// dashboard as it was.
    private let home: BusinessHomeActions?

    public init(
        businessId: String,
        opening: BusinessOwnerOpening? = nil,
        onBack: @escaping @MainActor () -> Void,
        onEditPage: @escaping @MainActor () -> Void = {},
        onOpenSettings: @escaping @MainActor () -> Void = {},
        onOpenTeam: @escaping @MainActor () -> Void = {},
        onOpenPages: @escaping @MainActor () -> Void = {},
        onOpenPayments: @escaping @MainActor () -> Void = {},
        onOpenInvoices: @escaping @MainActor () -> Void = {},
        onOpenLegal: @escaping @MainActor () -> Void = {},
        onOpenMoney: @escaping @MainActor () -> Void = {},
        onOpenCustomers: (@MainActor () -> Void)? = nil,
        onOpenClaim: (@MainActor () -> Void)? = nil,
        onOpenFile: (@MainActor () -> Void)? = nil,
        onOpenLocations: (@MainActor () -> Void)? = nil,
        onOpenBookings: (@MainActor () -> Void)? = nil,
        onOpenBookingSetup: (@MainActor () -> Void)? = nil,
        onOpenChatRoom: @escaping @MainActor (String, String, String) -> Void = { _, _, _ in },
        onOpenPost: @escaping @MainActor (String) -> Void = { _ in },
        content: BusinessOwnerContent? = nil,
        home: BusinessHomeActions? = nil
    ) {
        _viewModel = State(initialValue: BusinessOwnerViewModel(businessId: businessId, content: content))
        _opening = State(initialValue: opening)
        self.businessId = businessId
        self.onBack = onBack
        self.onEditPage = onEditPage
        self.onOpenSettings = onOpenSettings
        self.onOpenTeam = onOpenTeam
        self.onOpenPages = onOpenPages
        self.onOpenPayments = onOpenPayments
        self.onOpenInvoices = onOpenInvoices
        self.onOpenLegal = onOpenLegal
        self.onOpenMoney = onOpenMoney
        self.onOpenCustomers = onOpenCustomers
        self.onOpenClaim = onOpenClaim
        self.onOpenFile = onOpenFile
        self.onOpenLocations = onOpenLocations
        self.onOpenBookings = onOpenBookings
        self.onOpenBookingSetup = onOpenBookingSetup
        self.onOpenChatRoom = onOpenChatRoom
        self.onOpenPost = onOpenPost
        self.home = home
    }

    public var body: some View {
        content
            .environment(\.ownerIsTabRoot, home != nil)
            .environment(\.mainButtonKind, home == nil ? .primary : .business)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .overlay(alignment: .bottom) { toastOverlay }
            .accessibilityIdentifier("businessOwner")
            .fullScreenCover(isPresented: Binding(
                get: { momentComposer != nil },
                set: { if !$0 { momentComposer = nil } }
            )) {
                if let composer = momentComposer {
                    MomentsComposer(model: composer) {
                        momentComposer = nil
                        guard composer.hasPosted else { return }
                        viewModel.toast = "Your \(composer.isBusinessMode ? "Business Moment" : "Moment") is on its way to the map."
                    }
                }
            }
            // Preview, catalog and inbox draw over the dashboard, and their Back
            // returns to it; a swipe from the edge would close the dashboard too. A frame that holds typing (the punch
            // card) marks itself.
            .swipeBackDisabled(mode != .owner, onlyStepsBack: true)
            .sheet(isPresented: $scansCoupon) { couponScanner }
            .task {
                await viewModel.load()
                // After the dashboard's cards are in, so nothing pushes the reviews away again.
                showOpeningOnceRead()
            }
            .task { await claimFlags.refreshCurrent() }
            .task(id: isDashboardLoaded) { if isDashboardLoaded { await showMailOpening() } }
            .task(id: isDashboardLoaded) { if isDashboardLoaded { await readMomentOption() } }
            .task(id: isDashboardLoaded && mode == .owner) { if isDashboardLoaded, mode == .owner { await readPunchCard() } }
            // An order notice opens the queue right over this page, which then isn't shown anew on the way back.
            .onReceive(NotificationCenter.default.publisher(for: .storefrontQueueMoved)) { viewModel.queueMoved($0) }
            .onAppear { isVisible = true }
            .onDisappear { isVisible = false }
            // Access can change while the app is away (a removed teammate), so coming
            // back from the background re-reads the dashboard; the page stays until
            // the reads answer.
            .onChange(of: scenePhase) { _, phase in
                guard isVisible else { return }
                switch phase {
                case .background:
                    wasInBackground = true
                case .active where wasInBackground:
                    wasInBackground = false
                    Task { await viewModel.refresh() }
                default:
                    break
                }
            }
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            OwnerLoadingLayout(onBack: onBack)
        case let .loaded(payload):
            ZStack {
                switch mode {
                case .owner:
                    OwnerEditFrame(
                        content: payload,
                        startsAtReviews: $showsReviews,
                        onBack: onBack,
                        onEditPage: onEditPage,
                        // Wave F: Business Insights opens as a frame of the dashboard.
                        onOpenInsights: { mode = .insights },
                        onOpenSettings: onOpenSettings,
                        onOpenTeam: onOpenTeam,
                        onOpenPages: onOpenPages,
                        onOpenPayments: onOpenPayments,
                        onOpenInvoices: onOpenInvoices,
                        onOpenLegal: onOpenLegal,
                        canViewMoney: viewModel.canViewMoney,
                        foundingMoneyText: viewModel.foundingMoneyText,
                        onOpenMoney: onOpenMoney,
                        onOpenCustomers: onOpenCustomers,
                        onOpenClaim: openClaim(payload),
                        onOpenFile: claimFlags.file && payload.allows("profile.edit") ? onOpenFile : nil,
                        onOpenLocations: onOpenLocations,
                        onOpenBookings: onOpenBookings,
                        onOpenBookingSetup: payload.allows("bookings.manage") ? onOpenBookingSetup : nil,
                        onOpenMailOffers: openMailOffers(payload),
                        onScanCoupon: scanCoupon(payload),
                        onPreview: { mode = .preview },
                        onManageCatalog: { mode = .catalog },
                        onOpenOrders: ordersAction(payload),
                        punchCard: punchCard,
                        onOpenPunchCard: { mode = .punchCard },
                        onOpenInbox: { openInbox(.messages) },
                        onOpenMentions: { openInbox(.mentions) },
                        onShareMoment: shareMoment,
                        onSubmitReply: { reviewId, text in
                            viewModel.submitReply(reviewId: reviewId, text: text)
                        },
                        onClaimFounding: { Task { await viewModel.claimFoundingOffer() } },
                        onDismissFounding: { viewModel.dismissFoundingBanner() },
                        home: home?.limited(to: payload.access)
                    )
                    .transition(.opacity)
                case .preview:
                    OwnerPreviewFrame(content: payload.previewProfile) {
                        mode = .owner
                    }
                    .transition(.opacity)
                case .catalog:
                    catalogFrame(payload)
                        .transition(.opacity)
                case .orders:
                    ordersFrame(payload)
                        .transition(.opacity)
                case .punchCard:
                    PunchCardSetupView(businessId: payload.businessId, onBack: backToDashboard)
                        .transition(.opacity)
                case .inbox:
                    BusinessInboxView(
                        businessId: payload.businessId,
                        initialSection: inboxSection,
                        onBack: { mode = .owner },
                        onOpenRoom: onOpenChatRoom,
                        onOpenPost: onOpenPost
                    )
                    .transition(.opacity)
                case .insights:
                    insightsFrame(payload)
                        .transition(.opacity)
                case .mailOffers:
                    mailOffersFrame(payload)
                        .transition(.opacity)
                }
            }
            .animation(.easeInOut(duration: 0.18), value: mode)
        case .notFound:
            OwnerMessageLayout(
                icon: .building2,
                headline: "Business not found",
                subcopy: "This business may have moved or unpublished its page.",
                onBack: onBack
            ) { Task { await retry() } }
        case let .error(message):
            OwnerMessageLayout(
                icon: .alertCircle,
                headline: "Couldn't load your business",
                subcopy: message,
                onBack: onBack
            ) { Task { await retry() } }
        }
    }

    /// Wave F — Business Insights, opened on the 7 days the dashboard already read. Back reads the dashboard again.
    private func insightsFrame(_ payload: BusinessOwnerContent) -> BusinessInsightsView {
        var openAsks: (@MainActor () -> Void)?
        if payload.allows("inbox.reply") {
            openAsks = { openInbox(.mentions) }
        }
        let customers = payload.allows("insights.view") ? onOpenCustomers : nil
        return BusinessInsightsView(
            businessId: payload.businessId,
            period: .week,
            seed: payload.liveInsights,
            shareText: pageShareText(payload.publicProfile),
            onBack: {
                mode = .owner
                Task { await viewModel.refresh() }
            },
            actions: BizInsightsActions(
                customers: customers,
                money: onOpenMoney,
                statement: onOpenMoney,
                reviews: { mode = .owner
                    showsReviews = true
                },
                asks: openAsks,
                shareMoment: shareMoment,
                item: { _ in mode = .catalog },
                offer: openMailOffers(payload),
                note: openMailOffers(payload),
                booking: onOpenBookingSetup,
                sendMailer: openMailOffers(payload)
            )
        )
    }

    private func retry() async {
        await viewModel.refresh()
        showOpeningOnceRead()
    }

    /// What needs the dashboard's own reads first: a review's notice scrolls to the reviews, and the menu's Insights
    /// opens its frame. Neither happens when the person has gone somewhere else meanwhile.
    private func showOpeningOnceRead() {
        guard opening == .reviews || opening == .insights, case let .loaded(payload) = viewModel.state else { return }
        let wanted = opening
        opening = nil
        guard mode == .owner else { return }
        if wanted == .reviews {
            showsReviews = true
        } else if payload.hasInsightsV2, payload.allows("insights.view") {
            mode = .insights
        }
    }

    /// A campaign's notice opens Mail & Offers, and the menu's Scan coupon the scanner, as soon as the dashboard is
    /// there, for a member who may (their switch may not have been read yet when a notice starts the app), unless the
    /// person has gone somewhere else meanwhile.
    private func showMailOpening() async {
        guard opening == .mailOffers || opening == .scanCoupon else { return }
        if !mailFlags.isOn { await mailFlags.recheck() }
        guard !Task.isCancelled, let wanted = opening, case let .loaded(payload) = viewModel.state else { return }
        opening = nil
        guard mode == .owner else { return }
        if wanted == .scanCoupon {
            scanCoupon(payload)?()
        } else if openMailOffers(payload) != nil {
            mode = .mailOffers
        }
    }

    private func openInbox(_ section: BusinessInboxSection) {
        inboxSection = section
        mode = .inbox
    }

    private var isDashboardLoaded: Bool {
        if case .loaded = viewModel.state { return true }
        return false
    }

    /// Opens the Moments composer for this business; nil (no row) where it can't post Moments.
    private var shareMoment: (@MainActor () -> Void)? {
        guard canShareMoment else { return nil }
        return { momentComposer = MomentsComposerModel(initialBusinessId: businessId) }
    }

    /// Whether "Share a Business Moment" shows; a failed read keeps the last answer.
    private func readMomentOption() async {
        guard let reply = try? await MomentsAPI.send(MomentsEndpoints.businessOptions, as: BusinessMomentsOptionsResponse.self)
        else { return }
        canShareMoment = reply.enabled && reply.businesses.contains { $0.id == businessId }
    }

    /// Founding-claim confirmation / error copy. RN raises an `Alert`;
    /// native uses the same transient toast idiom as the rest of the app.
    @ViewBuilder private var toastOverlay: some View {
        if let toast = viewModel.toast {
            Text(toast)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.Color.appTextInverse)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .background(Theme.Color.appText)
                .clipShape(Capsule())
                // White words on a dark capsule in both appearances, as `PreviewBar` (dark mode's `appText` is near
                // white).
                .environment(\.colorScheme, .light)
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, 140)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .task(id: toast) {
                    try? await Task.sleep(nanoseconds: 3_000_000_000)
                    viewModel.toast = nil
                }
                .accessibilityIdentifier("businessOwner.toast")
        }
    }
}

// MARK: - The catalog, and the storefront's orders (Wave D)

private extension BusinessOwnerView {
    /// The order queue: Business Mode's Orders tab on Home, else the queue over this dashboard.
    func ordersAction(_ payload: BusinessOwnerContent) -> (@MainActor () -> Void)? {
        guard let home else { return openOrders(payload) }
        return home.limited(to: payload.access).openOrders
    }

    /// Opens the order queue, for a member who runs orders on a server that takes them; nil hides its row and pill.
    func openOrders(_ payload: BusinessOwnerContent) -> (@MainActor () -> Void)? {
        guard payload.pendingOrders != nil else { return nil }
        return { mode = .orders }
    }

    /// "Share your page link" on an empty Insights: the public page once it's live, else the app's link.
    func pageShareText(_ profile: BusinessProfileContent) -> String {
        let link = if profile.hasPublicPage, let handle = profile.header.handle, !handle.isEmpty {
            InviteLinks.businessURLString(username: handle)
        } else {
            InviteLinks.siteURLString
        }
        return "Check out \(profile.header.displayName) on Pantopus \u{2014} \(link)"
    }

    func readPunchCard() async {
        let answer: LoyaltyOverviewDTO? = try? await StorefrontAPI.send(LoyaltyEndpoints.program(businessId: businessId))
        if let answer { punchCard = answer }
    }

    /// Payouts are the owner's to set up.
    func openPayments(_ payload: BusinessOwnerContent) -> (@MainActor () -> Void)? {
        payload.access.isOwner == true ? onOpenPayments : nil
    }

    func backToDashboard() {
        mode = .owner
        Task { await viewModel.refresh() }
    }

    func catalogFrame(_ payload: BusinessOwnerContent) -> BusinessCatalogView {
        BusinessCatalogView(
            businessId: payload.businessId,
            onBack: backToDashboard,
            onOpenLocations: onOpenLocations,
            onOpenPayments: openPayments(payload)
        )
    }

    func ordersFrame(_ payload: BusinessOwnerContent) -> BusinessOrdersView {
        BusinessOrdersView(businessId: payload.businessId, onBack: backToDashboard, onOpenPayments: openPayments(payload))
    }
}

// MARK: - Mail & Offers (Wave E)

private extension BusinessOwnerView {
    /// Opens the Mail & Offers frame, for a member with `ads.view` while the switch is on; nil hides its row.
    func openMailOffers(_ payload: BusinessOwnerContent) -> (@MainActor () -> Void)? {
        guard mailFlags.isOn, payload.allows("ads.view") else { return nil }
        return { mode = .mailOffers }
    }

    /// Opens the staff scanner, for anyone on the team who serves customers while the switch is on; nil hides it.
    func scanCoupon(_ payload: BusinessOwnerContent) -> (@MainActor () -> Void)? {
        guard mailFlags.isOn,
              payload.allows("ads.view") || payload.allows("finance.view") || payload.allows("inbox.reply")
        else { return nil }
        return { scansCoupon = true }
    }

    func mailOffersFrame(_ payload: BusinessOwnerContent) -> MailCampaignsView {
        MailCampaignsView(
            businessId: payload.businessId,
            businessName: payload.publicProfile.header.displayName,
            access: MailOffersAccess(allows: payload.allows),
            isVerified: payload.isVerified,
            onVerify: openClaim(payload)
        ) { mode = .owner }
    }

    /// Proving the business, for someone who may edit it while it isn't verified and the switch is on; nil hides it.
    func openClaim(_ payload: BusinessOwnerContent) -> (@MainActor () -> Void)? {
        claimFlags.claim && !payload.isVerified && payload.allows("profile.edit") ? onOpenClaim : nil
    }

    @ViewBuilder var couponScanner: some View {
        if case let .loaded(payload) = viewModel.state {
            CouponScanSheet(businessId: payload.businessId, businessName: payload.publicProfile.header.displayName)
        }
    }
}

/// What a business's notice, or the side menu, opens the owner view on.
public enum BusinessOwnerOpening: Hashable, Sendable {
    /// Mail & Offers (a campaign closed or wasn't sent).
    case mailOffers
    /// The dashboard's reviews (a new one came).
    case reviews
    /// Business Insights.
    case insights
    /// The staff's coupon scanner.
    case scanCoupon
}

/// Which frame the owner dashboard is showing.
enum OwnerViewMode: Hashable {
    case owner
    case preview
    /// C2 — the catalog manager (services / products CRUD + reorder).
    case catalog
    /// Wave D — the storefront's order queue.
    case orders
    /// Phase C1 — the punch card and how it is set up.
    case punchCard
    /// The business-side inbox — rooms addressed to the business identity
    /// plus neighborhood posts matched to it.
    case inbox
    /// Wave F — Business Insights.
    case insights
    /// Wave E — Mail & Offers (the campaign list, its composer and each campaign's numbers).
    case mailOffers
}

// MARK: - Owner / edit frame

@MainActor
struct OwnerEditFrame: View {
    let content: BusinessOwnerContent
    /// A new review's notice opened the dashboard: it scrolls to the reviews once and turns this off.
    var startsAtReviews: Binding<Bool> = .constant(false)
    let onBack: @MainActor () -> Void
    let onEditPage: @MainActor () -> Void
    let onOpenInsights: (@MainActor () -> Void)?
    let onOpenSettings: @MainActor () -> Void
    let onOpenTeam: @MainActor () -> Void
    /// C4 — opens the custom Pages CMS.
    let onOpenPages: @MainActor () -> Void
    /// C3 — money + legal owner surfaces.
    var onOpenPayments: @MainActor () -> Void = {}
    var onOpenInvoices: @MainActor () -> Void = {}
    var onOpenLegal: @MainActor () -> Void = {}
    /// Wave A — the Money hub row, when `GET …/money` says `can_view`.
    var canViewMoney = false
    var foundingMoneyText: String?
    var onOpenMoney: @MainActor () -> Void = {}
    /// Wave F — "People you know" straight from the dashboard; nil hides its row.
    var onOpenCustomers: (@MainActor () -> Void)?
    /// The claim banner, for an unverified page while `business_claim` is on; nil hides it.
    var onOpenClaim: (@MainActor () -> Void)?
    /// "Your business file" while `business_file` is on; nil hides its row.
    var onOpenFile: (@MainActor () -> Void)?
    /// "Locations & Hours"; nil hides its row.
    var onOpenLocations: (@MainActor () -> Void)?
    /// The business's bookings and their setup, while online booking is in this build; nil hides each row.
    var onOpenBookings: (@MainActor () -> Void)?
    var onOpenBookingSetup: (@MainActor () -> Void)?
    /// Wave E — "Mail & Offers" while `business_mail_campaigns` is on, for a member with `ads.view`; nil hides it.
    var onOpenMailOffers: (@MainActor () -> Void)?
    /// Wave E — "Scan coupon" in the top bar; nil hides it.
    var onScanCoupon: (@MainActor () -> Void)?
    let onPreview: @MainActor () -> Void
    /// C2 — opens the catalog manager frame ("Manage" / "Add a service").
    var onManageCatalog: @MainActor () -> Void = {}
    /// Wave D — the order queue, for a member with `orders.manage`; nil hides its row.
    var onOpenOrders: (@MainActor () -> Void)?
    /// Phase C1 — the punch card, for a member who may see it; nil hides its row.
    var punchCard: LoyaltyOverviewDTO?
    var onOpenPunchCard: @MainActor () -> Void = {}
    /// Opens the business inbox frame (Messages + Mentions).
    var onOpenInbox: @MainActor () -> Void = {}
    /// Opens the inbox frame on Mentions (the action queue's nearby Pulse asks).
    var onOpenMentions: @MainActor () -> Void = {}
    /// Wave B: opens the Moments composer pre-selected to this verified storefront business; nil hides its row.
    var onShareMoment: (@MainActor () -> Void)?
    let onSubmitReply: @MainActor (String, String) -> Void
    /// Founding-business offer banner actions.
    var onClaimFounding: @MainActor () -> Void = {}
    var onDismissFounding: @MainActor () -> Void = {}
    /// Business Mode's Home: the command center over the dashboard's cards (spec 3.2 tab 1).
    var home: BusinessHomeActions?
    @State private var width: CGFloat = 0
    /// Ask Pantopus about this business, over its Home.
    @State private var asking: AIAskTopic?
    @Environment(\.dynamicTypeSize) private var typeSize

    private var profile: BusinessProfileContent {
        content.publicProfile
    }

    /// In two columns the cover heads the page's own column, so the numbers start right under what waits; across the
    /// window it was a strip over both.
    private var coverIsInColumn: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize)
    }

    /// Not before a big screen's width is known: it would show at the top for a moment and then move.
    private var coverIsOnTop: Bool {
        !coverIsInColumn && (width > 0 || !WideLayout.isBigScreen)
    }

    private var cover: some View {
        OwnerHeaderBanner(
            name: profile.header.displayName,
            handle: profile.header.handle.map { "@\($0)" } ?? "",
            locality: profile.header.locality ?? "",
            logoIcon: profile.header.logoIcon,
            status: bannerStatus,
            isVerified: content.isVerified,
            logoImageURL: profile.header.logoImageURL,
            bannerImageURL: profile.header.bannerImageURL,
            isCard: coverIsInColumn,
            onEdit: onEditPage
        )
        .disabled(!content.allows("profile.edit"))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            OwnerTopBar(
                onBack: onBack,
                onOpenInsights: openInsights,
                onScanCoupon: onScanCoupon,
                onOpenSettings: onOpenSettings,
                canEdit: content.allows("profile.edit"),
                roleLabel: "\(BusinessRole.parse(content.access.roleBase).label.uppercased()) VIEW"
            )
            OwnerLiveBar(
                isLive: content.isLive,
                editedMeta: content.editedMeta,
                onPreview: WideLayout.isBigScreen ? nil : onPreview
            )
            ScrollViewReader { scroller in
                ScrollView {
                    VStack(spacing: Spacing.s0) {
                        // Business Mode's Home starts with what waits and what to do, above the cover.
                        if let home {
                            BusinessCommandCenter(
                                businessId: content.businessId,
                                pendingOrders: content.pendingOrders ?? 0,
                                pickupLine: content.allows("orders.manage") ? content.pickupLine : nil,
                                refundAsks: content.refundAsks,
                                returnAsks: content.returnAsks,
                                tableRequests: content.tableRequests,
                                crewDayRequests: content.crewDayRequests,
                                actions: home,
                                onPostMoment: onShareMoment
                            ) {
                                asking = .business(id: content.businessId, name: profile.header.displayName)
                            }
                            .wideColumnsMargins(Spacing.s4)
                            // With the 14 over the columns' first cards: 20 between.
                            .padding(.bottom, coverIsInColumn ? 6 : 14)
                        }
                        if coverIsOnTop { cover }
                        scrollBody(in: profile) {
                            withAnimation(.easeInOut(duration: 0.25)) { scroller.scrollTo(Self.reviewsAnchor, anchor: .top) }
                        }
                        .wideColumnsMargins(Spacing.s4)
                        .padding(.bottom, 130)
                    }
                }
                .task(id: startsAtReviews.wrappedValue) {
                    guard startsAtReviews.wrappedValue else { return }
                    startsAtReviews.wrappedValue = false
                    withAnimation(.easeInOut(duration: 0.25)) { scroller.scrollTo(Self.reviewsAnchor, anchor: .top) }
                }
            }
        }
        .background(Theme.Color.appBg)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // On a window that holds two columns the dashboard takes the window's whole width (`WideColumns`).
        .wideColumnsScreen()
        .footBar {
            OwnerDock(onPreview: onPreview, onEditPage: onEditPage, canEdit: content.allows("profile.edit"))
        }
        .accessibilityIdentifier("businessOwner.edit")
        .askPantopus($asking)
        // Beside an open panel another business can be picked: what was asked for this one goes with it.
        .onChange(of: content.businessId) { asking = nil }
    }

    private var bannerStatus: BizStatusBadge? {
        guard let status = profile.status else { return nil }
        return status.isOpen ? .open(status.chipLabel) : .closed(status.chipLabel)
    }

    @ViewBuilder private var shareMomentSection: some View {
        if let onShareMoment {
            OwnerSectionHeader(title: "Moments", actionLabel: "Share", actionIcon: .camera, onAction: onShareMoment)
            OwnerNavRow(
                icon: .camera,
                title: "Share a Business Moment",
                subtitle: "Pin a 6h or 24h update at your storefront",
                identifier: "businessOwner.shareMomentRow",
                onOpen: onShareMoment
            )
        }
    }

    /// One part of the dashboard in the column it goes in on a wide window (`WideColumns`).
    private func part(_ column: PlaceColumn, _ order: Int, trimsTop: CGFloat = 0, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) { content() }
            .placeColumn(column, order: order, trimsTop: trimsTop)
    }

    /// On a wide window: running the business (what to do now, the numbers, orders, team, a Moment, inbox, bookings,
    /// mail, money) in the leading column, the page people see (its cover, categories, about, hours, area, services,
    /// pages) and its reviews beside it. Elsewhere one column, in this order, as on a phone.
    private func scrollBody(in profile: BusinessProfileContent, onOpenReviews: @escaping @MainActor () -> Void) -> some View {
        WideColumns {
            part(.leading, 0) {
                topCards(onOpenReviews: onOpenReviews)
                ProfileStrengthCard(
                    strength: content.profileStrength,
                    businessId: content.businessId,
                    canEdit: content.allows("profile.edit")
                ) { _ in onEditPage() }
                    .padding(.top, Spacing.s3)
            }

            // Its cover starts level with the first card beside it.
            part(.trailing, 1) {
                if coverIsInColumn { cover.padding(.top, 14) }
                profileSections(profile)
            }

            part(.leading, 2) {
                ordersSection

                punchCardSection

                // No gallery backend yet: the Photos rail only offered "Add photo", which
                // opens the page editor, where the gallery is hidden too (#552).

                if content.allows("team.view") {
                    OwnerSectionHeader(
                        title: "Team",
                        actionLabel: content.allows("team.manage") ? "Manage" : "View",
                        actionIcon: .users,
                        onAction: onOpenTeam
                    )
                    TeamSummaryRow(onOpen: onOpenTeam, canManage: content.allows("team.manage"))
                }
            }

            part(.trailing, 3) {
                OwnerSectionHeader(title: "Pages", actionLabel: "Manage", actionIcon: .fileText, onAction: onOpenPages)
                    .disabled(!content.allows("pages.edit"))
                PagesSummaryRow(onOpen: onOpenPages)
                    .disabled(!content.allows("pages.edit"))
            }

            part(.leading, 4) { shareMomentSection }

            part(.leading, 5) {
                if content.allows("inbox.reply") {
                    OwnerSectionHeader(title: "Inbox", actionLabel: "Open", actionIcon: .inbox, onAction: onOpenInbox)
                    OwnerNavRow(
                        icon: .inbox,
                        title: "Messages & mentions",
                        subtitle: "Conversations with this business and posts that mention it",
                        identifier: "businessOwner.inboxRow",
                        onOpen: onOpenInbox
                    )
                }

                bookingsSection

                mailOffersSection

                insightsAndCustomersSection

                moneyAndLegalSection
            }

            part(.trailing, 6) {
                OwnerSectionHeader(
                    title: "Reviews",
                    actionLabel: content.reviewsToReplyLabel,
                    actionIcon: .messageSquare
                )
                .id(Self.reviewsAnchor)
                reviewsSection
            }
        }
    }

    /// What the page says (categories, about, hours, locations, service area, services), each with its Edit.
    @ViewBuilder
    private func profileSections(_ profile: BusinessProfileContent) -> some View {
        OwnerSectionHeader(title: "Categories", actionLabel: "Edit", actionIcon: .pencil, onAction: onEditPage)
            .disabled(!content.allows("profile.edit"))
        BizCategoryRow(categories: profile.categories)

        OwnerSectionHeader(title: "About", actionLabel: "Edit", actionIcon: .pencil, onAction: onEditPage)
            .disabled(!content.allows("profile.edit"))
        aboutSection
            .disabled(!content.allows("profile.edit"))

        OwnerSectionHeader(title: "Hours", actionLabel: "Edit", actionIcon: .pencil, onAction: onEditPage)
            .disabled(!content.allows("profile.edit"))
        hoursSection
            .disabled(!content.allows("profile.edit"))

        locationsSection

        OwnerSectionHeader(title: "Service area", actionLabel: "Edit", actionIcon: .pencil, onAction: onEditPage)
            .disabled(!content.allows("profile.edit"))
        serviceAreaSection
            .disabled(!content.allows("profile.edit"))

        OwnerSectionHeader(
            title: "Services",
            actionLabel: "Manage",
            actionIcon: .slidersHorizontal,
            onAction: onManageCatalog
        )
        .disabled(!content.allows("catalog.edit"))
        ManageServicesList(services: profile.services, onManage: onManageCatalog)
            .disabled(!content.allows("catalog.edit"))
    }

    @ViewBuilder private var aboutSection: some View {
        if let about = profile.about, !about.isEmpty {
            Text(about)
                .font(.system(size: 13.5))
                .tracking(-0.05)
                .foregroundStyle(Theme.Color.appTextStrong)
                .lineSpacing(4)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            EmptyBlock(
                icon: .fileText,
                title: "Add a description",
                message: "Tell people what makes your business worth hiring.",
                cta: EmptyBlock.CTA(label: "Add", icon: .plus, action: onEditPage)
            )
        }
    }

    @ViewBuilder private var hoursSection: some View {
        if let status = profile.status, !profile.hours.isEmpty {
            HoursTable(status: status, rows: profile.hours)
        } else {
            EmptyBlock(
                icon: .clock,
                title: "Set your hours",
                message: "Add opening hours so people know when you're available.",
                cta: EmptyBlock.CTA(label: "Add", icon: .plus, action: onEditPage)
            )
        }
    }

    @ViewBuilder private var serviceAreaSection: some View {
        if let area = profile.serviceArea {
            OwnerServiceAreaCard(area: area)
        } else {
            EmptyBlock(
                icon: .mapPin,
                title: "Add a service area",
                message: "Show people where you work.",
                cta: EmptyBlock.CTA(label: "Add", icon: .plus, action: onEditPage)
            )
        }
    }

    @ViewBuilder private var reviewsSection: some View {
        let reviewCount = profile.reviewSummary?.count ?? 0
        if let summary = profile.reviewSummary, reviewCount > 0 {
            RatingDistribution(
                average: summary.average,
                count: summary.count,
                distribution: summary.distribution
            )
        }
        ForEach(content.reviews) { review in
            ReviewReplyComposer(review: review, businessName: shortBusinessName) { text in
                onSubmitReply(review.id, text)
            }
            .disabled(!content.allows("reviews.respond"))
            .padding(.top, Spacing.s2)
        }
    }

    /// "Marlow & Co. Cleaning" → "Marlow & Co." for the reply byline.
    private var shortBusinessName: String {
        let name = profile.header.displayName
        if let range = name.range(of: " Cleaning") {
            return String(name[..<range.lowerBound])
        }
        return name
    }
}

// MARK: - Owner / edit frame: the cards above the page, Insights and money

private extension OwnerEditFrame {
    /// Wave F: Business Insights, while the server answers in the Wave F shape (`business_insights_v2` on) for a
    /// member with `insights.view`; nil hides every way in, as before.
    var openInsights: (@MainActor () -> Void)? {
        guard content.hasInsightsV2, content.allows("insights.view") else { return nil }
        return onOpenInsights
    }

    static let reviewsAnchor = "businessOwner.reviewsAnchor"

    /// The banners, the action queue (Wave F) and the insight tiles, above the profile-strength card.
    @ViewBuilder
    func topCards(onOpenReviews: @escaping @MainActor () -> Void) -> some View {
        if let onOpenClaim {
            ClaimBusinessBanner(onVerify: onOpenClaim)
                .padding(.top, 14)
        }
        if let offer = content.foundingOffer, content.access.isOwner == true {
            FoundingOfferBanner(
                offer: offer,
                moneyText: foundingMoneyText,
                onClaim: onClaimFounding,
                onDismiss: onDismissFounding
            )
            .padding(.top, 14)
        }
        // Business Mode's Home says it in its red banner, first on the page.
        let waiting = onOpenOrders == nil || home?.openOrders != nil ? 0 : content.pendingOrders ?? 0
        if content.liveInsights?.actionQueue != nil || waiting > 0 {
            OwnerActionQueue(
                queue: content.liveInsights?.actionQueue,
                pendingOrders: waiting,
                onOpenOrders: onOpenOrders ?? {},
                canOpenInbox: content.allows("inbox.reply"),
                onOpenMessages: onOpenInbox,
                onOpenMentions: onOpenMentions,
                onOpenReviews: onOpenReviews
            )
            .padding(.top, 14)
        }
        // Someone who may not see the numbers gets no empty box in their place.
        if !content.insights.isEmpty || openInsights != nil {
            InsightTiles(
                insights: content.insights,
                onOpenInsights: openInsights,
                title: content.hasInsightsV2 ? "Last 7 days" : "This week"
            )
            .padding(.top, 14)
        }
    }

    /// Wave D: the counter's screen, for whoever runs orders.
    @ViewBuilder var ordersSection: some View {
        if let onOpenOrders {
            // On a big screen Business Mode's banner, which says how many wait, is in view with this row.
            let waiting = WideLayout.isBigScreen && home?.openOrders != nil ? 0 : content.pendingOrders ?? 0
            OwnerSectionHeader(title: "Orders")
            OwnerNavRow(
                icon: .shoppingBag,
                title: "Storefront orders",
                subtitle: waiting > 0
                    ? "\(BusinessInsightsFormat.count(waiting, "order")) waiting for you to accept"
                    : "Accept, get ready and hand over pickup orders",
                identifier: "businessOwner.ordersRow",
                onOpen: onOpenOrders
            )
        }
    }

    /// Phase C1: a card customers fill by ordering.
    @ViewBuilder var punchCardSection: some View {
        if let punchCard {
            OwnerNavRow(
                icon: .ribbon,
                title: "Punch card",
                subtitle: punchCardWords(punchCard),
                identifier: "businessOwner.punchCardRow",
                onOpen: onOpenPunchCard
            )
            .padding(.top, Spacing.s2)
        }
    }

    private func punchCardWords(_ card: LoyaltyOverviewDTO) -> String {
        guard let program = card.program else { return "Give people a reason to come back" }
        guard program.isActive else { return "Off" }
        let people = card.stats?.enrolled ?? 0
        return people > 0 ? "On \u{00B7} \(BusinessInsightsFormat.count(people, "customer"))" : "On"
    }

    /// Every location with its own hours and holidays (Hours above is the main one's).
    @ViewBuilder var locationsSection: some View {
        if let onOpenLocations {
            OwnerNavRow(
                icon: .mapPin,
                title: "Locations & Hours",
                subtitle: "Other locations, split hours and holidays",
                identifier: "businessOwner.locationsRow",
                onOpen: onOpenLocations
            )
            .padding(.top, Spacing.s2)
        }
    }

    @ViewBuilder var bookingsSection: some View {
        if onOpenBookings != nil || onOpenBookingSetup != nil {
            OwnerSectionHeader(title: "Bookings")
            VStack(spacing: Spacing.s2) {
                if let onOpenBookings {
                    OwnerNavRow(
                        icon: .calendarCheck,
                        title: "Bookings",
                        subtitle: "Requests, upcoming and past",
                        identifier: "businessOwner.bookingsRow",
                        onOpen: onOpenBookings
                    )
                }
                if let onOpenBookingSetup {
                    OwnerNavRow(
                        icon: .calendarClock,
                        title: "Booking setup",
                        subtitle: "Your booking page, services and the team\u{2019}s times",
                        identifier: "businessOwner.bookingSetupRow",
                        onOpen: onOpenBookingSetup
                    )
                }
            }
        }
    }

    /// Wave E: mail to verified homes nearby, coupons and their numbers. Nothing is drawn while the switch is off.
    @ViewBuilder var mailOffersSection: some View {
        if let onOpenMailOffers {
            OwnerSectionHeader(title: "Mail & Offers")
            OwnerNavRow(
                icon: .mail,
                title: "Mail & Offers",
                subtitle: "Send a coupon or a note to verified homes nearby",
                identifier: "businessOwner.mailOffersRow",
                onOpen: onOpenMailOffers
            )
        }
    }

    /// Wave F: Insights and "People you know" a tap from the dashboard, not through Money.
    @ViewBuilder var insightsAndCustomersSection: some View {
        let customers = content.hasInsightsV2 && content.allows("insights.view") ? onOpenCustomers : nil
        if openInsights != nil || customers != nil {
            OwnerSectionHeader(title: "Insights & customers")
            VStack(spacing: Spacing.s2) {
                if let openInsights {
                    OwnerNavRow(
                        icon: .barChart3,
                        title: "Insights",
                        subtitle: "Views, taps, quotes and customers over time",
                        identifier: "businessOwner.insightsRow",
                        onOpen: openInsights
                    )
                }
                if let customers {
                    OwnerNavRow(
                        icon: .users,
                        title: "People you know",
                        subtitle: "Your customers by first name, with your team\u{2019}s tags and notes",
                        identifier: "businessOwner.customersRow",
                        onOpen: customers
                    )
                }
            }
        }
    }

    @ViewBuilder var moneyAndLegalSection: some View {
        // Money follows the server's own answer (`GET …/money` → `can_view`); invoices follow its finance.view gate;
        // "Your business file" shows for whoever may open it (profile.edit), whatever their money permissions.
        if content.access.isOwner == true || canViewMoney || content.allows("finance.view")
            || content.allows("sensitive.view") || onOpenFile != nil {
            OwnerSectionHeader(title: "Money & legal")
            VStack(spacing: Spacing.s2) {
                if canViewMoney {
                    OwnerNavRow(
                        icon: .wallet,
                        title: "Money",
                        subtitle: "Get paid and see what came in",
                        identifier: "businessOwner.moneyRow",
                        onOpen: onOpenMoney
                    )
                }
                if let onOpenFile {
                    OwnerNavRow(
                        icon: .fileSearch,
                        title: "Your business file",
                        subtitle: "What public records say about you: confirm, fix or hide",
                        identifier: "businessOwner.fileRow",
                        onOpen: onOpenFile
                    )
                }
                if content.access.isOwner == true {
                    OwnerNavRow(
                        icon: .creditCard,
                        title: "Payments",
                        subtitle: "Connect Stripe so this business can get paid",
                        identifier: "businessOwner.paymentsRow",
                        onOpen: onOpenPayments
                    )
                }
                if content.allows("finance.view") {
                    OwnerNavRow(
                        icon: .receiptText,
                        title: "Invoices",
                        subtitle: "Bill a customer and track what's been paid",
                        identifier: "businessOwner.invoicesRow",
                        onOpen: onOpenInvoices
                    )
                }
                if content.allows("sensitive.view") {
                    OwnerNavRow(
                        icon: .shieldCheck,
                        title: "Legal & verification",
                        subtitle: "Legal name, tax ID and verification documents",
                        identifier: "businessOwner.legalRow",
                        onOpen: onOpenLegal
                    )
                }
            }
        }
    }
}

// MARK: - Preview-as-neighbor frame

/// The exact A10.6 public render (B3.1) under a dark preview bar. Reusing
/// `BusinessProfileLoadedView` guarantees the owner sees precisely the public
/// page — no owner chrome leaks in. The floating back control and the bar's
/// Exit both return to the owner frame.
@MainActor
struct OwnerPreviewFrame: View {
    let content: BusinessProfileContent
    let onExit: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            PreviewBar(onExit: onExit)
            BusinessProfileLoadedView(
                content: content,
                isSaved: false,
                onBack: onExit,
                onShare: {},
                onMore: {},
                onToggleSavedPlace: {},
                onContact: {},
                onBook: {},
                onCall: {},
                links: .preview(of: content)
            )
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("businessOwner.preview")
    }
}

// MARK: - Section header (with edit affordance)

@MainActor
struct OwnerSectionHeader: View {
    let title: String
    var actionLabel: String?
    var actionIcon: PantopusIcon?
    var onAction: (@MainActor () -> Void)?

    var body: some View {
        HStack {
            Text(title.uppercased())
                .font(.system(size: 10.5, weight: .bold))
                .tracking(0.8)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            if let actionLabel {
                if let onAction {
                    Button { onAction() } label: { actionContent(actionLabel).pointerHighlight(outset: Spacing.s2) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("businessOwner.section.\(title).action")
                } else {
                    actionContent(actionLabel)
                }
            }
        }
        .padding(.top, 18)
        .padding(.bottom, Spacing.s2)
    }

    private func actionContent(_ label: String) -> some View {
        HStack(spacing: Spacing.s1) {
            if let actionIcon {
                Icon(actionIcon, size: 12, strokeWidth: 2.2, color: Theme.Color.business)
            }
            Text(label)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Theme.Color.business)
        }
    }
}

// MARK: - Manage services

@MainActor
struct ManageServicesList: View {
    let services: [BusinessServiceRow]
    let onManage: @MainActor () -> Void

    /// An imported catalog can have hundreds: the first few show here, so what is under them stays within reach.
    private var shown: [BusinessServiceRow] {
        services.count > 6 ? Array(services.prefix(5)) : services
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(Array(shown.enumerated()), id: \.element.id) { index, service in
                Button { onManage() } label: { row(service).pointerRowHover() }
                    .buttonStyle(.plain)
                if index < shown.count - 1 {
                    Rectangle()
                        .fill(Theme.Color.appBorderSubtle)
                        .frame(height: 1)
                        .padding(.leading, 14)
                }
            }
            if shown.count < services.count {
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                seeAllButton
            }
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            addButton
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("businessOwner.manageServices")
    }

    private func row(_ service: BusinessServiceRow) -> some View {
        HStack(spacing: Spacing.s3) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.businessBg)
                    .frame(width: 34, height: 34)
                Icon(service.icon, size: 16, strokeWidth: 2, color: Theme.Color.business)
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(service.name)
                    .font(.system(size: 13, weight: .semibold))
                    .tracking(-0.1)
                    .foregroundStyle(Theme.Color.appText)
                Text(subtitle(service))
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(WideLayout.isBigScreen ? 2 : 1)
            }
            Spacer(minLength: Spacing.s2)
            Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(service.name), \(subtitle(service))")
    }

    private func subtitle(_ service: BusinessServiceRow) -> String {
        [service.detail, service.priceLabel].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var seeAllButton: some View {
        Button { onManage() } label: {
            Text("See all \(services.count)")
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.Color.business)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 11)
                .contentShape(Rectangle())
                .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessOwner.seeAllServices")
    }

    private var addButton: some View {
        Button { onManage() } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.plus, size: 14, strokeWidth: 2.5, color: Theme.Color.business)
                Text("Add a service")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.business)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 11)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessOwner.addService")
    }
}

// MARK: - Service area card (owner)

@MainActor
struct OwnerServiceAreaCard: View {
    let area: BusinessServiceArea

    var body: some View {
        VStack(spacing: Spacing.s0) {
            // A place nobody comes to has no point: its city is said, with no map or pin.
            if area.hasCoordinates {
                MapPreview(identity: .business, serviceAreaRadius: 56, pinGlyph: .building2)
            }
            HStack(alignment: .top, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(area.title)
                        .font(.system(size: 12.5, weight: .semibold))
                        .tracking(-0.1)
                        .foregroundStyle(Theme.Color.appText)
                    if let detail = area.detail, !detail.isEmpty {
                        Text(detail)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    if let serviceArea = area.serviceArea, !serviceArea.isEmpty {
                        HStack(spacing: Spacing.s1) {
                            Icon(.navigation, size: 11, color: Theme.Color.success)
                            Text(serviceArea)
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(Theme.Color.success)
                        }
                        .padding(.top, Spacing.s1)
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 11)
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }
}

// MARK: - Team summary row

/// C4 — entry-point card that opens the custom Pages CMS (page list, block
/// builder, revision history). Mirrors RN's business-dashboard "Pages" tab.
@MainActor
struct PagesSummaryRow: View {
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button { onOpen() } label: {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.businessBg)
                        .frame(width: 34, height: 34)
                    Icon(.fileText, size: 16, strokeWidth: 2, color: Theme.Color.business)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text("Custom pages")
                        .font(.system(size: 13, weight: .semibold))
                        .tracking(-0.1)
                        .foregroundStyle(Theme.Color.appText)
                    Text("Build menus, about pages and more with content blocks")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                }
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s3)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("businessOwner.pagesRow")
    }
}

/// B2C — entry-point card on the owner dashboard that opens the Team &
/// roles management screen.
@MainActor
struct TeamSummaryRow: View {
    let onOpen: @MainActor () -> Void
    var canManage = true

    var body: some View {
        Button { onOpen() } label: {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.businessBg)
                        .frame(width: 34, height: 34)
                    Icon(.users, size: 16, strokeWidth: 2, color: Theme.Color.business)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text("Team & roles")
                        .font(.system(size: 13, weight: .semibold))
                        .tracking(-0.1)
                        .foregroundStyle(Theme.Color.appText)
                    Text(canManage ? "Invite teammates and manage what each role can do" : "View your business teammates and their roles")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                }
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s3)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("businessOwner.teamRow")
    }
}

// MARK: - Owner dock (Preview · Edit page)

@MainActor
struct OwnerDock: View {
    let onPreview: @MainActor () -> Void
    let onEditPage: @MainActor () -> Void
    var canEdit = true

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Button { onPreview() } label: {
                dockLabel(icon: .eye, title: "Preview", tint: Theme.Color.appText)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerLift()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("businessOwner.previewAction")

            if canEdit {
                Button { onEditPage() } label: {
                    dockLabel(icon: .edit2, title: "Edit page", tint: Theme.Color.appTextInverse, bold: true)
                        .background(Theme.Color.businessSolid)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .pointerLift()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("businessOwner.editPage")
            }
        }
        // On an iPad the two buttons keep a button's width, centered, however wide the dashboard.
        .padBottomActionWidth()
        .padding(.horizontal, 14)
        .padding(.top, 10)
        .padding(.bottom, Spacing.s2)
        .background(
            Theme.Color.appSurface
                .opacity(0.97)
                .overlay(alignment: .top) {
                    Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                }
                .ignoresSafeArea(edges: .bottom)
        )
    }

    private func dockLabel(icon: PantopusIcon, title: String, tint: Color, bold: Bool = false) -> some View {
        HStack(spacing: Spacing.s1) {
            Icon(icon, size: 16, color: tint)
            Text(title)
                .font(.system(size: 14, weight: bold ? .bold : .semibold))
                .tracking(-0.1)
                .foregroundStyle(tint)
        }
        .frame(maxWidth: .infinity, minHeight: 44)
    }
}

// MARK: - Loading / message layouts

@MainActor
private struct OwnerLoadingLayout: View {
    let onBack: @MainActor () -> Void
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    /// As the dashboard's cover.
    private var coverIsInColumn: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            // swiftlint:disable:next trailing_closure
            OwnerTopBar(onBack: onBack, onOpenSettings: {})
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if !coverIsInColumn {
                        LinearGradient(
                            colors: [Theme.Color.businessDark, Theme.Color.business],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                        .frame(height: 116)
                        .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Shimmer(width: 68, height: 68, cornerRadius: 18)
                            Shimmer(width: 200, height: 22, cornerRadius: Radii.sm)
                            Shimmer(width: 130, height: 14, cornerRadius: Radii.sm)
                        }
                        .padding(.horizontal, Spacing.s4)
                        .offset(y: -34)
                    }
                    // In the dashboard's two columns where they fit; elsewhere one, as on a phone.
                    WideColumns {
                        Shimmer(height: 64, cornerRadius: Radii.lg)
                            .placeColumn(.leading, order: 0)
                        Shimmer(height: 104, cornerRadius: Radii.lg)
                            .padding(.top, Spacing.s4)
                            .placeColumn(.leading, order: 1, trimsTop: Spacing.s4)
                        if coverIsInColumn {
                            Shimmer(height: 230, cornerRadius: Radii.xl)
                                .placeColumn(.trailing, order: 2)
                        }
                        Shimmer(height: 120, cornerRadius: Radii.lg)
                            .padding(.top, Spacing.s4)
                            .placeColumn(.trailing, order: 3, trimsTop: coverIsInColumn ? Spacing.s0 : Spacing.s4)
                    }
                    .wideColumnsMargins()
                    .padding(.top, coverIsInColumn ? 14 : Spacing.s0)
                }
                .padding(.bottom, Spacing.s4)
            }
        }
        .background(Theme.Color.appBg)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .wideColumnsScreen()
        .accessibilityIdentifier("businessOwner.loading")
    }
}

@MainActor
private struct OwnerMessageLayout: View {
    let icon: PantopusIcon
    let headline: String
    let subcopy: String
    let onBack: @MainActor () -> Void
    let onRetry: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            // swiftlint:disable:next trailing_closure
            OwnerTopBar(onBack: onBack, onOpenSettings: {})
            EmptyState(
                icon: icon,
                headline: headline,
                subcopy: subcopy,
                cta: EmptyState.CTA(title: "Try again") {
                    await MainActor.run { onRetry() }
                }
            )
            .frame(maxHeight: .infinity)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("businessOwner.message")
    }
}

#Preview("Owner / edit") {
    OwnerEditFrame(
        content: BusinessOwnerSampleData.marlow,
        onBack: {},
        onEditPage: {},
        onOpenInsights: {},
        onOpenSettings: {},
        onOpenTeam: {},
        onOpenPages: {},
        onPreview: {},
        onSubmitReply: { _, _ in }
    )
}

#Preview("Preview as neighbor") {
    OwnerPreviewFrame(content: BusinessProfileSampleData.populated) {}
}
