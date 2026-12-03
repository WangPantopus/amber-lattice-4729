//
//  BusinessCustomersViewModel.swift
//  Pantopus
//
//  "People you know" (board M3): `GET …/customers?q=&filter=&cursor=` — a
//  first name, how each person first found the business and what they
//  bought, never more — with the server's counts on the chips, and one
//  person's history (`GET …/customers/:userId/history`).
//

import Foundation
import Observation

public enum BusinessCustomerFilter: String, CaseIterable, Identifiable, Sendable {
    case all
    case new
    case pantopus
    case own
    case repeated = "repeat"

    public var id: String {
        rawValue
    }

    public var label: String {
        switch self {
        case .all: "All"
        case .new: "New"
        case .pantopus: "From Pantopus"
        case .own: "Yours"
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
    public private(set) var isLoadingMore = false
    public var query: String = "" {
        didSet {
            guard oldValue != query else { return }
            scheduleSearch()
        }
    }

    public private(set) var filter: BusinessCustomerFilter

    public let businessId: String
    private let api: APIClient
    private var customers: [BusinessCustomerDTO] = []
    private var nextCursor: String?
    private var readSequence = 0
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

    public func load() async {
        state = .loading
        async let switches: Void = loadAccess()
        await fetch(reset: true)
        await switches
    }

    public func refresh() async {
        await fetch(reset: true)
    }

    public func select(_ next: BusinessCustomerFilter) async {
        guard next != filter else { return }
        filter = next
        state = .loading
        await fetch(reset: true)
    }

    public func loadMoreIfNeeded() async {
        guard nextCursor != nil, !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        await fetch(reset: false)
    }

    private func loadAccess() async {
        access = try? await api.request(
            BusinessMoneyEndpoints.money(businessId: businessId),
            as: BusinessMoneyAccessDTO.self
        )
    }

    private func scheduleSearch() {
        searchTask?.cancel()
        searchTask = Task { [weak self] in
            do {
                try await Task.sleep(nanoseconds: 250_000_000)
            } catch {
                return
            }
            await self?.fetch(reset: true)
        }
    }

    private func fetch(reset: Bool) async {
        readSequence += 1
        let sequence = readSequence
        do {
            let response: BusinessCustomersResponse = try await api.request(
                BusinessMoneyEndpoints.customers(
                    businessId: businessId,
                    query: query.trimmingCharacters(in: .whitespacesAndNewlines),
                    filter: filter.rawValue,
                    cursor: reset ? nil : nextCursor
                )
            )
            guard sequence == readSequence else { return }
            customers = reset ? response.customers : customers + response.customers
            nextCursor = response.nextCursor
            if let counts = response.counts { self.counts = counts }
            state = customers.isEmpty ? .empty : .loaded(customers)
        } catch {
            guard sequence == readSequence else { return }
            if reset || customers.isEmpty {
                state = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load people."))
            }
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
    public let customer: BusinessCustomerDTO
    public let businessId: String
    private let api: APIClient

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
            state = .loaded(response.history)
        } catch {
            if case .loaded = state { return }
            state = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load their history."))
        }
    }

    /// The named-invoice recipient this customer becomes in the Send sheet.
    public var invoiceRecipient: InvoiceRecipientDTO {
        InvoiceRecipientDTO(id: customer.userId, name: customer.firstName, username: "", relation: "customer")
    }
}
