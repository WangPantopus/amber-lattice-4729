//
//  AppKeyboardShortcuts.swift
//  Pantopus
//
//  Keys for an iPad's hardware keyboard: ⌘1–⌘9 the tabs, and ⌘F search and
//  ⌘N new post where the screen in use offers them (the app's menus: the iPad
//  menu bar and the list held ⌘ shows); on the screens that have them, ⌘↩
//  sends, Esc closes, ↑ ↓ (and ← → in columns) move through a list and ↩
//  opens the row.
//
//  The menus are the app's (`AppCommands`, in `PantopusApp`); what each key
//  does comes from the window in use, whose tab bar view offers the tabs, and
//  Search and New Post for the tab it shows (`appTabCommands`,
//  `appSearchCommand`, `appNewPostCommand`). A key the window doesn't offer
//  isn't listed. No key does anything while the app is locked, and a screen's
//  keys rest while a sheet or cover is up over it (the sheet's own keys work).
//  On a phone without a keyboard nothing shows or changes.
//

import SwiftUI
import UIKit

// MARK: - The menus

/// Something a menu item does in the window that offers it, and the item's name: a tab for ⌘1–⌘9 ("Today", "Place",
/// …), Search, New Post.
struct AppCommandAction: Identifiable {
    let title: String
    let perform: @MainActor () -> Void
    /// The page that offers it (`offersKeys`), nil for what the tabs do: the item acts while nothing is up over that page,
    /// also where the page is in a sheet or a cover itself.
    let page: KeyPlace?
    /// The window that offers it (`\.appSceneID`): the item acts there, and rests while something is up over it there.
    fileprivate var sceneID: String?

    init(title: String, page: KeyPlace? = nil, perform: @escaping @MainActor () -> Void) {
        self.title = title
        self.page = page
        self.perform = perform
    }

    var id: String {
        title
    }

    fileprivate func offered(in sceneID: String?) -> AppCommandAction {
        var action = self
        action.sceneID = sceneID
        return action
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
                Button(newPost.title) { AppKeys.run(newPost, KeyboardShortcut("n")) }
                    .keyboardShortcut("n", modifiers: .command)
                    .disabled(AppLockManager.shared.isLocked)
            }
            NewWindowCommand()
        }
        CommandMenu("Go") {
            if let search {
                Button(search.title) { AppKeys.run(search, KeyboardShortcut("f")) }
                    .keyboardShortcut("f", modifiers: .command)
                    .disabled(AppLockManager.shared.isLocked)
            }
            if let tabs, !tabs.isEmpty {
                if search != nil {
                    Divider()
                }
                ForEach(Array(tabs.prefix(Self.numberedTabs).enumerated()), id: \.element.id) { index, tab in
                    let key = KeyboardShortcut(KeyEquivalent(Character(String(index + 1))))
                    Button(tab.title) { AppKeys.run(tab, key) }
                        .keyboardShortcut(key)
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
                // A window doesn't depend on what is up over this one, only on the lock. Held, the key opens one.
                HeldKeys.hear(KeyboardShortcut("n", modifiers: [.command, .option]))
                guard HeldKeys.isNewPress, !AppLockManager.shared.isLocked else { return }
                let options = UIWindowScene.ActivationRequestOptions()
                options.requestingScene = AppScenes.current
                UIApplication.shared.activateSceneSession(
                    for: UISceneSessionActivationRequest(role: .windowApplication, options: options)
                )
            }
            .keyboardShortcut("n", modifiers: [.command, .option])
            .disabled(AppLockManager.shared.isLocked)
        }
    }
}

/// When a menu key may act: never while the app is locked, and not while a sheet, cover or popover is up over the page or
/// the window that offers it (⌘2 would change the tab under it, ⌘N would present over it). Another window's sheet doesn't
/// matter: every window has a key window of its own.
@MainActor
private enum AppKeys {
    /// Once for each press of `key`, however long it is held.
    static func run(_ action: AppCommandAction, _ key: KeyboardShortcut) {
        HeldKeys.hear(key)
        guard HeldKeys.isNewPress, !AppLockManager.shared.isLocked else { return }
        let scene = action.sceneID.flatMap(AppScenes.scene(withID:)) ?? AppScenes.current
        // A key pressed in a window is using it, as a touch is.
        AppScenes.shared.use(scene)
        guard !isCovered(action, in: scene?.keyWindow) else { return }
        // Nor under a guidance card, which is a window of its own.
        guard !GuidanceCenter.shared.coversWindow(scene?.session.persistentIdentifier) else { return }
        action.perform()
    }

