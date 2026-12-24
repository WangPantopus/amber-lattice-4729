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
            return
        }
        guard window?.windowScene == nil, let scene = AppScenes.current else { return }
        scene.windows.forEach { $0.endEditing(true) }
        let made = PassingWindow(windowScene: scene)
        let host = UIHostingController(rootView: CallView { [weak made] bar in made?.bar = bar })
        host.view.backgroundColor = .clear
        made.windowLevel = Self.level
        made.rootViewController = host
        made.isHidden = false
        window = made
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
