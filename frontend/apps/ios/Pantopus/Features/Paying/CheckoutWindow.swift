//
//  CheckoutWindow.swift
//  Pantopus
//
//  The window a checkout opened from a link is shown in. While the app is starting its own screens still open and close
//  over the tabs, and a screen presented among them can be thrown away before anyone has seen it: here that was the
//  receipt of a payment. In a window of its own nothing else closes it, and what is under it stays as it was. Below the
//  app lock and the password prompt, which still cover it.
//

import UIKit

@MainActor
final class CheckoutWindow {
    static let shared = CheckoutWindow()

    private var window: UIWindow?
    /// The app's window, which types and presents again once the checkout is put away.
    private weak var below: UIWindow?

    private static let level = UIWindow.Level(rawValue: UIWindow.Level.normal.rawValue + 1)

    private init() {}

    /// Shows `screen` over everything, sliding up as a cover does. False before the app has a scene to show it in.
    func show(_ screen: UIViewController) -> Bool {
        guard let host = host() else { return false }
        screen.modalPresentationStyle = .overFullScreen
        host.present(screen, animated: true)
        return true
    }

    /// Slides `screen` away, and with the last one the window.
    func close(_ screen: UIViewController) {
        guard let host = screen.presentingViewController else { return }
        let isLast = host === window?.rootViewController
        // What opens next, from a button that closed this one, opens in the app's window.
        if isLast { below?.makeKey() }
        host.dismiss(animated: true) { [weak self] in
            if isLast { self?.putAway() }
        }
    }

    /// Signing out: nothing of the person's stays over the sign-in screen.
    func closeAll() {
        guard window != nil else { return }
        below?.makeKey()
        window?.isHidden = true
        window?.rootViewController = nil
        window = nil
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
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else { return nil }
        below = scene.windows.first { $0.isKeyWindow } ?? scene.windows.first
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
        guard window?.rootViewController?.presentedViewController == nil else {
            window?.makeKey()
            return
        }
        window?.isHidden = true
        window?.rootViewController = nil
        window = nil
    }
}
