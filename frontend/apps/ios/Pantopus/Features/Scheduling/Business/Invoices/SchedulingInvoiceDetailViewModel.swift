//
//  SchedulingInvoiceDetailViewModel.swift
//  Pantopus
//
//  G13 Invoice Detail (owner) — Stream I15. Renders `GET /invoices/:id` and the
//  owner "send" action (`POST /invoices/:id/send`). Behind
//  `SchedulingFeatureFlags.paidEnabled`. Matches `invoicedetail-frames.jsx`
//  within the InvoiceDTO's fields (see InvoicesKit note: no due date / memo /
//  payer name → those design sections are omitted).
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
final class SchedulingInvoiceDetailViewModel {
    enum Phase: Equatable { case loading, loaded, error(String), comingSoon }

    // MARK: Inputs

    let owner: SchedulingOwner
    let invoiceId: String
    let push: @MainActor (SchedulingRoute) -> Void
    private let client: SchedulingClient

    // MARK: State

    private(set) var phase: Phase = .loading
    private(set) var invoice: InvoiceDTO?
    private(set) var lineItems: [InvoiceLineItem] = []
    private(set) var sending = false
    private var sendRequestId: String?
    private(set) var showSentToast = false
    /// Inline send failure — keeps the loaded invoice mounted (phase `.error`
    /// is reserved for load failures; blanking a loaded invoice on a failed
    /// send discarded the whole detail).
    private(set) var sendError: String?

    var theme: SchedulingIdentityTheme {
        owner.theme
    }

    var accent: Color {
        theme.accent
    }

    var accentBg: Color {
        theme.accentBg
    }

    var totalLabel: String {
        SchedulingMoney.format(cents: invoice?.totalCents, currency: invoice?.currency)
    }

    var currencyCode: String {
        (invoice?.currency ?? "USD").uppercased()
    }

    var reference: String {
        "INV-" + invoiceId.prefix(6).uppercased()
    }

    var issuedLabel: String {
        PackagesFormat.dayString(invoice?.createdAt) ?? "—"
    }

    var recipientLabel: String {
        guard let recipient = invoice?.recipientUserId else { return "Customer" }
        return "Customer · " + recipient.prefix(6).uppercased()
    }

    /// Net-14 due date (`invoicedetail-frames.jsx` mono header `· due Jun 18`).
    /// The DTO carries no explicit `due_date`, but the Payment-terms section
    /// states "Net 14 from issue", so the due day is derived deterministically
    /// from `created_at + 14 days` — consistent with the stated terms rather
    /// than fabricated. Falls back to nil (segment dropped) when the issue
    /// timestamp can't be parsed.
    var dueLabel: String? {
        guard let iso = invoice?.createdAt, let issued = SchedulingTime.parseUTC(iso),
              let due = Calendar.current.date(byAdding: .day, value: 14, to: issued) else { return nil }
        return SchedulingTime.localString(
            date: due,
            tz: SchedulingTime.deviceTimeZoneIdentifier,
            dateStyle: .medium,
            timeStyle: .none
        )
    }

    /// Payment-timeline events (`invoicedetail-frames.jsx` `Timeline`), from the
    /// row's `created_at`, `status` and `paid_at`: Created, Sent (a send made
    /// here says when), then Paid and what was refunded, or Voided. No day is
    /// kept for a refund, so its row says how much went back.
    var timelineEvents: [TimelineEvent] {
        var events = [TimelineEvent(label: "Created", time: issuedLabel, tone: .neutral)]
        let refund = invoice?.refund
        let status = invoice?.status?.lowercased() ?? ""
        if didSend {
            events.append(TimelineEvent(label: "Sent to customer", time: sentLabel ?? "Just now", tone: .accent))
        } else if refund != nil || ["sent", "viewed", "paid", "overdue"].contains(status) {
            events.append(TimelineEvent(label: "Sent", time: "—", tone: .accent))
        }
        if status == "paid" || refund != nil {
            events.append(TimelineEvent(label: "Paid", time: PackagesFormat.dayString(invoice?.paidAt) ?? "—", tone: .success))
        }
        if let refund {
            events.append(TimelineEvent(label: refund.label, time: "−\(refundedLabel)", tone: .neutral))
        } else if status == "void" {
            events.append(TimelineEvent(label: "Voided", time: "—", tone: .neutral))
        }
        return events
    }

