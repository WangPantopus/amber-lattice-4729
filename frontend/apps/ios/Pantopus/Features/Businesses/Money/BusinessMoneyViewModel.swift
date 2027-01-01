//
//  BusinessMoneyViewModel.swift
//  Pantopus
//
//  The business Money hub: the server's switches first
//  (`GET /api/businesses/:id/money`), then this month at a glance from the
//  statement (when it is on), the latest invoices and links, and the latest
//  payments. Every figure on the hub is the server's; the hub only formats
//  cents.
//

import Foundation
import Observation

public enum BusinessMoneyState: Sendable, Equatable {
    case loading
    case loaded
    /// The member can't see this business's money (or isn't on its team).
    case noAccess(message: String)
    /// Every money switch is off for the business.
    case off
    case error(message: String)
}

@Observable
@MainActor
public final class BusinessMoneyViewModel {
    public private(set) var state: BusinessMoneyState = .loading
    public private(set) var access: BusinessMoneyAccessDTO?
    /// This month's statement; nil while the statement switch is off.
    public private(set) var statement: BusinessStatementDTO?
    public private(set) var statementError: String?
    public private(set) var invoices: [BusinessInvoiceRow] = []
    public private(set) var invoicesError: String?
    /// The payments list shows while the server answers it (statement or
    /// refunds switch on); a 404 hides it.
    public private(set) var showsPayments = false
    public private(set) var payments: [BusinessPaymentSummaryDTO] = []
    public private(set) var paymentsError: String?
    public private(set) var hasMorePayments = false
    public private(set) var isLoadingMorePayments = false
    public var toast: ToastMessage?

    public let businessId: String
    private let api: APIClient
    private var paymentsNextBefore: String?
    private let accountSession = AuthManager.shared.requestSessionGeneration
    private var generation = 0

    var currentAccount: Bool {
        api !== APIClient.shared || accountSession == AuthManager.shared.requestSessionGeneration
    }

    private func current(_ request: Int) -> Bool {
        currentAccount && request == generation && !Task.isCancelled
    }

    func clearAccess() {
        generation += 1
        state = .loading
        access = nil
        statement = nil
        statementError = nil
        invoices = []
        invoicesError = nil
        showsPayments = false
        payments = []
        paymentsNextBefore = nil
        paymentsError = nil
        hasMorePayments = false
        isLoadingMorePayments = false
    }

