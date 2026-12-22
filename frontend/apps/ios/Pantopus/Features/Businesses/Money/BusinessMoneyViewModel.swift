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
        do {
            let switches: BusinessMoneyAccessDTO = try await api.request(BusinessMoneyEndpoints.money(businessId: businessId))
            access = switches
            guard switches.canView else {
                state = .noAccess(message: "Your role on this team doesn't include the business's money.")
                return
            }
            guard switches.hubIsOn else {
                state = .off
                return
            }
        } catch {
            if case .forbidden = error as? APIError {
                state = .noAccess(message: MoneyErrorBody.message(for: error, fallback: "You're not on this business's team."))
            } else if access == nil {
                state = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load your money."))
            }
            return
        }
        state = .loaded
        async let month: Void = loadStatement()
        async let recent: Void = loadInvoices()
        async let paid: Void = loadPayments(reset: true)
        _ = await (month, recent, paid)
    }

    private func loadStatement() async {
        guard showsStatement else {
            statement = nil
            return
        }
        do {
            statement = try await api.request(BusinessMoneyEndpoints.statement(businessId: businessId, month: nil))
            statementError = nil
        } catch {
            statementError = MoneyErrorBody.message(for: error, fallback: "Couldn't load this month.")
        }
    }

    private func loadInvoices() async {
        do {
            let response: BusinessInvoiceListResponse = try await api.request(
                BusinessFinanceEndpoints.invoices(businessId: businessId, page: 1, pageSize: Self.invoicePreviewCount)
            )
            invoices = response.invoices.map(BusinessInvoicesViewModel.row(from:))
            invoicesError = nil
        } catch {
            invoicesError = MoneyErrorBody.message(for: error, fallback: "Couldn't load invoices.")
        }
    }

    private func loadPayments(reset: Bool) async {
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
            payments = reset ? response.payments : payments + response.payments
            paymentsNextBefore = response.nextBefore
            hasMorePayments = response.nextBefore != nil && !response.payments.isEmpty
            showsPayments = true
            paymentsError = nil
        } catch {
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
        defer { isLoadingMorePayments = false }
        await loadPayments(reset: false)
    }

    /// `PATCH …/invoices/:id { status: 'void' }`.
    public func voidInvoice(id: String) async {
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
                foundingText: access.feeRule?.foundingText,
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
