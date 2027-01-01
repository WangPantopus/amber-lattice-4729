import Foundation

/// Status filter chips, mirroring RN's `FILTER_OPTIONS`.
public enum BusinessInvoiceFilter: String, CaseIterable, Sendable, Hashable, Identifiable {
    case all
    case sent
    case viewed
    case paid
    case overdue
    case refunded
    case void

    public var id: String {
        rawValue
    }

    /// Value sent as `?status=`; `nil` for "All". `voided` leaves out the ones
    /// refunded in full, which `void` also answers.
    public var queryValue: String? {
        switch self {
        case .all: nil
        case .void: "voided"
        default: rawValue
        }
    }

    public var label: String {
        switch self {
        case .all: "All"
        case .sent: "Sent"
        case .viewed: "Viewed"
        case .paid: "Paid"
        case .overdue: "Overdue"
        case .refunded: "Refunded"
        case .void: "Void"
        }
    }
}

/// One projected invoice row: a named invoice, a pay-link or a counter payment.
public struct BusinessInvoiceRow: Sendable, Hashable, Identifiable {
    public let id: String
    public let recipientName: String
    public let createdLabel: String
    public let dueLabel: String?
    public let totalLabel: String
    /// Nil once anything was refunded: the fee changed, and the payment says what it is now.
    public let feeLabel: String?
    /// The backend's status, lower-cased (`sent`, `paid`, `void`, …), or `refunded` / `partly_refunded`.
    public let status: String
    public let memo: String?
    public let lineItems: [LineItem]
    /// RN only offers Void on `sent / viewed / overdue`.
    public let canVoid: Bool
    /// `invoice` · `pay_link` · `counter_qr`.
    public let kind: String
    /// An open pay-link's address, for Copy link / Share.
    public let payLinkURL: String?
    /// The payment to open; only on a paid row, refunded since or not.
    public let paymentId: String?
    /// The server's sales tax, tip and refunded amounts, when there are any.
    public let extras: [LineItem]

    public struct LineItem: Sendable, Hashable, Identifiable {
        public let id: Int
        public let title: String
        public let amountLabel: String

        public init(id: Int, title: String, amountLabel: String) {
            self.id = id
            self.title = title
            self.amountLabel = amountLabel
        }
    }

    public init(
        id: String,
        recipientName: String,
        createdLabel: String,
        dueLabel: String?,
        totalLabel: String,
        feeLabel: String?,
        status: String,
        memo: String?,
        lineItems: [LineItem],
        canVoid: Bool,
        kind: String = "invoice",
        payLinkURL: String? = nil,
        paymentId: String? = nil,
        extras: [LineItem] = []
    ) {
        self.id = id
        self.recipientName = recipientName
        self.createdLabel = createdLabel
        self.dueLabel = dueLabel
        self.totalLabel = totalLabel
        self.feeLabel = feeLabel
        self.status = status
        self.memo = memo
        self.lineItems = lineItems
        self.canVoid = canVoid
        self.kind = kind
        self.payLinkURL = payLinkURL
        self.paymentId = paymentId
        self.extras = extras
    }

    public var statusLabel: String {
        status.replacingOccurrences(of: "_", with: " ").uppercased()
    }

    public var kindLabel: String {
        BusinessMoneyFormat.kindLabel(kind)
    }

    /// The Void confirmation's words: an invoice keeps its old wording; a
    /// pay-link names no payer (it has none until it's paid).
    public var voidWords: VoidWords {
        if kind == "pay_link" {
            return VoidWords(
                title: "Void pay-link?",
                confirm: "Void \(totalLabel) pay-link",
                keep: "Keep pay-link",
                message: "The \(totalLabel) pay-link can't be paid once voided. This cannot be undone."
            )
        }
        return VoidWords(
            title: "Void invoice?",
            confirm: "Void \(totalLabel) invoice",
            keep: "Keep invoice",
            message: "The \(totalLabel) invoice to \(recipientName) can't be collected once voided. "
                + "This cannot be undone."
        )
    }