    /// Tasks and the Marketplace come up over a tab: their own ⌘F and ⌘N act there, those of the tab under them rest.
    private static func isCovered(_ action: AppCommandAction, in window: UIWindow?) -> Bool {
        guard let window else { return false }
        // A checkout or the password prompt: a window of its own over the app's.
        if window.windowLevel != .normal, !window.isHidden { return true }
        if let page = action.page, page.view?.window === window { return !page.isInUse }
        guard let presented = window.rootViewController?.presentedViewController else { return false }
        return !presented.isBeingDismissed
    }
}

/// The three go on the window's tab bar view (`RootTabView`), nowhere else: each tab's screens live in a hosting
/// controller of their own (`RootTabContainer`), and what is offered inside one stays in the menus after the person has
/// left that page or tab, over what the tab they are in now offers. The tab bar's view knows the selected tab, so it
/// offers what that tab has, and asks the tab to do it through the tab bar's model. A page's own keys: `offersKeys`.
extension View {
    /// The tab bar's tabs, in its order, for ⌘1–⌘9.
    func appTabCommands(_ tabs: [AppTabCommand]) -> some View {
        modifier(CommandOffer(key: \.appTabCommands) { sceneID in tabs.map { $0.offered(in: sceneID) } })
    }

    /// What ⌘F does in the selected tab: open its search (focus its search box, or push the search screen). Nil while
    /// the tab has none, or has a ⌘F of its own (the Pulse window's Filters). `page` is the page that says so, if one does.
    func appSearchCommand(_ title: String = "Search", on page: KeyPlace? = nil, perform: (@MainActor () -> Void)?) -> some View {
        modifier(CommandOffer(key: \.appSearchCommand) { sceneID in
            perform.map { AppCommandAction(title: title, page: page, perform: $0).offered(in: sceneID) }
        })
    }

    /// What ⌘N does in the selected tab: start what its "+" or compose button starts (a post, a plan, a message). Nil
    /// while it has neither.
    func appNewPostCommand(_ title: String = "New Post", on page: KeyPlace? = nil, perform: (@MainActor () -> Void)?) -> some View {
        modifier(CommandOffer(key: \.appNewPostCommand) { sceneID in
            perform.map { AppCommandAction(title: title, page: page, perform: $0).offered(in: sceneID) }
        })
    }
}

/// Offers a command to the menus while its window is the one in use, marked with that window.
private struct CommandOffer<Value>: ViewModifier {
    let key: WritableKeyPath<FocusedValues, Value?>
    let value: @MainActor (String?) -> Value?
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content.focusedSceneValue(key, value(sceneID))
    }
}

// MARK: - A screen's own keys

extension View {
    /// ⌘↩ sends: put it on a composer (chat, reply, comment, post) with what its Send button does, and `enabled`
    /// as the button's (false with an empty draft). Listed as "Send" in the list held ⌘ shows. Holding it sends once
    /// (`SendKey`): what stays open after it has sent, such as a form or a wizard's step, says so with `isSending`.
    func sendsOnCommandReturn(
        _ title: String = "Send",
        enabled: Bool = true,
        isSending: Bool = false,
        perform: @escaping @MainActor () -> Void
    ) -> some View {
        modifier(SendKey(title: title, enabled: enabled, isSending: isSending, perform: perform))
    }

    /// Esc closes: put it on a sheet or cover with what its Close, Cancel or Done button does (a Cancel that asks
    /// before dropping a draft asks here too).
    func closesOnEscape(_ title: String = "Close", enabled: Bool = true, perform: @escaping @MainActor () -> Void) -> some View {
        unseenShortcut(title, KeyboardShortcut(.escape, modifiers: []), enabled: enabled, action: perform)
            .modifier(AnswersEscape(enabled: enabled))
    }

    /// Esc closes this sheet or cover, for one whose close is a swipe or a drawn ✕ without an action to hand
    /// `closesOnEscape`. It does what a swipe down does: a sheet that can't be swiped away now
    /// (`interactiveDismissDisabled`, while it holds unsaved work) stays. A cover has no swipe, so one that holds unsaved
    /// work passes `enabled: false` while it has some, or uses `closesOnEscape` with its Cancel's action. Put it on the
    /// sheet's root. It rests while a screen in the sheet closes on Esc by itself, so a shared sheet style can carry it.
    func dismissesOnEscape(enabled: Bool = true) -> some View {
        modifier(DismissesOnEscape(enabled: enabled))
    }

    /// A key that does `action` with no button to show: an unseen button, so it does not show or speak (the visible
    /// controls do the same for touch and VoiceOver). It shows in the list held ⌘ shows under `title`. It rests while
    /// the app is locked, while its screen isn't showing, and while a sheet, a cover or the side menu is over it: under
    /// the menu, Esc closes the menu. Under a guidance card it is off, so the card's own Esc and ↩ are the only ones
    /// (`GuidanceKeys`).
    func unseenShortcut(
        _ title: String,
        _ shortcut: KeyboardShortcut,
        enabled: Bool = true,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        modifier(UnseenShortcut(title: title, shortcut: shortcut, wanted: enabled) { _ in action() })
    }

