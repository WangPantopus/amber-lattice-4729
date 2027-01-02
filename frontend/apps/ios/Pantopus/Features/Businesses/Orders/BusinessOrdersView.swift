//
//  BusinessOrdersView.swift
//  Pantopus
//
//  The counter's screen (Wave D): New, Scheduled (Phase C1), In progress, Ready and Completed, each order a ticket with
//  its number, who it is for, what is in it and the one thing to do next. Pausing new orders, marking something sold out
//  and the storefront's settings are in the top bar.
//

import SwiftUI

@MainActor
struct BusinessOrdersView: View {
    @State private var viewModel: BusinessOrdersViewModel
    @State private var sheet: BusinessOrdersSheet?
    @State private var asksPause = false
    @State private var missed: BusinessOrderDTO?
    /// The room the tickets have, and the Duo's fold down through it: for the board on a big screen.
    @State private var queueWidth: CGFloat = 0
    @State private var queueHeight: CGFloat = 0
    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var typeSize
    private let onBack: @MainActor () -> Void
    /// Payouts and cards for this business, for whoever may set them up; nil leaves the offer out.
    private let onOpenPayments: (@MainActor () -> Void)?

    /// Drawn as Business Mode's Orders · Orders (2026-12-20): the tab's header replaces the bar; its action stays.
    private let embedded: Bool
    /// What Business Mode last asked its Orders tab for: another order's notice, or the orders waiting for an answer.
    private let asked: BusinessTabRequest?

    init(
        businessId: String,
        orderId: String? = nil,
        onBack: @escaping @MainActor () -> Void,
        onOpenPayments: (@MainActor () -> Void)? = nil,
        embedded: Bool = false,
        asked: BusinessTabRequest? = nil
    ) {
        _viewModel = State(initialValue: BusinessOrdersViewModel(businessId: businessId, orderId: orderId))
        self.onBack = onBack
        self.onOpenPayments = onOpenPayments
        self.embedded = embedded
        self.asked = asked
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .overlay(alignment: .bottom) { toast }
        .task { await viewModel.follow() }
        // Asked again while it is open (it starts on New, or on the order it was made for).
        .onChange(of: asked) { _, asked in
            if let orderId = asked?.orderId {
                Task { await viewModel.focus(orderId) }
            } else if asked?.waiting == true, asked?.subTab == .orders {
                viewModel.tab = .placed
            }
        }
        .onChange(of: BusinessRefundAsksWanted.shared.businessId) { _, _ in viewModel.showWantedAsks() }
        .looksAfterDeliveries(viewModel)
        .sensoryFeedback(.warning, trigger: viewModel.arrivals)
        .sheet(item: $sheet) { sheetBody($0) }
        .onChange(of: missedHasLeft) { _, hasLeft in
            if hasLeft { missed = nil }
        }
        .onChange(of: viewModel.state) { _, state in if state != .loaded { (sheet, missed) = (nil, nil) } }
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("businessOrders")
    }

    @ViewBuilder private var topBar: some View {
        let action = viewModel.settings.map { _ in
            ContentDetailTopBarAction(icon: .settings2, accessibilityLabel: "Storefront settings") {
                Task { @MainActor in sheet = .settings }
            }
        }
        if embedded {
            EmbeddedTopAction(action: action)
        } else {
            ContentDetailTopBar(title: "Orders", onBack: onBack, action: action)
        }
    }

    @ViewBuilder private var toast: some View {
        if let toast = viewModel.toast {
            ToastView(message: toast)
                .padding(.bottom, Spacing.s8)
                .dismissToast(after: toast, minimum: 2.5) { viewModel.toast = nil }
                .accessibilityIdentifier("businessOrders.toast")
        }
    }

    @ViewBuilder
    private func sheetBody(_ sheet: BusinessOrdersSheet) -> some View {
        switch sheet {
        case let .decline(order):
            BusinessOrderDeclineSheet(order: order, viewModel: viewModel)
        case let .refund(order):
            BusinessOrderRefundSheet(opened: order, viewModel: viewModel)
        case let .declineRefund(order):
            BusinessRefundDeclineSheet(order: order, viewModel: viewModel)
        case .declineReturn, .returnCameBack:
            BusinessReturnSheet(sheet: sheet, viewModel: viewModel)
        case .deliveryPeople, .leaveOut, .doorPhoto, .seal, .ship, .trackingNumber, .cameBack:
            BusinessDeliverySheet(sheet: sheet, viewModel: viewModel)
        case .stock:
            StorefrontStockSheet(businessId: viewModel.businessId)
        case .orderable:
            StorefrontOrderableSheet(businessId: viewModel.businessId) { viewModel.nowOrderable($0) }
        case .settings:
            if let settings = viewModel.settings {
                StorefrontSettingsSheet(businessId: viewModel.businessId, settings: settings, onOpenPayments: onOpenPayments) { patch in
                    await viewModel.change(patch, done: "Saved.")
                }
                // A long editor: a page-sized sheet on an iPad; phones keep their sheet.
                .presentationSizingPageOnIPad()
            }
        }
    }

