//
//  AppScenes.swift
//  Pantopus
//
//  Which of the app's windows the person is using. On an iPad the app can have
//  more than one window (a chat or a post in a window of its own beside the
//  tabs), and two windows side by side are both "foreground active", so code
//  that has to pick one (to present a sheet on, to measure, to open a link in)
//  asks here instead of taking the first foreground scene.
//
//  With one window (every iPhone, and an iPad with one window open) every
//  answer is that window, so one-window behaviour is exactly as before.
//

import SwiftUI
import UIKit.UIGestureRecognizerSubclass

@MainActor
@Observable
final class AppScenes {
    static let shared = AppScenes()

    /// Goes up when what waits for the right window is worth another look: a view that asked `takesLinks(in:)` in its
    /// body asks again. It never moves while the app has one window.
    private var linkTurn = 0

    /// The window the person last touched or moved the focus in, or the one the app came forward with.
    @ObservationIgnored private weak var inUse: UIWindowScene?
    /// A window was told that a waiting link isn't its to take.
    @ObservationIgnored private var linkWaits = false
    /// The window that is opening a link of its own (`AppWindowLink`): its tabs take that link, wherever the person is.
    @ObservationIgnored private var opening: (sceneID: String, link: DeepLinkRouter.Destination)?
    /// `openNext` is at work.
    @ObservationIgnored private var isOpeningLinks = false
    /// Links taken from the router that a tab will be handed once something is known (`handsOver`).
    @ObservationIgnored private var handingOver = 0
    /// The windows that open theirs next: the router holds one link at a time, and after a relaunch several windows
    /// come back at once.
    @ObservationIgnored private var openings: [(path: String, sceneID: String)] = []
    /// The window that shows what shared state opened, by name (`oneWindow`).
    @ObservationIgnored private var presenters: [String: Presenter] = [:]
    @ObservationIgnored private var observers: [NSObjectProtocol] = []

