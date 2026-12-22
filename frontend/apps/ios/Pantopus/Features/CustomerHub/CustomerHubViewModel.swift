//
//  CustomerHubViewModel.swift
//  Pantopus
//
//  `GET /api/me/transactions`, a page at a time, projected into the shared ListOfRows shell. What each row is called,
//  costs and waits for is the server's; the app only knows where each kind opens.
//

import Foundation
import Observation

/// The server's filters, under the names all three apps use.
enum CustomerHubFilter: String, CaseIterable {
    case all
    case actionNeeded = "action_needed"
    case upcoming
    case past
    case receipts

    var label: String {
        switch self {
        case .all: "All"
        case .actionNeeded: "To do"
        case .upcoming: "Upcoming"
        case .past: "Past"
        case .receipts: "Receipts"
        }
    }

    var emptyWords: String {
        switch self {
        case .all, .past: "Nothing here yet"
        case .actionNeeded: "Nothing waits for you"
        case .upcoming: "Nothing coming up"
        case .receipts: "No receipts yet"
        }
    }
}

/// What one list shows. `.everything` is the whole "Orders & receipts" list with its filters (the Receipts segment of
/// "Orders, bookings & rewards" since December 20, 2026, starting on `start`); `.active` is what is going on now (its
/// Active segment): pickup orders on their way, what waits for the person, and what is coming up.
enum CustomerHubScope: Equatable {
    case everything(start: CustomerHubFilter)
    case active
}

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
    var toast: ToastMessage?
    /// The receipt on screen.
    var paper: URL?
    var writing: BusinessReviewModel?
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
    private let api: APIClient
    private let onOpenLink: @MainActor (String) -> Void
    private let onOpenBooking: @MainActor (String) -> Void
    private let onOpenPackages: @MainActor () -> Void
    private let onOpenOrder: @MainActor (String) -> Void
    let onOpenScheduling: @MainActor (SchedulingRoute) -> Void
    private let scope: CustomerHubScope
    /// Drawn inside "Orders, bookings & rewards", whose title it keeps.
    private let inHub: Bool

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

    /// How many things the Active segment lists (its tab's number); 0 while it reads.
    var activeCount: Int {
        guard scope == .active, case let .loaded(sections, _) = state else { return 0 }
        return sections.reduce(0) { $0 + $1.rows.count }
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
        state = .loading
        Task { await refresh() }
    }

    /// Bookings are left out while booking isn't in this build: their screens aren't here.
    fileprivate static var kinds: [String] {
        LaunchFeatures.publicScheduling ? [] : ["invoice", "quote", "package", "plan"]
    }

    private func read(after start: String?) async {
        readNumber += 1
        let number = readNumber
        let (kept, client, chosen) = (requests, api, filter.rawValue)
        async let mine = start == nil ? DispatchRequestRows.load(filter: chosen, api: client) : kept
        // The Active segment's other two reads; either failing leaves its rows out.
        let activeRead = scope == .active && start == nil
        async let pickupsRead = activeRead ? Self.openPickups(api: client) : nil
        async let comingUpRead = activeRead ? Self.upcoming(api: client) : nil
        do {
            let answer: CustomerTransactionsResponse = try await api.request(
                CustomerTransactionsEndpoints.list(filter: filter.rawValue, kinds: Self.kinds, cursor: start)
            )
            let requests = await mine
            let (pickups, comingUp) = await (pickupsRead, comingUpRead)
            guard number == readNumber else { return }
            self.requests = requests
            if let pickups { self.pickups = pickups }
            if let comingUp { self.comingUp = comingUp }
            // A row can move between two pages; it is drawn once.
            var seen = Set<String>()
            items = ((start == nil ? [] : items) + answer.items).filter { seen.insert($0.key).inserted }
            cursor = answer.nextCursor
            if let count = answer.actionNeededCount { waiting = count }
            loadMoreError = nil
            show()
        } catch {
            guard number == readNumber, !Task.isCancelled else { return }
            if items.isEmpty {
                state = .error(message: "Couldn't load your orders. Check your connection and try again.")
            } else if start != nil {
                loadMoreError = "Couldn't load more."
            }
        }
    }

    private func show() {
        let mine = DispatchRequestRows.section(requests)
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
                subcopy: "What you book, buy or get quoted from a business shows up here." + guest
            ))
            return
        }
        state = .loaded(
            sections: [mine, RowSection(id: "transactions", rows: items.map(row)), claimReceiptSection].compactMap { $0 },
            hasMore: cursor != nil
        )
    }

    /// How a guest's receipt is kept (web's words at `/claim-receipt` without a link; lead, 2026-12-20): its email's link
    /// opens the claim screen in the app, as it always did.
    static let claimReceiptWords = "Open the \u{201C}Save to Pantopus\u{201D} link in your receipt email to save it to your account."

    /// The Receipts segment's last row (spec 2.4's "Claim a guest receipt"): a quiet line, at the end of the list.
    private var claimReceiptSection: RowSection? {
        guard inHub, scope != .active, cursor == nil else { return nil }
        return RowSection(id: "claimReceipt", rows: [
            RowModel(
                id: "customerHub.claimReceipt",
                title: "Claim a guest receipt",
                subtitle: Self.claimReceiptWords,
                template: .statusChip,
                leading: .typeIcon(.receipt, background: Theme.Color.appSurfaceSunken, foreground: Theme.Color.appTextSecondary)
            )
        ])
    }
}

