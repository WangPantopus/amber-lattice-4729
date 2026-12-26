//
//  LearningInCare.swift
//  Pantopus
//
//  What learning adds to "Taken care of" (`docs/product/deal-agent/10-learning-contract.md`, sections 3, 4 and 8): a suggestion after
//  "Coming up", the question about something finished in "Done today", and the week behind at its end. None of it is a notification,
//  and nothing is counted when it isn't answered.
//

import SwiftUI

struct LearningInCare: View {
    enum Part {
        case suggestion, done
    }

    let block: LearningBlock?
    let part: Part
    /// Something was saved: what to say.
    let onSaid: (String) -> Void
    /// The page isn't as the server has it any more.
    let onRead: () -> Void
    let onOpen: (String) -> Void
    /// "Repeat this": opens its sheet.
    let onRepeat: (LearningAgain.Repeat) -> Void

    var body: some View {
        switch part {
        case .suggestion:
            if let suggestion = block?.suggestion {
                SuggestionCard(suggestion: suggestion) { answer in
                    onSaid(LearningWords.said(after: answer))
                    onRead()
                } onStale: {
                    onRead()
                }
                .padding(.top, Spacing.s5)
            }
        case .done:
            if let question = block?.again {
                AgainCard(question: question, onOpen: onOpen, onRepeat: onRepeat, onGone: onRead)
                    .padding(.top, Spacing.s3)
            }
            if let week = block?.week {
                WeekBehind(week: week, onOpen: onOpen)
                    .padding(.top, Spacing.s3)
            }
        }
    }
}
