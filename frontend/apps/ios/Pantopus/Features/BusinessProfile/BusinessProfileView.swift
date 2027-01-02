//
//  BusinessProfileView.swift
//  Pantopus
//
//  A10.6 — public Business Profile, reshaped (B3.1) from the old tabbed
//  layout to a single-scroll sectioned design: a `BizBannerHeader` cover
//  + overlapping logo, a stat strip, category chips, then About / Hours /
//  Service area / Services / Recent work / Reviews sections, over a sticky
//  Contact + Book (or Call) dock. Floating circular controls overlay the
//  banner. The newly-claimed + closed secondary frame swaps unfilled
//  sections for `EmptyBlock`s and limits the dock.
//
//  Design reference: `docs/designs/A10/business-frames.jsx`
//  (FrameBizPopulated + FrameBizNew) and `docs/new-design-parity-batch2.md`
//  § A10.6. Identity pillar is business violet throughout.
//
// swiftlint:disable file_length

import SwiftUI

/// Top-level entry point for the Business Profile screen.
@MainActor
public struct BusinessProfileView: View {
    @State private var viewModel: BusinessProfileViewModel
    @State private var savedStore = SavedPlacesStore()
    @State private var sendingInChat: ChatItemRef?
    @State private var following = BusinessFollowModel()
    @State private var endorsing = BusinessEndorsementModel()
    @State private var showsEndorse = false
    /// The business takes payments at its counter now: "Pay" shows.
    @State private var takesPayments = false
    /// Where this person may ask it for a table (`table_requests`).
    @State private var tables = AsksForTableModel()
    @State private var paying: CounterPayTarget?
    @State private var givingCard: GiftCardTarget?
    @State private var showsReportSheet = false
    /// Writing, seeing and reporting reviews (business Wave C).
    @State private var reviewing = BusinessReviewPresenter()
    /// Where a time is being picked: one service's times, or the business's booking page (the dock's "Book").
    @State private var bookingStart: ServiceBookingStart?
    /// An item's choices, and the bag (Wave D).
    @State private var shopping: StorefrontPresenter
    private let onBack: @MainActor () -> Void
    /// Host pushes the chat conversation after Contact resolves a room.
    private let onOpenMessages: @MainActor (InboxConversationDestination) -> Void
    /// Host presents the share sheet with this text.
    private let onShare: @MainActor (String) -> Void
    private let onOpenWebsite: @MainActor (URL) -> Void
    /// "Book" dock action — stubbed by the host (real booking ships later).
    private let onBook: @MainActor () -> Void
    /// A13.10 Edit Business Page, surfaced via overflow when viewer is owner. Gets the business id the page
    /// resolved: a `/b/:username` link opens the page with the username.
    private let onEdit: @MainActor (String) -> Void

    public init(
        businessId: String,
        pageSlug: String? = nil,
        onBack: @escaping @MainActor () -> Void,
        onOpenMessages: @escaping @MainActor (InboxConversationDestination) -> Void = { _ in },
        onShare: @escaping @MainActor (String) -> Void = { _ in },
        onOpenWebsite: @escaping @MainActor (URL) -> Void = { _ in },
        onBook: @escaping @MainActor () -> Void = {},
        onEdit: @escaping @MainActor (String) -> Void = { _ in },
        source: BusinessPageSource? = nil,
        markedItemId: String? = nil
    ) {
        _shopping = State(initialValue: StorefrontPresenter(marking: markedItemId))
        _viewModel = State(
            initialValue: BusinessProfileViewModel(businessId: businessId, pageSlug: pageSlug, source: source)
        )
        self.onBack = onBack
        self.onOpenMessages = onOpenMessages
        self.onShare = onShare
        self.onOpenWebsite = onOpenWebsite
        self.onBook = onBook
        self.onEdit = onEdit
    }

