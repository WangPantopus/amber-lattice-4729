//
//  BusinessQuotesListViewModel.swift
//  Pantopus
//
//  `GET /api/businesses/:businessId/quotes?status=&cursor=`, projected into the shared ListOfRows shell. Every state,
//  price and word is the server's.
//

import Foundation
import Observation

/// Where a business's quotes stand, in its own words.
enum BusinessQuoteFilter: String, CaseIterable {
    case pending = "Pending"
    case accepted = "Accepted"
    case done = "Done"
    case expired = "Expired"
    case all = "All"

    /// The server's word for it; nil for all of them.
    var status: String? {
        switch self {
        case .pending: "sent"
        case .accepted: "accepted"
        case .done: "done"
        case .expired: "expired"
        case .all: nil
        }
    }

    var emptyWords: String {
        switch self {
        case .pending: "No quotes are waiting for an answer"
        case .accepted: "No accepted quotes to finish"
        case .done: "No finished quotes yet"
        case .expired: "No expired quotes"
        case .all: "No quotes yet"
        }
    }
}

/// What a row of the quotes opens.
enum BusinessQuotesOpening {
    /// The customer's conversation, where the quote's card is.
    case conversation(BusinessQuoteCardDTO)
    /// A quote request, or a job from one.
    case request(String)
    /// A public task that fits what the business chose.
    case localRequest(LocalRequestDTO)
}

@Observable
@MainActor
public final class BusinessQuotesListViewModel: ListOfRowsDataSource {
    public var title: String {
        "Quotes"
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
        ChipStripConfig(
            chips: BusinessQuoteFilter.allCases.map { .init(id: $0.rawValue, label: $0.rawValue) },
            selectedId: filter.rawValue
        ) { [weak self] id in
            Task { @MainActor in self?.select(BusinessQuoteFilter(rawValue: id) ?? .pending) }
        }
    }

    public private(set) var state: ListOfRowsState = .loading
    public private(set) var loadMoreError: String?
    var toast: ToastMessage?

    private var filter: BusinessQuoteFilter = .pending
    private var cards: [BusinessQuoteCardDTO] = []
    /// Private quote requests and jobs from them (Track A dispatch), over the quotes while the switch is on.
    private var requests = DispatchInviteRows.Lists()
    private var localRequests = LocalRequestRows.Answer.none
    /// What each row shown so far opens: one open beside the list stays there when its row is on a page not read again.
    @ObservationIgnored private var openings: [String: BusinessQuotesOpening] = [:]
    private var cursor: String?
    /// Which read is the latest, so an older one that answers late changes nothing.
    private var readNumber = 0
    private var isOpeningChat = false
    let businessId: String
    private let api: APIClient
    private let onOpenChat: @MainActor (InboxConversationDestination) -> Void
    private let onOpenRequest: @MainActor @Sendable (String) -> Void
    private let onOpenLocal: @MainActor @Sendable (LocalRequestsRoute) -> Void

