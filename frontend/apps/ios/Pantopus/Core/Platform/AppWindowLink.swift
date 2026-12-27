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
//  What leaves the app is kept plain: a dragged row and a request for a window
//  carry only a token, and while App lock is on a window's name in the Dock
//  and the window switcher is just "Chat", "Post" or "Plan". Signing out
//  closes the windows opened this way.
//

import SwiftUI
import UIKit

/// What a window is opened for.
struct AppWindowLink: Hashable, Codable {
    enum Kind: String, Codable {
        case chat, post, plan
    }

    let kind: Kind
    let id: String
    /// Its name in the iPad's window switcher: the person's name, "Post by Mia Okoro", the plan's title.
    let title: String

    static func chat(roomID: String, title: String) -> AppWindowLink {
        AppWindowLink(kind: .chat, id: roomID, title: title)
    }

    static func post(id: String, title: String) -> AppWindowLink {
        AppWindowLink(kind: .post, id: id, title: title)
    }

    static func plan(id: String, title: String) -> AppWindowLink {
        AppWindowLink(kind: .plan, id: id, title: title)
    }

    /// The app path the deep-link router opens.
    var path: String {
        switch kind {
        case .chat: "/chat/\(id)"
        case .post: "/posts/\(id)"
        case .plan: "/plans/\(id)"
        }
    }

    /// The window's name, which the Dock and the window switcher show outside the app.
    @MainActor var windowTitle: String {
        guard AppLockManager.shared.preferenceEnabled || title.isEmpty else { return title }
        return switch kind {
        case .chat: "Chat"
        case .post: "Post"
        case .plan: "Plan"
        }
    }
}

// MARK: - Asking for a window

@MainActor
extension AppWindowLink {
    /// The user activity a new window is asked for with (declared in `NSUserActivityTypes`, `project.yml`).
    static let activityType = "app.pantopus.window"
    private static let tokenKey = "token"
    /// In a window's session: the path it was opened for.
    fileprivate static let pathKey = "pantopus.window.path"

    /// Links on their way to a window that isn't up yet. The system, and any app a row is dropped on, is handed only
    /// a token: what the link opens, and its name, stay here. The last few are kept: a drag that was let go of leaves
    /// its token unused.
    private static var onTheirWay: [(token: String, link: AppWindowLink)] = []

    private func activity() -> NSUserActivity {
        let token = UUID().uuidString
        Self.onTheirWay = Self.onTheirWay.suffix(19) + [(token, self)]
        let activity = NSUserActivity(activityType: Self.activityType)
        activity.isEligibleForHandoff = false
        activity.userInfo = [Self.tokenKey: token]
        return activity
    }

    /// The link a window was asked for with, the first time it is asked.
    static func take(_ activity: NSUserActivity) -> AppWindowLink? {
        guard activity.activityType == activityType, let token = activity.userInfo?[tokenKey] as? String,
              let index = onTheirWay.firstIndex(where: { $0.token == token }) else { return nil }
        return onTheirWay.remove(at: index).link
    }

    /// Open it in a window of its own, or bring forward the window that was opened for it.
    func open() {
        let options = UIWindowScene.ActivationRequestOptions()
        options.requestingScene = AppScenes.current
        let existing = UIApplication.shared.openSessions.first { $0.userInfo?[Self.pathKey] as? String == path }
        let request = if let existing {
            UISceneSessionActivationRequest(session: existing, userActivity: activity(), options: options)
        } else {
            UISceneSessionActivationRequest(role: .windowApplication, userActivity: activity(), options: options)
        }
        UIApplication.shared.activateSceneSession(for: request)
    }

    /// What a drag of the row carries: the window to make when it's dropped at the side of the screen. The system makes
    /// the window, so it has to be able to read the activity; there is only the token to read.
    func itemProvider() -> NSItemProvider {
        let provider = NSItemProvider()
        provider.registerObject(activity(), visibility: .all)
        return provider
    }
}

// MARK: - The windows opened for something

/// Which of the open windows were opened for a chat, a post or a plan.
@MainActor
enum AppWindowLinks {
    /// What a window that is coming up was opened for, by scene id, until its root asks (`PantopusSceneDelegate`).
    private static var arriving: [String: AppWindowLink] = [:]
    /// What the windows that are up show, by scene id.
    private static var shown: [String: AppWindowLink] = [:]
    /// The other windows were cleared for the sign-out that is on now.
    private static var isCleared = false

    static func arrives(_ link: AppWindowLink, in scene: UIWindowScene) {
        arriving[scene.session.persistentIdentifier] = link
    }

    /// The link the window `sceneID` was opened for, once: nil after the first ask.
    static func takeArriving(for sceneID: String) -> AppWindowLink? {
        arriving.removeValue(forKey: sceneID)
    }

    /// The window `sceneID` shows `link` (nil: it isn't for anything in particular any more): its name, and the mark
    /// that brings it forward when the same thing is opened again.
    static func set(_ link: AppWindowLink?, for sceneID: String) {
        shown[sceneID] = link
        guard let scene = AppScenes.scene(withID: sceneID) else { return }
        scene.title = link?.windowTitle
        mark(scene.session, with: link)
    }

    /// The windows' names go plain with App lock on, and come back with it off. `refreshing`: the person has just
    /// switched it, so a window that isn't up now, whose name was set before, is asked to take it again too.
    static func rename(refreshing: Bool) {
        for (sceneID, link) in shown {
            AppScenes.scene(withID: sceneID)?.title = link.windowTitle
        }
        guard refreshing else { return }
        for session in UIApplication.shared.openSessions where session.scene == nil && isMarked(session) {
            UIApplication.shared.requestSceneSessionRefresh(session)
        }
    }

