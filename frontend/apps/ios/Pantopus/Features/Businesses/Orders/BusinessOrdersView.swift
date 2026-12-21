//
//  BusinessOrdersView.swift
//  Pantopus
//
//  The counter's screen (Wave D): New, Scheduled (Phase C1), In progress, Ready and Completed, each order a ticket with its number, who it
//  is
//  for, what is in it and the one thing to do next. Pausing new orders, marking something sold out and the storefront's
//  settings are in the top bar.
//

import SwiftUI

@MainActor
struct BusinessOrdersView: View {
    private enum Sheet: Identifiable {
        case decline(BusinessOrderDTO)
        case refund(BusinessOrderDTO)
        case stock
        case settings

        var id: String {
            switch self {
            case let .decline(order): "decline-\(order.id)"
            case let .refund(order): "refund-\(order.id)"
            case .stock: "stock"
            case .settings: "settings"
            }
        }
    }

    @State private var viewModel: BusinessOrdersViewModel
    @State private var sheet: Sheet?
    @State private var asksPause = false
    @State private var missed: BusinessOrderDTO?
    /// The room the tickets have, for the board on a big screen.
    @State private var queueWidth: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    private let onBack: @MainActor () -> Void
    /// Payouts and cards for this business, for whoever may set them up; nil leaves the offer out.
    private let onOpenPayments: (@MainActor () -> Void)?

    /// Drawn as Business Mode's Orders · Orders (2026-12-20): the tab's header replaces the bar; its action stays.
    private let embedded: Bool

    init(
        businessId: String,
        orderId: String? = nil,
        onBack: @escaping @MainActor () -> Void,
        onOpenPayments: (@MainActor () -> Void)? = nil,
        embedded: Bool = false
    ) {
        _viewModel = State(initialValue: BusinessOrdersViewModel(businessId: businessId, orderId: orderId))
        self.onBack = onBack
        self.onOpenPayments = onOpenPayments
        self.embedded = embedded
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
        .sensoryFeedback(.warning, trigger: viewModel.arrivals)
        .sheet(item: $sheet) { sheetBody($0) }
        .confirmationDialog(
            "Not picked up?",
            isPresented: Binding(get: { missed != nil }, set: { if !$0 { missed = nil } }),
            titleVisibility: .visible,
            presenting: missed
        ) { order in
            Button("Mark as not picked up", role: .destructive) { Task { await viewModel.move(order, to: .noShow) } }
            Button("Cancel", role: .cancel) {}
        } message: { order in
            Text("\(order.customer.firstName) ordered to pay at pickup and didn't come.")
        }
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
    private func sheetBody(_ sheet: Sheet) -> some View {
        switch sheet {
        case let .decline(order):
            BusinessOrderDeclineSheet(order: order, viewModel: viewModel)
        case let .refund(order):
            BusinessOrderRefundSheet(order: order, viewModel: viewModel)
        case .stock:
            StorefrontStockSheet(businessId: viewModel.businessId)
        case .settings:
            if let settings = viewModel.settings {
                StorefrontSettingsSheet(settings: settings, onOpenPayments: onOpenPayments) { patch in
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
            ScrollView {
                VStack(spacing: Spacing.s3) {
                    Shimmer(height: 36, cornerRadius: Radii.md)
                    ForEach(0..<2, id: \.self) { _ in Shimmer(height: 220, cornerRadius: Radii.xl) }
                }
                .padding(Spacing.s4)
            }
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
                    banners
                    controls
                    if board {
                        boardTabs
                        if viewModel.tab == .completed {
                            tickets(viewModel.tab)
                        } else {
                            columns
                        }
                    } else {
                        tabs
                        tickets(viewModel.tab)
                    }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: board ? .infinity : 720)
                .frame(maxWidth: .infinity)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width - 2 * Spacing.s4 } action: { queueWidth = $0 }
            .refreshable { await viewModel.refresh() }
            .task(id: viewModel.focused.map { "\($0)-\(viewModel.tab)" }) {
                guard let focused = viewModel.focused, viewModel.orders(viewModel.tab).contains(where: { $0.id == focused }) else { return }
                try? await Task.sleep(for: .milliseconds(150))
                withAnimation(.easeInOut(duration: 0.25)) { scroller.scrollTo(focused, anchor: .top) }
                // Lit for a moment, so the eye finds it.
                try? await Task.sleep(for: .seconds(4))
                viewModel.focusShown()
            }
        }
        // Pushed on its own, the board takes the window's width; inside Business Mode's Orders tab the tab keeps its
        // column (it keeps hidden sub-tabs alive), and the board shows where three columns fit in it.
        .modifier(OrdersQueueWidensScreen(isOn: !embedded))
        .accessibilityIdentifier("businessOrders.queue")
    }

    /// The statuses an order moves through before it is finished.
    private var liveTabs: [BusinessOrdersTab] {
        viewModel.tabs.filter { $0 != .completed }
    }

    /// The live statuses side by side, where each column gets a ticket's width on a big screen; else one at a time.
    private var showsBoard: Bool {
        let count = CGFloat(liveTabs.count)
        return WideLayout.isBigScreen && !typeSize.isAccessibilitySize && count > 1
            && queueWidth >= count * Self.columnMinimum + (count - 1) * Spacing.s3
    }

    /// The narrowest board column: a ticket's buttons and lines still read whole.
    private static let columnMinimum: CGFloat = 250
}

/// `wideColumnsScreen()` where the queue is its own screen.
private struct OrdersQueueWidensScreen: ViewModifier {
    let isOn: Bool

