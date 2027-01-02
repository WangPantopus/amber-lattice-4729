//
//  LocalRequestTarget.swift
//  Pantopus
//
//  A business answering a local request with its own quote form: the same lines, tax, deposit, time, note and last day,
//  priced and sent through the request (`LocalRequestEndpoints`). The server knows who posted the task and doesn't say, and
//  keeps one quote for a business and a task.
//

import Foundation
import Observation

/// The local request a quote answers.
@Observable
@MainActor
final class LocalRequestTarget {
    let lead: LocalRequestDTO
    /// Nothing can be sent for it any more, and why: its form closes.
    private(set) var over: String?

    init(_ lead: LocalRequestDTO) {
        self.lead = lead
    }

    fileprivate func end(_ words: String?) {
        over = words ?? "This request is no longer open."
    }
}

extension QuoteSendViewModel {
    static func answering(_ lead: LocalRequestDTO, businessId: String) -> QuoteSendViewModel {
        // Sales tax stays off, as in a chat whose business settings aren't read.
        let form = QuoteSendViewModel(businessId: businessId, customer: nil, offersTax: false)
        form.localRequest = LocalRequestTarget(lead)
        return form
    }

    /// What the form says it is for.
    var forText: String {
        localRequest.map { "For \($0.lead.title)" } ?? dispatch?.forText ?? "For \(customer?.name ?? "your customer")"
    }

    /// Whom the quote names; a local request's customer is the server's to know.
    var customerId: String? {
        localRequest == nil ? customer?.id : ""
    }

    /// The preview for whoever the quote is for: a request's is priced for the person who asked.
    func previewEndpoint(_ body: BusinessQuotePreviewRequest) -> Endpoint {
        if let localRequest {
            return LocalRequestEndpoints.quotePreview(businessId: businessId, taskId: localRequest.lead.id, body: body)
        }
        return dispatch?.previewEndpoint(items: body.lineItems, taxCents: body.taxCents, depositCents: body.depositCents)
            ?? BusinessQuotesEndpoints.preview(businessId: businessId, body: body)
    }

    /// Where the draft goes. To a local request, with the fee that was shown.
    func sendEndpoint(_ body: SendBusinessQuoteRequest) -> Endpoint {
        guard let localRequest else { return BusinessQuotesEndpoints.send(businessId: businessId, body: body) }
        return LocalRequestEndpoints.quote(
            businessId: businessId,
            taskId: localRequest.lead.id,
            body: LocalRequestQuote(body, feeBasis: preview?.feeBasis ?? "")
        )
    }

    /// Why a local request's quote can't go out yet: what the business gets for it isn't on the form.
    var unpriced: String? {
        guard localRequest != nil, isPreviewing || preview?.feeBasis == nil else { return nil }
        return previewError ?? "We\u{2019}re still working out what you get. Try again in a moment."
    }

    /// A refusal that changes more than the sentence under the button.
    func heed(_ error: any Error) {
        guard let localRequest, let refusal = MoneyErrorBody.from(error) else { return }
        switch refusal.code {
        case "REQUEST_CLOSED", "QUOTE_REQUEST_REUSED": localRequest.end(refusal.error)
        // What the business gets changed: shown again before it is sent.
        case "QUOTE_TERMS_CHANGED": schedulePreview()
        default: break
        }
    }
}
