//
//  BusinessCustomersViewModel.swift
//  Pantopus
//
//  "People you know" (board M3): `GET …/customers?q=&filter=&cursor=` — a
//  first name, how each person first found the business and what they
//  bought, never more — with the server's counts on the chips, and one
//  person's history (`GET …/customers/:userId/history`). Wave F adds the
//  team's private tags and note (`PATCH …/customers/:userId/meta`), a tag
//  filter, and the history's Message, Send quote and Send invoice.
//

import Foundation
import Observation

public enum BusinessCustomerFilter: String, CaseIterable, Identifiable, Sendable {
    case all
    case repeated = "repeat"
    case new
    case pantopus
    case own

    public var id: String {
        rawValue
    }

    public var label: String {
        switch self {
        case .all: "All"
        case .new: "New this month"
        case .pantopus: "From Pantopus"
        case .own: "Your own"
        case .repeated: "Repeat"
        }
    }

    func count(in counts: BusinessCustomersResponse.Counts?) -> Int? {
        guard let counts else { return nil }
        switch self {
        case .all: return counts.all
        case .new: return counts.new
        case .pantopus: return counts.pantopus
        case .own: return counts.own
        case .repeated: return counts.repeated
        }
    }
}

public enum BusinessCustomersState: Sendable, Equatable {
    case loading
    case loaded([BusinessCustomerDTO])
    case empty
    case error(message: String)
}

@Observable
@MainActor
public final class BusinessCustomersViewModel {
    public private(set) var state: BusinessCustomersState = .loading
    public private(set) var counts: BusinessCustomersResponse.Counts?
    public private(set) var access: BusinessMoneyAccessDTO?
    /// What the list's own answer says this member may do (Wave F); nil from a server that doesn't say.
    private var listSaysFinance: Bool?
    private var listSaysEditNotes: Bool?
    /// The team's tags in use, as the server lists them (most used first).
    private var serverTags: [String]?
    public private(set) var isLoadingMore = false
    public var query: String = "" {
        didSet {
            guard oldValue != query else { return }
            // The list on screen belongs to the old words: a page still loading for it is dropped.
            listGeneration += 1
            scheduleSearch()
        }
    }

    public private(set) var filter: BusinessCustomerFilter
    /// The tag chip chosen (Wave F); nil shows everyone the filter does.
    public private(set) var tag: String?
    /// Every tag seen on this business's customers, for the tag chips.
    public private(set) var knownTags: [String] = []

    public let businessId: String
    private let api: APIClient
    private var customers: [BusinessCustomerDTO] = []
    private var nextCursor: String?
    /// Bumped whenever the list starts over (new words, a chip, a refresh):
    /// a later page only joins the list it was asked for.
    private var listGeneration = 0
    /// The newest first-page read; an older one's answer is dropped.
    private var firstPageRead = 0
    private var searchTask: Task<Void, Never>?

    public convenience init(businessId: String, filter: BusinessCustomerFilter = .all) {
        self.init(businessId: businessId, filter: filter, api: .shared)
    }

    init(businessId: String, filter: BusinessCustomerFilter, api: APIClient) {
        self.businessId = businessId
        self.filter = filter
        self.api = api
    }

    public var canManage: Bool {
        access?.canManage ?? false
    }

    public var canRefund: Bool {
        canManage && access?.switches.invoiceRefunds == true
    }

    public var hasMore: Bool {
        nextCursor != nil
    }

    /// Dollar figures only for `finance.view` (the server leaves them out too).
    public var canSeeMoney: Bool {
        listSaysFinance ?? (access?.canView == true)
    }

    /// May add tags and a note: `insights.view` with the inbox, or an owner or admin, as the list's answer says
    /// (`can_edit_notes`). A server that doesn't say has no notes to edit.
    public var canEditMeta: Bool {
        listSaysEditNotes == true
    }

    /// A tag chip: tapping the chosen one clears it. The server narrows the list (`tag=`); the rows are checked too.
    public func selectTag(_ next: String?) async {
        tag = tag == next ? nil : next
        state = .loading
        await fetchFirstPage()
    }

    /// A row as just saved in the history sheet (its tags and note).
    public func replace(_ customer: BusinessCustomerDTO) {
        guard let index = customers.firstIndex(where: { $0.userId == customer.userId }) else { return }
        customers[index] = customer
        learnTags(from: [customer])
        publish()
    }