    public var body: some View {
        @Bindable var savedBindable = savedStore
        return ZStack(alignment: .bottom) {
            content
            if let toast = viewModel.toastMessage {
                ToastView(message: ToastMessage(text: toast, kind: .neutral))
                    .padding(.bottom, Spacing.s16)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .dismissToast(after: toast, minimum: viewModel.toastSeconds) {
                        viewModel.toastMessage = nil
                        viewModel.toastSeconds = 2
                    }
            }
            savedAffordanceOverlay
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("businessProfile")
        // Taps that count for the business's funnel (Wave F); the owner's preview sets none.
        .environment(\.businessPageTap, BusinessPageTap { viewModel.beacon($0) })
        .task { await viewModel.load() }
        .task { await savedStore.loadIfNeeded() }
        .task(id: shownBusinessId) {
            if let shownBusinessId { await following.read(businessId: shownBusinessId) }
        }
        // Taken off Saved, or put back, in the list beside this page.
        .hearsSaved { change in
            Task { if await following.heard(change, businessId: shownBusinessId) { await savedStore.reload() } }
        }
        .task(id: followableBusinessId) {
            if let followableBusinessId { await endorsing.read(businessId: followableBusinessId) }
        }
        .sheet(isPresented: $showsEndorse) {
            if case let .loaded(payload) = viewModel.state {
                EndorseSheet(
                    businessId: payload.businessId,
                    businessName: payload.header.displayName,
                    categories: payload.allCategories,
                    model: endorsing
                )
            }
        }
        .task(id: followableBusinessId) {
            guard followableBusinessId != nil, case let .loaded(payload) = viewModel.state else { return }
            takesPayments = await CounterPayViewModel.isOpen(username: payload.header.handle)
        }
        .modifier(AsksForTable(model: tables, businessId: followableBusinessId, name: viewModel.loadedName))
        // Businesses are User rows, so the existing report sheet and
        // POST /api/users/:id/report cover them.
        .sendsInChat($sendingInChat)
        .sheet(isPresented: $showsReportSheet) { reportSheet }
        .modifier(BusinessReviewSheets(presenter: reviewing, viewModel: viewModel))
        .modifier(StorefrontSheets(presenter: shopping, viewModel: viewModel) { bookingStart = .service($0) })
        .modifier(OpensServiceWays(viewModel: viewModel, onBook: book, onAskQuote: askForQuote, onOpen: onOpenWebsite))
        // Over an item's own sheet, the sheet says what its bookmark did.
        .modifier(SavesProducts(businessId: shownBusinessId, isQuiet: shopping.item != nil))
        .fullScreenCover(item: $bookingStart) { start in
            ServiceBookingFlow(start: start) { bookingStart = nil }
        }
        .sheet(item: $paying) { target in
            CounterPaySheet(target: target, onProblem: tellBusiness)
        }
        .sheet(item: $givingCard) { GiftCardBuySheet(target: $0) }
        .sheet(item: $savedBindable.pendingSave) { pending in
            SavePlaceSheet(
                pending: pending,
                onSave: { label, choice in
                    try await savedStore.commitSave(label: label, choice: choice)
                },
                onClose: { savedStore.pendingSave = nil }
            )
        }
    }

    /// The business on screen, once its page has loaded: its followers are counted for its own team too.
    private var shownBusinessId: String? {
        guard case let .loaded(payload) = viewModel.state else { return nil }
        return payload.businessId
    }

    /// The loaded business's id for anyone who may follow it; its own team doesn't.
    private var followableBusinessId: String? {
        guard case let .loaded(payload) = viewModel.state, !payload.viewerOnTeam else { return nil }
        return payload.businessId
    }

    /// The loaded business's id when the viewer owns it.
    private var ownedBusinessId: String? {
        if case let .loaded(payload) = viewModel.state, payload.viewerIsOwner {
            return payload.businessId
        }
        return nil
    }

    /// The business's own public page when it's live; the app link while the
    /// page is unpublished (it has no public URL yet).
    private func shareBusiness() {
        guard case let .loaded(payload) = viewModel.state else { return }
        let name = payload.header.displayName
        let link = if payload.hasPublicPage, let handle = payload.header.handle, !handle.isEmpty {
            InviteLinks.businessURLString(username: handle)
        } else {
            InviteLinks.siteURLString
        }
        onShare("Check out \(name) on Pantopus — \(link)")
    }

    private var loadedSavedPlace: PendingSavePlace? {
        if case let .loaded(payload) = viewModel.state {
            return payload.savedPlace
        }
        return nil
    }

    private func savedPlaceIsSaved(_ pending: PendingSavePlace) -> Bool {
        savedStore.isSaved(
            geocodePlaceId: pending.geocodePlaceId,
            latitude: pending.latitude,
            longitude: pending.longitude
        )
    }

    private var savedAffordanceOverlay: some View {
        VStack(spacing: Spacing.s2) {
            if let undo = savedStore.undo {
                HStack(spacing: Spacing.s3) {
                    Icon(.checkCircle, size: 18, color: Theme.Color.appTextInverse)
                    Text("Removed \u{201C}\(undo.dto.label)\u{201D}")
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .lineLimit(1)
                    Spacer(minLength: Spacing.s2)
                    Button { Task { await savedStore.undoRemove() } } label: {
                        Text("Undo")
                            .font(.system(size: 13.5, weight: .bold))
                            .foregroundStyle(Theme.Color.primary300)
                            .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .background(Capsule().fill(Theme.Color.appText.opacity(0.95)))
                // Dark under white words in dark mode too (appText is near white there).
                .environment(\.colorScheme, .light)
                .padding(.horizontal, Spacing.s4)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .task(id: undo) {
                    try? await Task.sleep(nanoseconds: 4_000_000_000)
                    savedStore.dismissUndo()
                }
                .accessibilityIdentifier("savedPlaces.undoSnackbar")
            }
            if let toast = savedStore.toast {
                ToastView(message: toast)
                    .dismissToast(after: toast, minimum: 2.5) {
                        savedStore.toast = nil
                    }
            }
        }
        .padding(.bottom, Spacing.s16)
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            LoadingLayout(onBack: onBack)
        case let .loaded(payload):
            BusinessProfileLoadedView(
                content: payload,
                isSaved: payload.savedPlace.map(savedPlaceIsSaved) ?? false,
                namedPage: viewModel.namedPage,
                onBack: onBack,
                onShare: shareBusiness,
                onMore: presentOverflow,
                onToggleSavedPlace: {
                    if let pending = payload.savedPlace {
                        savedStore.toggle(pending)
                    }
                },
                onContact: {
                    viewModel.beacon(.message)
                    Task { await openContact() }
                },
                onBook: {
                    viewModel.beacon(.book)
                    onBook()
                },
                onCall: {
                    viewModel.beacon(.call)
                    callBusiness()
                },
                onReport: openReport,
                onAskQuote: askForQuote,
                onBookService: book,
                onBookPage: {
                    viewModel.beacon(.book)
                    bookingStart = .page(slug: $0)
                },
                reviews: reviewing.actions(for: payload, viewModel: viewModel),
                links: links(for: payload),
                followers: following.followers,
                endorsements: endorsing.summary,
                onRetryReviews: retryReviews,
                shop: shopping.actions(for: payload, viewModel: viewModel),
                onOpenBag: shopping.bagAction(for: payload),
                moreMenu: moreMenu
            )
        case .notFound:
            NotFoundLayout(onBack: onBack) { Task { await viewModel.refresh() } }
        case let .error(message):
            ErrorLayout(message: message, onBack: onBack) { Task { await viewModel.refresh() } }
        }
    }

    private func presentOverflow() {
        viewModel.showOverflow = true
    }

    /// The ••• button's choices.
    private func moreMenu(_ place: DialogPlace) -> BusinessPageMenu {
        let saved = loadedSavedPlace
        return BusinessPageMenu(
            isOpen: Binding(get: { viewModel.showOverflow }, set: { viewModel.showOverflow = $0 }),
            place: place,
            onEdit: ownedBusinessId.map { id in { onEdit(id) } },
            onToggleSaved: saved.map { pending in { savedStore.toggle(pending) } },
            isSaved: saved.map(savedPlaceIsSaved) ?? false,
            onSendInChat: sendInChat,
            onShare: shareBusiness,
            onReport: openReport
        )
    }

    /// Its page in a chat, once it is published.
    private var sendInChat: (@MainActor () -> Void)? {
        guard case let .loaded(payload) = viewModel.state, payload.hasPublicPage else { return nil }
        return { sendingInChat = ChatItemRef(kind: "business", id: payload.businessId) }
    }

    /// Contact dock → `POST …/inbox/start` → host chat push.
    private func openContact() async {
        guard let destination = await viewModel.resolveChatDestination() else { return }
        onOpenMessages(destination)
    }

    /// "Ask for a quote" → the same chat, the service already in the message box.
    private func askQuote(_ service: BusinessServiceRow?) async {
        guard let destination = await viewModel.resolveQuoteDestination(service: service) else { return }
        onOpenMessages(destination)
    }

    /// "Something's wrong with this payment": the same chat, with the payment's reference already written.
    private func tellBusiness(_ problem: PaidScreenDTO.Problem) {
        Task {
            guard let destination = await viewModel.resolveChatDestination(writing: problem.prefill) else { return }
            onOpenMessages(destination)
        }
    }
}

// MARK: - What its buttons do

private extension BusinessProfileView {
    func askForQuote(_ service: BusinessServiceRow?) {
        viewModel.beacon(.quote)
        Task { await askQuote(service) }
    }

    func book(_ service: BusinessServiceBooking) {
        viewModel.beacon(.book)
        bookingStart = .service(service)
    }

    func openReport() {
        showsReportSheet = true
    }

    func retryReviews() {
        Task { await viewModel.retryReviews() }
    }

    func callBusiness() {
        guard case let .loaded(content) = viewModel.state,
              let phone = content.phoneNumber, !phone.isEmpty else { return }
        let digits = phone.filter { $0.isNumber || $0 == "+" }
        if let url = URL(string: "tel:\(digits)") {
            onOpenWebsite(url)
        }
    }
}

private extension BusinessProfileView {
    @ViewBuilder var reportSheet: some View {
        if case let .loaded(payload) = viewModel.state {
            ReportUserSheet(
                userId: payload.businessId,
                handle: payload.header.handle,
                displayName: payload.header.displayName,
                onClose: { showsReportSheet = false },
                onSubmitted: {
                    showsReportSheet = false
                    viewModel.toastMessage = "Report received"
                }
            )
        }
    }
}

// MARK: - The buttons under the categories

private extension BusinessProfileView {
    func links(for payload: BusinessProfileContent) -> BusinessProfileLinks {
        var links = BusinessProfileLinks(isFollowing: following.isFollowing)
        if let followableBusinessId {
            links.onFollow = {
                Task {
                    if let problem = await following.toggle(businessId: followableBusinessId) { viewModel.toastMessage = problem }
                }
            }
        }
        if takesPayments, followableBusinessId != nil {
            links.onPay = {
                paying = CounterPayTarget(
                    businessId: payload.businessId,
                    businessName: payload.header.displayName,
                    username: payload.header.handle
                )
            }
        }
        if tables.canAsk { links.onTable = { tables.isAsking = true } }
        if followableBusinessId != nil, let offer = payload.giftCards {
            links.onGiftCard = {
                givingCard = GiftCardTarget(
                    businessId: payload.businessId,
                    businessName: payload.header.displayName,
                    offer: offer,
                    wayIn: viewModel.storefrontWayIn
                )
            }
        }
        if followableBusinessId != nil, !payload.allCategories.isEmpty {
            links.endorsedCount = payload.allCategories.filter(endorsing.endorses).count
            links.onEndorse = { showsEndorse = true }
        }
        if let website = payload.websiteURL {
            links.onWebsite = {
                viewModel.beacon(.website)
                onOpenWebsite(website)
            }
        }
        return links
    }
}

// MARK: - Loaded layout

/// The loaded frame, factored out so previews / snapshots can render it
/// directly off `BusinessProfileContent`. Mirrors Android's
/// `BusinessProfileLoadedFrame`.
@MainActor
struct BusinessProfileLoadedView: View {
    let content: BusinessProfileContent
    let isSaved: Bool
    /// C4 — the named custom page from `pantopus://b/:username/:slug`.
    /// Defaults to `.none` so every existing call site is untouched.
    var namedPage: BusinessProfileNamedPageState = .none
    let onBack: @MainActor () -> Void
    let onShare: @MainActor () -> Void
    let onMore: @MainActor () -> Void
    let onToggleSavedPlace: @MainActor () -> Void
    let onContact: @MainActor () -> Void
    let onBook: @MainActor () -> Void
    let onCall: @MainActor () -> Void
    /// Opens the report sheet from the footer. The owner preview leaves it inert.
    var onReport: @MainActor () -> Void = {}
    /// "Ask for a quote", for one service or (nil) for the business. The owner preview leaves it inert.
    var onAskQuote: @MainActor (BusinessServiceRow?) -> Void = { _ in }
    /// "Book" on a service. The owner preview leaves it inert.
    var onBookService: @MainActor (BusinessServiceBooking) -> Void = { _ in }
    /// The dock's "Book": the business's booking page, by its slug. The owner preview leaves it inert.
    var onBookPage: @MainActor (String) -> Void = { _ in }
    /// Writing, seeing and reporting reviews (business Wave C). The owner preview offers none of it.
    var reviews = BusinessReviewActions()
    /// Follow and Website, above the categories.
    var links = BusinessProfileLinks()
    /// The followers the server counted just now, in place of the page's own number.
    var followers: Int?
    /// What homes nearby endorse it for; nil until read, and for its own team.
    var endorsements: BusinessEndorsementsDTO?
    /// Reads the reviews again. The owner preview has none, so its Reviews section offers no retry.
    var onRetryReviews: (@MainActor () -> Void)?
    /// Putting things in the bag (Wave D). The owner preview shows the buttons and leaves them inert.
    var shop = StorefrontActions()
    /// "View bag"; nil (the owner preview, the business's own team) draws no bar.
    var onOpenBag: (@MainActor () -> Void)?
    /// What the ••• button opens at itself on a big screen; phones open it from the screen.
    var moreMenu: (@MainActor (DialogPlace) -> BusinessPageMenu)?
    @State private var bags = StorefrontBags.shared
    /// The status bar's height. The banner runs under it, so the floating Back, Share and More buttons sit on the
    /// banner instead of on the logo (no status bar above the screen, as on the iPhone Duo's side strip: 0).
    @State private var topInset: CGFloat = 0
    /// Beside a list the bar above is the list's: the banner starts under it.
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    /// The page's size, and the Duo's fold where it runs down it.
    @State private var page: CGSize = .zero
    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let wide = BusinessPageWide.header(
            page: page,
            hinge: hinge,
            hasPicture: content.header.bannerImageURL != nil,
            dynamicTypeSize: dynamicTypeSize
        )
        ZStack(alignment: .top) {
            ScrollView {
                VStack(spacing: Spacing.s0) {
                    BizBannerHeader(
                        identity: .business,
                        name: content.header.displayName,
                        handle: content.header.handle.map { "@\($0)" },
                        // Without a place no pin either, as in the owner's own view.
                        locality: content.header.locality.flatMap { $0.isEmpty ? nil : $0 },
                        logoIcon: content.header.logoIcon,
                        logoImageURL: content.header.logoImageURL,
                        bannerImageURL: content.header.bannerImageURL,
                        verified: content.header.isVerified,
                        status: bannerStatus,
                        // No shield on the chip for an unverified business.
                        chipIcon: content.header.isVerified ? .shieldCheck : nil,
                        topInset: isOpenedBesideList ? 0 : topInset,
                        wide: wide,
                        shopCoverHeight: shopCoverHeight
                    )
                    .overlay(alignment: .bottomTrailing) {
                        if let wide {
                            StatStrip(stats: stats, isInHeader: true)
                                .frame(width: BusinessPageWide.numbersWidth(in: page.width))
                                .padding(.trailing, wide.margin)
                                .padding(.bottom, Spacing.s4)
                        }
                    }
                    if wide == nil { StatStrip(stats: stats) }
                    // On a big screen it is one of the sections below, so it gets a column.
                    if !WideLayout.mayBeBigScreen {
                        BusinessProfileNamedPageSection(state: namedPage)
                            .padding(.horizontal, Spacing.s4)
                    }
                    BusinessProfileSections(
                        content: content,
                        namedPage: namedPage,
                        shopBesideFold: hinge != nil,
                        onContact: onContact,
                        onShare: onShare,
                        onReport: onReport,
                        onRetryReviews: onRetryReviews,
                        onAskQuote: onAskQuote,
                        onBookService: onBookService,
                        reviews: reviews,
                        links: links,
                        endorsements: endorsements,
                        shop: shop
                    )
                    .wideColumnsMargins()
                    .padding(.top, wide == nil ? Spacing.s0 : Spacing.s5)
                    .padding(.bottom, bag == nil ? 132 : 132 + 56)
                }
            }
            .ignoresSafeArea(edges: isOpenedBesideList ? [] : .top)
            .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { topInset = $0 }
            .readsBusinessPageSize($page)
            .readsPlaceHinge($hinge)
            .scrollsToMenuSearch()

            FloatingControls(
                onBack: onBack,
                onShare: onShare,
                onMore: onMore,
                moreMenu: moreMenu,
                showsSave: content.savedPlace != nil,
                isSaved: isSaved,
                onToggleSavedPlace: onToggleSavedPlace
            )
        }
        .background(Theme.Color.appBg)
        // On an iPad window that holds two columns the banner and the sections take the window's whole width.
        .wideColumnsScreen()
        .footBar {
            VStack(spacing: Spacing.s2) {
                if let bag, let onOpenBag {
                    StorefrontBagBar(bag: bag, action: onOpenBag)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                ActionBar(
                    dock: content.dock,
                    onContact: onContact,
                    onBook: onBook,
                    onAskQuote: { onAskQuote(nil) },
                    onBookPage: onBookPage,
                    onCall: onCall
                )
            }
            .animation(.snappy(duration: 0.25), value: bag == nil)
            .sensoryFeedback(.impact(weight: .light), trigger: bag?.count ?? 0) { before, now in now > before }
        }
        .accessibilityIdentifier("businessProfile.loaded")
    }

    /// What the person has in their bag here, while the business takes orders.
    private var bag: StorefrontBag? {
        guard onOpenBag != nil, content.storefront != nil else { return nil }
        return bags.bag(content.businessId)
    }

    /// Shop covers include the status bar. Keep the controls clear of the overlapping logo.
    private var shopCoverHeight: CGFloat? {
        guard content.storefront != nil else { return nil }
        guard WideLayout.isBigScreen else { return 176 }
        if hinge != nil { return 180 }
        return page.width >= WideLayout.minimumScreenWidth ? 220 : 128
    }

    private var bannerStatus: BizStatusBadge? {
        guard let status = content.status else { return nil }
        return status.isOpen ? .open(status.chipLabel) : .closed(status.chipLabel)
    }

    private var stats: [BusinessStatCell] {
        guard let followers else { return content.stats }
        return content.stats.map { $0.id == "followers" ? .followers(followers) : $0 }
    }
}

// MARK: - Sections

@MainActor
private struct BusinessProfileSections: View {
    let content: BusinessProfileContent
    /// Drawn here on a big screen only; a phone has it above the sections.
    let namedPage: BusinessProfileNamedPageState
    let shopBesideFold: Bool
    /// "Hire to review" starts the same inquiry as the Contact dock.
    let onContact: @MainActor () -> Void
    let onShare: @MainActor () -> Void
    let onReport: @MainActor () -> Void
    let onRetryReviews: (@MainActor () -> Void)?
    let onAskQuote: @MainActor (BusinessServiceRow?) -> Void
    let onBookService: @MainActor (BusinessServiceBooking) -> Void
    let reviews: BusinessReviewActions
    let links: BusinessProfileLinks
    let endorsements: BusinessEndorsementsDTO?
    let shop: StorefrontActions
    /// Every service shows, past the first few.
    @State private var showsAllServices = false
    @Environment(\.scrollToMenuItem) private var scrollToMenuItem

    /// Over the first section.
    private static let topGap: CGFloat = 14

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            // Picked by device, which a fold doesn't change, so the page keeps its place.
            if WideLayout.mayBeBigScreen {
                wideColumns
            } else {
                storefrontSection
                VStack(alignment: .leading, spacing: Spacing.s0) { atTheTop }
                    .padding(.top, Self.topGap)
                plansAndRecord
                punchCardSection
                whoTheyAre
                whatTheyDo
                whatPeopleSay
            }
            footer
        }
    }