    init(
        businessId: String,
        api: APIClient = .shared,
        onOpenChat: @escaping @MainActor (InboxConversationDestination) -> Void,
        onOpenRequest: @escaping @MainActor @Sendable (String) -> Void = { _ in },
        onOpenLocal: @escaping @MainActor @Sendable (LocalRequestsRoute) -> Void = { _ in }
    ) {
        self.businessId = businessId
        self.api = api
        self.onOpenChat = onOpenChat
        self.onOpenRequest = onOpenRequest
        self.onOpenLocal = onOpenLocal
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

    func showPending() {
        select(.pending)
    }

    private func select(_ picked: BusinessQuoteFilter) {
        guard picked != filter else { return }
        filter = picked
        cards = []
        cursor = nil
        state = .loading
        Task { await refresh() }
    }

    private func read(after start: String?) async {
        readNumber += 1
        let number = readNumber
        let (kept, keptLocal, client, business, status) = (requests, localRequests, api, businessId, filter.status)
        async let lists = start == nil ? DispatchInviteRows.load(businessId: business, filter: status, api: client) : kept
        async let local = start == nil ? LocalRequestRows.load(businessId: business, filter: status, api: client) : keptLocal
        do {
            let answer: BusinessQuotesResponse = try await api.request(
                BusinessQuotesEndpoints.list(businessId: businessId, status: filter.status, cursor: start)
            )
            let (requests, localRequests) = await (lists, local)
            guard number == readNumber else { return }
            self.requests = requests
            self.localRequests = localRequests
            var seen = Set<String>()
            cards = ((start == nil ? [] : cards) + answer.quotes).filter { seen.insert($0.id).inserted }
            cursor = answer.nextCursor
            loadMoreError = nil
            show()
        } catch {
            guard number == readNumber, !Task.isCancelled else { return }
            if cards.isEmpty {
                if case .forbidden? = error as? APIError {
                    state = .error(message: "You don't have permission to see this business's quotes.")
                } else {
                    state = .error(message: "Couldn't load the quotes. Check your connection and try again.")
                }
            } else if start != nil {
                loadMoreError = "Couldn't load more."
            }
        }
    }

    /// What a row opens beside the list; nil for one that opens nothing (a customer whose account is gone).
    func opening(ofRow id: String) -> BusinessQuotesOpening? {
        openings[id]
    }

    private func show() {
        openings.merge(DispatchInviteRows.requests(in: requests).mapValues(BusinessQuotesOpening.request)) { $1 }
        openings.merge(LocalRequestRows.requests(in: localRequests).mapValues(BusinessQuotesOpening.localRequest)) { $1 }
        for card in cards where card.customer?.id != nil {
            openings[card.id] = .conversation(card)
        }
        let open = onOpenRequest
        let invites = DispatchInviteRows.sections(requests) { id in open(id) }
        let mine = [localSection].compactMap { $0 } + invites
        guard !cards.isEmpty || mine.isEmpty else {
            // With only the way to local requests over it, the page still says that there are no quotes.
            let none = invites.isEmpty ? [RowSection(id: "quotes", header: "Quotes", footer: filter.emptyWords + ".", rows: [])] : []
            state = .loaded(sections: mine + none, hasMore: false)
            return
        }
        guard !cards.isEmpty else {
            state = .empty(.init(
                icon: .fileText,
                headline: filter.emptyWords,
                subcopy: "Send a quote from your conversation with a customer.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            ))
            return
        }
        state = .loaded(sections: mine + [RowSection(id: "quotes", rows: cards.map(row))], hasMore: cursor != nil)
    }

    private var localSection: RowSection? {
        let (open, business) = (onOpenLocal, businessId)
        return LocalRequestRows.section(localRequests) { lead in
            open(.request(businessId: business, lead))
        } onSettings: {
            open(.settings(businessId: business))
        } onRetry: { [weak self] in
            Task { await self?.refresh() }
        }
    }

    private func row(_ card: BusinessQuoteCardDTO) -> RowModel {
        let lines = card.linesText == card.title ? nil : card.linesText
        let more = [card.whenText, card.detailText, card.visitText].compactMap { $0 }.filter { !$0.isEmpty }
        return RowModel(
            id: card.id,
            title: card.customer?.name ?? "Your customer",
            subtitle: [card.title, lines].compactMap { $0 }.joined(separator: " \u{00B7} "),
            template: .fileChevron,
            leading: .typeIcon(.fileText, background: Theme.Color.businessBg, foreground: Theme.Color.business),
            trailing: .amountWithChip(
                amount: card.totalText,
                chipText: card.label,
                chipVariant: Self.variant(card.state)
            ),
            onTap: { [weak self] in Task { @MainActor in await self?.open(card) } },
            body: more.isEmpty ? nil : more.joined(separator: " \u{00B7} ")
        )
    }

    private static func variant(_ state: String) -> StatusChipVariant {
        switch state {
        case "accepted", "done": .success
        case "sent": .warning
        default: .neutral
        }
    }

    private func open(_ card: BusinessQuoteCardDTO) async {
        guard !isOpeningChat else { return }
        isOpeningChat = true
        defer { isOpeningChat = false }
        do {
            if let conversation = try await conversation(for: card) { onOpenChat(conversation) }
        } catch {
            toast = ToastMessage(text: Self.conversationProblem(error), kind: .error)
        }
    }

    /// The customer's conversation, written as the business: the quote's card and everything it can do are there. Nil
    /// when their account is gone.
    func conversation(for card: BusinessQuoteCardDTO) async throws -> InboxConversationDestination? {
        guard let customer = card.customer, let customerId = customer.id else { return nil }
        let made: CreateDirectChatResponse = try await api.request(
            ChatEndpoints.createDirectChat(otherUserId: customerId, asBusinessUserId: businessId)
        )
        let name = customer.name ?? "Customer"
        return InboxConversationDestination(
            mode: .room(id: made.roomId),
            displayName: name,
            initials: String(name.prefix(1)).uppercased(),
            identityKind: nil,
            verified: false,
            asBusinessUserId: businessId
        )
    }

    static func conversationProblem(_ error: any Error) -> String {
        MoneyErrorBody.message(for: error, fallback: "Couldn't open the conversation. Try again.")
    }
}
