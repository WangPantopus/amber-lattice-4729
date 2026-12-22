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
        modifier(AsksQuestion(question: question, place: place))
    }
}

/// Where a question opens is settled when it is asked, and it stays there until it is answered: folding the Duo with
/// the question up would otherwise close it in one place while opening it in the other, and could lose it.
private struct AsksQuestion: ViewModifier {
    let question: SchedulingQuestion
    let place: SchedulingQuestion.Place
    @State private var isOpen = false

    func body(content: Content) -> some View {
        content
            .confirmationDialog(
                question.title,
                isPresented: Binding(get: { isOpen }, set: { if !$0 { close() } }),
                titleVisibility: .visible
            ) {
                Button(question.yes, role: .destructive) { question.action() }
                Button(question.no, role: .cancel) {}
            } message: {
                if let message = question.message { Text(message) }
            }
            .onChange(of: question.isAsked.wrappedValue) { _, asked in
                isOpen = asked && (place == .button) == WideLayout.isBigScreen
            }
            // Its view went away with the question up: the next tap asks again.
            .onDisappear { if isOpen { close() } }
    }

    private func close() {
        isOpen = false
        question.isAsked.wrappedValue = false
    }
}
