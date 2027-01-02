//
//  CustomerHubViewModel.swift
//  Pantopus
//
//  `GET /api/me/transactions`, a page at a time, projected into the shared ListOfRows shell. What each row is called,
//  costs and waits for is the server's; the app only knows where each kind opens.
//

import Foundation
import Observation

@Observable
@MainActor
public final class CustomerHubViewModel: ListOfRowsDataSource {
    public var title: String {
        inHub ? ActivityHubView.title : "Orders & receipts"
    }

    public var topBarAction: TopBarAction? {
        nil
    }

    public var tabs: [ListOfRowsTab] {
        []
    }

    public var selectedTab: String = ""

    public var fab: FABAction? {
        nil
    }

    public var chipStrip: ChipStripConfig? {
        // The Active segment is one list: what waits and what is coming up.
        guard scope != .active else { return nil }
        return ChipStripConfig(
            chips: CustomerHubFilter.allCases.map { filter in
                let count = filter == .actionNeeded && waiting > 0 ? " (\(waiting))" : ""
                return .init(id: filter.rawValue, label: filter.label + count)
            },
            selectedId: filter.rawValue
        ) { [weak self] id in
            Task { @MainActor in self?.select(CustomerHubFilter(rawValue: id) ?? .all) }
        }
    }

    public private(set) var state: ListOfRowsState = .loading
    public private(set) var loadMoreError: String?
    /// Something couldn't be read while the rest is on screen.
    public private(set) var staleNotice: String?
    /// Everything on the first page has answered at least once.
    private(set) var hasSettled = false
    var toast: ToastMessage?
    /// The receipt on screen.
    var paper: URL?
    /// The app's window the list is in, for the receipt's file.
    @ObservationIgnored var window: String?
    var writing: BusinessReviewModel?
    /// The items open beside the list on a big screen.
    var itemsOpen = 0

    private var filter: CustomerHubFilter
    private(set) var items: [CustomerTransactionDTO] = []
    /// The Active segment: pickup orders not yet picked up (Wave D), and what is coming up after what waits.
    private var pickups: [StorefrontOrderDTO] = []
    private(set) var comingUp: [CustomerTransactionDTO] = []
    /// "What do you need?" requests (Track A dispatch), over the orders while the switch is on.
    private var requests: [DispatchDTO] = []
    private var cursor: String?
    /// How many wait for this person, as the server last counted.
    private var waiting = 0
    /// Which read is the latest, so an older one that answers late changes nothing.
    private var readNumber = 0
    private var isOpening = false
    let api: APIClient
    private let onOpenLink: @MainActor (String) -> Void
    private let onOpenBooking: @MainActor (String) -> Void
    private let onOpenPackages: @MainActor () -> Void
    private let onOpenOrder: @MainActor (String) -> Void
    let onOpenScheduling: @MainActor (SchedulingRoute) -> Void
    private let scope: CustomerHubScope
    /// Drawn inside "Orders, bookings & rewards", whose title it keeps.
    private let inHub: Bool
    /// The hub's cards keep the margins its other segments have.
    private var rowStyle: SectionStyle {
        inHub ? .inset : .flat
    }

    /// - Parameters:
    ///   - scope: the whole list (with its filters) or the Active segment's.
    ///   - inHub: drawn as a segment of `ActivityHubView`.
    ///   - onOpenLink: one of the app's own links: an invoice, a quote's conversation, a plan.
    ///   - onOpenBooking: a booking, by its manage token.
    ///   - onOpenOrder: a pickup order's pass (the Active segment's pickup rows).
    ///   - onOpenScheduling: a next screen of the booking open beside the list.
    init(
        api: APIClient = .shared,
        scope: CustomerHubScope = .everything(start: .all),
        inHub: Bool = false,
        onOpenLink: @escaping @MainActor (String) -> Void,
        onOpenBooking: @escaping @MainActor (String) -> Void,
        onOpenPackages: @escaping @MainActor () -> Void,
        onOpenOrder: @escaping @MainActor (String) -> Void = { _ in },
        onOpenScheduling: @escaping @MainActor (SchedulingRoute) -> Void = { _ in }
    ) {
        self.api = api
        self.scope = scope
        self.inHub = inHub
        if case let .everything(start) = scope {
            filter = start
        } else {
            filter = .actionNeeded
        }
        self.onOpenLink = onOpenLink
        self.onOpenBooking = onOpenBooking
        self.onOpenPackages = onOpenPackages
        self.onOpenOrder = onOpenOrder
        self.onOpenScheduling = onOpenScheduling
    }