    /// Someone signed out: the windows opened for a chat, a post or a plan close, except the one they are in, so none
    /// is left with, or comes back to, what the last person had open. Every window says so when it hears of it, in no
    /// order to rely on; the first does it for all of them.
    static func signedOut() {
        AppScenes.shared.dropOpenings()
        let kept = AppScenes.current?.session.persistentIdentifier
        for session in UIApplication.shared.openSessions where isMarked(session) {
            set(nil, for: session.persistentIdentifier)
            // One that isn't up has no scene to go by.
            mark(session, with: nil)
            guard session.persistentIdentifier != kept else { continue }
            UIApplication.shared.requestSceneSessionDestruction(session, options: nil)
        }
    }

    /// Someone signed out just now: what the other windows, those that stay, still have of theirs goes too. A page UIKit
    /// put over one (Stripe's) doesn't go with the tabs under it, and one that is away keeps its old picture in the app
    /// switcher until iOS is asked for a new one.
    /// Once per sign-out: a window that hears of it late would close the sign-in form open in another by then. A session
    /// can end by itself while no window is on screen: then every one of them is cleared.
    static func clearOtherWindows() {
        guard !isCleared, UIApplication.shared.supportsMultipleScenes else { return }
        isCleared = true
        let kept = AppScenes.current.flatMap { $0.isOnScreen ? $0 : nil }
        for session in UIApplication.shared.openSessions where session.role == .windowApplication && session != kept?.session {
            let scene = session.scene as? UIWindowScene
            for window in scene?.windows ?? [] where window.rootViewController?.presentedViewController != nil {
                window.rootViewController?.dismiss(animated: false)
            }
            if scene?.isOnScreen != true { UIApplication.shared.requestSceneSessionRefresh(session) }
        }
    }

    /// Nobody is signed out any more: the next sign-out clears again.
    static func signedIn() {
        isCleared = false
    }

    private static func mark(_ session: UISceneSession, with link: AppWindowLink?) {
        var info = session.userInfo ?? [:]
        info[AppWindowLink.pathKey] = link?.path
        session.userInfo = info
    }

    private static func isMarked(_ session: UISceneSession) -> Bool {
        session.userInfo?[AppWindowLink.pathKey] != nil
    }
}

// MARK: - The row's side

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
                .onDrag { link.itemProvider() }
        } else {
            content
        }
    }
}

// MARK: - The window's side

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
    @Environment(AppLockManager.self) private var appLock
    /// What this window was opened for, and by whom, kept with the window so it reopens there after a relaunch.
    @SceneStorage("pantopus.window.link") private var stored = ""
    /// Opened since this window's root appeared (a relaunch opens it again, in its own window).
    @State private var opened: String?

    private struct Stored: Codable {
        let link: AppWindowLink
        let account: String
    }

    /// What has to be known before a window that comes back opens its link; each change is another try.
    private struct Try: Equatable {
        let sceneID: String?
        let account: String?
        let stored: String
    }

    /// What the windows' names go by. An account's App lock setting is read as it signs in; a change without one is the
    /// person switching it.
    private struct Naming: Equatable {
        let account: String?
        let isLockOn: Bool
    }

    private var account: String? {
        if case let .signedIn(user) = auth.state { return user.id }
        return nil
    }

    private var isSignedOut: Bool {
        if case .signedOut = auth.state { return true }
        return false
    }

    func body(content: Content) -> some View {
        content
            .onContinueUserActivity(AppWindowLink.activityType) { activity in
                // This window, already open, was asked for its link again: go back to it.
                if let link = AppWindowLink.take(activity) { remember(link) }
            }
            .onChange(of: sceneID, initial: true) { _, id in
                if let id, let link = AppWindowLinks.takeArriving(for: id) { remember(link) }
            }
            // At the start too: a session can end while no window is up (a push the server answered with 401).
            .onChange(of: isSignedOut, initial: true) { before, signedOut in
                guard signedOut else {
                    AppWindowLinks.signedIn()
                    return
                }
                stored = ""
                AppWindowLinks.signedOut()
                if !before { AppWindowLinks.clearOtherWindows() }
            }
            .onChange(of: Naming(account: account, isLockOn: appLock.preferenceEnabled)) { old, new in
                // Signing in with the lock on starts locked, and the names were plain already.
                let switched = new.account != nil && old.account == new.account && !appLock.isLocked
                AppWindowLinks.rename(refreshing: switched)
            }
            .onChange(of: Try(sceneID: sceneID, account: account, stored: stored), initial: true) { openIfReady() }
    }

    private func remember(_ link: AppWindowLink) {
        guard let account, let data = try? JSONEncoder().encode(Stored(link: link, account: account)) else { return }
        stored = String(bytes: data, encoding: .utf8) ?? ""
        // From here, not by watching: asked for the same link again, nothing it could watch changes.
        openIfReady(asked: true)
    }

    /// `asked`: the window was asked for its link, so it goes there though it has been before.
    private func openIfReady(asked: Bool = false) {
        guard let account, let sceneID, !stored.isEmpty, asked || opened != stored else { return }
        guard let saved = try? JSONDecoder().decode(Stored.self, from: Data(stored.utf8)), saved.account == account else {
            // Someone else's, from before they signed in here.
            stored = ""
            AppWindowLinks.set(nil, for: sceneID)
            return
        }
        opened = stored
        AppWindowLinks.set(saved.link, for: sceneID)
        AppScenes.shared.open(path: saved.link.path, in: sceneID)
    }
}
