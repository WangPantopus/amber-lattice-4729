//
//  AppWindow.swift
//  Pantopus
//
//  The size of the window the app shows in: a phone's screen, or an iPad
//  window, which can be smaller than the iPad's screen. Read from the app's
//  window scene, not `UIScreen.main`, which Apple is retiring, which is the
//  whole screen on an iPad, and which is ambiguous on a phone with two screens
//  (iPhone Duo).
//

import UIKit

@MainActor
enum AppWindow {
    /// The height of the app's window (the one in use, of several on an iPad), or nil before its scene is up.
    static var height: CGFloat? {
        AppScenes.current?.coordinateSpace.bounds.height
    }

    /// Whatever is on top now (a sheet over a cover over a tab), to present over.
    @MainActor static var topViewController: UIViewController? {
        AppScenes.currentWindow?.rootViewController.map(topMost)
    }

    /// A sheet or a cover lies over the tabs.
    @MainActor static var isCovered: Bool {
        AppScenes.currentWindow?.rootViewController?.presentedViewController != nil
    }

    /// What is on top of `controller` (a sheet over a cover over a tab): to present over, in that controller's window.
    @MainActor static func topMost(of controller: UIViewController) -> UIViewController {
        if let presented = controller.presentedViewController { return topMost(of: presented) }
        if let nav = controller as? UINavigationController, let visible = nav.visibleViewController { return topMost(of: visible) }
        if let tab = controller as? UITabBarController, let selected = tab.selectedViewController { return topMost(of: selected) }
        return controller
    }
}
