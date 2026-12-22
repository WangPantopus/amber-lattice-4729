//
//  ReinventedPostWindowParts.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 O): the window over the map's parts (`ReinventedPostWindow.swift`): today's
//  viewer in its card form inside it, and the window's rounded frame, shadow and handle.
//

import SwiftUI

/// Today's viewer in its card form, inside the window. Equatable by the watching it plays, so moving the window never
/// builds the viewer again (PHASE-6 D: nothing rebuilds under a moving finger).
struct ReinventedPostWindowViewer: View, Equatable {
    let session: MomentsWatchSession
    let scheme: ColorScheme
    /// The place under the name, tapped: the map behind flies to the Moment's pin; the window stays.
    let onShowPlace: @MainActor (MomentRingDTO) -> Void
    let onClose: @MainActor () -> Void
    @Environment(\.appSceneID) private var sceneID

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.session === rhs.session && lhs.scheme == rhs.scheme
    }

    var body: some View {
        MomentsViewer(
            session: session,
            systemScheme: scheme,
            presentation: .card,
            onShowPlace: onShowPlace,
            onHideAuthor: { _ in ReinventedViewerPresenter.shared.authorChanged() },
            onShowAuthor: { _ in ReinventedViewerPresenter.shared.authorChanged() },
            onClose: onClose
        )
        // + over the window: the Moment under the Studio waits, and plays on when it closes; so does one that takes its
        // place meanwhile (a notification tapped).
        .onChange(of: ReinventedStudioPresenter.shared.isOver(sceneID), initial: true) { _, isOver in
            session.isUnderStudio = isOver
        }
        // It stops with its window, but not once the full screen has taken the same watching over (the Duo closed, turned or
        // stood on a table; an iPad's window made narrow): it plays on there, with what is open over it.
        .onDisappear { if ReinventedViewerPresenter.shared.watching !== session { session.end() } }
        // Another Moment opened in the window is a viewer of its own, started from its beginning.
        .id(session.id)
    }
}

extension ReinventedPostWindowModel {
    /// A Retake or a sky piece opened from a row, in a sheet over everything: a Moment that plays here makes way for it, as
    /// for any other row, instead of playing on under it. A post being read stays.
    func momentMakesWay() {
        if watching != nil { close() }
    }
}

/// The window's rounded frame, shadow, the top bar's handle over it, and its name for VoiceOver and the tools.
struct ReinventedPostWindowChrome<Handle: View>: ViewModifier {
    let size: CGSize
    let handle: Handle

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous)
        content
            .frame(width: size.width, height: size.height)
            .background(shape.fill(Color.black))
            .clipShape(shape)
            .shadow(color: .black.opacity(0.32), radius: 22, x: 0, y: 12)
            .shadow(color: .black.opacity(0.16), radius: 4, x: 0, y: 2)
            .overlay(alignment: .top) { handle }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("reinventedPulse.window")
    }
}

/// The map behind the window, dimmed 10% (it takes no touches: the map keeps every pan, pinch and turn).
struct ReinventedPostWindowDim: View {
    let model: ReinventedPostWindowModel

    var body: some View {
        if model.isOpen {
            Color.black.opacity(0.1)
                .ignoresSafeArea()
                .allowsHitTesting(false)
                .transition(.opacity)
                .accessibilityHidden(true)
        }
    }
}

extension View {
    /// On the map: a tap outside the window closes it. Attached only while the window is open, so with no window the
    /// map's touches are exactly as before.
    @MainActor
    func reinventedPostWindowTaps(_ model: ReinventedPostWindowModel) -> some View {
        gesture(TapGesture().onEnded { model.tappedMap() }, including: model.isOpen ? .all : .subviews)
    }
}

extension CGSize {
    static func + (lhs: CGSize, rhs: CGSize) -> CGSize {
        CGSize(width: lhs.width + rhs.width, height: lhs.height + rhs.height)
    }
}

extension CGPoint {
    static func - (lhs: CGPoint, rhs: CGPoint) -> CGSize {
        CGSize(width: lhs.x - rhs.x, height: lhs.y - rhs.y)
    }
}

extension ReinventedPostWindowHost {
    /// A kept Moment's name in the window: the window closes and the profile opens on the Pulse tab's stack, as a post's
    /// author does from here (a business's page by its link). None for the Pantopus account or a made-up name.
    func keptAuthor(_ moment: MomentDTO) -> (() -> Void)? {
        guard let link = ReinventedMomentWords.authorLink(moment.author) else { return nil }
        return {
            model.close()
            switch link {
            case let .person(userId):
                if let onRoute { onRoute(.publicProfile(userId: userId)) } else { DeepLinkRouter.shared.handle(path: "/u/\(userId)") }
            case let .business(businessId):
                DeepLinkRouter.shared.handle(path: "/business/\(businessId)")
            }
        }
    }
}
