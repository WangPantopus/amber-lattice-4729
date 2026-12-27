//
//  InvoiceDetailViewModel.swift
//  Pantopus
//
//  A09.4 Invoice — the recipient's view of a business invoice, wired to the
//  real backend:
//    GET  /api/businesses/invoices/{id}          → the invoice we render
//    POST /api/businesses/invoices/{id}/pay      → PaymentIntent client secret
//    POST /api/businesses/invoices/{id}/confirm  → flip it to `paid`
//  Pay presents the same Stripe PaymentSheet the gig / listing checkouts use
//  (`CheckoutCoordinator`), then re-reads the invoice from the server — we
//  never mark it paid locally, and every figure on screen is the server's
//  own `*_cents` value, only formatted here.
//

import Foundation
import Observation

/// Where the "Pay" CTA currently sits, so the view can surface the right
/// result toast (success / not confirmed yet / declined / canceled) after
/// PaymentSheet returns.
public enum InvoicePaymentStatus: Sendable, Equatable {
    case idle
    case paying
    case paid
    /// The card was accepted, but the server hasn't said the payment went through.
    case unconfirmed
    case canceled
    case declined(message: String)
}

@Observable
@MainActor
public final class InvoiceDetailViewModel {
    public internal(set) var state: ContentDetailState = .loading
    /// Drives the post-checkout toast in the view (`checkout.*` surfaces).
    public internal(set) var paymentStatus: InvoicePaymentStatus = .idle

    // MARK: Tips (Wave A) — see `InvoiceDetailViewModel+Tips.swift`

    /// The server's quote for this invoice (`pay` on the read). With
    /// `tips_on`, Pay first opens the tip sheet.
    public internal(set) var quote: InvoicePayQuoteDTO?
    public var isTipSheetPresented = false
    /// None until the payer picks one: Pay stays off until then.
    public internal(set) var tipSelection: InvoiceTipSelection?
    /// Dollars typed for a custom tip. Editing them after Apply drops the
    /// server's price (and the Custom pick) until Apply prices them again.
    public var customTipText: String = "" {
        didSet {
            guard oldValue != customTipText else { return }
            customTipEdited()
        }
    }

    /// The custom amount field is open (Custom was tapped).
    public internal(set) var showsCustomTipField = false
    /// The server's price for the custom tip.
    public internal(set) var customQuote: InvoicePayQuoteDTO?
    public internal(set) var isQuotingCustomTip = false
    public internal(set) var isPayingWithTip = false
    /// A refused custom tip, a changed total or a failed start, said in the sheet.
    public internal(set) var tipMessage: String?

    /// Pay on a person's request was refused until the payer says they are 18
    /// or older: the server's sentence, kept over Pay with "I'm 18 or older"
    /// (`InvoiceDetailViewModel+Request.swift`).
    public internal(set) var adultAsk: String?
    public internal(set) var isConfirmingAdult = false

    /// The verified review a paid invoice offers — see `InvoiceDetailViewModel+Review.swift`.
    var reviewOffer: PaidInvoiceReviewOffer = .none

    let invoiceId: String
    let api: APIClient
    let checkout: CheckoutCoordinator
    /// The last invoice read from the server — the single source of truth for
    /// what is payable and for what amount.
    private(set) var invoice: BusinessInvoiceDTO?

    /// Production initializer — shared API client + real PaymentSheet.
    /// `public` and parameter-free because `APIClient` is module-internal.
    public convenience init(invoiceId: String) {
        self.init(invoiceId: invoiceId, api: .shared)
    }

    /// Designated initializer. Internal (not `public`) because `APIClient` is
    /// an internal type — mirrors `MembersListViewModel`.
    init(
        invoiceId: String,
        api: APIClient = .shared,
        checkout: CheckoutCoordinator = CheckoutCoordinator()
    ) {
        self.invoiceId = invoiceId
        self.api = api
        self.checkout = checkout
    }

    public func load() async {
        await fetch(showLoading: true)
    }

    public func refresh() async {
        await fetch(showLoading: true)
    }

    /// Run the real pay → PaymentSheet → confirm sequence. The invoice is
    /// re-read from the server afterwards; the paid frame (A09.4) is whatever
    /// the backend says it is.
    public func payNow() async {
        guard let invoice, Self.isPayable(invoice.status) else {
            paymentStatus = .declined(message: Self.unpayableMessage(for: invoice))
            return
        }
        // An invoice that takes a tip asks for one first (the server's choices, none picked).
        if quote?.tipsOn == true {
            openTipSheet()
            return
        }
        paymentStatus = .paying
        let payment: PayInvoiceResponse
        do {
            // The total the payer saw goes with every pay: a changed one answers 409 QUOTE_CHANGED.
            payment = try await startPayment(PayInvoiceRequest(expectedTotalCents: quote?.totalCents))
            adultAsk = nil
        } catch let ask as InvoiceAdultConfirmNeeded {
            adultAsk = ask.message
            paymentStatus = .idle
            return
        } catch {
            adultAsk = nil
            paymentStatus = .declined(
                message: (error as? APIError)?.errorDescription
                    ?? "Couldn't start this payment. Please try again."
            )
            // A refused Pay (say, the invoice turned out to be paid already) re-reads the invoice.
            if case let .clientError(status, _) = error as? APIError, status == 400 || status == 409 {
                await fetch(showLoading: false)
            }
            return
        }
        await finishCheckout(checkout.present(payment.sheetParams))
    }