    public struct VoidWords: Sendable, Hashable {
        public let title: String
        public let confirm: String
        public let keep: String
        public let message: String
    }
}

/// Render state for the Invoices screen.
public enum BusinessInvoicesState: Sendable, Equatable {
    case loading
    case loaded([BusinessInvoiceRow])
    case empty
    case error(message: String)
}

/// Post-action banner.
public enum BusinessInvoicesAction: Sendable, Equatable {
    case idle
    case working
    case succeeded(message: String)
    case failed(message: String)
}

/// One editable line item in the send sheet (strings, because the fields
/// are free text until submit).
public struct InvoiceLineItemDraft: Sendable, Hashable, Identifiable {
    public var id = UUID()
    public var description: String = ""
    /// Dollars as typed, e.g. "125.50".
    public var amount: String = ""
    public var quantity: String = "1"

    public init(description: String = "", amount: String = "", quantity: String = "1") {
        self.description = description
        self.amount = amount
        self.quantity = quantity
    }
}

@Observable
@MainActor
public final class BusinessInvoicesViewModel {
    public private(set) var state: BusinessInvoicesState = .loading
    public private(set) var action: BusinessInvoicesAction = .idle
    /// Whether another page is available (drives infinite scroll).
    public private(set) var hasMore = false
    /// The Money hub's switches: what this member may do here. Nil until read
    /// (or when the read failed); the list still works without them.
    public private(set) var access: BusinessMoneyAccessDTO?

    public var filter: BusinessInvoiceFilter = .all {
        didSet {
            guard oldValue != filter, visible else { return }
            state = .loading
            Task { await refresh() }
        }
    }

    public let businessId: String
    private let api: APIClient
    private var page = 1
    private var rows: [BusinessInvoiceRow] = []
    private var isLoadingPage = false
    private let accountSession = AuthManager.shared.requestSessionGeneration
    private var generation = 0
    private var visible = true

    var currentAccount: Bool {
        api !== APIClient.shared || accountSession == AuthManager.shared.requestSessionGeneration
    }

    private func current(_ request: Int) -> Bool {
        visible && currentAccount && generation == request && !Task.isCancelled
    }

    func leave() {
        guard seededRows == nil else { return }
        visible = false
        action = .idle
        resetList()
        state = .loading
    }

    private func resetList() {
        generation += 1
        access = nil
        hasMore = false
        isLoadingPage = false
        rows = []
        page = 1
    }

    private func denyAccess() {
        resetList()
        action = .idle
        state = .error(message: "Your role on this team doesn't include viewing invoices.")
    }

    private let seededRows: [BusinessInvoiceRow]?

    private static let pageSize = 20

    /// Production initialiser — `APIClient` is module-internal, so the
    /// public entry point must not name it.
    public convenience init(businessId: String) {
        self.init(businessId: businessId, api: .shared)
    }

    init(businessId: String, api: APIClient, seededRows: [BusinessInvoiceRow]? = nil) {
        self.businessId = businessId
        self.api = api
        self.seededRows = seededRows
        if let seededRows {
            state = seededRows.isEmpty ? .empty : .loaded(seededRows)
        }
    }

    /// Preview seam.
    public init(businessId: String, rows: [BusinessInvoiceRow]) {
        self.businessId = businessId
        api = .shared
        seededRows = rows
        state = rows.isEmpty ? .empty : .loaded(rows)
    }

    /// Send, Void and Refund follow the server's `finance.manage`.
    public var canManage: Bool {
        currentAccount && access?.canView == true && access?.canManage == true
    }

    public var canRefund: Bool {
        canManage && access?.switches.invoiceRefunds == true
    }

    /// A paid row opens its payment only while the server can show one
    /// (statement or refunds switch on); otherwise rows are as before.
    public var opensPayments: Bool {
        access?.paymentsReadable == true
    }

