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

    /// An order in an Ask reply returns to its conversation like an order card.
    /// The separate Ask sheet keeps its own dismissal and link handler.
    static func inMessages(_ tabs: RootTabModel?) -> Self {
        Self { url in
            let router = DeepLinkRouter.shared
            guard let tabs, case .order = router.resolve(url: url) else { return router.handle(url: url) }
            tabs.openFromChat(url.absoluteString, sheetRoomId: nil)
        }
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
