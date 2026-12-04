//
//  BusinessSendViewModel.swift
//  Pantopus
//
//  The draft behind the "Send" sheet (`CreateBusinessInvoiceSheet`): one of
//  three ways to get paid — a named invoice to a person the business knows
//  (`POST …/invoices`), a pay-link that can be emailed or shared
//  (`POST …/pay-links`), or the counter QR (`GET`/`PATCH …/counter-qr`).
//  Dollars typed into the line items, the tax field and nothing else become
//  integer cents only here, at the API boundary, by parsing the text. The
//  server totals the draft and answers every amount the screens show; each
//  draft keeps one `client_request_id` across its retries.
//

import Foundation
import Observation

/// The sheet's three tabs.
public enum BusinessSendTab: String, CaseIterable, Identifiable, Sendable {
    case named
    case payLink
    case counterQR

    public var id: String {
        rawValue
    }

    public var label: String {
        switch self {
        case .named: "Named customer"
        case .payLink: "Pay-link"
        case .counterQR: "Counter QR"
        }
    }
}

/// A pay-link the server just made, with what to say about its email.
public struct MadePayLink: Sendable, Hashable {
    public let url: String
    public let totalText: String
    /// Set when the link wasn't emailed (opted out, too many, no email).
    public let emailNote: String?
    public let emailed: Bool
}

@Observable
@MainActor
public final class BusinessSendViewModel {
    public let businessId: String
    /// The hub's switches; read here when the host didn't pass them.
    public private(set) var access: BusinessMoneyAccessDTO?
    public private(set) var accessError: String?
    public var tab: BusinessSendTab

    // MARK: Shared draft

    public var lineItems: [InvoiceLineItemDraft] = [InvoiceLineItemDraft()]
    /// Dollars as typed; empty means no tax line.
    public var taxText: String = ""
    public var tipsOn = false
    public var hasDueDate = false
    public var dueDate: Date = Calendar.current.date(byAdding: .day, value: 14, to: Date()) ?? Date()
    public var memo: String = ""

    // MARK: Named customer

    public private(set) var recipient: InvoiceRecipientDTO?
    public var recipientQuery: String = ""
    public private(set) var recipientOptions: [InvoiceRecipientDTO] = []
    public private(set) var isSearchingRecipients = false
    public private(set) var recipientSearchError: String?

    // MARK: Pay-link

    /// The staff's own note of who it is for.
    public var customerLabel: String = ""
    public var recipientEmail: String = ""
    public private(set) var madePayLink: MadePayLink?

    // MARK: Counter QR

    public private(set) var counterQR: CounterQRDTO?
    public private(set) var counterQRError: String?
    public private(set) var isSavingCounterTips = false

    // MARK: Sending

    public private(set) var isSending = false
    public private(set) var sendError: String?

    // MARK: What the money is (money loop, step 2)

    /// The server's quote for the draft as typed: what the customer pays, what
    /// Pantopus keeps and why, the card fee, what you get, when it is paid
    /// out. Nil until the draft has an amount; never computed here.
    public internal(set) var quote: MoneySendQuoteDTO?
    public internal(set) var quoteError: String?
    var quoteTask: Task<Void, Never>?

    let api: APIClient
    private var recipientSearchTask: Task<Void, Never>?
    private var recipientSearchSequence = 0
    /// A retry of the same draft (a lost reply, a second tap) keeps its
    /// request id, so the server answers with what it already made.
    private var pendingInvoice: (draft: CreateBusinessInvoiceRequest, id: String)?
    private var pendingPayLink: (draft: CreatePayLinkRequest, id: String)?

    public convenience init(
        businessId: String,
        access: BusinessMoneyAccessDTO? = nil,
        tab: BusinessSendTab = .named,
        recipient: InvoiceRecipientDTO? = nil
    ) {
        self.init(businessId: businessId, api: .shared, access: access, tab: tab, recipient: recipient)
    }

    init(
        businessId: String,
        api: APIClient,
        access: BusinessMoneyAccessDTO? = nil,
        tab: BusinessSendTab = .named,
        recipient: InvoiceRecipientDTO? = nil
    ) {
        self.businessId = businessId
        self.api = api
        self.access = access
        self.tab = tab
        self.recipient = recipient
    }

