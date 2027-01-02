//
//  MyOrdersView.swift
//  Pantopus
//
//  "My orders" (Wave D, from the side menu): the storefront orders on their way first, then the finished ones, each
//  opening its pass. A finished one can be ordered again from its row.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class MyOrdersViewModel {
    enum State: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    private(set) var state: State = .loading
    private(set) var orders: [StorefrontOrderDTO] = []
    private(set) var isLoadingMore = false
    /// The next page couldn't be read: the list ends in Retry until it is.
    private(set) var moreFailed = false
    private var cursor: String?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    var active: [StorefrontOrderDTO] {
        orders.filter(\.status.isOpen)
    }

    /// The one to follow now: ready to pick up, else the soonest to be. One the business hasn't given a time yet counts as
    /// half an hour away: after one about to be ready, before one booked for later. Of two alike, the newest.
    var next: StorefrontOrderDTO? {
        let soon = Date(timeIntervalSinceNow: 30 * 60)
        return active.first { $0.status == .ready } ?? active
            .map { (order: $0, due: StorefrontTime.date($0.readyByAt ?? $0.scheduledForAt) ?? soon) }
            .min { $0.due < $1.due }?.order
    }

    var past: [StorefrontOrderDTO] {
        orders.filter { !$0.status.isOpen }
    }

    var hasMore: Bool {
        cursor != nil
    }

    func load() async {
        do {
            let answer = try await page(nil)
            guard !Task.isCancelled else { return }
            orders = answer.orders
            cursor = answer.nextCursor
            moreFailed = false
            state = .loaded
        } catch let failure as StorefrontFailure {
            guard !Task.isCancelled else { return }
            // A server without storefronts has no orders to list.
            if failure.refusal?.status == 404 {
                orders = []
                state = .loaded
            } else if state != .loaded {
                state = .failed(message: failure.message(or: "Couldn't load your orders."))
            }
        } catch {}
    }

    func loadMore() async {
        guard let cursor, !isLoadingMore else { return }
        isLoadingMore = true
        moreFailed = false
        defer { isLoadingMore = false }
        guard let answer = try? await page(cursor) else {
            moreFailed = !Task.isCancelled
            return
        }
        let known = Set(orders.map(\.id))
        orders += answer.orders.filter { !known.contains($0.id) }
        self.cursor = answer.orders.isEmpty ? nil : answer.nextCursor
    }

    private func page(_ cursor: String?) async throws -> MyStorefrontOrdersResponse {
        try await StorefrontAPI.send(StorefrontEndpoints.myOrders(status: "all", cursor: cursor), api: api)
    }

    /// One moved on: the list reads again.
    func listen() async {
        let signals = SocketClient.shared.events(
            named: "order:status", as: StorefrontOrderSignal.self, keyDecodingStrategy: .useDefaultKeys
        )
        for await _ in signals {
            await load()
        }
    }
}