    /// Someone the server no longer shows (they hid themselves, or a block stands): gone from the list at once.
    public func remove(userId: String) {
        customers.removeAll { $0.userId == userId }
        publish()
    }

    public func load() async {
        state = .loading
        async let switches: Void = loadAccess()
        await fetchFirstPage()
        await switches
    }

    /// Pull to refresh reads the switches again too.
    public func refresh() async {
        async let switches: Void = loadAccess()
        await fetchFirstPage()
        await switches
    }

    public func select(_ next: BusinessCustomerFilter) async {
        guard next != filter else { return }
        filter = next
        state = .loading
        await fetchFirstPage()
    }

    public func loadMoreIfNeeded() async {
        guard let cursor = nextCursor, !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        let generation = listGeneration
        guard let response = try? await read(cursor: cursor), generation == listGeneration else { return }
        customers += response.customers
        nextCursor = response.nextCursor
        if let counts = response.counts { self.counts = counts }
        take(response)
        learnTags(from: response.customers)
        publish()
    }

    /// What the answer says beyond its rows: the caller's money and notes permissions and the tags in use.
    private func take(_ response: BusinessCustomersResponse) {
        if let finance = response.canViewFinance { listSaysFinance = finance }
        if let notes = response.canEditNotes { listSaysEditNotes = notes }
        if let tags = response.tagsUsed { serverTags = tags }
    }

    /// The rows on screen: the loaded ones carrying the chosen tag (any case, as the server matches it).
    private func publish() {
        let shown = tag.map { tag in
            customers.filter { $0.tags.contains { $0.caseInsensitiveCompare(tag) == .orderedSame } }
        } ?? customers
        state = shown.isEmpty ? .empty : .loaded(shown)
    }

    /// The tag chips: the server's list (most used first) when it sends one, else the tags on the rows loaded so far;
    /// the chosen tag always stays.
    private func learnTags(from rows: [BusinessCustomerDTO]) {
        var ordered = serverTags ?? knownTags
        if serverTags == nil {
            for tag in rows.flatMap(\.tags) where !ordered.contains(where: { $0.caseInsensitiveCompare(tag) == .orderedSame }) {
                ordered.append(tag)
            }
        }
        if let tag, !ordered.contains(tag) { ordered.append(tag) }
        knownTags = ordered
    }

    /// A failed read keeps what is known.
    private func loadAccess() async {
        if let read = try? await api.request(
            BusinessMoneyEndpoints.money(businessId: businessId),
            as: BusinessMoneyAccessDTO.self
        ) {
            access = read
        }
    }

    private func scheduleSearch() {
        searchTask?.cancel()
        searchTask = Task { [weak self] in
            do {
                try await Task.sleep(nanoseconds: 250_000_000)
            } catch {
                return
            }
            await self?.fetchFirstPage()
        }
    }

    private func read(cursor: String?) async throws -> BusinessCustomersResponse {
        try await api.request(
            BusinessMoneyEndpoints.customers(
                businessId: businessId,
                query: query.trimmingCharacters(in: .whitespacesAndNewlines),
                filter: filter.rawValue,
                tag: tag,
                cursor: cursor
            )
        )
    }

    /// Starts the list over; only the newest such read lands.
    private func fetchFirstPage() async {
        listGeneration += 1
        firstPageRead += 1
        let readNumber = firstPageRead
        do {
            let response = try await read(cursor: nil)
            guard readNumber == firstPageRead else { return }
            customers = response.customers
            nextCursor = response.nextCursor
            if let counts = response.counts { self.counts = counts }
            take(response)
            learnTags(from: response.customers)
            publish()
        } catch {
            guard readNumber == firstPageRead else { return }
            state = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load people."))
        }
    }
}

// MARK: - One person's history

public enum BusinessCustomerHistoryState: Sendable, Equatable {
    case loading
    case loaded([BusinessCustomerHistoryEntryDTO])
    case error(message: String)
}

@Observable
@MainActor
public final class BusinessCustomerHistoryViewModel {
    public private(set) var state: BusinessCustomerHistoryState = .loading
    /// The person as last read or saved; their tags and note change here.
    public private(set) var customer: BusinessCustomerDTO
    public let businessId: String
    /// The server no longer shows this person (they hid themselves, or a block stands): the sheet says so.
    public private(set) var isGone = false
    public private(set) var isSavingMeta = false
    public private(set) var isOpeningChat = false
    private let api: APIClient