    @ViewBuilder private var whoTheyAre: some View {
        aboutSection
        hoursSection
        serviceAreaSection
        otherLocationsSection
    }

    @ViewBuilder private var whatTheyDo: some View {
        servicesSection
        recentWorkSection
    }

    @ViewBuilder private var whatPeopleSay: some View {
        endorsementsSection
        reviewsSection
    }

    // About

    @ViewBuilder private var aboutSection: some View {
        BizSectionHeader(title: "About")
        if let about = content.about, !about.isEmpty {
            Text(about)
                .font(.system(size: 13.5))
                .tracking(-0.05)
                .foregroundStyle(Theme.Color.appTextStrong)
                .lineSpacing(4)
                .frame(maxWidth: .infinity, alignment: .leading)
            if !content.aboutChips.isEmpty {
                FlowChips(chips: content.aboutChips)
                    .padding(.top, 10)
            }
        } else {
            EmptyBlock(
                icon: .fileText,
                title: "No description yet",
                message: "This business hasn't written an About blurb. It'll appear here once they do."
            )
        }
    }

    // Hours

    @ViewBuilder private var hoursSection: some View {
        BizSectionHeader(title: "Hours")
        if let status = content.status, !content.hours.isEmpty {
            HoursTable(status: status, rows: content.hours)
        } else {
            EmptyBlock(
                icon: .clock,
                title: "Hours not set",
                message: "Opening hours haven't been published yet."
            )
        }
        if !content.holidayHours.isEmpty {
            HolidayHoursTable(rows: content.holidayHours)
                .padding(.top, Spacing.s2)
        }
    }