    // MARK: - States

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            BusinessOrdersLoading(width: $queueWidth, hinge: $hinge)
                .accessibilityIdentifier("businessOrders.loading")
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your orders",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.load() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .frame(maxHeight: .infinity)
            .accessibilityIdentifier("businessOrders.error")
        case .loaded:
            queue
        }
    }

    private var queue: some View {
        let board = showsBoard
        return ScrollViewReader { scroller in
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if board, isNotOpenYet {
                        boardTabs
                        BusinessOrdersNotOpenYet(
                            canStart: viewModel.settings?.canEdit == true,
                            isStarting: viewModel.isChangingSettings,
                            // Under the chips, inside the page's margins.
                            height: max(0, queueHeight - 48 - 2 * Spacing.s4)
                        ) { await viewModel.startTakingOrders() }
                    } else if board {
                        banners
                            .frame(maxWidth: min(560, hinge?.minX ?? 560), alignment: .leading)
                        boardBar
                        if viewModel.tab.isApart {
                            tickets(viewModel.tab)
                        } else {
                            BusinessOrdersBoard(
                                groups: BusinessOrdersBoardLayout.groups(liveTabs, columns: boardColumns),
                                hinge: hinge
                            ) { boardStatus($0) }
                        }
                    } else {
                        banners
                        controls
                        tabs
                        tickets(viewModel.tab)
                    }
                }
                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { queueWidth = $0 }
                .readsPlaceHinge($hinge)
                .padding(Spacing.s4)
                .frame(maxWidth: board ? .infinity : 720)
                .frame(maxWidth: .infinity)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { queueHeight = $0 }
            .refreshable { await viewModel.refresh() }
            .task(id: viewModel.focusedAt) {
                guard let focused = viewModel.focused, viewModel.orders(viewModel.tab).contains(where: { $0.id == focused }) else { return }
                guard await (try? Task.sleep(for: .milliseconds(150))) != nil else { return }
                if !board || viewModel.tab.isApart {
                    withAnimation(.easeInOut(duration: 0.25)) { scroller.scrollTo(focused, anchor: .top) }
                    // From a longer list, the first jump can end below the last ticket, before the new ones are measured.
                    guard await (try? Task.sleep(for: .milliseconds(350))) != nil else { return }
                    scroller.scrollTo(focused, anchor: .top)
                }
                guard await (try? Task.sleep(for: .seconds(4))) != nil else { return }
                viewModel.focusShown()
            }
        }
        // The board takes the window's width, in Business Mode's Orders tab too.
        .readableColumnWidens(from: allowsBoard ? BusinessOrdersBoardLayout.minimumScreenWidth : .infinity)
        .accessibilityIdentifier("businessOrders.queue")
    }

    /// The statuses an order moves through before it is finished.
    private var liveTabs: [BusinessOrdersTab] {
        viewModel.tabs.filter { !$0.isApart }
    }

    /// Before the first order can come, with none to finish: the board would be a notice over empty columns.
    private var isNotOpenYet: Bool {
        viewModel.settings?.orderingEnabled == false && viewModel.unlock == nil && !viewModel.tab.isApart
            && liveTabs.allSatisfy { viewModel.orders($0).isEmpty }
    }

    private var allowsBoard: Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize
    }

    private var boardColumns: Int {
        BusinessOrdersBoardLayout.columns(in: queueWidth, statuses: liveTabs.count, hinge: hinge)
    }

    /// The live statuses side by side, where two columns or more fit on a big screen; else one status at a time.
    private var showsBoard: Bool {
        allowsBoard && boardColumns > 1
    }
}

// MARK: - Above the tickets

