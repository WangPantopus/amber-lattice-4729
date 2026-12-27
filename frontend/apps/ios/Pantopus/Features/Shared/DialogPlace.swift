//
//  DialogPlace.swift
//  Pantopus
//
//  Where a dialog about one of several things (a card's options, a reply's report reasons) opens: from the button that
//  asked for it, on every device (the founder chose it for every list on 2026-12-25). An iPad, the iPhone Duo and an
//  iPhone on iOS 26 or later draw a dialog as a bubble pointing at the view it is attached to: from the screen it would
//  point at the middle of the list. An iPhone on iOS 17 or 18 shows it as a sheet from the bottom, wherever it is
//  attached.
//

import SwiftUI

/// The dialog of the button of one thing: it opens there while that thing is the one asked about.
@MainActor
struct DialogPlace {
    private let id: String

    static func button(_ id: String) -> DialogPlace {
        DialogPlace(id: id)
    }

    /// Whether the dialog about `open` is this button's to show.
    func shows(_ open: String?) -> Bool {
        open == id
    }

    /// Open here while `open` is this button's id. Closed by the person, `clear` forgets it.
    func isPresented(
        _ open: @escaping @autoclosure @MainActor () -> String?,
        clear: @escaping @MainActor () -> Void
    ) -> Binding<Bool> {
        Binding(
            get: { shows(open()) },
            set: { shown in if !shown, shows(open()) { clear() } }
        )
    }

    /// The same for a thing the screen keeps whole.
    func isPresented<Item: Identifiable>(_ item: Binding<Item?>) -> Binding<Bool> where Item.ID == String {
        isPresented(item.wrappedValue?.id) { item.wrappedValue = nil }
    }
}

extension View {
    /// The dialogs this button opens, on a clear view behind it that they point at.
    @MainActor
    func dialogsOpenHere(@ViewBuilder _ dialogs: (Color) -> some View) -> some View {
        background { dialogs(Color.clear) }
    }
}

/// A swipe's Remove or Delete that asks first, at the row. Without the destructive role: with it the list takes the row
/// away at the tap, and the question goes with it. Colored as that role is: the app's tint from iOS 26, red before.
struct AskingSwipeButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: "trash")
        }
        .tint(tint)
    }

    private var tint: Color {
        if #available(iOS 26.0, *) { Theme.Color.primaryTint } else { Theme.Color.error }
    }
}