    /// For a part of a screen that stays alive behind what shows (a hub's other sub-tab, the list under the item opened from
    /// it, a page under its Face ID cover or a question drawn over it): while `hidden`, its keys do nothing and leave
    /// the key to what shows. Put it where the part is hidden; inside a hidden part it can't wake the keys again.
    func keysRest(while hidden: Bool) -> some View {
        modifier(KeysRest(hidden: hidden))
    }
}

extension EnvironmentValues {
    /// Asked by whatever offers a key. Set it with `keysRest(while:)`, which keeps an outer hidden part in mind.
    @Entry var keysRest = false
}

private struct KeysRest: ViewModifier {
    let hidden: Bool
    @Environment(\.keysRest) private var isInsideOne

    func body(content: Content) -> some View {
        content.environment(\.keysRest, hidden || isInsideOne)
    }
}

private struct UnseenShortcut: ViewModifier {
    let title: String
    let shortcut: KeyboardShortcut
    /// Whether the screen offers the key now. It is on only while this part of the screen shows, too.
    let wanted: Bool
    let action: @MainActor (KeyPlace) -> Void
    @Environment(\.keysRest) private var keysRest
    @State private var place = KeyPlace()
    /// No other page is pushed over this one. The one below stays alive, and of two buttons with one key SwiftUI presses
    /// the first it finds, mostly the one below.
    @State private var isShowing = false
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content.background {
            ZStack {
                if isEscape {
                    // In a sheet or a cover the system's own Esc comes before the button's (`SheetEscapeKey`).
                    EscapeProbe(place: place, answer: EscapeAnswer(isShowing: isUncovered, acts: isOn, press: press))
                } else {
                    KeyPlaceProbe(place: place)
                }
                Button(title, action: press)
                    .buttonStyle(.plain)
                    .keyboardShortcut(isOn ? shortcut : nil)
                    .opacity(0)
            }
            .frame(width: 1, height: 1)
            .accessibilityHidden(true)
        }
        .onAppear { isShowing = true }
        .onDisappear { isShowing = false }
    }

    private var isEscape: Bool {
        shortcut.key.character == KeyEquivalent.escape.character
    }

    /// This part of the screen shows, with no guidance card over it.
    private var isUncovered: Bool {
        isShowing && !keysRest && !GuidanceCenter.shared.coversWindow(sceneID)
    }

    private var isOn: Bool {
        isUncovered && wanted && !AppLockManager.shared.isLocked
    }

    private func press() {
        HeldKeys.hear(shortcut, at: isEscape ? place : nil)
        guard HeldKeys.isNewPress || goesOn else { return }
        // The key may have been pressed just as the app locked.
        guard place.isInUse, !AppLockManager.shared.isLocked else { return }
        guard !place.isUnderMenu(of: tabs) else {
            // Esc is the menu's then, but of two buttons with one key SwiftUI presses the first it finds.
            if isEscape { tabs?.showsNavigationMenu = false }
            return
        }
        AppScenes.shared.use(place.view?.window?.windowScene)
        action(place)
    }

    /// An arrow goes on while it is held, and `SendKey` listens for as long as its key is. Any other key acts once a press.
    private var goesOn: Bool {
        let arrows: [KeyEquivalent] = [.upArrow, .downArrow, .leftArrow, .rightArrow]
        return shortcut == SendKey.key || arrows.contains { $0.character == shortcut.key.character }
    }
}

private struct DismissesOnEscape: ViewModifier {
    let enabled: Bool
    @Environment(\.dismiss) private var dismiss
    @State private var sheet = SheetEscape()

    func body(content: Content) -> some View {
        content
            .environment(\.sheetEscape, sheet)
            .modifier(UnseenShortcut(
                title: "Close",
                shortcut: KeyboardShortcut(.escape, modifiers: []),
                wanted: enabled && sheet.answering.isEmpty
            ) { place in
                if place.sheetCanBeSwipedAway { dismiss() }
            })
            .modifier(AnswersEscape(enabled: enabled))
    }
}

/// What answers Esc inside a sheet that `dismissesOnEscape`. Of two buttons with one key SwiftUI presses the first it
/// finds, so the sheet's own rests while there is another.
@MainActor
@Observable
final class SheetEscape {
    fileprivate var answering: Set<UUID> = []
}

private extension EnvironmentValues {
    @Entry var sheetEscape: SheetEscape?
}

