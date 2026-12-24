//
//  CallWindow.swift
//  Pantopus
//
//  The call is drawn in a window of its own over the app: whatever page,
//  sheet or lock is up, the person can see who it is and hang up. Made small,
//  it is a bar at the top and the rest of the window lets touches through.
//

import SwiftUI
import UIKit

@MainActor
final class CallWindow {
    static let shared = CallWindow()

    /// Over the app's lock (`AppLockWindowPresenter`), which shows nothing of a call; under the app switcher's cover.
    private static let level = UIWindow.Level(rawValue: UIWindow.Level.alert.rawValue + 1.5)

    private var window: PassingWindow?
    private var making: Task<Void, Never>?

    private init() {
        // A phone that rang while the app was closed has no window until the person opens it.
        NotificationCenter.default.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { CallWindow.shared.update(showing: CallCenter.shared.showing) }
        }
    }

    func update(showing: CallCenter.Showing?) {
        // While CallKit rings, the phone's own screen is the call's.
        guard let showing, showing.phase != .incoming || !CallKitBridge.isAvailable else {
            window?.isHidden = true
            window?.rootViewController = nil
            window = nil
            barMoved(to: nil)
            return
        }
        guard window?.windowScene == nil, let scene = AppScenes.current else { return }
        scene.windows.forEach { $0.endEditing(true) }
        let made = PassingWindow(windowScene: scene)
        let host = UIHostingController(rootView: CallView { [weak self] bar in self?.barMoved(to: bar) })
        host.view.backgroundColor = .clear
        made.windowLevel = Self.level
        made.rootViewController = host
        made.isHidden = false
        window = made
    }

    private func barMoved(to bar: CGRect?) {
        window?.bar = bar
        window?.accessibilityViewIsModal = bar == nil
        making?.cancel()
        making = Task { [weak self] in
            repeat {
                self?.makeRoom(under: bar)
                // A sheet or a cover that opens meanwhile needs the room too, and nothing says when one does.
                try? await Task.sleep(for: .milliseconds(250))
            } while bar != nil && !Task.isCancelled
        }
    }

    /// The app's pages start under the bar, so it never lies over a Back or Close button.
    private func makeRoom(under bar: CGRect?) {
        for shown in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).flatMap(\.windows)
            where shown.windowLevel == .normal {
            // Only the window under the call gets it; a second iPad window has no bar.
            let bar = shown.windowScene == window?.windowScene ? bar : nil
            var next = shown.rootViewController
            while let page = next {
                next = page.presentedViewController
                let top = max(page.view.convert(CGPoint.zero, to: shown).y, shown.safeAreaInsets.top)
                let room = bar.map { max(0, $0.maxY + Spacing.s1 - top) } ?? 0
                // A sheet keeps what it got first: while it is dragged its top moves, and its content shouldn't jump.
                let isSheet = page.presentingViewController != nil && page.additionalSafeAreaInsets.top > 0
                if room == 0 || !isSheet, page.additionalSafeAreaInsets.top != room { page.additionalSafeAreaInsets.top = room }
            }
        }
    }
}

/// Takes every touch while the call fills it, and only the bar's while the call is small.
private final class PassingWindow: UIWindow {
    var bar: CGRect?

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        if let bar { return bar.contains(point) }
        return super.point(inside: point, with: event)
    }
}