@MainActor
struct MyOrdersView: View {
    @State private var viewModel = MyOrdersViewModel()
    /// The order open beside the list on a big screen.
    @State private var opened: String?
    /// The height a page with no orders has.
    @State private var height: CGFloat = 0
    let onBack: @MainActor () -> Void
    let onOpen: @MainActor (String) -> Void
    /// Drawn as the Orders segment of "Orders, bookings & rewards" (`ActivityHubView`): its bar and title are the hub's.
    var embedded = false

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if !embedded {
                ContentDetailTopBar(title: "My orders", onBack: onBack, action: nil)
            }
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .task { await viewModel.listen() }
        .onReceive(NotificationCenter.default.publisher(for: .storefrontOrdersChanged)) { _ in
            Task { await viewModel.load() }
        }
        .toolbar(embedded ? .automatic : .hidden, for: .navigationBar)
        .accessibilityIdentifier("myOrders")
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your orders",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.load() }
            )
            .frame(maxHeight: .infinity)
        case .loaded where viewModel.orders.isEmpty:
            ScrollView {
                VStack(spacing: Spacing.s2) {
                    EmptyState(
                        icon: .shoppingBag,
                        headline: "No orders yet",
                        subcopy: "Order ahead from a business's page, then follow it here until you pick it up."
                    )
                    ActivityHubStartButtons()
                }
                // The note keeps its own height, so the buttons stand right under it.
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, WideLayout.isBigScreen ? Spacing.s0 : Spacing.s16)
                // In the middle of a big screen, off the half-folded Duo's crease.
                .centeredClearOfFold(minHeight: WideLayout.isBigScreen ? height : 0)
            }
            .refreshable { await viewModel.load() }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .accessibilityIdentifier("myOrders.empty")
        case .loading, .loaded:
            // On a big screen an order opens beside the list: its pass, where it stands, its receipt. Elsewhere a tap
            // pushes it. While they are read, the grey rows stand where the orders will.
            let isLoading = viewModel.state == .loading
            ListBesideDetail(opened: $opened, hasRows: !isLoading) { beside in
                if isLoading { loadingRows } else { list(beside: beside) }
            } detail: { id in
                OrderTrackerView(orderId: id, onBack: closeOpened)
            } placeholder: {
                besideNote
            }
        }
    }

    private var loadingRows: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                ForEach(0..<4, id: \.self) { _ in Shimmer(height: 92, cornerRadius: Radii.lg) }
            }
            .padding(Spacing.s4)
            // As wide as the list's own rows on a big screen.
            .frame(maxWidth: WideLayout.isBigScreen ? 640 : .infinity)
            .frame(maxWidth: .infinity)
        }
        .accessibilityIdentifier("myOrders.loading")
    }

    /// The order to follow now, in its row's words, with a button that opens it: its pickup code stays behind the tap.
    /// With none on its way, what a tap does.
    private var besideNote: BesideListNote {
        guard let next = viewModel.next else {
            return BesideListNote(
                icon: .shoppingBag,
                line: "Pick an order to follow it here.",
                identifier: "myOrders.besidePlaceholder"
            )
        }
        let count = viewModel.active.count
        return BesideListNote(
            icon: .shoppingBag,
            title: Self.words(next),
            line: [next.business.name, Self.inShort(next), Self.pickup(next)].compactMap { $0 }.joined(separator: "\n"),
            // As under the list's own heading; past orders come in pages, so they aren't counted.
            counts: count > 1 ? [.init(label: "On their way", value: count)] : [],
            action: BesideListNote.Action(title: "Follow this order", identifier: "myOrders.openNext") { opened = next.id },
            identifier: "myOrders.besidePlaceholder"
        )
    }

    /// "2× Iced Latte, 1× Sourdough loaf and 3 more".
    private static func inShort(_ order: StorefrontOrderDTO) -> String? {
        guard !order.items.isEmpty else { return nil }
        let more = order.items.count - 2
        let items = order.items.prefix(2).map { "\($0.quantity)\u{00D7} \($0.name)" }.joined(separator: ", ")
        return more > 0 ? "\(items) and \(more) more" : items
    }

    private func closeOpened() {
        opened = nil
    }

    private func open(_ id: String, beside: Bool) {
        if beside { opened = id } else { onOpen(id) }
    }

    private func list(beside: Bool) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s3) {
                // One list for both parts: an order cancelled or picked up moves from the first to the second, and a lazy
                // stack with a list for each kept drawing it as it was.
                ForEach(lines) { line in
                    switch line {
                    case let .header(text): header(text)
                    case let .order(order):
                        row(order, beside: beside)
                            .listKeyHighlight(order.id)
                            // As the last one shows, so ↓ goes on into the next page.
                            .onAppear { if order.id == viewModel.past.last?.id { Task { await viewModel.loadMore() } } }
                    }
                }
                if viewModel.hasMore, viewModel.moreFailed {
                    RefreshNotice(text: "Couldn't load more.") { Task { await viewModel.loadMore() } }
                } else if viewModel.hasMore {
                    Shimmer(height: 92, cornerRadius: Radii.lg)
                        .id(viewModel.orders.count)
                        .onAppear { Task { await viewModel.loadMore() } }
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .refreshable { await viewModel.load() }
        .accessibilityIdentifier("myOrders.list")
        .listKeys(viewModel.active + viewModel.past, opened: opened) { open($0.id, beside: beside) }
    }

    private enum Line: Identifiable {
        case header(String)
        case order(StorefrontOrderDTO)

        var id: String {
            switch self {
            case let .header(text): text
            case let .order(order): order.id
            }
        }
    }

    private var lines: [Line] {
        let parts = [("On their way", viewModel.active), ("Past orders", viewModel.past)]
        return parts.filter { !$0.1.isEmpty }.flatMap { title, orders in [.header(title)] + orders.map(Line.order) }
    }

    private func header(_ text: String) -> some View {
        Text(text)
            .scaledFont(13, weight: .bold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
            .padding(.top, Spacing.s1)
    }

    private func row(_ order: StorefrontOrderDTO, beside: Bool) -> some View {
        let isOpened = beside && opened == order.id
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Button { open(order.id, beside: beside) } label: {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    StorefrontItemPicture(url: order.business.logoURL.flatMap(URL.init(string:)), size: 44)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(order.business.name)
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        Text(what(order))
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(2)
                        HStack(spacing: Spacing.s2) {
                            StatusChip(Self.words(order), variant: Self.variant(order))
                            Text("\(order.orderNumber) \u{00B7} \(order.amountText)")
                                .scaledFont(12.5)
                                .monospacedDigit()
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        if let line = order.receiptLine {
                            Text(line)
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    Spacer(minLength: Spacing.s0)
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(isOpened ? .isSelected : [])
            .accessibilityIdentifier("myOrders.row")
            if !order.status.isOpen, order.items.contains(where: { $0.catalogItemId != nil }) {
                Button { StorefrontReorder.start(order) } label: {
                    HStack(spacing: Spacing.s1) {
                        Icon(.rotateCcw, size: 13, color: Theme.Color.business)
                        Text("Order again")
                            .scaledFont(13, weight: .semibold)
                            .foregroundStyle(Theme.Color.business)
                    }
                    .pointerHighlight(outset: Spacing.s2)
                    .hitArea(horizontal: 8, vertical: 12)
                }
                .buttonStyle(.plain)
                .padding(.leading, 44 + Spacing.s3)
                .accessibilityLabel("Order again from \(order.business.name)")
                .accessibilityIdentifier("myOrders.orderAgain")
            }
        }
        .padding(14)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isOpened ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isOpened ? 2 : 1)
        )
    }

    /// "2× Iced Latte, 1× Sourdough loaf · Dec 18".
    private func what(_ order: StorefrontOrderDTO) -> String {
        let items = order.items.map { "\($0.quantity)\u{00D7} \($0.name)" }.joined(separator: ", ")
        let day = StorefrontTime.date(order.placedAt ?? order.createdAt)?.formatted(.dateTime.month(.abbreviated).day())
        return [items, Self.pickup(order) ?? day].compactMap { $0 }.joined(separator: " \u{00B7} ")
    }

    /// When it was asked for, while the business hasn't answered; from then on `words` says it.
    private static func pickup(_ order: StorefrontOrderDTO) -> String? {
        order.status == .placed ? order.scheduledPickupText.map { "\(order.isPickup ? "Pickup" : "Delivery") \($0)" } : nil
    }

    /// Where an order stands, in the words its row shows (the Active segment's pickup rows say the same).
    static func words(_ order: StorefrontOrderDTO) -> String {
        if order.isUnconfirmed { return "Closed" }
        if let delivery = order.delivery, let words = OrderDeliveryWords.headline(order, delivery) { return words }
        if let shipping = order.shipping, let words = OrderShippingWords.headline(order, shipping) { return words }
        return switch order.status {
        case .pendingPayment: "Checking your card"
        case .placed: "Sent"
        case .accepted, .preparing:
            order.scheduledPickupText
                ?? StorefrontTime.date(order.readyByAt).map { "Ready around \(StorefrontTime.clock($0))" }
                ?? "Accepted"
        case .ready: "Ready for pickup"
        case .completed: order.receiptLine == nil ? "Picked up" : "Completed"
        case .declined, .expired: "Not taken"
        case .cancelled: "Cancelled"
        case .noShow: "Not picked up"
        case .other: "In progress"
        }
    }

    static func variant(_ order: StorefrontOrderDTO) -> StatusChipVariant {
        if order.isUnconfirmed { return .neutral }
        // One the shop brings or ships isn't waiting for them once it is packed.
        if let delivery = order.delivery, order.status == .ready || delivery.isCalledOff {
            return delivery.state == .back || delivery.isCalledOff ? .warning : .business
        }
        if let shipping = order.shipping, order.status == .ready || shipping.isCalledOff {
            return shipping.state == .back || shipping.state == .lost || shipping.isCalledOff ? .warning : .business
        }
        return variant(order.status)
    }

    static func variant(_ status: StorefrontOrderStatus) -> StatusChipVariant {
        switch status {
        case .ready, .completed: .success
        case .accepted, .preparing: .business
        case .placed, .pendingPayment: .warning
        case .declined, .expired, .cancelled, .noShow, .other: .neutral
        }
    }
}
