//
//  QuoteBillViewModel.swift
//  Pantopus
//
//  The final bill from an accepted quote (business Wave C), already filled in
//  by the server (`…/bill/preview`): what is left to pay. The business may add
//  a line, sales tax, a due date, or turn tips off, and the server answers the
//  bill again. One `client_request_id` goes with a bill across its retries.
//

import Foundation
import Observation

@Observable
@MainActor
final class QuoteBillViewModel: Identifiable {
    enum Extra: String, CaseIterable, Identifiable {
        case tax
        case dueDate

        var id: String {
            rawValue
        }

        var label: String {
            switch self {
            case .tax: "Sales tax"
            case .dueDate: "Due date"
            }
        }
    }

    let businessId: String
    let card: BusinessQuoteCardDTO

    // MARK: What the business adds

    var extraLines: [QuoteDraftLine] = []
    private(set) var extras: Set<Extra> = []
    var taxText = ""
    var dueDate: Date
    /// Nil until touched: the server's own choice.
    private(set) var tipsChoice: Bool?

    // MARK: The server's answers

    private(set) var preview: BusinessQuoteBillPreviewResponse?
    private(set) var isPreviewing = true
    private(set) var previewError: String?
    private(set) var isSending = false
    private(set) var sendError: String?

    let offersTax: Bool
    private let api: APIClient
    @ObservationIgnored private var previewTask: Task<Void, Never>?
    @ObservationIgnored private var pending: (draft: BusinessQuoteBillRequest, id: String)?

    init(businessId: String, card: BusinessQuoteCardDTO, offersTax: Bool, api: APIClient = .shared) {
        self.businessId = businessId
        self.card = card
        self.offersTax = offersTax
        self.api = api
        dueDate = Calendar.current.date(byAdding: .day, value: 14, to: Date()) ?? Date()
    }

    // MARK: - The draft

    var tipsOn: Bool {
        tipsChoice ?? preview?.bill.tipsOn ?? false
    }

    func setTips(_ on: Bool) {
        tipsChoice = on
    }

    /// Nothing was added to the bill yet: closing loses nothing.
    var hasNothingTyped: Bool {
        taxText.isEmpty && extraLines.allSatisfy { $0.what.isEmpty && $0.price.isEmpty }
    }

    var payoutsReady: Bool {
        preview?.payoutsReady ?? true
    }

    func addLine() {
        guard extraLines.count < 10 else { return }
        extraLines.append(QuoteDraftLine())
    }

    func removeLine(_ id: UUID) {
        extraLines.removeAll { $0.id == id }
    }

    var offeredExtras: [Extra] {
        Extra.allCases.filter { !extras.contains($0) && ($0 != .tax || offersTax) }
    }

    func has(_ extra: Extra) -> Bool {
        extras.contains(extra)
    }

    func add(_ extra: Extra) {
        extras.insert(extra)
        // The quote's own tax is where it starts.
        if extra == .tax, taxText.isEmpty, let cents = preview?.bill.taxCents, cents > 0 { taxText = QuoteDraft.typed(cents) }
    }

    func remove(_ extra: Extra) {
        extras.remove(extra)
        if extra == .tax { taxText = "" }
    }

    /// The tax typed, zero included; nil leaves it as the quote had it.
    private func tax() throws -> Int? {
        guard extras.contains(.tax) else { return nil }
        return try QuoteDraft.amount(taxText, named: "sales tax").get() ?? 0
    }

    private func body(lines: [CreateBusinessInvoiceLineItem], tax: Int?) -> BusinessQuoteBillRequest {
        BusinessQuoteBillRequest(
            extraLines: lines.isEmpty ? nil : lines,
            taxCents: tax,
            tipsOn: tipsChoice,
            dueDate: extras.contains(.dueDate) ? BusinessMoneyFormat.apiDay(dueDate) : nil
        )
    }

    // MARK: - The bill as it would be sent

    /// Changes whenever something the bill depends on changes.
    var previewInput: String {
        let typed = extraLines.map { "\($0.what)|\($0.price)" }.joined(separator: ";")
        return "\(typed)#\(extras.contains(.tax) ? taxText : "-")#\(tipsChoice.map { "\($0)" } ?? "")"
    }

    func schedulePreview() {
        previewTask?.cancel()
        let body = body(lines: QuoteDraft.pricedItems(extraLines), tax: try? tax())
        let isFirst = preview == nil
        isPreviewing = true
        previewTask = Task { [weak self, api, businessId, card] in
            do {
                if !isFirst { try await Task.sleep(for: .milliseconds(300)) }
                let answer: BusinessQuoteBillPreviewResponse = try await api.request(
                    BusinessQuotesEndpoints.billPreview(businessId: businessId, id: card.id, body: body)
                )
                guard !Task.isCancelled, let self else { return }
                preview = answer
                previewError = nil
                isPreviewing = false
            } catch {
                guard !Task.isCancelled, let self else { return }
                preview = nil
                previewError = MoneyErrorBody.message(for: error, fallback: "Couldn't work out this bill. Try again.")
                isPreviewing = false
            }
        }
    }

    // MARK: - Sending

    /// `POST …/bill`. The quote's card with the bill on it, or nil when it stays (the sentence is in `sendError`).
    func send() async -> BusinessQuoteCardDTO? {
        guard !isSending, preview != nil else { return nil }
        sendError = nil
        let draft: BusinessQuoteBillRequest
        do {
            draft = try body(lines: QuoteDraft.items(extraLines).get(), tax: tax())
        } catch {
            sendError = (error as? DraftError)?.message ?? "Check this bill and try again."
            return nil
        }
        if pending?.draft != draft { pending = (draft, UUID().uuidString.lowercased()) }
        guard let requestId = pending?.id else { return nil }
        var request = draft
        request.clientRequestId = requestId
        isSending = true
        defer { isSending = false }
        do {
            let answer: BusinessQuoteCardResponse = try await api.request(
                BusinessQuotesEndpoints.bill(businessId: businessId, id: card.id, body: request)
            )
            pending = nil
            return answer.card
        } catch {
            sendError = MoneyErrorBody.message(for: error, fallback: "Couldn't send this bill. Try again.")
            return nil
        }
    }
}