    // Service area

    @ViewBuilder private var serviceAreaSection: some View {
        BizSectionHeader(title: "Service area")
        if let area = content.serviceArea {
            ServiceAreaCard(area: area)
        } else {
            EmptyBlock(
                icon: .mapPin,
                title: "Service area not set",
                message: "This business hasn't shared where they work yet."
            )
        }
    }

    // Other locations

    @ViewBuilder private var otherLocationsSection: some View {
        if !content.otherLocations.isEmpty {
            BizSectionHeader(title: content.otherLocations.count == 1 ? "Other location" : "Other locations")
            VStack(alignment: .leading, spacing: Spacing.s5) {
                ForEach(content.otherLocations) { OtherLocationCards(location: $0) }
            }
        }
    }

    // Services

    /// The business's punch card, and how far this person is on it (Phase C1).
    @ViewBuilder private var punchCardSection: some View {
        if let loyalty = content.loyalty {
            BizSectionHeader(title: "Punch card")
            PunchCardView(card: loyalty, progress: loyalty.mine)
        }
    }

    /// What can be ordered comes first on the page (Wave D), and takes the place of the Services list.
    @ViewBuilder private var storefrontSection: some View {
        if let storefront = content.storefront {
            StorefrontSection(storefront: storefront, businessId: content.businessId, actions: shop)
        }
    }

