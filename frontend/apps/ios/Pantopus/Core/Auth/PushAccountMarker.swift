//
//  PushAccountMarker.swift
//  Pantopus
//
//  Who is signed in to this app, for `PantopusNotificationService`. The app
//  writes it on every sign-in and sign-out (`AuthManager.setState`). The
//  extension can't read the app's Keychain or memory, so it reads this from the
//  shared App Group before a push is shown. Compiled into BOTH targets (see
//  `project.yml`); keep it Foundation-only.
//
//  Each app keeps its own key. A team phone can hold the store app and
//  "Pantopus Staging" side by side; signed by the same team, they share this
//  App Group. With one key, whichever app was opened last named its account for
//  both, and the other app's own pushes came in as "New notification" with a
//  tap that went nowhere (November 28).
//

import Foundation

public enum PushAccountMarker {
    public enum State: Equatable {
        /// Nothing to go on: the app hasn't run since it gained the extension,
        /// or the phone hasn't been unlocked since it restarted.
        case unknown
        case signedOut
        case signedIn(userId: String)
    }

    /// Declared in both targets' entitlements (`project.yml`).
    private static let appGroupId = "group.app.pantopus.ios"
    /// The key every app wrote before each got its own. Read only until this
    /// app writes its own, so an update that hasn't been opened yet keeps the
    /// account the version before it wrote. Never written again.
    private static let sharedKey = "pushAccountV1"
    /// Signing out writes this rather than removing the key, so it stays
    /// different from `unknown`.
    private static let signedOutValue = ""

    /// `pushAccountV1.com.pantopus.app` in the store app and its extension.
    static var key: String {
        "\(sharedKey).\(appBundleId)"
    }

    /// The app's bundle id in both targets: an extension's id is its app's plus
    /// one more part (`com.pantopus.app.notifications`).
    private static var appBundleId: String {
        let id = Bundle.main.bundleIdentifier ?? ""
        guard Bundle.main.bundleURL.pathExtension == "appex" else { return id }
        return id.split(separator: ".").dropLast().joined(separator: ".")
    }

    /// `nil` when nobody is signed in.
    public static func write(userId: String?) {
        UserDefaults(suiteName: appGroupId)?.set(userId ?? signedOutValue, forKey: key)
    }

    public static func read() -> State {
        let defaults = UserDefaults(suiteName: appGroupId)
        guard let value = defaults?.string(forKey: key) ?? defaults?.string(forKey: sharedKey) else { return .unknown }
        return value == signedOutValue ? .signedOut : .signedIn(userId: value)
    }
}