// MARK: - The Active segment

extension CustomerHubViewModel {
    /// Pickup orders first (what to go and get), then requests with quotes, what waits for the person, and what is
    /// coming up that doesn't wait for them.
    private func showActive(_ mine: RowSection?) {
        let waiting = Set(items.map(\.key))
        let later = comingUp.filter { !waiting.contains($0.key) }
        let sections = [
            pickups.isEmpty ? nil : RowSection(id: "pickups", header: "Pickup orders", rows: pickups.map(pickupRow)),
            mine,
            items.isEmpty ? nil : RowSection(id: "transactions", header: "Waiting for you", rows: items.map(row)),
            later.isEmpty ? nil : RowSection(id: "comingUp", header: "Coming up", rows: later.map(row))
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
            subtitle: "Pickup order \(order.orderNumber)",
            template: .fileChevron,
            leading: .typeIcon(.shoppingBag, background: Theme.Color.businessBg, foreground: Theme.Color.business),
            trailing: .amountWithChip(
                amount: order.totalText,
                chipText: MyOrdersView.words(order),
                chipVariant: MyOrdersView.variant(order.status)
            )
        ) { [weak self] in Task { @MainActor in self?.onOpenOrder(order.id) } }
    }

    /// `GET /api/orders/mine?status=active`, the ones not yet picked up; nil when it can't be read (or the server has no
    /// storefronts).
    private static func openPickups(api: APIClient) async -> [StorefrontOrderDTO]? {
        let answer: MyStorefrontOrdersResponse? = try? await StorefrontAPI.send(StorefrontEndpoints.myOrders(status: "active"), api: api)
        return answer?.orders.filter(\.status.isOpen)
    }

    /// The first page of what is coming up (bookings, plans), nil when it can't be read.
    private static func upcoming(api: APIClient) async -> [CustomerTransactionDTO]? {
        let answer: CustomerTransactionsResponse? = try? await api.request(
            CustomerTransactionsEndpoints.list(filter: CustomerHubFilter.upcoming.rawValue, kinds: kinds, cursor: nil)
        )
        return answer?.items
    }
}

// MARK: - Rows

extension CustomerHubViewModel {
    private func row(_ item: CustomerTransactionDTO) -> RowModel {
        let buttons = buttons(item)
        let when = [item.whenText ?? item.dateText, item.detailText, item.refundedText].compactMap { $0 }.filter { !$0.isEmpty }
        return RowModel(
            id: "customerHub.row.\(item.key)",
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
                chipText: item.statusText,
                chipVariant: Self.variant(item.status)
            ),
            onTap: { [weak self] in Task { @MainActor in await self?.open(item) } },
            body: when.isEmpty ? nil : when.joined(separator: " \u{00B7} "),
            footer: buttons.isEmpty ? nil : RowFooter(actions: buttons)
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

    func manageToken(ofBooking id: String) async throws -> String {
        try await api.request(ServiceBookingEndpoints.manageMine(bookingId: id), as: MyBookingManageResponse.self).manageToken
    }

    static func bookingProblem(_ error: any Error) -> String {
        MoneyErrorBody.message(for: error, fallback: "Couldn't open this booking. Try again.")
    }

    /// Reads the PDF and shows it, under a name that makes sense when it is shared or saved.
    private func openPaper(_ path: String, name: String) async {
        guard !isOpening, path.hasPrefix("/api/") else { return }
        isOpening = true
        defer { isOpening = false }
        do {
            paper = try await CustomerPapers.read(path: path, name: name, api: api)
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

/// Where a receipt on screen is kept: one at a time, and none after signing out.
enum CustomerPapers {
    static var folder: URL {
        FileManager.default.temporaryDirectory.appending(path: "receipts", directoryHint: .isDirectory)
    }

    /// The PDF at a path the server named, in a file called `name` for the system's own Share and Save.
    @MainActor
    static func read(path: String, name: String, api: APIClient) async throws -> URL {
        let data = try await api.requestData(CustomerTransactionsEndpoints.paper(path: path))
        let words = name.components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>\n")).joined(separator: " ")
        let safe = words.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
        clear()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appending(path: "\(safe.isEmpty ? "Receipt" : String(safe.prefix(80))).pdf")
        try data.write(to: file, options: [.atomic, .completeFileProtection])
        return file
    }

    static func clear() {
        try? FileManager.default.removeItem(at: folder)
    }
}
