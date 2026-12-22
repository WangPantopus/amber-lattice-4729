//
//  InvoicesListViewModel.swift
//  Pantopus
//
//  G12 Invoices List (owner, business-only) — Stream I15. Lists `GET /invoices`
//  grouped by created day, with the Stripe-not-connected gate from
//  `GET /payments/status`. Behind `SchedulingFeatureFlags.paidEnabled`. Matches
//  `invoiceslist-frames.jsx`: status pills, status filter chips, and what is
//  outstanding / collected this month, as Android `InvoicesListViewModel`.
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
final class InvoicesListViewModel {
    enum Phase: Equatable { case loading, loaded, empty, gate, error(String), comingSoon }

    /// Status filter chips (`invoiceslist-frames.jsx` `FilterChips`).
    enum InvoiceFilter: String, CaseIterable, Identifiable {
        case all = "All"
        case paid = "Paid"
        case sent = "Sent"
        case overdue = "Overdue"
        case refunded = "Refunded"

        var id: String {
            rawValue
        }

        /// `Sent` also covers `viewed`; one refunded in part is still `Paid`.
        func matches(_ invoice: InvoiceDTO) -> Bool {
            switch self {
            case .all: true
            case .paid: ["paid", InvoiceRefund.partial.rawValue].contains(invoice.shownStatus)
            case .sent: ["sent", "viewed"].contains(invoice.shownStatus)
            case .overdue: invoice.shownStatus == "overdue"
            case .refunded: invoice.refund == .full
            }
        }
    }

    // MARK: Inputs

    let owner: SchedulingOwner
    let push: @MainActor (SchedulingRoute) -> Void
    private let client: SchedulingClient

    // MARK: State

    private(set) var phase: Phase = .loading
    private(set) var invoices: [InvoiceDTO] = []
    /// Day-grouped invoices, narrowed to the active filter chip.
    private(set) var sections: [InvoiceDaySection] = []
    private(set) var paymentsConnected = false
    private(set) var paymentsApplicable = true

    /// Active status filter chip.
    private(set) var selectedFilter: InvoiceFilter = .all

    var theme: SchedulingIdentityTheme {
        owner.theme
    }

    var accent: Color {
        theme.accent
    }

    var accentBg: Color {
        theme.accentBg
    }

    // The two-stat summary (`invoiceslist-frames.jsx` `Summary`), always over
    // the whole list, whatever the filter.

    /// Left KPI: everything not yet paid or void.
    var outstandingLabel: String {
        money(invoices.filter { !["paid", "void"].contains($0.status?.lowercased()) }.reduce(0) { $0 + ($1.totalCents ?? 0) })
    }

    /// Right KPI: what was paid this calendar month, less what was refunded of it.
    var collectedMonthLabel: String {
        let paid = invoices.filter { invoice in
            guard invoice.refund != .full, let at = invoice.paidAt.flatMap(SchedulingTime.parseUTC) else { return false }
            return Calendar.current.isDate(at, equalTo: Date(), toGranularity: .month)
        }
        return money(paid.reduce(0) { $0 + ($1.totalCents ?? 0) - $1.refundedBackCents })
    }

    /// Drives the summary's amber treatment (design `Summary overdue`).
    var hasOverdue: Bool {
        invoices.contains { $0.status?.lowercased() == "overdue" }
    }

    private func money(_ cents: Int) -> String {
        SchedulingMoney.format(cents: cents, currency: invoices.first?.currency)
    }

    init(
        owner: SchedulingOwner,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.owner = owner
        self.push = push
        self.client = client
    }

    // MARK: Lifecycle

