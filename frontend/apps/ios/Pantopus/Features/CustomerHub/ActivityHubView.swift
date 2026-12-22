//
//  ActivityHubView.swift
//  Pantopus
//
//  "Orders, bookings & rewards" (Navigation & UX Simplification, founder 2026-12-20, spec 2.4): one screen, five
//  segments, in place of the five ledger rows the side menu stacked at its top. Active is what is going on now (pickup
//  orders on their way, bills and quotes waiting, what is coming up); Orders is My orders (Wave D); Bookings is My
//  bookings while online booking is in this build; Receipts is the whole "Orders & receipts" list with its filters;
//  Rewards is the punch cards and gift cards while the server keeps them. Each segment is the existing screen drawn
//  without its own bar, so nothing it did is lost, and every old row and link opens this screen on its segment.
//  With nothing going on and no past orders, Active is one warm welcome with two ways to start.
//

import QuickLook
import SwiftUI

/// A segment of "Orders, bookings & rewards".
public enum ActivityHubSegment: String, CaseIterable, Hashable, Sendable {
    case active
    case orders
    case bookings
    case receipts
    case rewards

    var label: String {
        switch self {
        case .active: "Active"
        case .orders: "Orders"
        case .bookings: "Bookings"
        case .receipts: "Receipts"
        case .rewards: "Rewards"
        }
    }

    /// The segments shown: Bookings while online booking is in this build (launch cut #5), Rewards while the server
    /// keeps punch cards or gift cards (`RewardsOffer`), as their side-menu rows were. A segment a link asks for shows
    /// too, so the link never lands on nothing.
    @MainActor
    static func shown(including asked: ActivityHubSegment) -> [ActivityHubSegment] {
        allCases.filter { segment in
            if segment == asked { return true }
            switch segment {
            case .bookings: return LaunchFeatures.publicScheduling
            case .rewards: return RewardsOffer.shared.isOn
            default: return true
            }
        }
    }
}

/// Where the hub's rows and buttons go, given by the stack that shows it.
struct ActivityHubActions {
    /// One of the app's own links: an invoice, a quote's conversation, a plan.
    let openLink: @MainActor (String) -> Void
    /// A booking, by its manage token.
    let openBooking: @MainActor (String) -> Void
    let openPackages: @MainActor () -> Void
    /// A pickup order's pass.
    let openOrder: @MainActor (String) -> Void
    /// A business's page (a punch card, a gift card).
    let openBusiness: @MainActor (String) -> Void
    /// A deeper My bookings screen.
    let openScheduling: @MainActor (SchedulingRoute) -> Void
    /// "Explore local shops & services".
    let explore: @MainActor () -> Void
    /// "Pay or request money": Pay & Wallet.
    let payOrRequest: @MainActor () -> Void
    let back: @MainActor () -> Void
}

struct ActivityHubView: View {
    static let title = "Orders, bookings & rewards"

    @State private var selected: ActivityHubSegment
    /// The person picked a segment, or the hub opened on one: the first-look choice leaves it alone.
    @State private var chosen: Bool
    /// The segments opened so far stay alive, so going back to one keeps where it was.
    @State private var opened: Set<ActivityHubSegment>
    @State private var active: CustomerHubViewModel
    @State private var receipts: CustomerHubViewModel
    @State private var bookings: MyBookingsViewModel
    /// Read on each opening, so Rewards follows the server.
    @State private var rewardsOffer = RewardsOffer.shared
    /// The hub is on screen, not under one pushed over it.
    @State private var isShown = false
    /// Something changed elsewhere in the hub since Receipts was read.
    @State private var receiptsAreOld = false
    /// How wide Receipts' list stands: on a big screen it keeps a column, with room beside it for what opens from it.
    @State private var receiptsWidth: CGFloat?
    /// The height the welcome has.
    @State private var welcomeHeight: CGFloat = 0
    @Environment(AuthManager.self) private var auth
    private let actions: ActivityHubActions