    // MARK: - What the sheet offers

    /// Sending (an invoice, a pay-link) needs `finance.manage`; without it a
    /// team member only sees the counter QR, and only while pay-links are on.
    public var tabs: [BusinessSendTab] {
        let payLinks = access?.switches.payLinks == true
        guard canManage else { return payLinks ? [.counterQR] : [] }
        return payLinks ? BusinessSendTab.allCases : [.named]
    }

    /// Tips and a tax line follow the business's tips switch.
    public var offersTipsAndTax: Bool {
        access?.switches.invoiceTips == true
    }

    public var payoutsReady: Bool {
        access?.payoutsReady ?? true
    }

    /// Unknown until the switches are read: nothing that sends shows before.
    public var canManage: Bool {
        access?.canManage ?? false
    }

    /// Pay-links need a business Pantopus has verified, with a published page
    /// (the server's own words for the refusal).
    public var payLinkBlockedText: String? {
        access?.verifiedPublished == false
            ? "This needs a business Pantopus has verified, with a published page." : nil
    }

    /// Reads the switches when the host had none, then the counter QR if
    /// that tab is open.
    public func load() async {
        if access == nil {
            do {
                access = try await api.request(BusinessMoneyEndpoints.money(businessId: businessId))
                accessError = nil
            } catch {
                accessError = MoneyErrorBody.message(for: error, fallback: "Couldn't load your money settings.")
            }
        }
        if !tabs.contains(tab), let first = tabs.first { tab = first }
        if tab == .named, recipient == nil { searchRecipients(immediately: true) }
        if tab == .counterQR { await loadCounterQR() }
    }

    public func select(_ next: BusinessSendTab) async {
        tab = next
        sendError = nil
        switch next {
        case .counterQR where counterQR == nil: await loadCounterQR()
        case .named where recipient == nil && recipientOptions.isEmpty: searchRecipients(immediately: true)
        default: break
        }
    }

    // MARK: - Line items

    public func addLineItem() {
        guard lineItems.count < 50 else { return }
        lineItems.append(InvoiceLineItemDraft())
    }

    public func removeLineItem(id: UUID) {
        guard lineItems.count > 1 else { return }
        lineItems.removeAll { $0.id == id }
    }

    // MARK: - Recipient

    /// Suggestions as the tab opens, then matches as the owner types (250 ms).
    public func searchRecipients(immediately: Bool = false) {
        recipientSearchTask?.cancel()
        guard recipient == nil else { return }
        recipientSearchSequence += 1
        let sequence = recipientSearchSequence
        let query = recipientQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        recipientSearchError = nil
        isSearchingRecipients = true
        recipientSearchTask = Task { [weak self] in
            if !immediately {
                do {
                    try await Task.sleep(nanoseconds: 250_000_000)
                } catch {
                    return
                }
            }
            await self?.runRecipientSearch(query, sequence: sequence)
        }
    }

    public func selectRecipient(_ person: InvoiceRecipientDTO) {
        recipientSearchTask?.cancel()
        recipientSearchSequence += 1
        isSearchingRecipients = false
        recipient = person
        sendError = nil
    }

    public func clearRecipient() {
        recipient = nil
        searchRecipients(immediately: true)
    }

    private func runRecipientSearch(_ query: String, sequence: Int) async {
        let people: [InvoiceRecipientDTO]
        do {
            people = try await api.request(
                BusinessFinanceEndpoints.invoiceRecipients(businessId: businessId, query: query),
                as: InvoiceRecipientsResponse.self
            ).people
        } catch {
            guard sequence == recipientSearchSequence else { return }
            recipientOptions = []
            isSearchingRecipients = false
            recipientSearchError = MoneyErrorBody.message(for: error, fallback: "Couldn't load recipients. Try again.")
            return
        }
        // A newer search (or a pick) supersedes this one.
        guard sequence == recipientSearchSequence else { return }
        recipientOptions = people
        isSearchingRecipients = false
    }

    // MARK: - Parsing the draft

