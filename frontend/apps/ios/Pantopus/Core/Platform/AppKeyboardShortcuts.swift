//
//  AppKeyboardShortcuts.swift
//  Pantopus
//
//  Keys for an iPad's hardware keyboard: ⌘1–⌘9 the tabs, and ⌘F search and
//  ⌘N new post where the screen in use offers them (the app's menus: the iPad
//  menu bar and the list held ⌘ shows); on the screens that have them, ⌘↩
//  sends, Esc closes, ↑ ↓ move through a list and ↩ opens the row.
//
//  The menus are the app's (`AppCommands`, in `PantopusApp`); what each key
//  does comes from the window in use: its tab bar names the tabs
//  (`appTabCommands`), its screens say what Search and New Post do
//  (`appSearchCommand`, `appNewPostCommand`). A key nobody in the window
//  offers isn't listed. No key does anything while the app is locked, and a
//  screen's keys rest while a sheet or cover is up over it (the sheet's own
//  keys work). On a phone without a keyboard nothing shows or changes.
//

import SwiftUI
import UIKit

// MARK: - The menus

/// Something a menu item does in the window in use, and the item's name: a tab for ⌘1–⌘9 ("Today", "Place", …),
/// Search, New Post.
struct AppCommandAction: Identifiable {
    let title: String
    let perform: @MainActor () -> Void

    var id: String {
        title
    }
}

/// One tab, for ⌘1–⌘9, in the bar's order.
typealias AppTabCommand = AppCommandAction

extension FocusedValues {
    @Entry var appTabCommands: [AppTabCommand]?
    @Entry var appSearchCommand: AppCommandAction?
    @Entry var appNewPostCommand: AppCommandAction?
}

/// The app's menus (`.commands { AppCommands() }` on the window group). Each item does what the window in use
/// offers and is listed only while it offers it, so a screen's own key (the Pulse window's ⌘F Filters) keeps working
/// where the window offers no Search.
struct AppCommands: Commands {
    @FocusedValue(\.appTabCommands) private var tabs
    @FocusedValue(\.appSearchCommand) private var search
    @FocusedValue(\.appNewPostCommand) private var newPost

    var body: some Commands {
        // ⌘N is New Post, as people expect of the app; a new window, where an iPad can open one, moves to ⌥⌘N.
        CommandGroup(replacing: .newItem) {
            if let newPost {
                Button(newPost.title) { AppKeys.run(newPost.perform) }
                    .keyboardShortcut("n", modifiers: .command)
                    .disabled(AppLockManager.shared.isLocked)
            }
            NewWindowCommand()
        }
        CommandMenu("Go") {
            if let search {
                Button(search.title) { AppKeys.run(search.perform) }
                    .keyboardShortcut("f", modifiers: .command)
                    .disabled(AppLockManager.shared.isLocked)
            }
            if let tabs, !tabs.isEmpty {
                if search != nil {
                    Divider()
                }
                ForEach(Array(tabs.prefix(Self.numberedTabs).enumerated()), id: \.element.id) { index, tab in
                    Button(tab.title) { AppKeys.run(tab.perform) }
                        .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: .command)
                        .disabled(AppLockManager.shared.isLocked)
                }
            }
        }
    }

    /// ⌘1 to ⌘9: more than the bar ever shows.
    static let numberedTabs = 9
}

/// "New Window" (⌥⌘N), only where the app can open another window (iPad).
private struct NewWindowCommand: View {
    @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows

    var body: some View {
        if supportsMultipleWindows {
            Button("New Window") {
                AppKeys.run {
                    let options = UIScene.ActivationRequestOptions()
                    options.requestingScene = AppKeys.keyWindow?.windowScene
                    UIApplication.shared.activateSceneSession(
                        for: UISceneSessionActivationRequest(role: .windowApplication, options: options)
                    )
                }
            }
            .keyboardShortcut("n", modifiers: [.command, .option])
            .disabled(AppLockManager.shared.isLocked)
        }
    }
}

/// When a menu key may act: never while the app is locked, and not while a sheet, cover or popover is up over the
/// window in use (⌘2 would change the tab under it, ⌘N would present over it).
@MainActor
private enum AppKeys {
    static var keyWindow: UIWindow? {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .first(where: \.isKeyWindow)
    }

    static func run(_ action: @MainActor () -> Void) {
        guard !AppLockManager.shared.isLocked else { return }
        if let presented = keyWindow?.rootViewController?.presentedViewController, !presented.isBeingDismissed {
            return
        }
        action()
    }
}

extension View {
    /// The tab bar's tabs, in its order, for ⌘1–⌘9. Put on the tab bar of each window (`RootTabView`).
    func appTabCommands(_ tabs: [AppTabCommand]) -> some View {
        focusedSceneValue(\.appTabCommands, tabs)
    }

    /// What ⌘F does on this screen: open its search (focus its search box, or push the search screen). When two
    /// views in one window both offer it, which one SwiftUI uses isn't defined, so offer it from one place per tab
    /// (the tab's root, choosing what it does from what the tab shows). A screen with a ⌘F of its own (the Pulse
    /// window's Filters) doesn't offer it.
    func appSearchCommand(_ title: String = "Search", perform: @escaping @MainActor () -> Void) -> some View {
        focusedSceneValue(\.appSearchCommand, AppCommandAction(title: title, perform: perform))
    }

    /// What ⌘N does on this screen: start what its "+" or compose button starts (a post, a plan, a message). Offer it
    /// from one place per tab, as `appSearchCommand`.
    func appNewPostCommand(_ title: String = "New Post", perform: @escaping @MainActor () -> Void) -> some View {
        focusedSceneValue(\.appNewPostCommand, AppCommandAction(title: title, perform: perform))
    }
}

