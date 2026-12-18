//
//  InviteeManageBookingViewModel+QuoteJob.swift
//  Pantopus
//
//  A quote's visit on its customer's booking page (business Wave C follow-up,
//  decision 1): once the business unscheduled it, the job is still on, and the
//  customer can call the job off and get the deposit back. The server says
//  every word (`quote_job`); the page is read again after.
//

import Foundation

extension InviteeManageBookingViewModel {
    /// The job behind a quote's visit; nil on any other booking.
    var quoteJob: ManageQuoteJobDTO? {
        response?.quoteJob
    }

    /// Calls the job off. A refund that hasn't gone through yet can be tried again; it is never made twice.
    func cancelQuoteJob() async {
        guard let job = quoteJob, job.cancelJob, !cancellingJob else { return }
        cancellingJob = true
        quoteJobRefusal = nil
        defer { cancellingJob = false }
        // Said after the page is read again, so that read doesn't take it away.
        var said: QuoteJobRefusal?
        do {
            _ = try await APIClient.shared.request(ServiceBookingEndpoints.cancelQuoteJob(quoteId: job.quoteId), as: JSONValue.self)
        } catch {
            let body: String? = switch error as? APIError {
            case let .clientError(_, message): message
            case let .server(_, text): text
            default: nil
            }
            let refusal = body.flatMap { try? JSONDecoder().decode(QuoteRouteRefusal.self, from: Data($0.utf8)) }
            said = QuoteJobRefusal(
                text: refusal?.error ?? (error as? APIError)?.errorDescription ?? "Couldn't cancel this job. Try again.",
                supportUrl: refusal?.supportUrl.flatMap(URL.init(string:)),
                triesAgain: refusal?.code == "refund_pending"
            )
        }
        await reread()
        quoteJobRefusal = said
    }
}

/// Cancel job didn't go through: the server's sentence, where "Contact Pantopus support" goes, and whether trying again
/// is offered (a refund that hasn't gone through yet).
struct QuoteJobRefusal: Equatable {
    let text: String
    let supportUrl: URL?
    let triesAgain: Bool
}