    // MARK: - Backend

    func fetch(showLoading: Bool) async {
        if showLoading { state = .loading }
        do {
            let response: BusinessInvoiceResponse = try await api.request(
                BusinessInvoicesEndpoints.receivedInvoice(id: invoiceId)
            )
            invoice = response.invoice
            quote = response.pay
            readReview(response)
            state = .loaded(Self.project(response.invoice, quote: response.pay))
        } catch {
            state = .error(
                message: (error as? APIError)?.errorDescription ?? "Couldn't load this invoice."
            )
        }
    }

    /// Payable statuses, mirroring the backend guard at
    /// `backend/services/businessMoney/invoicePayments.js` (`startPayment`).
    static func isPayable(_ status: String) -> Bool {
        ["sent", "viewed", "overdue"].contains(status)
    }

    private static func unpayableMessage(for invoice: BusinessInvoiceDTO?) -> String {
        if invoice?.isRefunded == true { return invoice?.refundNote ?? "This invoice was refunded in full." }
        return switch invoice?.status {
        case "paid": "This invoice has already been paid."
        case "void": "This invoice has been voided."
        case .none: "Couldn't load this invoice."
        default: "This invoice isn't payable yet."
        }
    }

    // MARK: - Projection

    /// Project the server's invoice onto the A09.4 frame. Every amount comes
    /// straight from the invoice's `*_cents` columns.
    /// With the server's quote, the total and the lines (sales tax, a paid
    /// tip) are the quote's.
    static func project(_ invoice: BusinessInvoiceDTO, quote: InvoicePayQuoteDTO? = nil) -> ContentDetailContent {
        let isRefunded = invoice.isRefunded
        let isPaid = invoice.status == "paid" && !isRefunded
        let isVoid = invoice.status == "void"
        let total = quote.flatMap { $0.totalText.isEmpty ? nil : $0.totalText } ?? money(invoice.totalCents)
        let businessName = invoice.askerName
        // A person's request (money loop) comes from a person, not a business.
        let isRequest = invoice.isPersonRequest

        var modules: [ContentDetailModule] = [
            .fromTo(ContentDetailFromTo(
                from: ContentDetailParty(
                    label: "From",
                    name: businessName,
                    sub: isRequest ? "Request" : "Business",
                    accent: isRequest ? .personal : .business
                ),
                to: ContentDetailParty(label: "To", name: "You", sub: "Personal", accent: .personal)
            ))
        ]
        if isPaid {
            modules.append(paidModule(invoice))
        } else if isRefunded {
            modules.append(refundedModule(invoice))
        } else if isVoid {
            modules.append(.callout(ContentDetailCallout(
                identifier: "invoice-void",
                style: .banner,
                tone: .neutral,
                icon: .xCircle,
                iconTone: .primary,
                title: voidTitle(invoice),
                subtitle: nil
            )))
        }
        modules.append(lineItemsModule(invoice, isPaid: isPaid, quote: quote, total: total))
        if isPayable(invoice.status), let noFee = noFeeModule(quote) { modules.append(noFee) }
        if let memo = invoice.memo?.trimmingCharacters(in: .whitespacesAndNewlines), !memo.isEmpty {
            modules.append(.description(ContentDetailDescription(
                title: "Note from sender",
                icon: nil,
                body: memo
            )))
        }

        return ContentDetailContent(
            kind: .invoice,
            statusPill: statusPill(invoice),
            hero: ContentDetailHero(
                title: heroTitle(invoice, businessName: businessName),
                monoId: monoId(invoice),
                priceLine: total,
                priceCaption: isPaid ? nil : "total · \(currencyCode(invoice))",
                priceTone: isPaid ? .success : .auto,
                priceTrailingLabel: isPaid ? (invoice.refund == nil ? "paid in full" : "paid") : nil,
                priceCheckDisc: isPaid
            ),
            modules: modules,
            dock: dock(invoice, total: total, isPaid: isPaid, isVoid: isVoid, asksForTip: quote?.tipsOn == true)
        )
    }

