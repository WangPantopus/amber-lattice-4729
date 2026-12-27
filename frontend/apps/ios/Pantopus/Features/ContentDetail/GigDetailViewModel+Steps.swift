//
//  GigDetailViewModel+Steps.swift
//  Pantopus
//
//  Steps on a task that has started, in the server's words and the same as on the website: a problem with
//  work marked done, and ending it by agreement. Each reads the page again, also after a refusal: the task
//  may have moved on meanwhile.
//

import Foundation

extension GigDetailViewModel {
    enum StepOutcome: Equatable {
        /// `over`: the task has ended with it.
        case done(over: Bool)
        case failed(String)
    }

    /// The poster of work marked done, until it is confirmed.
    var canReportProblem: Bool {
        viewerIsOwner && rawGig?.status?.lowercased() == "completed" && (rawGig?.ownerConfirmedAt ?? "").isEmpty
    }

    var problemIsReported: Bool {
        rawGig?.words?.problemAt != nil
    }

    /// "You get $34.00 after the fee."
    var payoutLine: String? {
        guard let cents = helperPayment?.amountToPayee, cents > 0 else { return nil }
        return "You get \(GigPaymentCard.centsLabel(cents)) after the fee."
    }

    /// "Report a problem": the three days stop, and support answers by email.
    func reportProblem(_ message: String) async -> StepOutcome {
        await step(GigTaskStepsEndpoints.reportProblem(gigId: gigId, message: message))
    }

    func suggestEnding(reason: String, note: String?) async -> StepOutcome {
        await step(GigTaskStepsEndpoints.suggestEnding(gigId: gigId, reason: reason, note: note))
    }

    /// `answer`: agree, decline or withdraw.
    func answerEnding(_ answer: String) async -> StepOutcome {
        await step(GigTaskStepsEndpoints.answerEnding(gigId: gigId, answer: answer))
    }

    /// A new time for a booked task: the helper answers, and the old time stands until they say yes.
    func suggestNewTime(_ start: Date, note: String?) async -> StepOutcome {
        await step(GigTaskStepsEndpoints.suggestNewTime(gigId: gigId, start: ISO8601DateFormatter().string(from: start), note: note))
    }

    /// `answer`: yes, no or withdraw.
    func answerNewTime(_ answer: String) async -> StepOutcome {
        guard let id = rawGig?.words?.newTime?.id else { return .failed("This suggestion is over. The task stays as it was.") }
        return await step(GigTaskStepsEndpoints.answerNewTime(gigId: gigId, id: id, answer: answer))
    }

    private func step(_ endpoint: Endpoint) async -> StepOutcome {
        let outcome: StepOutcome
        do {
            let response: GigStepResponse = try await api.request(endpoint)
            outcome = .done(over: response.gig?.status == "cancelled")
        } catch {
            outcome = .failed((error as? APIError)?.errorDescription ?? "That didn’t go out. Please try again.")
        }
        await refreshSilently()
        return outcome
    }

    static func newTimeWords(_ answer: String) -> String {
        switch answer {
        case "yes": "The new time counts for both of you."
        case "no": "They read that you can’t then."
        default: "Taken back."
        }
    }

    static func answeredWords(_ answer: String, over: Bool) -> String {
        switch answer {
        case "agree": over ? "The task has ended. Both of you are told." : "Saved. The task ends in a moment."
        case "decline": "Saved. Support looks at it."
        default: "Taken back. The task goes on."
        }
    }
}