    /// "Invoices & links", the kind badges and pay-link actions belong to
    /// pay-links; with them off the screen is the old Invoices screen.
    public var showsPayLinks: Bool {
        access?.switches.payLinks == true
    }

    /// The server's tax / tip / refunded lines, while the money hub is on.
    public var showsExtras: Bool {
        access?.hubIsOn == true
    }

    public func load() async {
        guard seededRows == nil, currentAccount else { return }
        visible = true
        state = .loading
        await refresh()
    }

    /// A newer filter, foreground check or dismissal supersedes both pending reads.
    public func refresh() async {
        guard seededRows == nil, visible, currentAccount else { return }
        resetList()
        let request = generation
        async let switches: Void = loadAccess(request)
        await fetchPage(request)
        await switches
    }

    /// Called from the list's last row.
    public func loadMoreIfNeeded() async {
        guard seededRows == nil, currentAccount, hasMore, !isLoadingPage else { return }
        page += 1
        await fetchPage(generation)
    }

    /// The list has its own permission check. A transient switches failure
    /// can still show authorized rows, but never restores management actions.
    private func loadAccess(_ request: Int) async {
        guard current(request) else { return }
        do {
            let read: BusinessMoneyAccessDTO = try await api.request(BusinessMoneyEndpoints.money(businessId: businessId))
            guard current(request) else { return }
            guard read.canView else { return denyAccess() }
            access = read
        } catch {
            guard current(request) else { return }
            switch error as? APIError {
            case .unauthorized, .forbidden: denyAccess()
            default: access = nil
            }
        }
    }

    private func fetchPage(_ request: Int) async {
        guard current(request) else { return }
        isLoadingPage = true
        defer { if generation == request { isLoadingPage = false } }
        do {
            let response: BusinessInvoiceListResponse = try await api.request(
                BusinessFinanceEndpoints.invoices(
                    businessId: businessId,
                    page: page,
                    pageSize: Self.pageSize,
                    status: filter.queryValue
                )
            )
            guard current(request) else { return }
            let mapped = response.invoices.map(Self.row(from:))
            rows.append(contentsOf: mapped)
            let total = response.pagination?.total ?? rows.count
            hasMore = rows.count < total && !mapped.isEmpty
            state = rows.isEmpty ? .empty : .loaded(rows)
        } catch {
            guard current(request) else { return }
            switch error as? APIError {
            case .unauthorized, .forbidden: return denyAccess()
            default: break
            }
            // A failed *subsequent* page shouldn't wipe what's on screen.
            if rows.isEmpty {
                state = .error(
                    message: (error as? APIError)?.errorDescription ?? "Couldn't load invoices."
                )
            } else {
                page = max(1, page - 1)
                action = .failed(message: "Couldn't load more invoices.")
            }
        }
    }

    // MARK: - Void

    /// `PATCH …/invoices/:id { status: 'void' }`. The confirm lives in the
    /// view (RN: "Void Invoice · Are you sure? This cannot be undone.").
    @discardableResult public func voidInvoice(id: String) async -> Bool {
        guard seededRows == nil, canManage, action != .working else { return false }
        action = .working
        do {
            _ = try await api.request(
                BusinessFinanceEndpoints.voidInvoice(businessId: businessId, invoiceId: id),
                as: BusinessInvoiceResponse.self
            )
            guard visible, currentAccount else { return true }
            action = .succeeded(message: "Invoice voided.")
            await refresh()
            return true
        } catch {
            guard visible, currentAccount else { return false }
            // "This was just paid, so it can't be voided. Refund it instead."
            action = .failed(message: MoneyErrorBody.message(for: error, fallback: "Couldn't void the invoice."))
            await refresh()
            return false
        }
    }

    /// Dismissing the sheet reloads the list for every exit, including a swipe.
    public func didSend(_ message: String) {
        guard visible, currentAccount else { return }
        action = .succeeded(message: message)
    }

