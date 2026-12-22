//
//  SchedulingQuestion.swift
//  Pantopus
//
//  "Are you sure?" before something that can't be undone, as the system's dialog. On a big screen it opens from the
//  button that asked, as iPad apps show it, instead of in the middle of the window; phones and the closed Duo ask from
//  the page, as before. A screen puts the same question in both places, and one of them asks.
//

import SwiftUI

struct SchedulingQuestion {
    enum Place {
        case page
        case button
    }

    let title: String
    var message: String?
    /// The button that does it, and the one that leaves things as they are.
    let yes: String
    let no: String
    let isAsked: Binding<Bool>
    let action: () -> Void
}

extension View {
    /// `question`, asked from this view: from the `page` on a phone and from the `button` on a big screen.
    @MainActor func asks(_ question: SchedulingQuestion, from place: SchedulingQuestion.Place) -> some View {
        let isHere = (place == .button) == WideLayout.isBigScreen
        return confirmationDialog(
            question.title,
            isPresented: Binding(
                get: { isHere && question.isAsked.wrappedValue },
                set: { if !$0 { question.isAsked.wrappedValue = false } }
            ),
            titleVisibility: .visible
        ) {
            Button(question.yes, role: .destructive) { question.action() }
            Button(question.no, role: .cancel) {}
        } message: {
            if let message = question.message { Text(message) }
        }
    }
}
