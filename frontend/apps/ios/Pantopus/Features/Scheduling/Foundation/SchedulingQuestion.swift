//
//  SchedulingQuestion.swift
//  Pantopus
//
//  "Are you sure?" before something that can't be undone, as the system's dialog, from the button that asked
//  (`DialogPlace`) instead of in the middle of the window.
//

import SwiftUI

struct SchedulingQuestion {
    let title: String
    var message: String?
    /// The button that does it, and the one that leaves things as they are.
    let yes: String
    let no: String
    let isAsked: Binding<Bool>
    let action: () -> Void
}

extension View {
    /// `question`, asked from this view: the button that asks it.
    @MainActor func asks(_ question: SchedulingQuestion) -> some View {
        modifier(AsksQuestion(question: question))
    }
}

private struct AsksQuestion: ViewModifier {
    let question: SchedulingQuestion

    func body(content: Content) -> some View {
        content
            .confirmationDialog(
                question.title,
                isPresented: question.isAsked,
                titleVisibility: .visible
            ) {
                Button(question.yes, role: .destructive) { question.action() }
                Button(question.no, role: .cancel) {}
            } message: {
                if let message = question.message { Text(message) }
            }
            // Its view went away with the question up: the next tap asks again.
            .onDisappear { if question.isAsked.wrappedValue { question.isAsked.wrappedValue = false } }
    }
}
