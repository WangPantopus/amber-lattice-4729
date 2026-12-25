//
//  DialogPlace.swift
//  Pantopus
//
//  Where a dialog about one of several things (a card's options, a reply's report reasons) opens. On phones and the
//  closed Duo it opens from the screen, as it always has. On an iPad and the open Duo a dialog is a bubble pointing at
//  the view it is attached to: from the screen it would point at the middle of the list, so there it opens from the
//  button that asked for it.
//
//  From iOS 26 a phone's dialog is a bubble too. A list whose menus must point at the tapped row there as well uses
//  `.buttonOnEveryScreen` and has no `.screen` dialog.
//

import SwiftUI

@MainActor
enum DialogPlace {
    /// The whole screen's dialog, for phones and the closed Duo.
    case screen
    /// The dialog of the button of the thing with this id, for an iPad and the open Duo.
    case button(String)
    /// The dialog of the button of the thing with this id, on phones and the closed Duo as well.
    case buttonOnEveryScreen(String)

    /// Whether the dialog about `open` is this place's to show.
    func shows(_ open: String?) -> Bool {
        guard let open else { return false }
        return switch self {
        case .screen: !WideLayout.isBigScreen
        case let .button(id): WideLayout.isBigScreen && id == open
        case let .buttonOnEveryScreen(id): id == open
        }
    }

    /// Open here while `open` is the id of something. Closed by the person, `clear` forgets it; a Duo that folds or opens
    /// moves the dialog to the other place and forgets nothing.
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
    /// The dialogs this button opens on a big screen, on a clear view behind it that they point at. Nothing on phones.
    @MainActor
    func dialogsOpenHere(@ViewBuilder _ dialogs: (Color) -> some View) -> some View {
        background {
            if WideLayout.mayBeBigScreen { dialogs(Color.clear) }
        }
    }
}