    @ViewBuilder private var servicesSection: some View {
        if content.storefront == nil { servicesList }
    }

    @ViewBuilder private var servicesList: some View {
        let services = (content.services + shop.further.map(\.service)).showing(shop.marked, within: ServicesList.shownFirst)
        let total = services.count
        let hidesSome = total > ServicesList.shownFirst
        BizSectionHeader(
            title: "Services",
            seeAll: hidesSome ? (showsAllServices ? "Show fewer" : "See all \(total)") : nil
        ) { withAnimation(.easeInOut(duration: 0.2)) { showsAllServices.toggle() } }
        if services.isEmpty {
            EmptyBlock(
                icon: .tag,
                title: "No services yet",
                message: "Services and prices show up here once they're listed."
            )
        } else {
            ServicesList(
                services: hidesSome && !showsAllServices
                    ? Array(services.prefix(ServicesList.shownFirst)) : services,
                onAskQuote: { onAskQuote($0) },
                onBook: onBookService,
                marked: shop.marked
            )
            .onChange(of: shop.marked, initial: true) { _, marked in
                if let marked { scrollToMenuItem?(marked) }
            }
        }
    }

    // Recent work

    /// Nothing sends the app such photos yet, so on a big screen the section waits for the first one; a phone's page keeps
    /// its note.
    @ViewBuilder private var recentWorkSection: some View {
        if !content.gallery.isEmpty || !WideLayout.isBigScreen {
            // The strip scrolls through every photo, so there is nothing more to see.
            BizSectionHeader(title: "Recent work")
            if content.gallery.isEmpty {
                EmptyBlock(
                    icon: .image,
                    title: "No photos yet",
                    message: "Photos will show here once it adds some."
                )
            } else {
                GalleryStrip(tiles: content.gallery.map(galleryTile))
            }
        }
    }

    // Endorsements

    @ViewBuilder private var endorsementsSection: some View {
        if let endorsements, endorsements.show || endorsements.count >= 1 {
            BizSectionHeader(title: "Local endorsements")
            LocalEndorsementsCard(summary: endorsements)
        }
    }

