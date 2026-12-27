//
//  PlanScreenViewModel+Cancel.swift
//  Pantopus
//
//  The host calls a plan off, or one date of a repeating one. Where a café has a table for it, "Let the table go too?" comes
//  before the next date's screen opens in place of this one (contract 15, section 6.3).
//

import Foundation

extension PlanScreenViewModel {
    /// `keepRepeating`: a repeating plan's date only ("Skip Thursday", "Cancel this date"); the date the server
    /// posts in its place opens next. Without it a repeating plan stops repeating too.
    func cancelPlan(note: String?, keepRepeating: Bool = false) async -> Bool {
        var next: String?
        var question: TableQuestionDTO?
        let wasLast = card.map { $0.isRepeating && !$0.seriesGoesOn } ?? false
        let done = await perform {
            let reply: PlanCancelResponse = try await api.request(PlansEndpoints.cancel(
                id: planId,
                note: note,
                keepRepeating: keepRepeating
            ))
            (next, question) = (reply.nextPlanId, reply.tableQuestion)
            await load()
        }
        guard done else { return false }
        if !keepRepeating {
            notice = "Plan cancelled. Everyone has been told."
        } else if next == nil {
            notice = wasLast ? PlanRepeatCopy.lastDateToast : PlanRepeatCopy.notPostedToast
        }
        guard question?.letsGo != nil else {
            // The next date's screen opens at once and says it (PlanScreen.openNext).
            if keepRepeating, let next { nextPlanId = next }
            return true
        }
        nextAfterTable = keepRepeating ? next : nil
        Task {
            // Over the plan, once the sheet or the question this came from has closed.
            try? await Task.sleep(for: .milliseconds(700))
            tableQuestion = question
        }
        return true
    }

    func tableAnswered() {
        guard let next = nextAfterTable else { return }
        nextAfterTable = nil
        nextPlanId = next
    }
}
