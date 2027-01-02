//
//  CheckoutWindow.swift
//  Pantopus
//
//  The window a checkout opened from a link is shown in. While the app is starting its own screens still open and close
//  over the tabs, and a screen presented among them can be thrown away before anyone has seen it: here that was the
//  receipt of a payment. In a window of its own nothing else closes it, and what is under it stays as it was. Below the
//  app lock and the password prompt, which still cover it.
//
//  An iPad can have more than one app window. Each has a checkout of its own: what is half filled in or half paid in one
//  stays while a link or a notification opens in the other.
//

import UIKit

/// The checkouts of the app's windows.
@MainActor
final class CheckoutWindow {
    static let shared = CheckoutWindow()

    /// By the window (`\.appSceneID`) they are over.
    private var checkouts: [String: Checkout] = [:]

    private init() {
        // A window that has closed takes its checkout with it.
        _ = NotificationCenter.default.addObserver(forName: UIScene.didDisconnectNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                guard let closed = (note.object as? UIScene)?.session.persistentIdentifier else { return }
                CheckoutWindow.shared.checkouts.removeValue(forKey: closed)?.windowClosed()
            }
        }
    }

    /// The checkout of the window `sceneID`, or of the one in use. Nil before the app has a scene to show it in.
    func checkout(in sceneID: String?) -> Checkout? {
        guard let scene = sceneID.flatMap(AppScenes.scene(withID:)) ?? AppScenes.current else { return nil }
        let id = scene.session.persistentIdentifier
        if let checkout = checkouts[id] { return checkout }
        let checkout = Checkout(over: scene)
        checkouts[id] = checkout
        return checkout
    }

    /// Another screen was asked for in the window `sceneID` (a tapped notification), which would open unseen under that
    /// window's checkout. Another window's stays.
    func stepAside(in sceneID: String?) {
        // The only window's, whether or not the view that asks knows its window yet.
        let checkout = AppScenes.windowScenes.count > 1 ? sceneID.flatMap { checkouts[$0] } : checkouts.values.first
        checkout?.stepAside()
    }

    /// Signing out: nothing of the person's stays over the sign-in screen, in any window.
    func closeAll() {
        checkouts.values.forEach { $0.putAwayAtOnce() }
        checkouts = [:]
    }
}

/// The checkout over one of the app's windows.
@MainActor
final class Checkout {
    /// The window it is over (`\.appSceneID`).
    let sceneID: String
    private weak var scene: UIWindowScene?

    private var window: UIWindow?
    /// The app's window, which types and presents again once the checkout is put away.
    private weak var below: UIWindow?

    /// Closes the screen shown last, as its own Close does.
    private var leave: (@MainActor () -> Void)?
    /// The screen shown last makes way together with a sheet of its own (a shop's bag), not only once that is closed.
    private var takesItsSheets = false

    /// Asked for while the one before it was still sliding away, when the system would drop it: it opens right after.
    private var waiting: UIViewController?

    private static let level = UIWindow.Level(rawValue: UIWindow.Level.normal.rawValue + 1)

    fileprivate init(over scene: UIWindowScene) {
        self.scene = scene
        sceneID = scene.session.persistentIdentifier
    }

    /// Shows `screen` over everything in its window, sliding up as a cover does. False when that window has closed.
    func show(_ screen: UIViewController, takesItsSheets: Bool = false, leave: @escaping @MainActor () -> Void) -> Bool {
        guard let host = host() else { return false }
        self.leave = leave
        self.takesItsSheets = takesItsSheets
        screen.modalPresentationStyle = .overFullScreen
        if host.presentedViewController == nil {
            host.present(screen, animated: true)
        } else {
            waiting = screen
            Task { await presentWaiting() }
        }
        return true
    }

    /// Opens the screen that waits once what is leaving has left: well under a second, and never longer than two.
    private func presentWaiting() async {
        for _ in 0..<40 {
            guard waiting != nil else { return }
            if host()?.presentedViewController == nil { break }
            try? await Task.sleep(for: .milliseconds(50))
        }
        guard let screen = waiting, let host = host() else { return }
        waiting = nil
        host.present(screen, animated: true)
    }

    /// Slides `screen` away, and with the last one the window.
    func close(_ screen: UIViewController) {
        if waiting === screen {
            // Closed before it was seen.
            waiting = nil
            putAway()
            return
        }
        guard let host = screen.presentingViewController else { return }
        let isLast = host === window?.rootViewController
        // What opens next, from a button that closed this one, opens in the app's window.
        if isLast { below?.makeKey() }
        host.dismiss(animated: true) { [weak self] in
            if isLast { self?.putAway() }
        }
    }

    /// Closes for another screen asked for in this window. Something open over the checkout, Stripe's sheet above all, is
    /// finished first.
    fileprivate func stepAside() {
        guard let screen = window?.rootViewController?.presentedViewController, !screen.isBeingDismissed else { return }
        // Over a shop's bag only Stripe's sheet is one more.
        let above = takesItsSheets ? screen.presentedViewController?.presentedViewController : screen.presentedViewController
        guard above == nil else { return }
        leave?()
    }

    /// Its window has closed. The screen lets go of what it held, a booking's coupon above all, as its own Close does.
    fileprivate func windowClosed() {
        below = nil
        stepAside()
    }

    fileprivate func putAwayAtOnce() {
        guard window != nil else { return }
        below?.makeKey()
        window?.isHidden = true
        window?.rootViewController = nil
        window = nil
        leave = nil
        waiting = nil
    }

    /// The controller to present on: the top one in this window, which is made when there is none.
    private func host() -> UIViewController? {
        if let root = window?.rootViewController {
            var top = root
            while let next = top.presentedViewController, !next.isBeingDismissed {
                top = next
            }
            return top
        }
        guard let scene else { return nil }
        below = scene.keyWindow ?? scene.windows.first
        let root = UIViewController()
        root.view.backgroundColor = .clear
        let made = UIWindow(windowScene: scene)
        made.windowLevel = Self.level
        made.rootViewController = root
        made.makeKeyAndVisible()
        window = made
        return root
    }

    private func putAway() {
        // Another link opened while the last one was sliding away.
        guard waiting == nil, window?.rootViewController?.presentedViewController == nil else {
            window?.makeKey()
            return
        }
        window?.isHidden = true
        window?.rootViewController = nil
        window = nil
    }
}