    /// The Active segment has nothing going on (it shows the hub's welcome instead), and no item is open beside it.
    var isQuiet: Bool {
        if itemsOpen > 0 { return false }
        if case .empty = state { return true }
        if case let .loaded(sections, _) = state { return sections.allSatisfy(\.rows.isEmpty) }
        return false
    }

    /// What waits for the person in the Active segment (its tab's number), not what is coming up or goes on by itself.
    var activeCount: Int {
        guard scope == .active, case let .loaded(sections, _) = state else { return 0 }
        let listed = sections.filter { $0.id != Self.comingUpId }.reduce(0) { $0 + $1.rows.count }
        return listed - requests.count { $0.waits == nil }
    }

    /// What the note beside the Active list names: the first row that waits for the person, else the first coming up (a
    /// package and a quote without a visit have no time), else the first that goes on by itself. (`state` keeps its rows
    /// while they are read again.)
    var nextUp: (row: RowModel, hasTime: Bool)? {
        guard scope == .active, case let .loaded(sections, _) = state else { return nil }
        let goesOn = Set(requests.filter { $0.waits == nil }.map(DispatchRequestRows.rowID))
        let now = sections.filter { $0.id != Self.comingUpId }.flatMap(\.rows)
        if let waiting = now.first(where: { !goesOn.contains($0.id) }) { return (waiting, false) }
        if let coming = sections.first(where: { $0.id == Self.comingUpId })?.rows.first {
            return (coming, comingUp.contains { $0.startsAt != nil && Self.rowID($0) == coming.id })
        }
        return now.first.map { ($0, false) }
    }

    public func load() async {
        await refresh()
    }

    public func refresh() async {
        await read(after: nil)
    }

    public func loadMoreIfNeeded() async {
        guard let cursor else { return }
        await read(after: cursor)
    }

    private func select(_ picked: CustomerHubFilter) {
        guard picked != filter else { return }
        filter = picked
        items = []
        cursor = nil
        loadMoreError = nil
        staleNotice = nil
        state = .loading
        Task { await refresh() }
    }

    /// Bookings are left out while booking isn't in this build: their screens aren't here.
    fileprivate static var kinds: [String] {
        LaunchFeatures.publicScheduling ? [] : ["invoice", "quote", "package", "plan"]
    }

    /// The first page with everything beside it, read together, or one more page. What can't be read keeps what it last
    /// said, and the screen says so.
    private func read(after start: String?) async {
        readNumber += 1
        let number = readNumber
        let (client, chosen, isFirst) = (api, filter.rawValue, start == nil)
        let activeRead = scope == .active && isFirst
        let (keptRequests, keptPickups, keptComingUp) = (requests, pickups, comingUp)
        async let pageRead = Self.page(filter: chosen, after: start, api: client)
        async let requestsRead = isFirst ? DispatchRequestRows.load(filter: chosen, api: client) : keptRequests
        async let pickupsRead = activeRead ? Self.openPickups(api: client) : keptPickups
        async let comingUpRead = activeRead ? Self.upcoming(api: client) : keptComingUp
        let (page, requests) = await (pageRead, requestsRead)
        let (pickups, comingUp) = await (pickupsRead, comingUpRead)
        guard number == readNumber, !Task.isCancelled else { return }
        guard isFirst || page != nil else {
            loadMoreError = "Couldn't load more."
            return
        }
        if let requests { self.requests = requests }
        if let pickups { self.pickups = pickups }
        if let comingUp { self.comingUp = comingUp }
        if let page {
            // A row can move between two pages; it is drawn once.
            var seen = Set<String>()
            items = ((isFirst ? [] : items) + page.items).filter { seen.insert($0.key).inserted }
            cursor = page.nextCursor
            if let count = page.actionNeededCount { waiting = count }
            loadMoreError = nil
        }
        show()
        if isFirst { settle(allRead: page != nil && requests != nil && pickups != nil && comingUp != nil) }
    }