    func load() async {
        guard SchedulingFeatureFlags.paidEnabled else { phase = .comingSoon
            return
        }
        phase = .loading
        do {
            if let status: PaymentsStatusDTO = try? await client.request(SchedulingEndpoints.paymentsStatus(owner: owner)) {
                paymentsConnected = status.connected
                paymentsApplicable = status.applicable
            }
            let result: InvoicesResponse = try await client.request(SchedulingEndpoints.getInvoices(owner: owner))
            invoices = result.invoices
            narrow()
            if !invoices.isEmpty {
                phase = .loaded
            } else if paymentsApplicable, !paymentsConnected {
                phase = .gate
            } else {
                phase = .empty
            }
        } catch let error as SchedulingError {
            phase = .error(error.userMessage ?? "Couldn't load invoices.")
        } catch {
            phase = .error("Couldn't load invoices.")
        }
    }

    func refresh() async {
        await load()
    }

    // MARK: Actions

    /// The invoice open beside the list on a big screen (`ListBesideDetail`); nil while none is.
    var openedInvoiceId: String?
    /// Set by the screen while an invoice opens beside the list (a big screen) instead of being pushed.
    @ObservationIgnored var opensBeside = false

    func openInvoice(_ invoice: InvoiceDTO) {
        if opensBeside {
            openedInvoiceId = invoice.id
        } else {
            push(.invoiceDetail(owner: owner, invoiceId: invoice.id))
        }
    }

    /// Pushes `route` onto the tab's stack: what the invoice open beside the list opens goes over both.
    func open(_ route: SchedulingRoute) {
        push(route)
    }

    func connectPayments() {
        push(.paymentsSetup(owner: owner))
    }

    func selectFilter(_ filter: InvoiceFilter) {
        selectedFilter = filter
        narrow()
        // The chip's list closes the invoice open beside it, unless it has it too.
        if let shown = openedInvoiceId, !sections.contains(where: { $0.invoices.contains { $0.id == shown } }) {
            openedInvoiceId = nil
        }
    }

    /// False once the list has none, or couldn't be read: nothing beside it then asks to pick one.
    var mayHaveRows: Bool {
        switch phase {
        case .loading: true
        case .loaded: !sections.isEmpty
        case .empty, .gate, .error, .comingSoon: false
        }
    }

    /// The oldest one overdue, else the oldest one sent and not paid; nil while a chip narrows the list.
    var waitsLongest: InvoiceDTO? {
        guard selectedFilter == .all else { return nil }
        let oldestFirst = invoices.sorted { ($0.createdAt ?? "~") < ($1.createdAt ?? "~") }
        return oldestFirst.first(where: InvoiceFilter.overdue.matches) ?? oldestFirst.first(where: InvoiceFilter.sent.matches)
    }

    private func narrow() {
        sections = InvoiceGrouping.byDay(invoices.filter(selectedFilter.matches))
    }

    /// Top-bar search affordance (`invoiceslist-frames.jsx` `SearchBtn`). The
    /// design draws the glyph but wires no destination, and there is no invoice
    /// search route/endpoint yet — so this is a no-op placeholder (deferred)
    /// keeping the chrome structurally faithful.
    func search() {}

    // MARK: Row formatting

    func amount(_ invoice: InvoiceDTO) -> String {
        SchedulingMoney.format(cents: invoice.totalCents, currency: invoice.currency)
    }

    /// Short monospace reference from the invoice id (no invoice_number in DTO).
    func reference(_ invoice: InvoiceDTO) -> String {
        "INV-" + invoice.id.prefix(6).uppercased()
    }

    /// Service sub-label (`INV-… · {service}`) — derived from the first parsed
    /// line item. Falls back to "Service" when `line_items` carries no label.
    func service(_ invoice: InvoiceDTO) -> String {
        InvoiceParsing.lineItems(from: invoice.lineItems).first?.label ?? "Service"
    }

    /// Two-letter initials for the payer avatar disc. The DTO has no payer
    /// display name (only `recipient_user_id`), so we derive a stable two-char
    /// token from the invoice reference until the name lands (deferred).
    func payerInitials(_ invoice: InvoiceDTO) -> String {
        let token = (invoice.recipientUserId ?? invoice.id)
            .filter(\.isLetter)
            .prefix(2)
            .uppercased()
        return token.isEmpty ? "IN" : token
    }
}