    public func didCopyLink() {
        action = .succeeded(message: "Link copied.")
    }

    public func clearAction() {
        action = .idle
    }
}

public extension BusinessInvoicesViewModel {
    /// "125.50" → 12550, parsed from the text (no floating point). Rejects
    /// anything that isn't a positive decimal with at most two places.
    static func cents(fromDollars text: String) -> Int? {
        BusinessMoneyFormat.cents(fromDollars: text)
    }

    /// `1250` → `"$12.50"` with the app's currency formatter.
    static func money(_ cents: Int) -> String {
        BusinessMoneyFormat.money(cents)
    }

    internal static let voidableStatuses: Set<String> = ["sent", "viewed", "overdue"]

    static func row(from dto: BusinessInvoiceDTO) -> BusinessInvoiceRow {
        let status = dto.status.lowercased()
        let items = dto.lineItems.enumerated().map { index, item in
            BusinessInvoiceRow.LineItem(
                id: index,
                title: item.quantity > 1 ? "\(item.description) ×\(item.quantity)" : item.description,
                amountLabel: money(item.amountCents * max(1, item.quantity))
            )
        }
        let kind = dto.kind ?? "invoice"
        let who = dto.recipient?.displayName(fallback: "") ?? ""
        let label = dto.customerLabel?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let name = !who.isEmpty ? who : !label.isEmpty ? label : kind == "invoice" ? "Unknown" : "Not paid yet"
        return BusinessInvoiceRow(
            id: dto.id,
            recipientName: name,
            createdLabel: shortDate(dto.createdAt) ?? "—",
            dueLabel: shortDate(dto.dueDate, preservingDay: true).map { "Due \($0)" },
            totalLabel: money(dto.totalCents),
            feeLabel: dto.refund == nil ? money(dto.feeCents) : nil,
            status: dto.refund?.rawValue ?? status,
            memo: dto.memo?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            lineItems: items,
            canVoid: voidableStatuses.contains(status),
            kind: kind,
            payLinkURL: voidableStatuses.contains(status) ? dto.payLinkUrl : nil,
            paymentId: status == "paid" || dto.refund != nil ? dto.paymentId : nil,
            extras: extraLines(dto)
        )
    }

    /// The server's sales tax, tip and refunded amounts, as extra lines.
    internal static func extraLines(_ dto: BusinessInvoiceDTO) -> [BusinessInvoiceRow.LineItem] {
        var lines: [BusinessInvoiceRow.LineItem] = []
        if dto.taxCents > 0 {
            lines.append(BusinessInvoiceRow.LineItem(id: 1000, title: "Sales tax", amountLabel: money(dto.taxCents)))
        }
        if dto.tipCents > 0 {
            lines.append(BusinessInvoiceRow.LineItem(id: 1001, title: "Tip", amountLabel: money(dto.tipCents)))
        }
        if dto.refundedBackCents > 0 {
            lines.append(BusinessInvoiceRow.LineItem(id: 1002, title: "Refunded", amountLabel: "−\(money(dto.refundedBackCents))"))
        }
        return lines
    }

    /// ISO-8601 (with or without fractional seconds) or `YYYY-MM-DD` →
    /// a locale-short date.
    internal static func shortDate(_ raw: String?, preservingDay: Bool = false) -> String? {
        guard let raw, !raw.isEmpty else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = formatter.date(from: raw)
        if date == nil {
            formatter.formatOptions = [.withInternetDateTime]
            date = formatter.date(from: raw)
        }
        if date == nil {
            let plain = DateFormatter()
            plain.dateFormat = "yyyy-MM-dd"
            plain.timeZone = TimeZone(identifier: "UTC")
            date = plain.date(from: String(raw.prefix(10)))
        }
        guard let date else { return nil }
        return date.formatted(Date.FormatStyle(
            date: .abbreviated, time: .omitted, timeZone: preservingDay ? .gmt : .current
        ))
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}