    /// A read that failed is said over the rows there are, and in place of "Nothing here yet" when there are none.
    private func settle(allRead: Bool) {
        staleNotice = nil
        if allRead {
            hasSettled = true
        } else if case .empty = state {
            state = .error(message: "Couldn't load your orders. Check your connection and try again.")
        } else {
            staleNotice = "Couldn't refresh everything."
        }
    }

    /// One page of the list; nil when it can't be read.
    private static func page(filter: String, after cursor: String?, api: APIClient) async -> CustomerTransactionsResponse? {
        try? await api.request(CustomerTransactionsEndpoints.list(filter: filter, kinds: kinds, cursor: cursor))
    }

    private func show() {
        let mine = DispatchRequestRows.section(requests, style: rowStyle)
        guard scope != .active else {
            showActive(mine)
            return
        }
        guard !items.isEmpty || mine == nil else {
            state = .loaded(sections: [mine, claimReceiptSection].compactMap { $0 }, hasMore: false)
            return
        }
        guard !items.isEmpty else {
            let guest = inHub ? " " + Self.claimReceiptWords : ""
            state = .empty(.init(
                icon: .receiptText,
                headline: filter.emptyWords,
                subcopy: filter.emptyDetail + guest
            ))
            return
        }
        state = .loaded(
            sections: [mine, RowSection(id: "transactions", rows: items.map(row), style: rowStyle), claimReceiptSection]
                .compactMap { $0 },
            hasMore: cursor != nil
        )
    }

    /// How a guest's receipt is kept (web's words at `/claim-receipt` without a link; lead, 2026-12-20): its email's link
    /// opens the claim screen in the app, as it always did.
    static let claimReceiptWords = "Open the \u{201C}Save to Pantopus\u{201D} link in your receipt email to save it to your account."

    /// The Receipts segment's last row (spec 2.4's "Claim a guest receipt"): a quiet line, at the end of the list.
    private var claimReceiptSection: RowSection? {
        guard inHub, scope != .active, cursor == nil else { return nil }
        let row = RowModel(
            id: "customerHub.claimReceipt",
            title: "Claim a guest receipt",
            subtitle: Self.claimReceiptWords,
            template: .statusChip,
            leading: .typeIcon(.receipt, background: Theme.Color.appSurfaceSunken, foreground: Theme.Color.appTextSecondary)
        )
        return RowSection(id: "claimReceipt", rows: [row], style: rowStyle)
    }
}

// MARK: - The Active segment

extension CustomerHubViewModel {
    fileprivate static let comingUpId = "comingUp"

    /// Pickup orders first (what to go and get), then requests with quotes, what waits for the person, and what is
    /// coming up that doesn't wait for them.
    private func showActive(_ mine: RowSection?) {
        // A request's quotes are compared, and paid for, on the request listed above: none is listed a second time.
        let compared = Set(requests.flatMap(\.quotes).compactMap(\.quoteId))
        let waits = items.filter { $0.kind != "quote" || !compared.contains($0.itemId) }
        let waiting = Set(items.map(\.key))
        let later = comingUp.filter { !waiting.contains($0.key) && ($0.kind != "quote" || !compared.contains($0.itemId)) }
        let sections = [
            pickups.isEmpty ? nil : RowSection(
                id: "pickups",
                header: pickups.contains { !$0.isPickup } ? "Orders" : "Pickup orders",
                rows: pickups.map(pickupRow),
                style: rowStyle
            ),
            mine,
            waits.isEmpty ? nil : RowSection(
                id: "transactions", header: "Waiting for you", rows: waits.map(row), style: rowStyle
            ),
            later.isEmpty ? nil : RowSection(id: Self.comingUpId, header: "Coming up", rows: later.map(row), style: rowStyle)
        ].compactMap { $0 }
        guard !sections.isEmpty else {
            state = .empty(.init(
                icon: .shoppingBag,
                headline: "Nothing going on right now",
                subcopy: "Pickup orders, bills to pay, bookings and quotes show up here while they need you."
            ))
            return
        }
        state = .loaded(sections: sections, hasMore: cursor != nil)
    }

