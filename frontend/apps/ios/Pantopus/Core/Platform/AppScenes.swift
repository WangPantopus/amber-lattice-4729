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
import UIKit

@MainActor
@Observable
final class AppScenes {
    static let shared = AppScenes()

    /// The window the person last touched, typed in, or brought forward (`UISceneSession.persistentIdentifier`).
    private(set) var focusedSceneID: String?
    @ObservationIgnored private weak var focusedScene: UIWindowScene?

    /// A link one window opened for itself (`AppWindowLink`): only that window's tabs take the next link.
    @ObservationIgnored private var linkTarget: (sceneID: String, until: Date)?

    @ObservationIgnored private var observers: [NSObjectProtocol] = []

    private init() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIWindow.didBecomeKeyNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated { AppScenes.shared.focus((note.object as? UIWindow)?.windowScene) }
        })
        observers.append(center.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated { AppScenes.shared.focus(note.object as? UIWindowScene) }
        })
    }

    /// Record that the person is using `scene` now.
    func focus(_ scene: UIWindowScene?) {
        guard let scene else { return }
        focusedScene = scene
        let id = scene.session.persistentIdentifier
        if focusedSceneID != id { focusedSceneID = id }
    }

    /// Every window scene the app has on screen or in the background.
    static var windowScenes: [UIWindowScene] {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    }

    /// The window scene to use now: the one the person is using while it is still in the foreground, else the first
    /// foreground-active one, else any. Use it in place of `connectedScenes.first { … foregroundActive }`.
    static var current: UIWindowScene? {
        let scenes = windowScenes
        if let focused = shared.focusedScene, scenes.contains(focused),
           focused.activationState == .foregroundActive || focused.activationState == .foregroundInactive {
            return focused
        }
        return scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    }

    /// The key window of `current` (the app's own window, not an overlay that never becomes key).
    static var currentWindow: UIWindow? {
        guard let scene = current else { return nil }
        return scene.keyWindow ?? scene.windows.first { !$0.isHidden }
    }

    /// Whether the tabs in the window `sceneID` should take the pending link now (`DeepLinkRouter.shared.pending`,
    /// a push tap, a widget). With one window: always. With more: the window that asked for its own link, else the
    /// window the person is using. Call `didTakeLink()` after taking it.
    func takesLinks(in sceneID: String?) -> Bool {
        let scenes = Self.windowScenes
        guard scenes.count > 1, let sceneID else { return true }
        if let target = linkTarget, target.until > Date(), scenes.contains(where: { $0.session.persistentIdentifier == target.sceneID }) {
            return target.sceneID == sceneID
        }
        guard let focused = Self.current else { return true }
        return focused.session.persistentIdentifier == sceneID
    }

    /// The next link belongs to the window `sceneID` (it opened as that link's window).
    func routeNextLink(to sceneID: String) {
        linkTarget = (sceneID, Date().addingTimeInterval(10))
    }

    /// A window's tabs took the pending link.
    func didTakeLink() {
        linkTarget = nil
    }

    // MARK: Windows opened for one thing

    /// The chat, post or plan each window was opened for, by scene id, until its root opens it.
    @ObservationIgnored private var windowLinks: [String: AppWindowLink] = [:]

    /// The scene `scene` connected for `link` (`PantopusSceneDelegate`).
    func setWindowLink(_ link: AppWindowLink, for scene: UIWindowScene) {
        windowLinks[scene.session.persistentIdentifier] = link
        link.mark(scene)
    }

    /// The link the window `sceneID` was opened for, once: nil after the first ask.
    func takeWindowLink(for sceneID: String) -> AppWindowLink? {
        windowLinks.removeValue(forKey: sceneID)
    }

    static func scene(withID sceneID: String) -> UIWindowScene? {
        windowScenes.first { $0.session.persistentIdentifier == sceneID }
    }
}

// MARK: - Each window knows its own scene

extension EnvironmentValues {
    /// The `UISceneSession.persistentIdentifier` of the window this view is in; nil until the window is up. Pass it to
    /// `AppScenes.shared.takesLinks(in:)`.
    @Entry var appSceneID: String?
}

extension View {
    /// Put once on a window's root: carries the window's scene id down (`\.appSceneID`), and tells `AppScenes` when
    /// the person touches this window, so "the window in use" follows them between windows side by side.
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

    func updateUIView(_ view: ProbeView, context _: Context) {
        view.onScene = { id in
            if sceneID != id { sceneID = id }
        }
    }

    final class ProbeView: UIView {
        var onScene: ((String?) -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let window else { return }
            onScene?(window.windowScene?.session.persistentIdentifier)
            // One window (every iPhone): nothing to follow, nothing added.
            guard UIApplication.shared.supportsMultipleScenes,
                  !(window.gestureRecognizers ?? []).contains(where: { $0 is FocusTouch }) else { return }
            window.addGestureRecognizer(FocusTouch())
        }
    }

    /// Notes the window a touch starts in, then fails at once: it never takes a touch or delays one.
    final class FocusTouch: UIGestureRecognizer, UIGestureRecognizerDelegate {
        init() {
            super.init(target: nil, action: nil)
            cancelsTouchesInView = false
            delaysTouchesBegan = false
            delaysTouchesEnded = false
            delegate = self
        }

        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            super.touchesBegan(touches, with: event)
            AppScenes.shared.focus(view?.window?.windowScene)
            state = .failed
        }

        func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool {
            true
        }
    }
}