    // Reviews

    /// The review cards come from their own read (`BusinessReviewsRead`), so this section says where that read
    /// stands and only it retries. The summary comes from the business itself and shows whatever the read does.
    @ViewBuilder private var reviewsSection: some View {
        let total = content.reviewSummary?.count ?? 0
        let summary = total > 0 ? content.reviewSummary : nil
        // Below a summary, a state starts where the first card would.
        let belowSummary = summary == nil ? Spacing.s0 : Spacing.s2
        BizSectionHeader(title: "Reviews", seeAll: summary.map { "See all \($0.count)" }, onSeeAll: reviews.onSeeAll)
        if let summary {
            RatingDistribution(
                average: summary.average,
                count: summary.count,
                distribution: summary.distribution
            )
        }
        if case let .refreshFailed(shownAt) = content.reviewsRead, let retry = onRetryReviews {
            RefreshNotice(text: RefreshNotice.text(shownAt: shownAt)) { retry() }
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .padding(.top, Spacing.s2)
        }
        switch content.reviewsRead {
        case .loading:
            ReviewsLoading()
                .padding(.top, belowSummary)
        case let .failed(message):
            EmptyBlock(
                icon: .alertCircle,
                title: "Couldn't load reviews",
                message: message,
                cta: onRetryReviews.map {
                    EmptyBlock.CTA(label: "Try again", icon: .refreshCw, identifier: "businessProfile.reviews.cta", action: $0)
                }
            )
            .padding(.top, belowSummary)
            .accessibilityIdentifier("businessProfile.reviews.failed")
        case .loaded, .refreshFailed:
            if summary != nil {
                ForEach(content.reviews) { review in
                    BizReviewCard(card: review, businessName: content.header.displayName, onReport: reviews.onReport)
                        .padding(.top, Spacing.s2)
                }
                if let write = reviews.onWrite {
                    GhostButton(title: "Write a review") { write() }
                        .padding(.top, Spacing.s3)
                        .accessibilityIdentifier("businessProfile.writeReview")
                }
            } else if let write = reviews.onWrite {
                EmptyBlock(
                    icon: .messageSquarePlus,
                    title: "No reviews yet",
                    message: "Yours would be the first. It helps the next person decide.",
                    cta: EmptyBlock.CTA(
                        label: "Write a review",
                        icon: .pencil,
                        identifier: "businessProfile.writeReview",
                        action: write
                    )
                )
            } else {
                EmptyBlock(
                    icon: .messageSquarePlus,
                    title: "No reviews yet",
                    message: "Be its first customer. Your review helps the next person decide.",
                    cta: EmptyBlock.CTA(
                        label: "Contact them",
                        icon: .pencil,
                        identifier: "businessProfile.reviews.cta",
                        action: onContact
                    )
                )
            }
        }
    }

    // Footer

    private var footer: some View {
        HStack(spacing: 18) {
            footerItem(icon: .flag, label: "Report", action: onReport)
            footerItem(icon: .share, label: "Share", action: onShare)
        }
        .frame(maxWidth: .infinity)
        .besideFold()
        .padding(.top, Spacing.s4)
    }

    /// Report and Share run the same actions as the overflow menu.
    private func footerItem(
        icon: PantopusIcon,
        label: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 11, color: Theme.Color.appTextMuted)
                Text(label)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private func galleryTile(_ item: BusinessGalleryItem) -> GalleryTile {
        GalleryTile(
            id: item.id,
            imageURL: item.imageURL,
            label: item.label,
            tint: galleryTint(item.tint),
            icon: item.moreCount == nil ? .image : nil,
            moreCount: item.moreCount
        )
    }

    private func galleryTint(_ tint: BusinessGalleryTint) -> Color {
        switch tint {
        case .primary: Theme.Color.business
        case .success: Theme.Color.success
        case .slate: Theme.Color.slate
        case .deep: Theme.Color.businessDark
        }
    }
}

// MARK: - The columns of a big screen, and the top of the page

private extension BusinessProfileSections {
    /// Put the catalog first in reading order, beside the business details across a fold.
    /// Named-page links still open above it. Without a shop, keep the original columns.
    var wideColumns: some View {
        let shopFirst = content.storefront != nil && !shopBesideFold
        let catalog: PlaceColumn = shopFirst ? .leading : .trailing
        let details: PlaceColumn = shopFirst ? .trailing : .leading
        return WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s0) { BusinessProfileNamedPageSection(state: namedPage) }
                .placeColumn(catalog, order: 0, trimsTop: Spacing.s4)
            if content.storefront != nil {
                VStack(alignment: .leading, spacing: Spacing.s0) { storefrontSection }
                    .placeColumn(catalog, order: 1, trimsTop: BizSectionHeader.topPadding)
            }
            // The closed Duo keeps the phone's gap here when there is nothing in it.
            if hasTop || !WideLayout.isBigScreen {
                VStack(alignment: .leading, spacing: Spacing.s0) { atTheTop }
                    .padding(.top, Self.topGap)
                    .placeColumn(details, order: 2, trimsTop: Self.topGap)
            }
            VStack(alignment: .leading, spacing: Spacing.s0) { plansAndRecord }
                .placeColumn(details, order: 3, trimsTop: BizSectionHeader.topPadding)
            VStack(alignment: .leading, spacing: Spacing.s0) { punchCardSection }
                .placeColumn(catalog, order: 4, trimsTop: BizSectionHeader.topPadding)
            VStack(alignment: .leading, spacing: Spacing.s0) { whoTheyAre }
                .placeColumn(details, order: 5, trimsTop: BizSectionHeader.topPadding)
            VStack(alignment: .leading, spacing: Spacing.s0) { whatTheyDo }
                .placeColumn(catalog, order: 6, trimsTop: BizSectionHeader.topPadding)
            VStack(alignment: .leading, spacing: Spacing.s0) { whatPeopleSay }
                .placeColumn(content.storefront == nil ? .trailing : details, order: 7, trimsTop: BizSectionHeader.topPadding)
        }
    }

    private var hasTop: Bool {
        content.isNewlyClaimed || !links.isEmpty || !content.categories.isEmpty
    }

    /// Following, paying and its website, and the categories it works in.
    @ViewBuilder var atTheTop: some View {
        if content.isNewlyClaimed {
            JustOpenedNote(isVerified: content.header.isVerified)
                .padding(.bottom, Spacing.s1)
        }

        if !links.isEmpty {
            ProfileLinksRow(links: links)
                .padding(.top, content.isNewlyClaimed ? Spacing.s2 : Spacing.s0)
                .padding(.bottom, content.categories.isEmpty ? Spacing.s0 : Spacing.s3)
        }

        BizCategoryRow(categories: content.categories)
            .padding(.top, content.isNewlyClaimed && links.isEmpty ? Spacing.s2 : Spacing.s0)
    }

    @ViewBuilder var plansAndRecord: some View {
        // Plans with businesses (board B6): its upcoming plans, only when the server sends any.
        BusinessUpcomingPlansSection(businessId: content.businessId)

        // Its open Crew Days, and asking it for one: whoever may ask it a quote and isn't on its team.
        CrewDaysOfBusiness(
            businessId: content.businessId,
            canAsk: content.dock.asksQuote && !content.viewerOnTeam,
            name: content.header.displayName
        )

        // P1 (fast business onboarding): the official record's lines, only when the server sends any.
        if !content.trustLines.isEmpty {
            BizSectionHeader(title: "License, bond and insurance")
            BusinessTrustCard(
                lines: content.trustLines,
                source: content.trustSource,
                checkedOn: content.trustCheckedOn
            )
        }
    }
}