private extension BusinessOrdersView {
    @ViewBuilder var banners: some View {
        if let settings = viewModel.settings, !settings.orderingEnabled {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                StorefrontNotice(
                    icon: .store,
                    text: "Your storefront isn't taking orders yet. Turn it on and people can order ahead from your page.",
                    tone: .info
                )
                if settings.canEdit {
                    PantopusButton(title: "Start taking orders", kind: .business, isLoading: viewModel.isChangingSettings) {
                        await viewModel.startTakingOrders()
                    }
                    .accessibilityIdentifier("businessOrders.start")
                }
            }
        } else if let until = viewModel.pausedUntil {
            HStack(spacing: Spacing.s2) {
                Icon(.pauseCircle, size: 18, color: Theme.Color.warningStrong)
                Text("New orders are paused. Back \(StorefrontTime.backWords(until)).")
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Button { Task { await viewModel.pause(.resume) } } label: {
                    Text("Resume").frame(minHeight: 44).pointerClickArea().pointerHighlightsWords()
                }
                .scaledFont(13.5, weight: .bold)
                .foregroundStyle(Theme.Color.warningStrong)
                .disabled(viewModel.isChangingSettings)
                .accessibilityIdentifier("businessOrders.resume")
            }
            .padding(.horizontal, Spacing.s3)
            .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        StorefrontOrderableNotice(businessId: viewModel.businessId, settings: viewModel.settings) { sheet = .orderable }
        if let unlock = viewModel.unlock, let onOpenPayments, viewModel.settings?.canEditMoney == true {
            unlockCard(unlock, onOpenPayments)
        }
    }

