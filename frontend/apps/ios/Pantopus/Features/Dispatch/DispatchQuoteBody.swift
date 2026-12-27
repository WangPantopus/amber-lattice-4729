//
//  DispatchQuoteBody.swift
//  Pantopus
//
//  A business answering a private quote request (Track A Sub-Wave 2A, spec §4 2A step 5) with Wave C's own quote
//  form: the same lines, tax, deposit, time, note and last day, sent to `POST /api/dispatch/invites/:id/respond` with
//  spec §5.2's keys beside Wave C's (addendum `ta-core` D.12). The server sends the real Wave C quote to whoever asked;
//  the business learns their name only from that quote and its conversation.
//

import Foundation

/// The request a quote answers, and the one `client_request_id` a draft keeps across its retries.
@MainActor
final class DispatchQuoteTarget: Identifiable {
    let inviteId: String
    /// The business quoting (the invite's `business_id`).
    let businessId: String
    /// "For a request in Camas, WA": what the sheet says it is for.
    let forText: String
    /// The job as it was asked, for the form to show while it is priced; what the request's page shows this business.
    let job: DispatchScopeDTO?
    /// One home of a Crew Day.
    let isCrewDay: Bool
    private var pending: (body: DispatchRespondBody, id: String)?

    nonisolated var id: String {
        inviteId
    }

    init?(dispatch: DispatchDTO, actingBusinessId: String?) {
        guard let invite = dispatch.invite, let business = actingBusinessId ?? invite.businessId else { return nil }
        inviteId = invite.id
        businessId = business
        let area = dispatch.areaLabel.map { " in \($0)" } ?? ""
        forText = "For a request\(area)"
        job = dispatch.scope
        isCrewDay = (dispatch.help?.crewDay ?? invite.help?.crewDay) != nil
    }

    /// The same draft again keeps its id, so a lost answer never sends two quotes.
    func requestId(for body: DispatchRespondBody) -> String {
        if let pending, pending.body == body { return pending.id }
        let id = UUID().uuidString.lowercased()
        pending = (body, id)
        return id
    }

    func sent() {
        pending = nil
    }

    /// The fee preview for this invite: priced for the real requester on the server, so a customer Pantopus brought is
    /// priced as one (Wave C's own preview prices everyone as the business's own customer).
    func previewEndpoint(items: [CreateBusinessInvoiceLineItem], taxCents: Int?, depositCents: Int?) -> Endpoint {
        let total = items.reduce(0) { $0 + $1.amountCents * $1.quantity } + (taxCents ?? 0)
        let body = DispatchInvitePreviewBody(
            businessId: businessId,
            quoteCents: total,
            depositCents: depositCents,
            taxCents: taxCents,
            lineItems: items
        )
        return DispatchEndpoints.invitePreview(inviteId: inviteId, body: body)
    }
}

enum DispatchQuoteBody {
    /// The respond body for the form's draft, or the sentence to show.
    @MainActor
    static func make(from form: QuoteSendViewModel, target: DispatchQuoteTarget) -> Result<DispatchRespondBody, DraftError> {
        do {
            let items = try QuoteDraft.items(form.lines).get()
            let depositCents = try QuoteDraft.amount(form.has(.deposit) ? form.depositText : "", named: "deposit").get()
            let taxCents = try QuoteDraft.amount(form.has(.tax) ? form.taxText : "", named: "sales tax").get()
            // The frozen body names the whole price: the lines and the tax the form already holds.
            let total = items.reduce(0) { $0 + $1.amountCents * $1.quantity } + (taxCents ?? 0)
            let words = form.has(.note) ? form.note.trimmingCharacters(in: .whitespacesAndNewlines) : ""
            var window: DispatchRespondBody.Window?
            if form.has(.when) {
                // A time with no length is an hour long, as the quote card shows it.
                let end = form.startAt.addingTimeInterval(TimeInterval((form.duration ?? 60) * 60))
                window = DispatchRespondBody.Window(startAt: QuoteTime.text(form.startAt), endAt: QuoteTime.text(end))
            }
            return .success(DispatchRespondBody(
                action: "quote",
                businessId: target.businessId,
                quoteCents: total,
                depositCents: depositCents,
                quoteScopeNotes: words.isEmpty ? nil : String(words.prefix(1000)),
                proposedWindow: window,
                lineItems: items,
                taxCents: taxCents,
                expiresAt: form.has(.goodUntil) ? QuoteTime.dayText(form.goodUntil, in: form.timeZone) : nil
            ))
        } catch {
            return .failure(error)
        }
    }
}

extension Result where Failure == DraftError {
    /// The sentence a refused draft shows.
    var problem: String? {
        if case let .failure(error) = self { return error.message }
        return nil
    }
}
