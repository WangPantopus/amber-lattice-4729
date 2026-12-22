//
//  BesideWords.swift
//  Pantopus
//
//  Words typed in the item open beside a shared list or search and not sent
//  yet, like a question to who posted a task: another row, "Back to the list",
//  the list's own Back and a pick in the side menu ask before they throw them
//  away (`BesideForm`). The item says that it holds some with
//  `hasUnsavedChanges(_:)`; for one that doesn't, nothing asks.
//

import SwiftUI

extension View {
    /// On the `ListBesideDetail` of a shared list or search, whose open item is `open`. On an iPad or a Duo only: on other
    /// iPhones nothing opens beside a list. `leave` goes back from a list that draws its own Back, which asks
    /// `open.canLeave()` first; nil for one with the navigation bar's.
    func asksBeforeTypedWordsGo(
        from open: Binding<BesideForm<some Hashable>>,
        leave: (@MainActor () -> Void)? = nil
    ) -> some View {
        modifier(AsksBeforeTypedWordsGo(open: open, leave: leave))
    }
}

private struct AsksBeforeTypedWordsGo<Item: Hashable>: ViewModifier {
    @Binding var open: BesideForm<Item>
    let leave: (@MainActor () -> Void)?
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content
                .asksBeforeDiscarding($open, replacesBack: leave == nil) {
                    if let leave { leave() } else { dismiss() }
                }
                .swipeBackDisabled(open.hasChanges)
        } else {
            content
        }
    }
}