    private static func heroTitle(_ invoice: BusinessInvoiceDTO, businessName: String) -> String {
        let named = invoice.lineItems
            .map { $0.description.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        if named.count == 1, let only = named.first { return only }
        return invoice.isPersonRequest ? "Request from \(businessName)" : "Invoice from \(businessName)"
    }

    private static func monoId(_ invoice: BusinessInvoiceDTO) -> String {
        var parts = [reference(for: invoice.id)]
        if let issued = shortDate(invoice.createdAt) { parts.append("issued \(issued)") }
        if invoice.status == "paid" || invoice.isRefunded, let paid = shortDate(invoice.paidAt) {
            parts.append("paid \(paid)")
        } else if let due = shortDate(invoice.dueDate, preservingDay: true) {
            parts.append("due \(due)")
        }
        return parts.joined(separator: " · ")
    }

    private static func statusPill(_ invoice: BusinessInvoiceDTO) -> ContentDetailPill {
        if let refund = invoice.refund {
            return ContentDetailPill(label: invoice.refundLabel ?? refund.label, icon: .undo2, tone: refund == .full ? .neutral : .info)
        }
        switch invoice.status {
        case "paid":
            let suffix = shortDate(invoice.paidAt).map { " · \($0)" } ?? ""
            return ContentDetailPill(label: "Paid\(suffix)", icon: .checkCircle, tone: .success)
        case "void":
            return ContentDetailPill(label: "Voided", icon: .xCircle, tone: .error)
        case "overdue":
            let suffix = shortDate(invoice.dueDate, preservingDay: true).map { " · due \($0)" } ?? ""
            return ContentDetailPill(label: "Overdue\(suffix)", icon: .alertCircle, tone: .warning)
        case "viewed", "sent":
            if let due = shortDate(invoice.dueDate, preservingDay: true) {
                return ContentDetailPill(label: "Due \(due)", icon: .clock, tone: .info)
            }
            return ContentDetailPill(label: "Payment requested", icon: .clock, tone: .info)
        default:
            return ContentDetailPill(label: invoice.status.capitalized, icon: .clock, tone: .neutral)
        }
    }

    /// Line-item table. The server stores a unit `amount_cents` + `quantity`
    /// per row (no per-row total column), so the row total is the same
    /// multiplication RN does — the invoice's own subtotal / total are never
    /// recomputed here.
    private static func lineItemsModule(
        _ invoice: BusinessInvoiceDTO,
        isPaid: Bool,
        quote: InvoicePayQuoteDTO?,
        total: String
    ) -> ContentDetailModule {
        let rows = invoice.lineItems.enumerated().map { index, item in
            ContentDetailLineItem(
                id: "line-\(index)",
                item: item.description,
                qty: "\(item.quantity)",
                unit: money(item.amountCents),
                total: money(item.amountCents * max(item.quantity, 1))
            )
        }
        // The platform fee is deducted from the business's payout, not added
        // to what the recipient owes, so it is never shown as a charge here.
        // Subtotal only appears when it differs from the total the server is
        // billing; with the server's quote its lines (sales tax, a paid tip)
        // come straight from it.
        let fees: [ContentDetailSummaryRow]
        if let quote {
            let lines = quote.lines.filter { $0.key != "total" }
            fees = lines.count > 1 ? lines.map { ContentDetailSummaryRow(id: $0.key, label: $0.label, value: $0.text) } : []
        } else {
            fees = invoice.subtotalCents != invoice.totalCents
                ? [ContentDetailSummaryRow(id: "subtotal", label: "Subtotal", value: money(invoice.subtotalCents))]
                : []
        }
        return .lineItems(ContentDetailLineItems(
            title: "Line items",
            icon: .file,
            rows: rows,
            fees: fees,
            totalLabel: isPaid || invoice.isRefunded ? "Paid" : "Total",
            totalValue: total,
            totalTone: isPaid ? .success : .primary
        ))
    }

    static func paidSubtitle(_ invoice: BusinessInvoiceDTO) -> String? {
        shortDate(invoice.paidAt).map { "Paid on \($0)" }
    }

    // MARK: - Formatting

    /// Short, human reference for an invoice UUID — the first block, upper-cased.
    static func reference(for invoiceId: String) -> String {
        let head = invoiceId.split(separator: "-").first.map(String.init) ?? invoiceId
        return String(head.prefix(8)).uppercased()
    }

    static func currencyCode(_ invoice: BusinessInvoiceDTO) -> String {
        let raw = (invoice.currency ?? "usd").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? "USD" : raw.uppercased()
    }

    private static let centsFormatter: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.usesGroupingSeparator = true
        formatter.minimumFractionDigits = 2
        formatter.maximumFractionDigits = 2
        formatter.locale = Locale(identifier: "en_US")
        return formatter
    }()

    /// Integer cents → `"$1,284.50"`. Formatting only — no rounding or
    /// re-derivation of the server's amount.
    static func money(_ cents: Int) -> String {
        let dollars = Double(cents) / 100.0
        let plain = centsFormatter.string(from: NSNumber(value: dollars)) ?? String(format: "%.2f", dollars)
        return "$\(plain)"
    }

    private static let iso8601Fraction: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let iso8601Plain: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    private static let shortDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "MMM d"
        return formatter
    }()

    /// ISO-8601 timestamp → `"Dec 14"`; nil when the value is absent /
    /// unparseable (the caller then omits that clause entirely).
    static func shortDate(_ raw: String?, preservingDay: Bool = false) -> String? {
        guard let raw, !raw.isEmpty else { return nil }
        guard let date = iso8601Fraction.date(from: raw) ?? iso8601Plain.date(from: raw) else { return nil }
        if preservingDay {
            let calendarDate = DateFormatter()
            calendarDate.locale = .current
            calendarDate.dateFormat = "MMM d"
            calendarDate.timeZone = .gmt
            return calendarDate.string(from: date)
        }
        return shortDateFormatter.string(from: date)
    }
}
