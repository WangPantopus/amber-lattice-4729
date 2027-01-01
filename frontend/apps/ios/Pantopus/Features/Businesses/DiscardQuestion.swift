//
//  DiscardQuestion.swift
//  Pantopus
//
//  "Discard changes?" for a page that draws its own Back (the punch card, Ways I Can Help). The menu beside a big
//  screen asks by itself where the page is marked with `swipeBackDisabled`.
//

import SwiftUI

extension View {
    /// Asks before what is typed on the page is dropped: "Discard" leaves, "Keep editing" stays.
    func discardQuestion(isPresented: Binding<Bool>, discard: @escaping @MainActor () -> Void) -> some View {
        // An alert keeps "Keep editing"; iOS 27 shows a confirmation dialog as a popover with only the destructive choice.
        alert("Discard changes?", isPresented: isPresented) {
            Button("Discard", role: .destructive) { discard() }
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text("You'll lose any unsaved edits.")
        }
    }
}
