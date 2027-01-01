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
    /// Host switches are a hint until this sheet checks access for itself.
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
    /// The booking the link is for; then a pay-link is all the sheet makes.
    public var bookingId: String?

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
    private var accessSequence = 0
    private var counterSequence = 0
    private(set) var checkedAccess = false
    private let accountSession = AuthManager.shared.requestSessionGeneration

    var currentAccount: Bool {
        api !== APIClient.shared || accountSession == AuthManager.shared.requestSessionGeneration
    }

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
        guard currentAccount, checkedAccess else { return [] }
        let payLinks = access?.switches.payLinks == true
        if bookingId != nil { return payLinks && canManage ? [.payLink] : [] }
        guard canManage else { return canReadCounter ? [.counterQR] : [] }
        if !payLinks { return [.named] }
        return canReadCounter ? BusinessSendTab.allCases : [.named, .payLink]
    }

    private var canReadCounter: Bool {
        currentAccount && checkedAccess && access?.canView == true && access?.switches.payLinks == true && bookingId == nil
    }

    public var payoutsReady: Bool {
        access?.payoutsReady ?? true
    }

    /// Unknown until the switches are read: nothing that sends shows before.
    public var canManage: Bool {
        currentAccount && checkedAccess && access?.canManage == true
    }

    /// Pay-links need a business Pantopus has verified, with a published page
    /// (the server's own words for the refusal).
    public var payLinkBlockedText: String? {
        access?.verifiedPublished == false
            ? "This needs a business Pantopus has verified, with a published page." : nil
    }

    /// Clear the old grant and its results without throwing away what the person typed
    /// or the request ID needed to retry an interrupted send.
    func invalidateAccess() {
        accessSequence += 1
        counterSequence += 1
        checkedAccess = false
        access = nil
        accessError = nil
        counterQR = nil
        counterQRError = nil
        quoteTask?.cancel()
        quote = nil
        quoteError = nil
        recipientSearchTask?.cancel()
        recipientSearchSequence += 1
        recipientOptions = []
        isSearchingRecipients = false
    }

    func accessDenied(_ error: Error) -> Bool {
        switch error as? APIError {
        case .unauthorized, .forbidden:
            invalidateAccess()
            accessError = MoneyErrorBody.message(for: error, fallback: "Check your access and try again.")
            return true
        default: return false
        }
    }

    public func load() async {
        invalidateAccess()
        guard currentAccount else { return }
        let sequence = accessSequence
        do {
            let current: BusinessMoneyAccessDTO = try await api.request(BusinessMoneyEndpoints.money(businessId: businessId))
            guard currentAccount, sequence == accessSequence, !Task.isCancelled else { return }
            access = current
            checkedAccess = true
        } catch {
            guard currentAccount, sequence == accessSequence, !Task.isCancelled else { return }
            accessError = MoneyErrorBody.message(for: error, fallback: "Couldn't load your money settings.")
            return
        }
        if !tabs.contains(tab), let first = tabs.first { tab = first }
        if tab == .named, canManage, recipient == nil { searchRecipients(immediately: true) }
        if tab == .counterQR { await loadCounterQR() }
    }

    public func select(_ next: BusinessSendTab) async {
        guard tabs.contains(next) else { return }
        counterSequence += 1
        counterQR = nil
        tab = next
        sendError = nil
        switch next {
        case .counterQR: await loadCounterQR()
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
        guard currentAccount, recipient == nil else { return }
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
            guard currentAccount, sequence == recipientSearchSequence, !accessDenied(error) else { return }
            recipientOptions = []
            isSearchingRecipients = false
            recipientSearchError = MoneyErrorBody.message(for: error, fallback: "Couldn't load recipients. Try again.")
            return
        }
        // A newer search (or a pick) supersedes this one.
        guard currentAccount, sequence == recipientSearchSequence else { return }
        recipientOptions = people
        isSearchingRecipients = false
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
            return currentAccount
        } catch {
            guard currentAccount, !accessDenied(error) else { return false }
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
        var draft = CreatePayLinkRequest(
            lineItems: items,
            taxCents: tax,
            tipsOn: offersTipsAndTax ? tipsOn : nil,
            memo: trimmedMemo,
            dueDate: dueDay,
            customerLabel: label.isEmpty ? nil : label,
            recipientEmail: email.isEmpty ? nil : email
        )
        if let bookingId, quote?.bookingId != bookingId || quote?.payoutsReady != true {
            sendError = quoteError ?? "Check the booking balance before making a link."
            scheduleQuote()
            return false
        }
        draft.bookingId = bookingId
        if pendingPayLink?.draft != draft { pendingPayLink = (draft, UUID().uuidString) }
        draft.clientRequestId = pendingPayLink?.id
        isSending = true
        defer { isSending = false }
        do {
            let made: CreatePayLinkResponse = try await api.request(
                BusinessMoneyEndpoints.createPayLink(businessId: businessId, body: draft)
            )
            pendingPayLink = nil
            guard currentAccount else { return false }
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
            guard currentAccount, !accessDenied(error) else { return false }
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
        counterSequence += 1
        let sequence = counterSequence
        counterQR = nil
        counterQRError = nil
        guard canReadCounter, tab == .counterQR else { return }
        do {
            let counter: CounterQRDTO = try await api.request(BusinessMoneyEndpoints.counterQR(businessId: businessId))
            guard currentAccount, sequence == counterSequence, !Task.isCancelled else { return }
            counterQR = counter
        } catch {
            guard currentAccount, sequence == counterSequence, !Task.isCancelled else { return }
            guard !accessDenied(error) else { return }
            counterQRError = MoneyErrorBody.message(for: error, fallback: "Couldn't load the counter QR.")
        }
    }

    func setCounterTips(_ isOn: Bool) async {
        guard !isSavingCounterTips, canManage, canReadCounter, tab == .counterQR else { return }
        let sequence = counterSequence
        isSavingCounterTips = true
        defer { isSavingCounterTips = false }
        do {
            let _: CounterQRDTO = try await api.request(
                BusinessMoneyEndpoints.updateCounterQR(businessId: businessId, tipsOn: isOn)
            )
            // Changing a setting and reading a QR use separate permissions.
            guard currentAccount, canReadCounter, tab == .counterQR else { return }
            await loadCounterQR()
        } catch {
            guard currentAccount, sequence == counterSequence else { return }
            counterQR = nil
            guard !accessDenied(error) else { return }
            counterQRError = MoneyErrorBody.message(for: error, fallback: "Couldn't change the counter QR's tip.")
        }
    }

    var counterURL: String? {
        guard canReadCounter, counterQR?.ready == true else { return nil }
        return counterQR?.url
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