// MARK: - Section header

@MainActor
struct BizSectionHeader: View {
    /// The gap over a section, left out where one starts a column.
    static let topPadding: CGFloat = 18

    let title: String
    var seeAll: String?
    var onSeeAll: (@MainActor () -> Void)?

    var body: some View {
        HStack {
            Text(title.uppercased())
                .font(.system(size: 10.5, weight: .bold))
                .tracking(0.8)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            if let seeAll {
                let words = Text(seeAll)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.business)
                if let onSeeAll {
                    Button { onSeeAll() } label: { words.pointerHighlightsWords().hitArea(horizontal: 8, vertical: 14) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("businessProfile.seeAll.\(title.lowercased())")
                } else {
                    words
                }
            }
        }
        .padding(.top, Self.topPadding)
        .padding(.bottom, 8)
    }
}

// MARK: - About chips (wrapping)

@MainActor
private struct FlowChips: View {
    let chips: [BusinessAboutChip]

    var body: some View {
        BizChipRow {
            ForEach(chips) { chip in
                HStack(spacing: Spacing.s1) {
                    Icon(chip.icon, size: 11, strokeWidth: 2.2, color: Theme.Color.business)
                    Text(chip.label)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.Color.business)
                }
                .padding(.horizontal, 9)
                .padding(.vertical, 4)
                .background(Theme.Color.businessBg)
                .clipShape(Capsule())
            }
        }
    }
}

// MARK: - Just-opened trust note

@MainActor
private struct JustOpenedNote: View {
    /// Claims verification only for a verified business; otherwise the
    /// "Verification pending" wording My businesses and the owner header use.
    let isVerified: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.businessSolid)
                    .frame(width: 32, height: 32)
                Icon(isVerified ? .badgeCheck : .hourglass, size: 16, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text("Just opened on Pantopus")
                    .font(.system(size: 12.5, weight: .bold))
                    .tracking(-0.1)
                    .foregroundStyle(Theme.Color.businessInk)
                Text((isVerified ? "This business is verified." : "This business is not verified.")
                    + " Reviews and photos come with its first customers.")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineSpacing(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.businessBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.business.opacity(0.25), lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Another location

/// One more place the business is at: its name, then the cards its main place has (where it is, its hours, its
/// holidays). Hours nobody set aren't mentioned.
@MainActor
struct OtherLocationCards: View {
    let location: BusinessOtherLocation

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(location.name)
                .font(.system(size: 14, weight: .bold))
                .tracking(-0.1)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ServiceAreaCard(area: location.place, phoneNumber: location.phoneNumber)
            if let status = location.status, !location.hours.isEmpty {
                HoursTable(status: status, rows: location.hours)
            }
            if !location.holidayHours.isEmpty {
                HolidayHoursTable(rows: location.holidayHours)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessProfile.location.\(location.id)")
    }
}

// MARK: - Service area card

@MainActor
struct ServiceAreaCard: View {
    let area: BusinessServiceArea
    /// Another location's own number. The main place's is on the dock's Call.
    var phoneNumber: String?
    @Environment(\.openURL) private var openURL
    @Environment(\.businessPageTap) private var countTap

    /// Directions to the crew's exact point; none for a home-based crew's approximate one.
    private var mapsPlace: MapsPlace? {
        guard area.offersDirections, let latitude = area.latitude, let longitude = area.longitude else { return nil }
        return .point(latitude: latitude, longitude: longitude, name: area.detail)
    }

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
                        .padding(.top, 4)
                    }
                    if let phoneNumber, let call = BusinessMapOpen.call(phoneNumber) {
                        Button {
                            countTap?.count(.call)
                            openURL(call)
                        } label: {
                            Text(phoneNumber)
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(Theme.Color.business)
                                .pointerHighlightsWords()
                                .hitArea(horizontal: 8, vertical: 12)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Call \(phoneNumber)")
                        .accessibilityIdentifier("businessProfile.location.call")
                        .padding(.top, 4)
                    }
                }
                Spacer(minLength: Spacing.s0)
                if let mapsPlace {
                    MapsAsk { ask in
                        Button {
                            countTap?.count(.directions)
                            ask(mapsPlace)
                        } label: { directionsButton }
                            .buttonStyle(.plain)
                            .accessibilityHint("Asks which maps app to open")
                            .accessibilityIdentifier("businessProfile.directions")
                    }
                }
            }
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

    private var directionsButton: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.navigation, size: 13, color: Theme.Color.business)
            Text("Directions")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Theme.Color.business)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 7)
        .background(Theme.Color.businessBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .pointerHighlight(cornerRadius: Radii.md)
        .accessibilityLabel("Directions")
    }
}