    private init() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                if let scene = note.object as? UIWindowScene { AppScenes.shared.cameForward(scene) }
            }
        })
        observers.append(center.addObserver(forName: UIScene.didDisconnectNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                if let closed = (note.object as? UIScene)?.session.persistentIdentifier {
                    AppScenes.shared.presenters = AppScenes.shared.presenters.filter { $0.value.sceneID != closed }
                }
                AppScenes.shared.lookAgain()
            }
        })
        followUse()
    }

    /// Use the tabs' own touches don't tell of. A window the app puts over its screens (a checkout, the password prompt,
    /// the lock, a tip) is touched on its own. VoiceOver, Switch Control and a keyboard press buttons without a touch:
    /// the window their focus goes to is the one in use. Where the app has one window nothing is added.
    private func followUse() {
        guard UIApplication.shared.supportsMultipleScenes else { return }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIWindow.didBecomeVisibleNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                if let window = note.object as? UIWindow, window.isMadeByApp { AppSceneProbe.follow(window) }
            }
        })
        observers.append(center.addObserver(forName: UIAccessibility.elementFocusedNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                AppScenes.shared.use(Self.windowScene(of: note.userInfo?[UIAccessibility.focusedElementUserInfoKey]))
            }
        })
        observers.append(center.addObserver(forName: UIFocusSystem.didUpdateNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                let move = note.userInfo?[UIFocusSystem.focusUpdateContextUserInfoKey] as? UIFocusUpdateContext
                // Moved by a key, not by a page that changed under it.
                guard let move, !move.focusHeading.isEmpty else { return }
                AppScenes.shared.use(Self.windowScene(of: move.nextFocusedItem))
            }
        })
    }

    /// The window of a view, or of something that isn't one and says what it is in: SwiftUI's accessibility elements
    /// (plain objects, no `UIAccessibilityElement`) and its focus items.
    private static func windowScene(of focused: Any?) -> UIWindowScene? {
        let container = #selector(getter: UIAccessibilityElement.accessibilityContainer)
        var place = focused as AnyObject?
        // Further up than any screen is deep there is nothing to find.
        for _ in 0..<200 {
            guard let here = place else { return nil }
            if let view = here as? UIView { return view.window?.windowScene }
            if let parent = (here as? any UIFocusEnvironment)?.parentFocusEnvironment {
                place = parent
            } else {
                place = here.responds(to: container) ? here.perform(container)?.takeUnretainedValue() : nil
            }
        }
        return nil
    }

    // MARK: The windows

    /// Every window the app has open, on screen or in the background.
    static var windowScenes: [UIWindowScene] {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.session.role == .windowApplication }
    }

    static func scene(withID sceneID: String) -> UIWindowScene? {
        windowScenes.first { $0.session.persistentIdentifier == sceneID }
    }

    /// The window to use now: the one the person is using, else one that is on screen, else (none is up yet) any. Use
    /// it in place of `connectedScenes.first { … foregroundActive }`.
    static var current: UIWindowScene? {
        let scenes = windowScenes
        if let inUse = shared.inUse, inUse.isOnScreen, scenes.contains(inUse) { return inUse }
        return scenes.first { $0.activationState == .foregroundActive } ?? scenes.first(where: \.isOnScreen) ?? scenes.first
    }

    /// The key window of `current`, to present over: the app's own, or a window of its own that is up over it and took
    /// the keyboard (a payment link's). The lock and the app switcher's cover never become key.
    static var currentWindow: UIWindow? {
        guard let scene = current else { return nil }
        return scene.keyWindow ?? scene.windows.first { !$0.isHidden }
    }

    /// The person is using `scene` now. Only one of the app's own windows: the focus can also be on a screen the iPad is
    /// mirrored to, or on the system's keyboard.
    func use(_ scene: UIWindowScene?) {
        guard let scene, scene !== inUse, scene.session.role == .windowApplication else { return }
        inUse = scene
        lookAgain()
    }

    /// The app came forward with `scene`. Windows side by side come forward together, in no order to rely on, so once
    /// they are all up the one used last stays the one in use if it is among them.
    private func cameForward(_ scene: UIWindowScene) {
        guard Self.windowScenes.count > 1 else {
            use(scene)
            return
        }
        Task {
            try? await Task.sleep(for: .milliseconds(150))
            if let inUse, inUse.isOnScreen {
                lookAgain()
            } else if scene.isOnScreen {
                use(scene)
            }
        }
    }

    // MARK: Links

    /// What waits for the whole app (a link, a route handed to another tab), as the window `sceneID` sees it: the value
    /// in the window that acts on it, nil in the others. Read it through this wherever it is watched and taken
    /// (`.onChange(of: AppScenes.shared.waiting(navigator.pending, in: tabs.sceneID))`); a link has
    /// `DeepLinkRouter.pending(in:)`. With one window it is the value itself.
    func waiting<Value>(_ value: Value?, in sceneID: String?) -> Value? {
        guard value != nil, takesLinks(in: sceneID) else { return nil }
        return value
    }

    /// Whether the tabs of the window `sceneID` (`\.appSceneID`) take a link that waits to be opened: a push, a widget,
    /// a URL (`DeepLinkRouter.shared.pending`), or a hand-off to another tab (`PlansNavigator`, `MomentsNavigator`).
    /// With one window: always. With more: the window that asked for the link for itself, else the one the person is
    /// using. While none is on screen (a push tapped with the app in the background) no window takes it, so it isn't
    /// opened where nobody is looking. A view that asks in its body asks again when another window may take it.
    func takesLinks(in sceneID: String?) -> Bool {
        takes(in: sceneID, openingsToo: true)
    }

    /// `takesLinks(in:)` for the router's link: one that came in while a window opens its own isn't that window's.
    fileprivate func takes(_ link: DeepLinkRouter.Destination, in sceneID: String?) -> Bool {
        takes(in: sceneID, openingsToo: opening?.link == link)
    }

    private func takes(in sceneID: String?, openingsToo: Bool) -> Bool {
        _ = linkTurn
        let scenes = Self.windowScenes
        guard scenes.count > 1 else { return true }
        let window = window(forLinks: scenes, openingsToo: openingsToo)
        let takes = sceneID != nil && window?.session.persistentIdentifier == sceneID
        if !takes { linkWaits = true }
        return takes
    }

    private func window(forLinks scenes: [UIWindowScene], openingsToo: Bool) -> UIWindowScene? {
        if openingsToo, let opening,
           let target = scenes.first(where: { $0.session.persistentIdentifier == opening.sceneID }) { return target }
        let onScreen = scenes.filter(\.isOnScreen)
        if let inUse, onScreen.contains(inUse) { return inUse }
        // The same one whichever window asks.
        return onScreen.min { $0.session.persistentIdentifier < $1.session.persistentIdentifier }
    }

    /// Open `path` in the window `sceneID`, whichever window the person is using.
    func open(path: String, in sceneID: String) {
        openings.append((path, sceneID))
        guard !isOpeningLinks else { return }
        isOpeningLinks = true
        Task {
            while !openings.isEmpty {
                await openNext()
            }
            isOpeningLinks = false
            // Whatever came in meanwhile is for the window in use.
            lookAgain()
        }
    }

    private func openNext() async {
        let router = DeepLinkRouter.shared
        // A link that is there already (the push that started the app) goes first: the router holds one.
        await wait { router.pending != nil }
        // The person signed out meanwhile: the router would keep the link for whoever signs in next.
        guard case .signedIn = AuthManager.shared.state else {
            openings = []
            return
        }
        guard !openings.isEmpty else { return }
        let next = openings.removeFirst()
        // Closed meanwhile: its link goes with it.
        guard Self.scene(withID: next.sceneID) != nil else { return }
        router.handle(path: next.path)
        guard let link = router.pending else { return }
        opening = (next.sceneID, link)
        // Until its tabs have taken it (they may still be loading), a plan's tab what it is handed included.
        await wait {
            if Self.scene(withID: next.sceneID) == nil {
                // Closed before it got there.
                if router.pending == link { _ = router.consume() }
                if link.isPlan { PlansNavigator.shared.pending = nil }
            }
            return router.pending == link || (link.isPlan && (self.handingOver > 0 || PlansNavigator.shared.pending != nil))
        }
        opening = nil
    }

    /// The person signed out: what the windows were still to open goes, so the router doesn't keep it for the next one.
    func dropOpenings() {
        openings = []
        guard let link = opening?.link else { return }
        if DeepLinkRouter.shared.pending == link { _ = DeepLinkRouter.shared.consume() }
        if link.isPlan { PlansNavigator.shared.pending = nil }
    }

    /// While `isBusy`, 10 seconds at most.
    private func wait(while isBusy: () -> Bool) async {
        for _ in 0..<100 {
            guard isBusy() else { return }
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    /// For a link a window's root has taken but can hand to a tab only once `work` has found something out (whether
    /// Plans is on): until then a window that is opening it stays the one that takes it.
    func handsOver(_ work: @escaping @MainActor () async -> Void) {
        handingOver += 1
        Task {
            await work()
            handingOver -= 1
        }
    }

    // MARK: What every window shares

    /// For a sheet, cover or alert that state shared by the whole app opens (`SomePrompt.shared.request`): the window in
    /// use when it opened shows it, the others don't. If the page that shows it isn't open there, the next window the
    /// person uses that has it does. Another item (another id) opened under the same name belongs to the window in use
    /// when that one came, and the one before it closes where it was. Pass the shared state's binding, a name for it, and
    /// the window (`\.appSceneID`). With one window this is the binding itself.
    func oneWindow<Item: Identifiable>(_ item: Binding<Item?>, _ name: String, in sceneID: String?) -> Binding<Item?> {
        oneWindow(item, name, in: sceneID) { AnyHashable($0.id) }
    }

    /// `oneWindow` for an alert or sheet shown by a flag. It stays in its window until it is put away: a flag that is up
    /// can't say that another window asks for it too (an item whose id is the window can).
    func oneWindow(_ isPresented: Binding<Bool>, _ name: String, in sceneID: String?) -> Binding<Bool> {
        let item = Binding<Bool?> { isPresented.wrappedValue ? true : nil } set: { isPresented.wrappedValue = $0 ?? false }
        let here = oneWindow(item, name, in: sceneID) { AnyHashable($0) }
        return Binding { here.wrappedValue ?? false } set: { here.wrappedValue = $0 ? true : nil }
    }

    private func oneWindow<Item>(
        _ item: Binding<Item?>,
        _ name: String,
        in sceneID: String?,
        id: @escaping (Item) -> AnyHashable
    ) -> Binding<Item?> {
        Binding {
            guard let value = item.wrappedValue else {
                self.presenters[name] = nil
                return nil
            }
            return self.presents(name, id(value), in: sceneID) ? value : nil
        } set: { value in
            // A sheet that has just closed says so by this too. By then another window may have opened something new here.
            if let shown = item.wrappedValue, !self.presents(name, id(shown), in: sceneID) { return }
            // An alert says it closed once more as it leaves. Its window must not stay noted: the next may be another's.
            if value == nil { self.presenters[name] = nil }
            item.wrappedValue = value
        }
    }

    /// The window that shows `item` under `name` (`oneWindow`): to bring it forward, or so that nothing opened in another
    /// window takes the item's place. Nil while no window shows it: for a moment after it opened, and after its window
    /// closed, until the person is where it can show.
    func window(showing item: some Identifiable, _ name: String) -> UIWindowScene? {
        guard let presenter = presenters[name], presenter.item == AnyHashable(item.id) else { return nil }
        return Self.scene(withID: presenter.sceneID)
    }

    /// A window, and the id of the item it shows.
    private struct Presenter {
        let sceneID: String
        let item: AnyHashable
    }

    /// Whether the window `sceneID` is the one showing `item` under `name`: the first window in use that asked, until the
    /// item is put away or that window closes.
    private func presents(_ name: String, _ item: AnyHashable, in sceneID: String?) -> Bool {
        // Asked again when that window closes.
        _ = linkTurn
        // A window that is closing says that its sheet has closed too: what was open in it is the others' to show.
        if UIApplication.shared.supportsMultipleScenes, let sceneID, Self.scene(withID: sceneID) == nil { return false }
        let severalWindows = Self.windowScenes.count > 1
        if severalWindows {
            linkWaits = true
            if let presenter = presenters[name], presenter.item == item, Self.scene(withID: presenter.sceneID) != nil {
                return presenter.sceneID == sceneID
            }
        }
        let current = Self.current?.session.persistentIdentifier
        // The only window shows it, whether or not the view that asks knows its window yet. It is noted, so it stays there
        // when a second window opens. Of several, the one in use is noted only once it asks: it may not have the page open.
        guard !severalWindows || current == sceneID else { return false }
        presenters[name] = current.map { Presenter(sceneID: $0, item: item) }
        return true
    }

    /// Have the windows ask again for what none of them has taken.
    fileprivate func lookAgain() {
        guard linkWaits else { return }
        linkWaits = false
        linkTurn += 1
    }
}

extension DeepLinkRouter {
    /// The waiting link as the window `sceneID` sees it: nil while another window is the one to open it
    /// (`AppScenes.takesLinks(in:)`). With one window this is `pending`.
    func pending(in sceneID: String?) -> Destination? {
        guard let pending, AppScenes.shared.takes(pending, in: sceneID) else { return nil }
        return pending
    }
}

private extension DeepLinkRouter.Destination {
    var isPlan: Bool {
        if case .plan = self { true } else { false }
    }
}

private extension UIWindow {
    /// Not one of the system's (the keyboard's).
    var isMadeByApp: Bool {
        type(of: self) == UIWindow.self || Bundle(for: type(of: self)) == .main
    }
}

extension UIWindowScene {
    /// Up in front of the person, or about to be.
    var isOnScreen: Bool {
        activationState == .foregroundActive || activationState == .foregroundInactive
    }
}

// MARK: - Each window knows its own scene

extension EnvironmentValues {
    /// The `UISceneSession.persistentIdentifier` of the window this view is in; nil until the window is up. Pass it to
    /// `AppScenes.shared.takesLinks(in:)`. The tabs' screens don't inherit it (each tab has a hosting controller of its
    /// own, `RootTabContainer`): they get it from the tab bar's model.
    @Entry var appSceneID: String?
}

extension View {
    /// Put once on a window's root: carries the window's scene id down (`\.appSceneID`), and tells `AppScenes` when
    /// the person touches this window, so "the window in use" follows them between windows side by side (`followUse`
    /// does it for the app's other windows, and for those who don't touch the screen).
    func carriesAppScene() -> some View {
        modifier(CarriesAppScene())
    }
}

private struct CarriesAppScene: ViewModifier {
    @State private var sceneID: String?

    func body(content: Content) -> some View {
        content
            .environment(\.appSceneID, sceneID)
            .background(AppSceneProbe(sceneID: $sceneID).frame(width: 0, height: 0).accessibilityHidden(true))
            // A window that asked before it knew its own id.
            .onChange(of: sceneID) { AppScenes.shared.lookAgain() }
    }
}

/// Reads the window it lands in and listens, without taking them, for touches anywhere in that window.
private struct AppSceneProbe: UIViewRepresentable {
    @Binding var sceneID: String?

    func makeUIView(context _: Context) -> ProbeView {
        let view = ProbeView()
        view.onScene = { id in
            if sceneID != id { sceneID = id }
        }
        return view
    }

    func updateUIView(_: ProbeView, context _: Context) {}

    final class ProbeView: UIView {
        var onScene: ((String) -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let window, let scene = window.windowScene else { return }
            let id = scene.session.persistentIdentifier
            // Not in the middle of SwiftUI's own update, which put this view in the window.
            Task { [weak self] in self?.onScene?(id) }
            // One window (every iPhone): nothing to follow, nothing added.
            if UIApplication.shared.supportsMultipleScenes { AppSceneProbe.follow(window) }
        }
    }

    static func follow(_ window: UIWindow) {
        guard !(window.gestureRecognizers ?? []).contains(where: { $0 is UseTouch }) else { return }
        window.addGestureRecognizer(UseTouch())
    }

    /// Notes the window a touch or a click starts in, then fails at once: it never takes a touch or delays one.
    final class UseTouch: UIGestureRecognizer, UIGestureRecognizerDelegate {
        init() {
            super.init(target: nil, action: nil)
            cancelsTouchesInView = false
            delaysTouchesBegan = false
            delaysTouchesEnded = false
            delegate = self
        }

        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            super.touchesBegan(touches, with: event)
            AppScenes.shared.use(view?.window?.windowScene ?? (view as? UIWindow)?.windowScene)
            state = .failed
        }

        func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool {
            true
        }
    }
}
