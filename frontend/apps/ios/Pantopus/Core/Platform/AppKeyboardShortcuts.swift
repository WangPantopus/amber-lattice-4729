//
//  AppKeyboardShortcuts.swift
//  Pantopus
//
//  Keys for an iPad's hardware keyboard: ⌘F search, ⌘N new post, ⌘1–⌘6 the
//  tabs (the app's menus: the iPad menu bar and the list held ⌘ shows), and,
//  on the screens that have them, ⌘↩ sends, Esc closes, ↑ ↓ move through a
//  list and ↩ opens the row.
//
//  The menus are the app's (`AppCommands`, in `PantopusApp`); what each key
//  does comes from the window in use: its tab bar names the tabs
//  (`appTabCommands`), its screens say what Search and New Post do
//  (`appSearchCommand`, `appNewPostCommand`). A key nobody in the window
//  offers is greyed out. On a phone without a keyboard nothing shows or
//  changes.
//

import SwiftUI
import UIKit

// MARK: - The menus

/// Something a menu item does in the window in use, and the item's name.
struct AppCommandAction {
    let title: String
    let perform: @MainActor () -> Void
}

/// One tab, for ⌘1–⌘6 ("Today", "Place", …), in the bar's order.
struct AppTabCommand: Identifiable {
    let title: String
    let select: @MainActor () -> Void

    var id: String {
        title
    }
}

extension FocusedValues {
    @Entry var appTabCommands: [AppTabCommand]?
    @Entry var appSearchCommand: AppCommandAction?
    @Entry var appNewPostCommand: AppCommandAction?
}

/// The app's menus (`.commands { AppCommands() }` on the window group). Each item does what the window in use
/// offers, and is greyed out where it offers nothing.
struct AppCommands: Commands {
    @FocusedValue(\.appTabCommands) private var tabs
    @FocusedValue(\.appSearchCommand) private var search
    @FocusedValue(\.appNewPostCommand) private var newPost

    var body: some Commands {
        // ⌘N is New Post, as people expect of the app; a new window, where an iPad can open one, moves to ⌥⌘N.
        CommandGroup(replacing: .newItem) {
            Button(newPost?.title ?? "New Post") { newPost?.perform() }
                .keyboardShortcut("n", modifiers: .command)
                .disabled(newPost == nil)
            NewWindowCommand()
        }
        CommandMenu("Go") {
            Button(search?.title ?? "Search") { search?.perform() }
                .keyboardShortcut("f", modifiers: .command)
                .disabled(search == nil)
            if let tabs, !tabs.isEmpty {
                Divider()
                ForEach(Array(tabs.prefix(Self.numberedTabs).enumerated()), id: \.element.id) { index, tab in
                    Button(tab.title) { tab.select() }
                        .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: .command)
                }
            }
        }
    }

    /// ⌘1 to ⌘6: the most tabs the bar shows.
    static let numberedTabs = 6
}

/// "New Window" (⌥⌘N), only where the app can open another window (iPad).
private struct NewWindowCommand: View {
    @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows

    var body: some View {
        if supportsMultipleWindows {
            Button("New Window") {
                UIApplication.shared.requestSceneSessionActivation(nil, userActivity: nil, options: nil)
            }
            .keyboardShortcut("n", modifiers: [.command, .option])
        }
    }
}

extension View {
    /// The tab bar's tabs, in its order, for ⌘1–⌘6. Put on the tab bar of each window (`RootTabView`).
    func appTabCommands(_ tabs: [AppTabCommand]) -> some View {
        focusedSceneValue(\.appTabCommands, tabs)
    }

    /// What ⌘F does on this screen: open its search (focus its search box, or push the search screen). Put on a
    /// screen that has a search box or a search button; the innermost screen in the window wins.
    func appSearchCommand(_ title: String = "Search", perform: @escaping @MainActor () -> Void) -> some View {
        focusedSceneValue(\.appSearchCommand, AppCommandAction(title: title, perform: perform))
    }

    /// What ⌘N does on this screen: start what its "+" or compose button starts (a post, a plan, a message).
    func appNewPostCommand(_ title: String = "New Post", perform: @escaping @MainActor () -> Void) -> some View {
        focusedSceneValue(\.appNewPostCommand, AppCommandAction(title: title, perform: perform))
    }
}

// MARK: - Keys on a screen's own buttons

extension View {
    /// ⌘↩ presses this button: put it on a composer's Send (chat, reply, comment, post). Shown as "Send" in the list
    /// held ⌘ shows, by the button's own name.
    func sendsOnCommandReturn() -> some View {
        keyboardShortcut(.return, modifiers: .command)
    }

    /// Esc presses this button: put it on a sheet's or cover's Close, Cancel or Done.
    func closesOnEscape() -> some View {
        keyboardShortcut(.cancelAction)
    }

    /// Esc closes this sheet or cover, for one whose close is a swipe or a drawn ✕ without a button to put
    /// `closesOnEscape()` on. Put it on the sheet's root.
    func dismissesOnEscape() -> some View {
        modifier(DismissesOnEscape())
    }

    /// A key that does `action` with no button to show: an unseen button, so it does not show or speak (the visible
    /// controls do the same for touch and VoiceOver). It shows in the list held ⌘ shows under `title`.
    func unseenShortcut(_ title: String, _ shortcut: KeyboardShortcut, action: @escaping @MainActor () -> Void) -> some View {
        background {
            Button(title, action: action)
                .keyboardShortcut(shortcut)
                .opacity(0)
                .frame(width: 1, height: 1)
                .accessibilityHidden(true)
        }
    }
}

private struct DismissesOnEscape: ViewModifier {
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        content.unseenShortcut("Close", KeyboardShortcut(.escape, modifiers: [])) { dismiss() }
    }
}

// MARK: - ↑ ↓ through a list

extension View {
    /// ↑ and ↓ move the highlighted row of a list, ↩ opens it, from an iPad's keyboard. `selection` is the highlighted
    /// row's id (draw it with `arrowKeyHighlight(_:)` on each row), `order` the rows' ids top to bottom, `open` what a
    /// tap on the row does. Keys typed into a text box stay the text box's.
    func arrowKeysMove<ID: Hashable>(
        selection: Binding<ID?>,
        through order: [ID],
        open: @escaping @MainActor (ID) -> Void
    ) -> some View {
        unseenShortcut("Previous", KeyboardShortcut(.upArrow, modifiers: [])) {
            selection.wrappedValue = arrowKeyStep(selection.wrappedValue, in: order, by: -1)
        }
        .unseenShortcut("Next", KeyboardShortcut(.downArrow, modifiers: [])) {
            selection.wrappedValue = arrowKeyStep(selection.wrappedValue, in: order, by: 1)
        }
        .unseenShortcut("Open", KeyboardShortcut(.return, modifiers: [])) {
            if let current = selection.wrappedValue, order.contains(current) { open(current) }
        }
    }

    /// The row's look while the keys have it highlighted (`arrowKeysMove`): a tinted, rounded backdrop, scrolled into
    /// view by the list's `ScrollViewReader` if it has one.
    func arrowKeyHighlight(_ highlighted: Bool) -> some View {
        background {
            if highlighted {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.primary600.opacity(0.12))
                    .accessibilityHidden(true)
            }
        }
    }
}

private func arrowKeyStep<ID: Hashable>(_ current: ID?, in order: [ID], by offset: Int) -> ID? {
    guard !order.isEmpty else { return nil }
    guard let current, let index = order.firstIndex(of: current) else { return offset > 0 ? order.first : order.last }
    return order[min(max(index + offset, 0), order.count - 1)]
}