// MARK: - Review card

/// Stands in for the review cards while their read is out.
@MainActor
private struct ReviewsLoading: View {
    var body: some View {
        VStack(spacing: Spacing.s2) {
            Shimmer(height: 92, cornerRadius: Radii.lg)
            Shimmer(height: 92, cornerRadius: Radii.lg)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading reviews")
        .accessibilityIdentifier("businessProfile.reviews.loading")
    }
}

// MARK: - Floating controls

@MainActor
private struct FloatingControls: View {
    let onBack: @MainActor () -> Void
    let onShare: @MainActor () -> Void
    let onMore: @MainActor () -> Void
    let moreMenu: (@MainActor (DialogPlace) -> BusinessPageMenu)?
    let showsSave: Bool
    let isSaved: Bool
    let onToggleSavedPlace: @MainActor () -> Void

    var body: some View {
        HStack {
            control(.chevronLeft, label: "Back", action: onBack)
                .backHiddenBesideList()
            Spacer()
            HStack(spacing: Spacing.s2) {
                if showsSave {
                    SaveBookmarkButton(isSaved: isSaved, size: 34, onToggle: onToggleSavedPlace)
                }
                control(.share, label: "Share", action: onShare)
                control(.moreHorizontal, label: "More actions", action: onMore)
                    .dialogsOpenHere { if let moreMenu { $0.modifier(moreMenu(.button("more"))) } }
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s2)
        // On an iPad the controls run the window's width: Back in its top-left corner, Share and More in its top-right.
        .topBarSpansWindow()
    }

    private func control(_ icon: PantopusIcon, label: String, action: @escaping @MainActor () -> Void) -> some View {
        Button { action() } label: {
            Icon(icon, size: 19, color: Theme.Color.appTextInverse)
                .frame(width: 34, height: 34)
                .background(Theme.Color.appText.opacity(0.32))
                .clipShape(Circle())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

// MARK: - Loading / Not-found / Error layouts

@MainActor
private struct LoadingLayout: View {
    let onBack: @MainActor () -> Void
    @State private var page: CGSize = .zero
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // The loaded page's header. Whether it has a picture isn't known yet; with the bar over it, the lower banner ends
        // about where either does.
        let wide = BusinessPageWide.header(page: page, hinge: nil, hasPicture: false, dynamicTypeSize: dynamicTypeSize)
        let nameLayout = wide == nil
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(alignment: .bottom, spacing: Spacing.s4))
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: nil, onBack: onBack, action: nil)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    LinearGradient(
                        colors: [Theme.Color.businessDark, Theme.Color.business],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    .frame(height: wide?.bannerHeight ?? 116)
                    .accessibilityHidden(true)
                    nameLayout {
                        Shimmer(width: wide == nil ? 68 : 96, height: wide == nil ? 68 : 96, cornerRadius: wide == nil ? 18 : 24)
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Shimmer(width: 200, height: 22, cornerRadius: Radii.sm)
                            Shimmer(width: 130, height: 14, cornerRadius: Radii.sm)
                        }
                    }
                    .wideColumnsMargins()
                    .offset(y: wide == nil ? -34 : -64)
                    // The loaded page's columns where it has two (about and hours | what they sell and reviews).
                    WideColumns {
                        Shimmer(height: 64, cornerRadius: Radii.lg)
                            .placeColumn(.leading, order: 0)
                        Shimmer(height: 100, cornerRadius: Radii.lg)
                            .padding(.top, Spacing.s4)
                            .placeColumn(.leading, order: 1)
                        Shimmer(height: 120, cornerRadius: Radii.lg)
                            .padding(.top, Spacing.s4)
                            .placeColumn(.trailing, order: 2, trimsTop: Spacing.s4)
                    }
                    .wideColumnsMargins()
                }
                .padding(.bottom, Spacing.s4)
            }
            .readsBusinessPageSize($page)
        }
        .background(Theme.Color.appBg)
        // The banner across the window where the loaded page has two columns, so nothing jumps when it loads.
        .wideColumnsScreen()
        .accessibilityIdentifier("businessProfile.loading")
    }
}

@MainActor
private struct NotFoundLayout: View {
    let onBack: @MainActor () -> Void
    let onRetry: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: nil, onBack: onBack, action: nil)
            EmptyState(
                icon: .building2,
                headline: "Business not found",
                subcopy: "This business may have moved or unpublished their profile.",
                cta: EmptyState.CTA(title: "Try again") {
                    await MainActor.run { onRetry() }
                }
            )
            .frame(maxHeight: .infinity)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("businessProfile.notFound")
    }
}

@MainActor
private struct ErrorLayout: View {
    let message: String
    let onBack: @MainActor () -> Void
    let onRetry: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: nil, onBack: onBack, action: nil)
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load this business",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") {
                    await MainActor.run { onRetry() }
                }
            )
            .frame(maxHeight: .infinity)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("businessProfile.error")
    }
}

#Preview("Populated") {
    BusinessProfileLoadedView(
        content: BusinessProfileSampleData.populated,
        isSaved: false,
        onBack: {},
        onShare: {},
        onMore: {},
        onToggleSavedPlace: {},
        onContact: {},
        onBook: {},
        onCall: {}
    )
}

#Preview("Newly claimed + closed") {
    BusinessProfileLoadedView(
        content: BusinessProfileSampleData.newlyClaimed,
        isSaved: false,
        onBack: {},
        onShare: {},
        onMore: {},
        onToggleSavedPlace: {},
        onContact: {},
        onBook: {},
        onCall: {}
    )
}
