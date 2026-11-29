//
//  ReinventedPostWindowParts.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 O): the window over the map's parts (`ReinventedPostWindow.swift`): today's
//  viewer in its card form inside it, and the window's rounded frame and shadow.
//

import SwiftUI

/// Today's viewer in its card form, inside the window. Equatable by the watching it plays, so moving the window never
/// builds the viewer again (PHASE-6 D: nothing rebuilds under a moving finger).
struct ReinventedPostWindowViewer: View, Equatable {
    let session: MomentsWatchSession
    let scheme: ColorScheme
    let onClose: @MainActor () -> Void

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.session === rhs.session && lhs.scheme == rhs.scheme
    }

    var body: some View {
        MomentsViewer(
            session: session,
            systemScheme: scheme,
            stopsOnDisappear: true,
            presentation: .card,
            onHideAuthor: { _ in },
            onShowAuthor: { _ in },
            onClose: onClose
        )
        // Another Moment opened in the window is a viewer of its own, started from its beginning.
        .id(session.id)
    }
}
