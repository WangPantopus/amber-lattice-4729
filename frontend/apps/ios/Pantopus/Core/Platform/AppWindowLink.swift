//
//  AppWindowLink.swift
//  Pantopus
//
//  A chat, a post or a plan opened in a window of its own on an iPad: from a
//  row's long-press (right-click) menu, "Open in New Window", or by dragging
//  the row to the side of the screen. The new window is the whole app, the
//  same as the first one, and goes straight to what was opened, so every
//  screen works there as it does in the first window (as Notes and Safari do).
//  Where windows can't be opened (every iPhone) none of this shows.
//

import SwiftUI
import UIKit

/// What a new window opens: an app path the deep-link router reads (`/chat/<room>`, `/posts/<id>`, `/plans/<id>`)
/// and the window's name in the iPad's window switcher.
struct AppWindowLink: Hashable, Codable {
    let path: String
    let title: String

    /// The user activity a new window is asked for with (declared in `NSUserActivityTypes`, `project.yml`).
    static let activityType = "app.pantopus.window"
    private static let pathKey = "path"
    private static let titleKey = "title"

    static func chat(roomID: String, title: String) -> AppWindowLink {
        AppWindowLink(path: "/chat/\(roomID)", title: title)
    }

    static func post(id: String, title: String) -> AppWindowLink {
        AppWindowLink(path: "/posts/\(id)", title: title)
    }

    static func plan(id: String, title: String) -> AppWindowLink {
        AppWindowLink(path: "/plans/\(id)", title: title)
    }

    init(path: String, title: String) {
        self.path = path
        self.title = title
    }

    init?(_ activity: NSUserActivity) {
        guard activity.activityType == Self.activityType,
              let path = activity.userInfo?[Self.pathKey] as? String, path.hasPrefix("/") else { return nil }
        self.path = path
        title = activity.userInfo?[Self.titleKey] as? String ?? ""
    }

    var userActivity: NSUserActivity {
        let activity = NSUserActivity(activityType: Self.activityType)
        activity.title = title
        activity.userInfo = [Self.pathKey: path, Self.titleKey: title]
        activity.targetContentIdentifier = path
        return activity
    }

    /// Open it in a window of its own, or bring forward the window that already shows it.
    @MainActor func open() {
        let existing = UIApplication.shared.openSessions.first { $0.userInfo?[Self.pathKey] as? String == path }
        UIApplication.shared.requestSceneSessionActivation(existing, userActivity: userActivity, options: nil)
    }

    /// What a drag of the row carries: the window to make when it's dropped at the side of the screen.
    var itemProvider: NSItemProvider {
        let provider = NSItemProvider()
        provider.registerObject(userActivity, visibility: .all)
        provider.suggestedName = title
        return provider
    }

    /// Remember on the scene which link its window shows, so opening the same chat again brings it forward.
    @MainActor func mark(_ scene: UIWindowScene) {
        scene.session.userInfo = [Self.pathKey: path]
        if !title.isEmpty { scene.title = title }
    }
}

extension View {
    /// On an iPad: the row's long-press (right-click) menu gets "Open in New Window", and the row can be dragged to the
    /// side of the screen to open there. Elsewhere (and with `link` nil) the view is untouched. For a row that already
    /// has a context menu, put `AppWindowLinkButton(link)` in that menu instead.
    func opensInOwnWindow(_ link: AppWindowLink?) -> some View {
        modifier(OpensInOwnWindow(link: link))
    }
}

/// "Open in New Window", for a context menu a row already has. Shows only where windows can be opened.
struct AppWindowLinkButton: View {
    let link: AppWindowLink?
    @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows

    init(_ link: AppWindowLink?) {
        self.link = link
    }

    var body: some View {
        if supportsMultipleWindows, let link {
            Button {
                link.open()
            } label: {
                Label("Open in New Window", systemImage: "macwindow.badge.plus")
            }
            .accessibilityIdentifier("openInNewWindow")
        }
    }
}

private struct OpensInOwnWindow: ViewModifier {
    let link: AppWindowLink?
    @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows

    func body(content: Content) -> some View {
        if supportsMultipleWindows, let link {
            content
                .contextMenu { AppWindowLinkButton(link) }
                .onDrag { link.itemProvider }
        } else {
            content
        }
    }
}

// MARK: - The window side

extension View {
    /// Put on every window's root, inside `carriesAppScene()`: a window opened for a chat, a post or a plan goes
    /// straight to it once someone is signed in, and an open window asked again for its link goes back to it.
    func opensWindowLink() -> some View {
        modifier(OpensWindowLink())
    }
}

private struct OpensWindowLink: ViewModifier {
    @Environment(\.appSceneID) private var sceneID
    @Environment(AuthManager.self) private var auth
    /// What this window was opened for, kept with the window so it reopens there after a relaunch.
    @SceneStorage("pantopus.window.link") private var storedLink = ""
    /// Opened since this window's root appeared (a relaunch opens it again, in its own window).
    @State private var openedLink: String?

    private var isSignedIn: Bool {
        if case .signedIn = auth.state { return true }
        return false
    }

    func body(content: Content) -> some View {
        content
            .onContinueUserActivity(AppWindowLink.activityType) { activity in
                // This window, already open, was asked for its link again: go back to it.
                guard let link = AppWindowLink(activity) else { return }
                remember(link)
                openedLink = nil
            }
            .onChange(of: sceneID, initial: true) { _, id in
                guard let id, let link = AppScenes.shared.takeWindowLink(for: id) else { return }
                remember(link)
            }
            .task(id: "\(sceneID ?? "")|\(storedLink)|\(isSignedIn)|\(openedLink ?? "")") {
                openIfReady()
            }
    }

    private func remember(_ link: AppWindowLink) {
        guard let data = try? JSONEncoder().encode(link), let text = String(data: data, encoding: .utf8) else { return }
        storedLink = text
    }

    private func openIfReady() {
        guard isSignedIn, let sceneID, !storedLink.isEmpty, openedLink != storedLink,
              let link = try? JSONDecoder().decode(AppWindowLink.self, from: Data(storedLink.utf8)) else { return }
        openedLink = storedLink
        if let scene = AppScenes.scene(withID: sceneID) { link.mark(scene) }
        AppScenes.shared.routeNextLink(to: sceneID)
        DeepLinkRouter.shared.handle(path: link.path)
    }
}
