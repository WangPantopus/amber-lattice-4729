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

    /// One's own kept Moment, from My Atlas: in the window as anybody else's, or in a sheet on the phone's shape.
    func open(own moment: MomentDTO, in atlas: ReinventedAtlasModel, orIn sheet: Binding<MomentDTO?>) {
        if !open(kept: moment, in: atlas) { sheet.wrappedValue = moment }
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

extension EnvironmentValues {
    /// A Moment's picture smaller than a phone's (the window on the open Duo) with its words and replies in the column under
    /// it: the picture doesn't say them again, letter by letter over itself.
    @Entry var momentWordsBeside = false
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
    /// What shows decides: a Moment's window (a post with pictures has it too), a kept Moment's, or the page's.
    var shownSize: CGSize {
        if model.kept != nil { return keptLayout?.size ?? pageSize }
        return model.watching == nil && model.postModel?.windowMedia == nil ? pageSize : layout.size
    }

    /// A post's window: 520 pt wide (less on a narrow room), as tall as a Moment's.
    private var pageSize: CGSize {
        let room = halves.window
        let height = max(min(room.height - 2 * Self.margin, Self.tallest), 320)
        return CGSize(width: min(Self.postWidth, room.width - 2 * Self.gap), height: height)
    }

    /// A kept Moment's window where the screen has no fold: its picture at 9:16, as large as fits, where a Moment that is
    /// still up has its card, and who, when and the words where that has its column: beside the picture, or under it on an
    /// iPad upright, where the window then leaves the list in view. Nil on the open Duo, whose half holds one column.
    var keptLayout: Layout? {
        guard fold == nil else { return nil }
        let room = halves.window
        let below: CGFloat = 260
        let tall = room.height - 2 * Self.margin - Self.bar
        let largest = min(tall, Self.tallest - Self.bar) * 9 / 16
        let besideList = max(room.width - (besides?.width ?? 380) - 3 * Self.gap, Self.column)
        let upright = min(largest, (tall - below) * 9 / 16, besideList)
        let beside = room.width >= room.height || upright < Self.column
        let width = (beside ? min(largest, room.width - Self.rail - Self.column - 2 * Self.gap) : upright).rounded(.down)
        let card = CGSize(width: width, height: (width * 16 / 9).rounded(.down))
        return Layout(
            size: CGSize(width: beside ? width + Self.column : width, height: Self.bar + card.height + (beside ? 0 : below)),
            card: card,
            beside: beside,
            column: beside ? 0 : below
        )
    }

    /// A kept Moment: anybody else's, or one's own from My Atlas.
    @ViewBuilder
    func keptCard(_ moment: MomentDTO) -> some View {
        if let atlas = model.atlas {
            ReinventedAtlasItem(moment: moment, model: atlas, inWindow: true, laid: keptLayout) {
                // Deleted once another was opened from the list beside it: that one stays.
                if model.kept?.id == moment.id { model.close() }
            }
        } else {
            ReinventedKeptItem(
                moment: moment,
                onClose: { model.close() },
                onAuthor: keptAuthor(moment),
                inWindow: true,
                laid: keptLayout
            )
        }
    }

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

extension ReinventedPostWindowHost {
    /// The open Duo held upright, or an iPad window made narrower: what was open in the window goes on as that shape shows
    /// it, a post on its page with the words typed under it, a board or a kept Moment in its sheet.
    func became(wide: Bool) {
        let (post, board, kept, own) = (model.post, model.board, model.kept, model.atlas != nil)
        model.became(wide: wide)
        guard !wide else { return }
        if let post { onOpenPost(post) }
        if let board { PinboardPrompt.shared.fromList = .init(id: board) }
        if let kept { onKept(kept, own) }
    }
}
