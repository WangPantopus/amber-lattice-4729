//
//  PantopusSceneDelegate.swift
//  Pantopus
//
//  The app's window scene, for what only the scene can say about an iPad
//  window: its smallest size, and where iPadOS puts the window buttons (close,
//  minimize, full screen) in a window that isn't full screen, and which chat,
//  post or plan a window opened for it shows (`AppWindowLink`). SwiftUI makes
//  the scene's window and still runs `PantopusApp`; this delegate only answers
//  those questions (`AppDelegate` names it for every scene).
//

import UIKit

final class PantopusSceneDelegate: NSObject, UIWindowSceneDelegate {
    /// An iPad window never gets smaller than an iPhone SE's screen, the
    /// smallest phone the app is laid out for.
    static let smallestWindow = CGSize(width: 375, height: 667)

    func scene(_ scene: UIScene, willConnectTo _: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        // A window opened for a chat, a post or a plan (`AppWindowLink`): its root opens it once it is up. Not `lazy`: that
        // asks twice, and a link is handed out once.
        if let link = options.userActivities.compactMap(AppWindowLink.take).first {
            AppWindowLinks.arrives(link, in: windowScene)
        }
        guard windowScene.traitCollection.userInterfaceIdiom == .pad else { return }
        windowScene.sizeRestrictions?.minimumSize = Self.smallestWindow
    }

    #if compiler(>=6.2)
    /// Every screen draws its own header with the side menu, Back or Close at
    /// the top left, where iPadOS 26 and later put the window buttons of a
    /// window that isn't full screen. The minimal style gives the buttons a
    /// slim strip of their own above the app: the window's top safe area grows
    /// by it, so every screen, cover and sheet stays below them. In a window
    /// tiled into the screen's top-left corner they share the status bar's
    /// row, or sit just under it, where `WindowControlsClearance` makes room.
    /// Full screen there are no buttons and nothing moves; iPhones have none.
    @available(iOS 26.0, *)
    func preferredWindowingControlStyle(for _: UIWindowScene) -> UIWindowScene.WindowingControlStyle {
        .minimal
    }
    #endif
}