    struct TimelineEvent: Identifiable {
        enum Tone { case neutral, accent, success }
        let label: String
        let time: String
        let tone: Tone

        /// Deterministic identity: `timelineEvents` is computed fresh on every
        /// body evaluation, and a `UUID()` per construction made SwiftUI tear
        /// down and rebuild every rail row on unrelated state flips. Labels are
        /// unique within the rail ("Created", "Sent to customer").
        var id: String {
            label
        }
    }

    private(set) var didSend = false
    private var sentLabel: String?

    /// Mono header (`invoicedetail-frames.jsx`): `INV-… · issued <day> · due <day>`.
    /// The `· due` segment is appended only when a Net-14 due day is derivable.
    var headerLine: String {
        var line = "\(reference) · issued \(issuedLabel)"
        if let due = dueLabel { line += " · due \(due)" }
        return line
    }

    private var refundedLabel: String {
        SchedulingMoney.format(cents: invoice?.refundedBackCents, currency: invoice?.currency)
    }

    var shareText: String {
        switch invoice?.refund {
        case .full: "\(reference) · \(totalLabel) refunded in full"
        case .partial: "\(reference) · \(totalLabel), \(refundedLabel) refunded"
        case nil: "\(reference) · \(totalLabel)"
        }
    }

    /// The top-bar pill: the invoice's status, or what a refund made of it. A
    /// row without one is "draft" until it is sent here.
    var invoiceStatusString: String {
        invoice?.shownStatus ?? (didSend ? "sent" : "draft")
    }

    /// Dock buttons. The server sends again only an invoice sent by name that
    /// is still owed (`POST /invoices/:id/send`); anything paid, refunded, void
    /// or paid from a link is only shared.
    enum DockConfig {
        case sendOnly
        case shareResend
        case shareOnly
    }

    var dockConfig: DockConfig {
        guard ["invoice", nil].contains(invoice?.wayIn) else { return .shareOnly }
        return switch invoiceStatusString {
        case "draft": .sendOnly
        case "sent", "viewed", "overdue": .shareResend
        default: .shareOnly
        }
    }

    init(
        owner: SchedulingOwner,
        invoiceId: String,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.owner = owner
        self.invoiceId = invoiceId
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
            let result: InvoiceResponse = try await client.request(SchedulingEndpoints.getInvoice(owner: owner, id: invoiceId))
            invoice = result.invoice
            lineItems = InvoiceParsing.lineItems(from: result.invoice.lineItems)
            phase = .loaded
        } catch let error as SchedulingError {
            phase = .error(error.userMessage ?? "Couldn't load that invoice.")
        } catch {
            phase = .error("Couldn't load that invoice.")
        }
    }

    func refresh() async {
        await load()
    }

    // MARK: Actions

    /// Send the invoice to its recipient (in-app notification; does not mutate
    /// invoice state server-side).
    func send() async {
        guard !sending else { return }
        if sendRequestId == nil { sendRequestId = UUID().uuidString }
        sending = true
        sendError = nil
        defer { sending = false }
        do {
            try await client.send(SchedulingEndpoints.sendInvoice(owner: owner, id: invoiceId, clientRequestId: sendRequestId))
            sendRequestId = nil
            didSend = true
            sentLabel = SchedulingTime.localString(
                date: Date(),
                tz: SchedulingTime.deviceTimeZoneIdentifier,
                dateStyle: .medium,
                timeStyle: .none
            )
            flashSent()
        } catch let error as SchedulingError {
            sendError = error.userMessage ?? "Couldn't send the invoice."
        } catch {
            sendError = "Couldn't send the invoice."
        }
    }

    private func flashSent() {
        showSentToast = true
        Task {
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            showSentToast = false
        }
    }

    // MARK: Line-item formatting

    func unitLabel(_ item: InvoiceLineItem) -> String {
        guard let unit = item.unitCents else { return "—" }
        return SchedulingMoney.format(cents: unit, currency: invoice?.currency)
    }

    func lineTotalLabel(_ item: InvoiceLineItem) -> String {
        guard let total = item.totalCents else { return "—" }
        return SchedulingMoney.format(cents: total, currency: invoice?.currency)
    }
}