    func body(content: Content) -> some View {
        if isOn {
            content.wideColumnsScreen()
        } else {
            content
        }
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
                Button("Resume") { Task { await viewModel.pause(.resume) } }
                    .scaledFont(13.5, weight: .bold)
                    .foregroundStyle(Theme.Color.warningStrong)
                    .frame(minHeight: 44)
                    .disabled(viewModel.isChangingSettings)
                    .accessibilityIdentifier("businessOrders.resume")
            }
            .padding(.horizontal, Spacing.s3)
            .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        if let unlock = viewModel.unlock, let onOpenPayments, viewModel.settings?.canEditMoney == true {
            unlockCard(unlock, onOpenPayments)
        }
    }

    func unlockCard(_ unlock: BusinessOrdersViewModel.Unlock, _ open: @escaping @MainActor () -> Void) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .top) {
                Text("You just took \(unlock.totalText) at the counter.")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Button { viewModel.closeUnlock() } label: {
                    Icon(.x, size: 15, color: Theme.Color.appTextSecondary).hitArea(horizontal: 14, vertical: 14)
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
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    var tabs: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(viewModel.tabs, id: \.self) { tab in
                    BusinessOrdersChip(
                        title: Self.title(tab),
                        number: viewModel.count(tab) ?? 0,
                        isOn: viewModel.tab == tab,
                        identifier: "businessOrders.tab.\(tab.rawValue)"
                    ) { viewModel.tab = tab }
                }
            }
        }
    }

    static func title(_ tab: BusinessOrdersTab) -> String {
        switch tab {
        case .placed: "New"
        case .scheduled: "Scheduled"
        case .inProgress: "In progress"
        case .ready: "Ready"
        case .completed: "Completed"
        }
    }

    // MARK: - The board (a big screen)

    /// On the board: what's going on now, or the finished orders.
    var boardTabs: some View {
        let now = liveTabs.reduce(0) { $0 + (viewModel.count($1) ?? 0) }
        return HStack(spacing: Spacing.s2) {
            BusinessOrdersChip(
                title: "Now",
                number: now,
                isOn: viewModel.tab != .completed,
                identifier: "businessOrders.board.now"
            ) {
                if viewModel.tab == .completed, let first = liveTabs.first { viewModel.tab = first }
            }
            if viewModel.tabs.contains(.completed) {
                BusinessOrdersChip(
                    title: Self.title(.completed),
                    number: 0,
                    isOn: viewModel.tab == .completed,
                    identifier: "businessOrders.tab.completed"
                ) { viewModel.tab = .completed }
            }
        }
    }

    /// New, scheduled, in progress and ready side by side, as a counter's board.
    var columns: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            ForEach(liveTabs, id: \.self) { tab in
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    let count = viewModel.count(tab) ?? 0
                    Text(count > 0 ? "\(Self.title(tab)) \u{00B7} \(count)" : Self.title(tab))
                        .scaledFont(14, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    tickets(tab)
                }
                .frame(maxWidth: .infinity, alignment: .topLeading)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("businessOrders.column.\(tab.rawValue)")
            }
        }
    }

    // MARK: - The tickets

    @ViewBuilder func tickets(_ tab: BusinessOrdersTab) -> some View {
        let orders = viewModel.orders(tab)
        if tab == .completed, !viewModel.finishedLoaded, orders.isEmpty {
            if viewModel.finishedFailed {
                GhostButton(title: "Couldn't load them. Try again") { await viewModel.loadFinished() }
            } else {
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: 110, cornerRadius: Radii.lg) }
            }
        } else if orders.isEmpty {
            empty(tab)
        } else {
            LazyVStack(spacing: Spacing.s3) {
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
        }
    }

    func empty(_ tab: BusinessOrdersTab) -> some View {
        let block = switch tab {
        case .placed:
            EmptyBlock(icon: .shoppingBag, title: "No new orders", message: "They show up here the moment someone places one.")
        case .scheduled:
            EmptyBlock(
                icon: .calendarClock,
                title: "Nothing scheduled",
                message: "Orders for a later pickup wait here until it's time to start them."
            )
        case .inProgress:
            EmptyBlock(icon: .timer, title: "Nothing in progress", message: "Orders you accept move here until they're ready.")
        case .ready:
            EmptyBlock(icon: .checkCircle, title: "Nothing to hand over", message: "Orders you mark ready wait here for their customer.")
        case .completed:
            EmptyBlock(icon: .history, title: "No finished orders yet", message: "Picked up, declined and cancelled orders are kept here.")
        }
        return block.accessibilityIdentifier("businessOrders.empty")
    }

    func actions(for order: BusinessOrderDTO) -> BusinessOrderTicket.Actions {
        BusinessOrderTicket.Actions(
            onPick: { viewModel.pick($0, for: order) },
            onAccept: { Task { await viewModel.accept(order) } },
            onDecline: { sheet = .decline(order) },
            onMove: { status in Task { await viewModel.move(order, to: status) } },
            onMissed: { missed = order },
            onRefund: { sheet = .refund(order) }
        )
    }
}