    /// A pickup order on its way, as My orders words it; it opens the order's pass (its pickup code).
    private func pickupRow(_ order: StorefrontOrderDTO) -> RowModel {
        RowModel(
            id: "customerHub.pickup.\(order.id)",
            title: order.business.name,
            subtitle: "\(order.isPickup ? "Pickup order" : order.shipping == nil ? "Delivery" : "Shipping") \(order.orderNumber)",
            template: .fileChevron,
            leading: .typeIcon(.shoppingBag, background: Theme.Color.businessBg, foreground: Theme.Color.business),
            trailing: .amountWithChip(
                amount: order.totalText,
                chipText: MyOrdersView.words(order),
                chipVariant: MyOrdersView.variant(order)
            )
        ) { [weak self] in Task { @MainActor in self?.onOpenOrder(order.id) } }
    }

    /// `GET /api/orders/mine?status=active`, the ones not yet picked up: none on a server without storefronts, nil when
    /// they can't be read.
    private static func openPickups(api: APIClient) async -> [StorefrontOrderDTO]? {
        do {
            let answer: MyStorefrontOrdersResponse = try await StorefrontAPI.send(StorefrontEndpoints.myOrders(status: "active"), api: api)
            return answer.orders.filter(\.status.isOpen)
        } catch {
            return ActiveNowStore.isRefusal(error) ? [] : nil
        }
    }

    /// The first page of what is coming up (bookings, plans), nil when it can't be read.
    private static func upcoming(api: APIClient) async -> [CustomerTransactionDTO]? {
        await page(filter: CustomerHubFilter.upcoming.rawValue, after: nil, api: api)?.items
    }
}

// MARK: - Rows

extension CustomerHubViewModel {
    private static func rowID(_ item: CustomerTransactionDTO) -> String {
        "customerHub.row.\(item.key)"
    }

    private func row(_ item: CustomerTransactionDTO) -> RowModel {
        let buttons = buttons(item)
        // Their bank sent a refund back: the sentence about it has the card's width to itself.
        let isBack = item.refundNote != nil
        let refunded = item.refundedText.map { "\($0) refunded" }
        let when = [item.whenText ?? item.dateText, isBack ? nil : item.detailText, refunded].compactMap { $0 }.filter { !$0.isEmpty }
        return RowModel(
            id: Self.rowID(item),
            title: item.title,
            subtitle: [item.business?.name, item.kindText].compactMap { $0 }.joined(separator: " \u{00B7} "),
            template: .fileChevron,
            leading: .typeIcon(
                Self.icon(item.kind),
                background: Theme.Color.primary50,
                foreground: Theme.Color.primary600
            ),
            trailing: .amountWithChip(
                amount: item.amountText ?? "",
                chipText: isBack ? RefundNote.chip(item.statusText) : item.statusText,
                chipVariant: isBack ? .neutral : Self.variant(item.status)
            ),
            onTap: { [weak self] in Task { @MainActor in await self?.open(item) } },
            body: when.isEmpty ? nil : when.joined(separator: " \u{00B7} "),
            footer: buttons.isEmpty ? nil : RowFooter(actions: buttons),
            refundNote: item.refundNote
        )
    }