    /// - Parameters:
    ///   - segment: the segment an old row or link asked for; nil opens on Active, or on Orders when nothing is going
    ///     on and there are past orders (spec 2.4's smart default).
    ///   - receiptsStart: the Receipts segment's first filter ("All" when the old "Orders & receipts" opened it).
    init(segment: ActivityHubSegment?, receiptsStart: CustomerHubFilter = .receipts, actions: ActivityHubActions) {
        let first = segment ?? .active
        _selected = State(initialValue: first)
        _chosen = State(initialValue: segment != nil)
        _opened = State(initialValue: [first])
        _active = State(initialValue: CustomerHubViewModel(
            scope: .active,
            inHub: true,
            onOpenLink: actions.openLink,
            onOpenBooking: actions.openBooking,
            onOpenPackages: actions.openPackages,
            onOpenOrder: actions.openOrder,
            onOpenScheduling: actions.openScheduling
        ))
        _receipts = State(initialValue: CustomerHubViewModel(
            scope: .everything(start: receiptsStart),
            inHub: true,
            onOpenLink: actions.openLink,
            onOpenBooking: actions.openBooking,
            onOpenPackages: actions.openPackages,
            onOpenScheduling: actions.openScheduling
        ))
        _bookings = State(initialValue: MyBookingsViewModel(push: actions.openScheduling, client: SchedulingClient.shared))
        self.actions = actions
    }

    var body: some View {
        hub
            // Each arrival has every segment read itself again.
            .onAppear {
                isShown = true
                receiptsAreOld = false
            }
            .onDisappear { isShown = false }
            .onCustomerHubChanged { followChange() }
            // What only its own segment hears: a booking moved or cancelled beside Bookings.
            .onChange(of: listedBookings) { before, _ in
                if selected == .bookings, !before.isEmpty { tellSegments() }
            }
    }