    /// The team's presets (spec §4.2), offered until five tags are on.
    public static let presetTags = ["Regular", "VIP", "Morning", "Weekend", "Commercial", "Follow up"]
    public static let maxTags = 5
    public static let maxTagLength = 24
    public static let maxNoteLength = 500

    public convenience init(businessId: String, customer: BusinessCustomerDTO) {
        self.init(businessId: businessId, customer: customer, api: .shared)
    }

    init(businessId: String, customer: BusinessCustomerDTO, api: APIClient) {
        self.businessId = businessId
        self.customer = customer
        self.api = api
    }

    public func load() async {
        do {
            let response: BusinessCustomerHistoryResponse = try await api.request(
                BusinessMoneyEndpoints.customerHistory(businessId: businessId, userId: customer.userId)
            )
            if let fresh = response.customer { customer = fresh }
            state = .loaded(response.history)
        } catch APIError.notFound {
            isGone = true
            state = .loaded([])
        } catch {
            if case .loaded = state { return }
            state = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load their history."))
        }
    }

    /// The named-invoice recipient this customer becomes in the Send sheet.
    public var invoiceRecipient: InvoiceRecipientDTO {
        InvoiceRecipientDTO(id: customer.userId, name: customer.firstName, username: "", relation: "customer")
    }

    // MARK: - Tags and note (Wave F)

    /// A typed tag as the server takes it: trimmed, 1–24 letters, digits, spaces or hyphens; nil otherwise.
    public static func cleanTag(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        guard (1...maxTagLength).contains(trimmed.count),
              trimmed.range(of: #"^[\p{L}\p{N}][\p{L}\p{N} -]*$"#, options: .regularExpression) != nil else { return nil }
        return trimmed
    }

    /// `PATCH …/meta` with the whole set of tags and the note. Nil on success, else what went wrong in words.
    public func saveMeta(tags: [String], note: String) async -> String? {
        guard !isSavingMeta else { return nil }
        isSavingMeta = true
        defer { isSavingMeta = false }
        let trimmedNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let saved: BusinessCustomerMetaResponse = try await api.request(
                BusinessInsightsEndpoints.customerMeta(
                    businessId: businessId,
                    userId: customer.userId,
                    tags: tags,
                    privateNote: trimmedNote
                )
            )
            customer = customer.withMeta(
                tags: saved.tags ?? tags,
                privateNote: saved.hasPrivateNote ? saved.privateNote : (trimmedNote.isEmpty ? nil : trimmedNote),
                noteUpdatedAt: saved.noteUpdatedAt ?? customer.noteUpdatedAt
            )
            return nil
        } catch APIError.notFound {
            isGone = true
            return "This person is no longer on your list."
        } catch {
            return MoneyErrorBody.message(for: error, fallback: "Couldn't save. Try again.")
        }
    }

    // MARK: - Message (Wave F)

    /// The business's chat with this person (`POST /api/chat/direct` as the business), for the host to open.
    public func chatDestination(roomId: String? = nil) async -> Result<InboxConversationDestination, ChatOpenError> {
        guard !isOpeningChat else { return .failure(ChatOpenError(message: nil)) }
        isOpeningChat = true
        defer { isOpeningChat = false }
        do {
            let room: String
            if let roomId {
                room = roomId
            } else {
                let made: CreateDirectChatResponse = try await api.request(
                    ChatEndpoints.createDirectChat(otherUserId: customer.userId, asBusinessUserId: businessId)
                )
                room = made.roomId
            }
            return .success(InboxConversationDestination(
                mode: .room(id: room),
                displayName: customer.firstName,
                initials: String(customer.firstName.prefix(1)).uppercased(),
                identityKind: nil,
                verified: false,
                asBusinessUserId: businessId
            ))
        } catch {
            return .failure(ChatOpenError(message: MoneyErrorBody.message(for: error, fallback: "Couldn't open the chat. Try again.")))
        }
    }

    public struct ChatOpenError: Error {
        /// Nil: nothing to say (a second tap while one is opening).
        public let message: String?
    }
}