    /// What waits for the person first, then each receipt (a deposit's and the final bill's are two) and the review.
    private func buttons(_ item: CustomerTransactionDTO) -> [RowFooterAction] {
        var buttons: [RowFooterAction] = []
        if let action = item.action {
            let id = "customerHub.action.\(item.key)"
            buttons.append(RowFooterAction(title: action.text, identifier: id, opensRow: true) { [weak self] in
                Task { @MainActor in await self?.open(item) }
            })
        }
        for (index, receipt) in item.receipts.prefix(2).enumerated() {
            let label = item.receipts.count == 1 ? "Receipt" : receipt.label ?? "Receipt"
            buttons.append(RowFooterAction(
                title: label,
                icon: .receipt,
                variant: .ghost,
                identifier: "customerHub.receipt.\(item.key)\(index == 0 ? "" : ".\(index + 1)")"
            ) { [weak self] in
                Task { @MainActor in await self?.openPaper(receipt.url, name: "\(label) - \(item.title)") }
            })
        }
        if item.receipts.isEmpty, let pdf = item.pdfUrl {
            buttons.append(RowFooterAction(
                title: "PDF",
                icon: .fileText,
                variant: .ghost,
                identifier: "customerHub.pdf.\(item.key)"
            ) { [weak self] in
                Task { @MainActor in await self?.openPaper(pdf, name: item.title) }
            })
        }
        if item.canReview, let review = item.review, buttons.count < 3 {
            buttons.append(RowFooterAction(
                title: "Review",
                icon: .star,
                variant: .ghost,
                identifier: "customerHub.review.\(item.key)"
            ) { [weak self] in
                Task { @MainActor in
                    self?.writing = BusinessReviewModel(
                        ask: EligibleReviewDTO(post: review.post, prompt: review.prompt, paidCustomer: true),
                        businessName: item.business?.name ?? "the business"
                    )
                }
            })
        }
        return buttons
    }

    private static func icon(_ kind: String) -> PantopusIcon {
        switch kind {
        case "booking": .calendarCheck
        case "quote": .fileText
        case "package": .package
        case "plan": .ticket
        default: .receiptText
        }
    }

    /// Only the colour is the app's. A state it doesn't know is drawn plain.
    private static func variant(_ status: String) -> StatusChipVariant {
        switch status {
        case "overdue": .error
        case "to_pay", "new_time", "open", "requested": .warning
        case "paid", "confirmed", "completed", "accepted", "done", "active", "going": .success
        default: .neutral
        }
    }
}

// MARK: - Opening

extension CustomerHubViewModel {
    private func open(_ item: CustomerTransactionDTO) async {
        switch item.kind {
        case "booking":
            await openBooking(item.itemId)
        case "package":
            onOpenPackages()
        default:
            if let link = item.deepLink { onOpenLink(link) }
        }
    }

    /// A booking's own page is behind its manage link, which the server makes for the person who booked it.
    private func openBooking(_ id: String) async {
        guard !isOpening else { return }
        isOpening = true
        defer { isOpening = false }
        do {
            try await onOpenBooking(manageToken(ofBooking: id))
        } catch {
            toast = ToastMessage(text: Self.bookingProblem(error), kind: .error)
        }
    }

    /// Reads the PDF and shows it, under a name that makes sense when it is shared or saved.
    private func openPaper(_ path: String, name: String) async {
        guard !isOpening, path.hasPrefix("/api/") else { return }
        isOpening = true
        defer { isOpening = false }
        do {
            paper = try await CustomerPapers.read(path: path, name: name, window: window, api: api)
        } catch {
            toast = ToastMessage(
                text: MoneyErrorBody.message(for: error, fallback: "Couldn't open this. Try again."),
                kind: .error
            )
        }
    }

    /// The review sheet closed: posted, or with a sentence when it can't be.
    func reviewClosed(_ words: String?) {
        writing = nil
        if let words { toast = ToastMessage(text: words, kind: .neutral) }
        Task { await refresh() }
    }
}