    /// The typed lines as integer cents, or an error sentence.
    /// The quote reads the amounts before a description is typed.
    func parsedLineItems(allowingBlankDescriptions: Bool = false) -> Result<[CreateBusinessInvoiceLineItem], DraftError> {
        var parsed: [CreateBusinessInvoiceLineItem] = []
        for (index, item) in lineItems.enumerated() {
            var description = item.description.trimmingCharacters(in: .whitespacesAndNewlines)
            if allowingBlankDescriptions, description.isEmpty { description = "Line \(index + 1)" }
            let amount = item.amount.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !description.isEmpty, !amount.isEmpty else {
                return .failure(DraftError("Complete the description and amount for line \(index + 1), or remove it."))
            }
            guard let cents = BusinessMoneyFormat.cents(fromDollars: amount) else {
                return .failure(DraftError("Enter the amount for line \(index + 1) like 125.50, with at most two decimals."))
            }
            guard let quantity = Int(item.quantity.trimmingCharacters(in: .whitespacesAndNewlines)),
                  (1...10000).contains(quantity)
            else {
                return .failure(DraftError("Quantity for line \(index + 1) must be a whole number from 1 to 10,000."))
            }
            parsed.append(CreateBusinessInvoiceLineItem(description: description, amountCents: cents, quantity: quantity))
        }
        return parsed.isEmpty ? .failure(DraftError("At least one line item is required")) : .success(parsed)
    }

    /// The tax line in cents; nil when blank. Fails on an unreadable amount.
    func parsedTax() -> Result<Int?, DraftError> {
        guard offersTipsAndTax else { return .success(nil) }
        let text = taxText.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return .success(nil) }
        if text.range(of: #"^\$?0+([.,]0{0,2})?$"#, options: .regularExpression) != nil { return .success(nil) }
        guard let cents = BusinessMoneyFormat.cents(fromDollars: text) else {
            return .failure(DraftError("Enter the sales tax as an amount like 4.30, or leave it empty."))
        }
        return .success(cents)
    }

    private var trimmedMemo: String? {
        let note = memo.trimmingCharacters(in: .whitespacesAndNewlines)
        return note.isEmpty ? nil : note
    }

    private var dueDay: String? {
        hasDueDate ? BusinessMoneyFormat.apiDay(dueDate) : nil
    }

    // MARK: - Send a named invoice

    /// `POST …/invoices`. True when the invoice was sent (the sheet closes).
    @discardableResult
    public func sendInvoice() async -> Bool {
        guard !isSending, canManage else { return false }
        sendError = nil
        guard let recipientId = recipient?.id else {
            sendError = "Choose who to invoice"
            return false
        }
        let items: [CreateBusinessInvoiceLineItem]
        let tax: Int?
        switch (parsedLineItems(), parsedTax()) {
        case let (.failure(error), _), let (_, .failure(error)):
            sendError = error.message
            return false
        case let (.success(parsedItems), .success(parsedTax)):
            items = parsedItems
            tax = parsedTax
        }
        let draft = CreateBusinessInvoiceRequest(
            recipientUserId: recipientId,
            lineItems: items,
            dueDate: dueDay,
            memo: trimmedMemo,
            tipsOn: offersTipsAndTax ? tipsOn : nil,
            taxCents: tax
        )
        if pendingInvoice?.draft != draft { pendingInvoice = (draft, UUID().uuidString) }
        guard let requestId = pendingInvoice?.id else { return false }
        isSending = true
        defer { isSending = false }
        do {
            _ = try await api.request(
                BusinessFinanceEndpoints.createInvoice(businessId: businessId, body: draft.with(clientRequestId: requestId)),
                as: BusinessInvoiceResponse.self
            )
            pendingInvoice = nil
            return true
        } catch {
            sendError = MoneyErrorBody.message(for: error, fallback: "Failed to create invoice")
            return false
        }
    }
}

public extension BusinessSendViewModel {
    // MARK: - Make a pay-link

