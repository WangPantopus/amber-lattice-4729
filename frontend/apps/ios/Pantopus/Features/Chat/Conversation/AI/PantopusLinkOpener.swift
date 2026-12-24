//
//  PantopusLinkOpener.swift
//  Pantopus
//
//  Opens a screen of the app from the Pantopus AI thread.
//

import SwiftUI

// MARK: - Opening app links from the thread

/// How the assistant thread opens a screen in the app (a link button, a
/// card's Open): through the deep-link router, after closing the Ask sheet
/// when the thread is in one.
struct PantopusLinkOpener {
    let open: @MainActor (URL) -> Void

    @MainActor
    func callAsFunction(_ url: URL) {
        open(url)
    }

    /// Only links the router can open: an unknown link gets no button.
    @MainActor
    static func url(_ raw: String) -> URL? {
        guard DeepLinkRouter.shared.canResolve(path: raw) else { return nil }
        return URL(string: DeepLinkRouter.normalizeIncoming(raw))
    }
}

private struct PantopusLinkOpenerKey: EnvironmentKey {
    static var defaultValue: PantopusLinkOpener {
        PantopusLinkOpener { url in DeepLinkRouter.shared.handle(url: url) }
    }
}

extension EnvironmentValues {
    var openPantopusLink: PantopusLinkOpener {
        get { self[PantopusLinkOpenerKey.self] }
        set { self[PantopusLinkOpenerKey.self] = newValue }
    }
}