// MARK: - A screen's own keys

extension View {
    /// ⌘↩ sends: put it on a composer (chat, reply, comment, post) with what its Send button does, and `enabled`
    /// as the button's (false with an empty draft). Listed as "Send" in the list held ⌘ shows.
    func sendsOnCommandReturn(_ title: String = "Send", enabled: Bool = true, perform: @escaping @MainActor () -> Void) -> some View {
        unseenShortcut(title, KeyboardShortcut(.return, modifiers: .command), enabled: enabled, action: perform)
    }

    /// Esc closes: put it on a sheet or cover with what its Close, Cancel or Done button does (a Cancel that asks
    /// before dropping a draft asks here too).
    func closesOnEscape(_ title: String = "Close", enabled: Bool = true, perform: @escaping @MainActor () -> Void) -> some View {
        unseenShortcut(title, KeyboardShortcut(.escape, modifiers: []), enabled: enabled, action: perform)
    }

    /// Esc closes this sheet or cover, for one whose close is a swipe or a drawn ✕ without an action to hand
    /// `closesOnEscape`. It closes at once, so a sheet holding unsaved work passes `enabled: false` while it has some
    /// (or uses `closesOnEscape` with its Cancel's action). Put it on the sheet's root, and use one of the two per
    /// sheet.
    func dismissesOnEscape(enabled: Bool = true) -> some View {
        modifier(DismissesOnEscape(enabled: enabled))
    }

    /// A key that does `action` with no button to show: an unseen button, so it does not show or speak (the visible
    /// controls do the same for touch and VoiceOver). It shows in the list held ⌘ shows under `title`. It rests while
    /// the app is locked, while its screen isn't showing, and while a sheet or cover is up over it.
    func unseenShortcut(
        _ title: String,
        _ shortcut: KeyboardShortcut,
        enabled: Bool = true,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        modifier(UnseenShortcut(title: title, shortcut: shortcut, enabled: enabled, action: action))
    }
}

private struct UnseenShortcut: ViewModifier {
    let title: String
    let shortcut: KeyboardShortcut
    let enabled: Bool
    let action: @MainActor () -> Void
    @State private var place = KeyPlace()

    func body(content: Content) -> some View {
        content.background {
            ZStack {
                KeyPlaceProbe(place: place)
                Button(title) {
                    if place.isInUse { action() }
                }
                .buttonStyle(.plain)
                .keyboardShortcut(enabled && !AppLockManager.shared.isLocked ? shortcut : nil)
                .opacity(0)
            }
            .frame(width: 1, height: 1)
            .accessibilityHidden(true)
        }
    }
}

private struct DismissesOnEscape: ViewModifier {
    let enabled: Bool
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        content.closesOnEscape(enabled: enabled) { dismiss() }
    }
}

/// Where a screen's keys live: in use while its view is in a window and no sheet, cover or popover is up over it.
@MainActor
private final class KeyPlace {
    weak var view: UIView?

    var isInUse: Bool {
        guard let view, view.window != nil else { return false }
        var responder: UIResponder? = view
        while let next = responder, !(next is UIViewController) {
            responder = next.next
        }
        // Something presented by this view's controller or one above it covers the screen.
        if let controller = responder as? UIViewController, let presented = controller.presentedViewController,
           !presented.isBeingDismissed {
            return false
        }
        return true
    }
}

private struct KeyPlaceProbe: UIViewRepresentable {
    let place: KeyPlace

    func makeUIView(context _: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        place.view = view
        return view
    }

    func updateUIView(_ view: UIView, context _: Context) {
        place.view = view
    }
}

// MARK: - ↑ ↓ through a list

extension View {
    /// ↑ and ↓ move the highlighted row of a list, ↩ opens it, from an iPad's keyboard. `selection` is the highlighted
    /// row's id (draw it with `arrowKeyHighlight(_:)` on each row), `order` the rows' ids top to bottom, `open` what a
    /// tap on the row does. Pass the list's `ScrollViewProxy` (rows carry `.id(rowID)`) to keep the highlighted row in
    /// view. Either arrow starts at the first row. Keys typed into a text box stay the text box's. Put it on the list
    /// itself, on a screen with no default (↩) button of its own.
    func arrowKeysMove<ID: Hashable>(
        selection: Binding<ID?>,
        through order: [ID],
        scrollingWith proxy: ScrollViewProxy? = nil,
        open: @escaping @MainActor (ID) -> Void
    ) -> some View {
        let move: @MainActor (Int) -> Void = { offset in
            let next = arrowKeyStep(selection.wrappedValue, in: order, by: offset)
            selection.wrappedValue = next
            if let next, let proxy {
                withAnimation(.easeOut(duration: 0.15)) { proxy.scrollTo(next) }
            }
        }
        return unseenShortcut("Previous", KeyboardShortcut(.upArrow, modifiers: [])) { move(-1) }
            .unseenShortcut("Next", KeyboardShortcut(.downArrow, modifiers: [])) { move(1) }
            .unseenShortcut("Open", KeyboardShortcut(.return, modifiers: []), enabled: selection.wrappedValue != nil) {
                if let current = selection.wrappedValue, order.contains(current) { open(current) }
            }
    }

    /// The row's look while the keys have it highlighted (`arrowKeysMove`): a tinted, rounded backdrop.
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
    guard let current, let index = order.firstIndex(of: current) else { return order.first }
    return order[min(max(index + offset, 0), order.count - 1)]
}