    func unlockCard(_ unlock: BusinessOrdersViewModel.Unlock, _ open: @escaping @MainActor () -> Void) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .top) {
                Text("You just took \(unlock.totalText).")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Button { viewModel.closeUnlock() } label: {
                    Icon(.x, size: 15, color: Theme.Color.appTextSecondary)
                        .pointerHighlight(outset: Spacing.s2)
                        .hitArea(horizontal: 14, vertical: 14)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close")
            }
            Text("Set up payouts and people can pay by card or Apple Pay when they order. No limit, and fewer orders nobody comes for.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            PantopusButton(title: "Turn on card and Apple Pay", kind: .business) { open() }
                .accessibilityIdentifier("businessOrders.unlock")
        }
        .padding(14)
        .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder var controls: some View {
        if viewModel.settings?.orderingEnabled == true {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) { controlButtons }
                VStack(spacing: Spacing.s2) { controlButtons }
            }
        }
    }

    @ViewBuilder var controlButtons: some View {
        if viewModel.pausedUntil == nil, viewModel.settings?.canPause != false {
            control("Pause orders", icon: .pause) { asksPause = true }
                .accessibilityIdentifier("businessOrders.pause")
                .confirmationDialog("Pause new orders", isPresented: $asksPause, titleVisibility: .visible) {
                    Button("For 30 minutes") { Task { await viewModel.pause(.minutes(30)) } }
                    Button("For 1 hour") { Task { await viewModel.pause(.minutes(60)) } }
                    Button("For the rest of today") { Task { await viewModel.pause(.restOfDay) } }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Orders you already accepted stay here.")
                }
        }
        control("Sold out", icon: .circleSlash) { sheet = .stock }
            .accessibilityHint("Marks items sold out or back in stock")
            .accessibilityIdentifier("businessOrders.stock")
    }

    func control(_ title: String, icon: PantopusIcon, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 15, color: Theme.Color.appText)
                Text(title)
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize()
            }
            .padding(.horizontal, showsBoard ? Spacing.s4 : Spacing.s0)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .pointerLift()
        }
        .buttonStyle(.plain)
    }

    var tabs: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(viewModel.tabs, id: \.self) { tab in
                    BusinessOrdersChip(Self.title(tab), of: tab, in: viewModel)
                }
            }
        }
    }

    // MARK: - The board (a big screen)

    /// Now or Completed on the left, Pause orders and Sold out in the corner.
    var boardBar: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) {
                boardTabs
                Spacer(minLength: Spacing.s4)
                if viewModel.settings?.orderingEnabled == true {
                    HStack(spacing: Spacing.s2) { controlButtons }
                        .fixedSize(horizontal: true, vertical: false)
                }
            }
            VStack(alignment: .leading, spacing: Spacing.s3) {
                boardTabs
                controls
            }
        }
    }

    /// On the board: what's going on now, the finished orders, or the refunds asked for.
    var boardTabs: some View {
        HStack(spacing: Spacing.s2) {
            BusinessOrdersChip(
                title: "Now",
                number: liveTabs.reduce(0) { $0 + number($1) },
                isOn: !viewModel.tab.isApart,
                identifier: "businessOrders.board.now"
            ) {
                if viewModel.tab.isApart, let first = liveTabs.first { viewModel.tab = first }
            }
            ForEach(viewModel.tabs.filter(\.isApart), id: \.self) { tab in
                BusinessOrdersChip(Self.title(tab), of: tab, in: viewModel)
            }
        }
    }

    /// One status on the board: its name with how many, over its tickets.
    func boardStatus(_ tab: BusinessOrdersTab) -> some View {
        let count = number(tab)
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            Text((count > 0 ? "\(Self.title(tab)) \u{00B7} \(count)" : Self.title(tab)) + viewModel.inCarWords(tab))
                .scaledFont(14, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            tickets(tab)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessOrders.column.\(tab.rawValue)")
    }

    /// A status's number as its column says it: the server's, without what stands in another column.
    func number(_ tab: BusinessOrdersTab) -> Int {
        let number = viewModel.count(tab) ?? 0
        guard showsBoard, tab == .scheduled else { return number }
        return max(number - viewModel.orders(tab).filter { $0.status == .placed }.count, 0)
    }

    // MARK: - The tickets

    /// A status's orders. On the board a new order for later is under New alone: Scheduled is right there with it.
    func orders(_ tab: BusinessOrdersTab) -> [BusinessOrderDTO] {
        let orders = viewModel.orders(tab)
        return showsBoard && tab == .scheduled ? orders.filter { $0.status != .placed } : orders
    }

    @ViewBuilder func tickets(_ tab: BusinessOrdersTab) -> some View {
        let orders = orders(tab)
        if tab == .completed { BusinessDayCount(queue: viewModel, widest: showsBoard ? min(560, hinge?.minX ?? 560) : .infinity) }
        if tab == .completed, !viewModel.finishedLoaded, orders.isEmpty {
            if viewModel.finishedFailed {
                GhostButton(title: "Couldn't load them. Try again") { await viewModel.loadFinished() }
            } else {
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: 110, cornerRadius: Radii.lg) }
            }
        } else if viewModel.asksUnread(tab) {
            if viewModel.asksFailed(tab) {
                GhostButton(title: "Couldn't load them. Try again") { await viewModel.loadAsks(tab) }
            } else {
                Shimmer(height: 160, cornerRadius: Radii.lg)
            }
        } else if orders.isEmpty {
            tab.emptyBlock
                .accessibilityIdentifier("businessOrders.empty")
        } else if tab.isApart, showsBoard {
            FoldClearGrid(phone: 1, minimum: BusinessOrdersBoardLayout.minimumOfTwo, spacing: Spacing.s3) {
                ticketRows(orders, tab: tab)
            }
        } else if showsBoard {
            BusinessOrderColumnTickets(orders: orders, focused: viewModel.focused) { ticketRows($0, tab: tab) }
        } else {
            LazyVStack(spacing: Spacing.s3) {
                ticketRows(orders, tab: tab)
            }
        }
    }

    @ViewBuilder
    func ticketRows(_ orders: [BusinessOrderDTO], tab: BusinessOrdersTab) -> some View {
        ForEach(orders) { order in
            BusinessOrderTicket(
                order: order,
                isFocused: viewModel.focused == order.id,
                isBusy: viewModel.busy.contains(order.id),
                minutes: viewModel.minutes(for: order),
                actions: actions(for: order)
            )
            .id(order.id)
        }
        if tab == .completed, viewModel.hasMoreFinished {
            Shimmer(height: 110, cornerRadius: Radii.lg)
                .id("more-\(orders.count)")
                .onAppear { Task { await viewModel.loadMoreFinished() } }
        }
    }

    func actions(for order: BusinessOrderDTO) -> BusinessOrderTicket.Actions {
        BusinessOrderTicket.Actions(
            onPick: { viewModel.pick($0, for: order) },
            onAccept: { Task { await viewModel.accept(order) } },
            onDecline: { sheet = .decline(order) },
            onMove: { status in Task { await viewModel.move(order, to: status) } },
            onMissed: { missed = order },
            onRefund: { sheet = .refund(order) },
            onDeclineRefund: { sheet = .declineRefund(order) },
            returns: viewModel.returnActions(for: order) { sheet = $0 },
            handOver: viewModel.handOverActions(for: order),
            delivery: viewModel.deliveryActions(for: order) { sheet = $0 },
            missedQuestion: missedQuestion
        )
    }

    /// The order "Not picked up?" asks about is no longer under Ready, and the button it was asked at went with it.
    var missedHasLeft: Bool {
        guard let missed else { return false }
        return !viewModel.orders(.ready).contains { $0.id == missed.id }
    }

    func missedQuestion(_ place: DialogPlace) -> OrderMissedQuestion {
        OrderMissedQuestion(target: $missed, place: place) { order in Task { await viewModel.move(order, to: .noShow) } }
    }
}