    private var hub: some View {
        VStack(spacing: Spacing.s0) {
            TabStrip(tabs: tabs, selected: selection)
                .besideFold()
                // Over the reading column whichever segment shows, so the tabs don't move from under the finger when one
                // takes the window's width.
                .readableWidth()
                .frame(maxWidth: .infinity)
                .background(Theme.Color.appSurface)
                .accessibilityIdentifier("activityHub.segments")
            Divider().background(Theme.Color.appBorderSubtle).topBarSpansWindow()
            ZStack {
                ForEach(Array(opened), id: \.self) { segment in
                    segmentView(segment)
                        // Its own reading column: a segment that takes the window's width (a list with the opened item
                        // beside it) doesn't widen the others, which stay alive behind the one that shows.
                        .readableColumn()
                        .opacity(segment == selected ? 1 : 0)
                        .allowsHitTesting(segment == selected)
                        .keysRest(while: segment != selected)
                        .accessibilityHidden(segment != selected)
                        // A conversation open beside a segment's list is left while another segment shows.
                        .environment(\.isHiddenSubTab, segment != selected)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .environment(\.activityHubStart, ActivityHubStart(explore: actions.explore, payOrRequest: actions.payOrRequest))
        .background(Theme.Color.appBg)
        // The segments' columns are their own, above.
        .readableColumnWidens(from: 0)
        .navigationTitle(Self.title)
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("activityHub")
        .task { await rewardsOffer.refresh(account: signedInUserID) }
        // The first time everything answered: the last order picked up later never moves the person off this segment.
        .onChange(of: active.hasSettled) { _, settled in
            if settled, active.isQuiet { Task { await openOnOrdersIfOnlyPast() } }
        }
        // An item opened beside Active: they are using it, so it stays when its last row goes.
        .onChange(of: active.itemsOpen) { _, open in if open > 0 { chosen = true } }
    }

    // MARK: - One segment's change in the others

    private var listedBookings: [BookingDTO] {
        bookings.toPay + (bookings.upcomingGroups + bookings.pastGroups).flatMap(\.bookings)
    }

    /// On a big screen an item is paid or cancelled beside its list, and nobody comes back to the other segments, which
    /// would read them again. Active, whose number is in the strip, and Bookings follow at once; Receipts when it is
    /// picked, so it keeps its place until then. (A list with an item open beside it hears it from there.) On a Duo it
    /// may be folded by then, with the item still open.
    private func followChange() {
        guard WideLayout.mayBeBigScreen, isShown else { return }
        if opened.contains(.active), active.itemsOpen == 0 { Task { await active.refresh() } }
        if opened.contains(.bookings), selected != .bookings {
            Task {
                await bookings.reread()
                // The booking open beside them may be the one that changed: its page is made anew.
                bookings.opened?.changes += 1
            }
        }
        receiptsAreOld = opened.contains(.receipts) && selected != .receipts && receipts.itemsOpen == 0
    }

    private func tellSegments() {
        guard WideLayout.mayBeBigScreen else { return }
        NotificationCenter.default.post(name: .customerHubItemChanged, object: nil)
    }

    private var signedInUserID: String? {
        if case let .signedIn(user) = auth.state { user.id } else { nil }
    }

    private var tabs: [ListOfRowsTab] {
        ActivityHubSegment.shown(including: selected).map { segment in
            let count = segment == .active && active.activeCount > 0 ? active.activeCount : nil
            return ListOfRowsTab(id: segment.rawValue, label: segment.label, count: count)
        }
    }

    private var selection: Binding<String> {
        Binding(
            get: { selected.rawValue },
            set: { id in
                guard let segment = ActivityHubSegment(rawValue: id) else { return }
                chosen = true
                opened.insert(segment)
                selected = segment
                if segment == .receipts, receiptsAreOld {
                    receiptsAreOld = false
                    Task { await receipts.refresh() }
                }
            }
        )
    }

    @ViewBuilder
    private func segmentView(_ segment: ActivityHubSegment) -> some View {
        switch segment {
        case .active:
            ZStack {
                CustomerHubView(viewModel: active)
                    .opacity(active.isQuiet ? 0 : 1)
                if active.isQuiet {
                    welcome
                }
            }
        case .orders:
            MyOrdersView(onBack: actions.back, onOpen: actions.openOrder, embedded: true)
        case .bookings:
            MyBookingsView(viewModel: bookings, embedded: true, onOpenPackages: actions.openPackages)
        case .receipts:
            CustomerHubView(viewModel: receipts, listWidth: $receiptsWidth)
                // Its own note is centered in the list, under the filters.
                .safeAreaInset(edge: .bottom, spacing: Spacing.s0) {
                    if receipts.isQuiet {
                        ActivityHubStartButtons()
                            .padding(.vertical, Spacing.s4)
                            .frame(width: receiptsWidth)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
        case .rewards:
            RewardsView(onBack: actions.back, onOpenBusiness: actions.openBusiness, embedded: true)
        }
    }

    /// Nothing going on (spec 2.4's friendly empty state): one warm card with the two ways to start.
    private var welcome: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                Circle()
                    .fill(Theme.Color.primary50)
                    .frame(width: 64, height: 64)
                    .overlay { Icon(.shoppingBag, size: 28, strokeWidth: 2, color: Theme.Color.primary600) }
                    .accessibilityHidden(true)
                Text("All your purchases in one place")
                    .scaledFont(18, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                Text("Pickup orders, bookings, quotes, receipts and punch cards show up here.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(spacing: Spacing.s2) {
                    PrimaryButton(title: "Explore local shops & services") { actions.explore() }
                        .accessibilityIdentifier("activityHub.welcome.explore")
                    GhostButton(title: "Pay or request money") { actions.payOrRequest() }
                        .accessibilityIdentifier("activityHub.welcome.pay")
                }
                .padding(.top, Spacing.s2)
            }
            .padding(Spacing.s5)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .padding(Spacing.s4)
            .frame(maxWidth: 560)
            // In the middle of a big screen, off the half-folded Duo's crease; from the top on a phone.
            .centeredClearOfFold(minHeight: WideLayout.isBigScreen ? welcomeHeight : 0)
        }
        .refreshable { await active.refresh() }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { welcomeHeight = $0 }
        .accessibilityIdentifier("activityHub.welcome")
    }

    /// Opened without a segment and nothing is going on: past orders, if any, are what the person came for (spec 2.4:
    /// Orders when the active total is 0 and there are past orders). A failed read stays on Active.
    private func openOnOrdersIfOnlyPast() async {
        guard !chosen, selected == .active else { return }
        let answer: MyStorefrontOrdersResponse? = try? await StorefrontAPI.send(StorefrontEndpoints.myOrders(status: "past"))
        guard let answer, !answer.orders.isEmpty, !chosen, selected == .active else { return }
        opened.insert(.orders)
        selected = .orders
    }
}