    private func accessDenied(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .unauthorized, .forbidden:
            clearAccess()
            state = .noAccess(message: MoneyErrorBody.message(for: error, fallback: "You're not on this business's team."))
            return true
        default:
            return false
        }
    }

    private static let invoicePreviewCount = 3
    private static let paymentsPageSize = 10

    public convenience init(businessId: String) {
        self.init(businessId: businessId, api: .shared)
    }

    init(businessId: String, api: APIClient) {
        self.businessId = businessId
        self.api = api
    }

    public var canManage: Bool {
        access?.canManage ?? false
    }

    public var canRefund: Bool {
        canManage && access?.switches.invoiceRefunds == true
    }

    public var showsStatement: Bool {
        access?.switches.statement == true
    }

    /// Pay-links (and the counter QR) are on: kind badges, link actions.
    public var showsPayLinks: Bool {
        access?.switches.payLinks == true
    }

    /// A paid row opens its payment only while the server can show one.
    public var opensPayments: Bool {
        access?.paymentsReadable == true
    }

    public var showsCustomers: Bool {
        showsStatement && access?.canSeeCustomers == true
    }

    public func load() async {
        if access == nil { state = .loading }
        await fetch()
    }

    public func refresh() async {
        await fetch()
    }

    private func fetch() async {
        guard currentAccount else {
            clearAccess()
            return
        }
        generation += 1
        let request = generation
        isLoadingMorePayments = false
        do {
            let switches: BusinessMoneyAccessDTO = try await api.request(BusinessMoneyEndpoints.money(businessId: businessId))
            guard current(request) else { return }
            guard switches.canView else {
                clearAccess()
                state = .noAccess(message: "Your role on this team doesn't include the business's money.")
                return
            }
            guard switches.hubIsOn else {
                clearAccess()
                state = .off
                return
            }
            access = switches
        } catch {
            guard current(request), !accessDenied(error) else { return }
            clearAccess()
            state = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load your money."))
            return
        }
        state = .loaded
        async let month: Void = loadStatement(request)
        async let recent: Void = loadInvoices(request)
        async let paid: Void = loadPayments(request, reset: true)
        _ = await (month, recent, paid)
    }

    private func loadStatement(_ request: Int) async {
        guard current(request) else { return }
        guard showsStatement else {
            statement = nil
            return
        }
        do {
            let value: BusinessStatementDTO = try await api.request(BusinessMoneyEndpoints.statement(businessId: businessId, month: nil))
            guard current(request) else { return }
            statement = value
            statementError = nil
        } catch {
            guard current(request), !accessDenied(error) else { return }
            statementError = MoneyErrorBody.message(for: error, fallback: "Couldn't load this month.")
        }
    }

    private func loadInvoices(_ request: Int) async {
        guard current(request) else { return }
        do {
            let response: BusinessInvoiceListResponse = try await api.request(
                BusinessFinanceEndpoints.invoices(businessId: businessId, page: 1, pageSize: Self.invoicePreviewCount)
            )
            guard current(request) else { return }
            invoices = response.invoices.map(BusinessInvoicesViewModel.row(from:))
            invoicesError = nil
        } catch {
            guard current(request), !accessDenied(error) else { return }
            invoicesError = MoneyErrorBody.message(for: error, fallback: "Couldn't load invoices.")
        }
    }

    private func loadPayments(_ request: Int, reset: Bool) async {
        guard current(request) else { return }
        guard access?.switches.statement == true || access?.switches.invoiceRefunds == true else {
            showsPayments = false
            return
        }
        do {
            let response: BusinessPaymentsResponse = try await api.request(
                BusinessMoneyEndpoints.payments(
                    businessId: businessId,
                    before: reset ? nil : paymentsNextBefore,
                    limit: Self.paymentsPageSize
                )
            )
            guard current(request) else { return }
            payments = reset ? response.payments : payments + response.payments
            paymentsNextBefore = response.nextBefore
            hasMorePayments = response.nextBefore != nil && !response.payments.isEmpty
            showsPayments = true
            paymentsError = nil
        } catch {
            guard current(request), !accessDenied(error) else { return }
            if case .notFound = error as? APIError {
                showsPayments = false
            } else {
                showsPayments = true
                paymentsError = MoneyErrorBody.message(for: error, fallback: "Couldn't load payments.")
            }
        }
    }

    public func loadMorePayments() async {
        guard hasMorePayments, !isLoadingMorePayments else { return }
        isLoadingMorePayments = true
        let request = generation
        await loadPayments(request, reset: false)
        if request == generation { isLoadingMorePayments = false }
    }

    /// `PATCH …/invoices/:id { status: 'void' }`.
    public func voidInvoice(id: String) async {
        guard currentAccount, canManage else { return }
        do {
            _ = try await api.request(
                BusinessFinanceEndpoints.voidInvoice(businessId: businessId, invoiceId: id),
                as: BusinessInvoiceResponse.self
            )
            toast = ToastMessage(text: "Voided.", kind: .success)
        } catch {
            toast = ToastMessage(text: MoneyErrorBody.message(for: error, fallback: "Couldn't void it."), kind: .error)
        }
        await refresh()
    }

    /// The Send sheet finished.
    public func didSend(_ message: String) async {
        toast = ToastMessage(text: message, kind: .success)
        await refresh()
    }

    /// For the owner screen's "Money" row: the web's `moneyHubOn` (can view,
    /// and a money switch is on), false on a refusal, nil when the read failed
    /// otherwise (keep what's shown).
    /// Also the founding banner's words from the server's fee rule (`founding_text`), and whether pay links are on.
    nonisolated static func canView(
        businessId: String,
        client: APIClient
    ) async -> BusinessMoneyHubFacts {
        do {
            let access: BusinessMoneyAccessDTO = try await client.request(BusinessMoneyEndpoints.money(businessId: businessId))
            return BusinessMoneyHubFacts(
                canView: access.hubIsOn,
                foundingText: access.canView ? access.feeRule?.foundingText : nil,
                payLinks: access.switches.payLinks
            )
        } catch {
            switch error as? APIError {
            case .forbidden, .notFound: return BusinessMoneyHubFacts(canView: false)
            default: return BusinessMoneyHubFacts()
            }
        }
    }
}

/// What the Money hub's read tells the screens around it.
struct BusinessMoneyHubFacts {
    /// The person may see the hub and it is on; nil when that couldn't be read.
    var canView: Bool?
    /// The founding banner's words.
    var foundingText: String?
    /// Pay links and the counter QR are on.
    var payLinks = false
}