    /// `POST …/pay-links`. True when the link was made (the sheet then shows it).
    @discardableResult
    func makePayLink() async -> Bool {
        guard !isSending, canManage else { return false }
        sendError = nil
        if let blocked = payLinkBlockedText {
            sendError = blocked
            return false
        }
        let items: [CreateBusinessInvoiceLineItem]
        let tax: Int?
        switch (parsedLineItems(), parsedTax()) {
        case let (.failure(error), _), let (_, .failure(error)):
            sendError = error.message
            return false
        case let (.success(parsedItems), .success(parsedTax)):
            items = parsedItems
            tax = parsedTax
        }
        let label = customerLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let email = recipientEmail.trimmingCharacters(in: .whitespacesAndNewlines)
        let draft = CreatePayLinkRequest(
            lineItems: items,
            taxCents: tax,
            tipsOn: offersTipsAndTax ? tipsOn : nil,
            memo: trimmedMemo,
            dueDate: dueDay,
            customerLabel: label.isEmpty ? nil : label,
            recipientEmail: email.isEmpty ? nil : email
        )
        if pendingPayLink?.draft != draft { pendingPayLink = (draft, UUID().uuidString) }
        guard let requestId = pendingPayLink?.id else { return false }
        isSending = true
        defer { isSending = false }
        do {
            let made: CreatePayLinkResponse = try await api.request(
                BusinessMoneyEndpoints.createPayLink(
                    businessId: businessId,
                    body: CreatePayLinkRequest(
                        lineItems: draft.lineItems,
                        taxCents: draft.taxCents,
                        tipsOn: draft.tipsOn,
                        memo: draft.memo,
                        dueDate: draft.dueDate,
                        customerLabel: draft.customerLabel,
                        recipientEmail: draft.recipientEmail,
                        clientRequestId: requestId
                    )
                )
            )
            pendingPayLink = nil
            guard let url = made.invoice.payLinkUrl else {
                sendError = "The link was made but has no address yet. Find it under Invoices & links."
                return false
            }
            let wasEmailed = made.email?.sent == true
            madePayLink = MadePayLink(
                url: url,
                totalText: BusinessMoneyFormat.money(made.invoice.totalCents),
                emailNote: wasEmailed ? nil : made.email?.text,
                emailed: wasEmailed
            )
            return true
        } catch {
            sendError = MoneyErrorBody.message(for: error, fallback: "Failed to make the payment link")
            return false
        }
    }

    /// Clears the draft for another link after one was made.
    func startAnotherPayLink() {
        madePayLink = nil
        lineItems = [InvoiceLineItemDraft()]
        taxText = ""
        tipsOn = false
        hasDueDate = false
        memo = ""
        customerLabel = ""
        recipientEmail = ""
        sendError = nil
    }

    // MARK: - Counter QR

    func loadCounterQR() async {
        counterQRError = nil
        do {
            counterQR = try await api.request(BusinessMoneyEndpoints.counterQR(businessId: businessId))
        } catch {
            counterQRError = MoneyErrorBody.message(for: error, fallback: "Couldn't load the counter QR.")
        }
    }

    /// `PATCH …/counter-qr { tips_on }` (it answers `{ tips_on }`), then the
    /// counter QR is read again, so the switch shows the server's state.
    func setCounterTips(_ isOn: Bool) async {
        guard !isSavingCounterTips, canManage else { return }
        isSavingCounterTips = true
        defer { isSavingCounterTips = false }
        do {
            let answer: CounterQRDTO = try await api.request(
                BusinessMoneyEndpoints.updateCounterQR(businessId: businessId, tipsOn: isOn)
            )
            // The full counter QR, unless the business has no username yet.
            if answer.url != nil {
                counterQR = answer
                counterQRError = nil
            } else {
                await loadCounterQR()
            }
        } catch {
            await loadCounterQR()
            counterQRError = MoneyErrorBody.message(for: error, fallback: "Couldn't change the counter QR's tip.")
        }
    }

    /// The counter QR's address: the server's counter read, else the hub's.
    var counterURL: String? {
        counterQR?.url ?? access?.counterQrUrl
    }
}

/// Presented with `.sheet(item:)`: one sheet per draft.
extension BusinessSendViewModel: Identifiable {}

private extension CreateBusinessInvoiceRequest {
    /// The same draft with its request id.
    func with(clientRequestId: String) -> CreateBusinessInvoiceRequest {
        CreateBusinessInvoiceRequest(
            recipientUserId: recipientUserId,
            gigId: gigId,
            lineItems: lineItems,
            dueDate: dueDate,
            memo: memo,
            clientRequestId: clientRequestId,
            tipsOn: tipsOn,
            taxCents: taxCents
        )
    }
}

struct DraftError: Error {
    let message: String

    init(_ message: String) {
        self.message = message
    }
}