private struct AnswersEscape: ViewModifier {
    let enabled: Bool
    @Environment(\.sheetEscape) private var sheet
    @Environment(\.keysRest) private var keysRest
    @State private var id = UUID()
    @State private var isShowing = false

    func body(content: Content) -> some View {
        content
            .onAppear { isShowing = true }
            .onDisappear {
                isShowing = false
                sheet?.answering.remove(id)
            }
            .onChange(of: isShowing && enabled && !keysRest) { _, answers in
                if answers { sheet?.answering.insert(id) } else { sheet?.answering.remove(id) }
            }
    }
}

// MARK: - Arrows through a list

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
        arrowKeys(ArrowKeyRows(lines: order.map { [$0] }, selection: selection, proxy: proxy), open: open)
    }

    /// The same for a list that lies in columns. `lines` holds the rows' ids line by line, each as it reads: ↑ and ↓ go to
    /// the same column of the line above or below (its last row where that line is shorter), ← and → to the row before or
    /// after. While each line has one row this is the list above, and ← and → aren't taken.
    func arrowKeysMove<ID: Hashable>(
        selection: Binding<ID?>,
        through lines: [[ID]],
        scrollingWith proxy: ScrollViewProxy? = nil,
        open: @escaping @MainActor (ID) -> Void
    ) -> some View {
        let rows = ArrowKeyRows(lines: lines, selection: selection, proxy: proxy)
        return arrowKeys(rows, open: open)
            .unseenShortcut("Left", KeyboardShortcut(.leftArrow, modifiers: []), enabled: rows.inColumns) { rows.move(rows: -1) }
            .unseenShortcut("Right", KeyboardShortcut(.rightArrow, modifiers: []), enabled: rows.inColumns) { rows.move(rows: 1) }
    }

    private func arrowKeys<ID: Hashable>(_ rows: ArrowKeyRows<ID>, open: @escaping @MainActor (ID) -> Void) -> some View {
        unseenShortcut(rows.inColumns ? "Up" : "Previous", KeyboardShortcut(.upArrow, modifiers: [])) { rows.move(lines: -1) }
            .unseenShortcut(rows.inColumns ? "Down" : "Next", KeyboardShortcut(.downArrow, modifiers: [])) { rows.move(lines: 1) }
            .unseenShortcut("Open", KeyboardShortcut(.return, modifiers: []), enabled: rows.selection.wrappedValue != nil) {
                if let current = rows.selection.wrappedValue, rows.lines.contains(where: { $0.contains(current) }) { open(current) }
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

extension Array {
    /// A section's rows line by line, as they lie in a grid this many columns wide (`WideLayout.gridColumnCount`), for
    /// `arrowKeysMove(selection:through:)`. A list with sections joins each section's lines: a section starts a new line.
    func inLines(of columns: Int) -> [[Element]] {
        let columns = Swift.max(1, columns)
        return stride(from: 0, to: count, by: columns).map { Array(self[$0..<Swift.min($0 + columns, count)]) }
    }
}

/// A list's rows as they lie on the page, for the arrow keys.
private struct ArrowKeyRows<ID: Hashable> {
    let lines: [[ID]]
    let selection: Binding<ID?>
    let proxy: ScrollViewProxy?

    var inColumns: Bool {
        lines.contains { $0.count > 1 }
    }

    /// Goes some lines down (or up), or some rows on (or back), as far as the list goes.
    @MainActor
    func move(lines down: Int = 0, rows on: Int = 0) {
        let next = down == 0 ? row(on) : line(down)
        selection.wrappedValue = next
        guard let next, let proxy else { return }
        // A held key moves faster than the list could glide after it, and would leave it behind.
        withAnimation(ArrowKeyPace.isHeld() ? nil : .easeOut(duration: 0.15)) { proxy.scrollTo(next) }
    }

    private func row(_ on: Int) -> ID? {
        let rows = lines.flatMap(\.self)
        guard let current = selection.wrappedValue, let index = rows.firstIndex(of: current) else { return rows.first }
        return rows[min(max(index + on, 0), rows.count - 1)]
    }

    private func line(_ down: Int) -> ID? {
        let lines = lines.filter { !$0.isEmpty }
        guard let current = selection.wrappedValue, let line = lines.firstIndex(where: { $0.contains(current) }),
              let column = lines[line].firstIndex(of: current) else { return lines.first?.first }
        let next = line + down
        guard lines.indices.contains(next) else { return current }
        return lines[next][min(column, lines[next].count - 1)]
    }
}

/// How fast the arrow keys come.
@MainActor
private enum ArrowKeyPace {
    private static var last: TimeInterval = 0

    /// A step sooner after the last one than a glide takes: the key is held down.
    static func isHeld() -> Bool {
        let now = ProcessInfo.processInfo.systemUptime
        defer { last = now }
        return now - last < 0.2
    }
}
