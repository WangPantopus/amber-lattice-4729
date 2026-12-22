//
//  ReinventedStudioCover.swift
//  Pantopus
//
//  The new Pulse's + opens the Studio ("Pulse, reinvented" phase 1, PHASE-1 §2.11). The Studio is presented from the
//  Pulse tab's root (`PulseTabRoot`), outside the tab's navigation stack, as the Moments tab presents it from its own
//  root: presented from inside the stack, a map opening in a sheet over the Studio (the drawer's) took the Studio's
//  view out of the window for a moment, which threw away the Studio's state and closed that sheet.
//  The Moment viewer the new Pulse opens is presented here too, for the same reason: from inside the stack, a
//  full-height sheet opened over the viewer (the field guide, a Retake) closed again right after it opened.
//

import SwiftUI

/// Who asked for the Studio: the new Pulse's + sets `composing`; the Pulse tab's root presents it.
@MainActor
@Observable
final class ReinventedStudioPresenter {
    static let shared = ReinventedStudioPresenter()

    var composing: MomentsComposeRequest? {
        didSet { if composing != nil { window = AppScenes.current?.session.persistentIdentifier } }
    }

    /// The app window (`\.appSceneID`) the Studio opened in.
    @ObservationIgnored private var window: String?
    /// A Moment was asked for while one is being made in another window: the person is told where it is.
    var saysWhere = false
    /// Counts the Studio closing, so the new Pulse reads its list again.
    private(set) var closings = 0

    /// Two windows on an iPad share the one Studio, as they share the camera. Open in the other one, it is never
    /// replaced or given up from here. Always false with one window.
    var isInAnotherWindow: Bool {
        guard composing != nil, let window, AppScenes.scene(withID: window) != nil else { return false }
        return window != AppScenes.current?.session.persistentIdentifier
    }

    /// Opens the Studio, for `context` if there is one. False when it is open in another window: the person is told.
    @discardableResult
    func open(_ request: MomentsComposeRequest, for context: TogetherStudio.Context? = nil) -> Bool {
        guard !isInAnotherWindow else {
            saysWhere = true
            return false
        }
        if let context {
            TogetherStudio.shared.reset()
            TogetherStudio.shared.context = context
        }
        composing = request
        return true
    }

    /// Brings the window with the open Studio forward.
    func goThere() {
        guard let scene = window.flatMap(AppScenes.scene(withID:)) else { return }
        let options = UIWindowScene.ActivationRequestOptions()
        options.requestingScene = AppScenes.current
        UIApplication.shared.activateSceneSession(for: UISceneSessionActivationRequest(session: scene.session, options: options))
    }

    func close() {
        composing = nil
        saysWhere = false
        closings += 1
        // What phase 3 chose in the Studio, or opened it for, goes with it.
        TogetherStudio.shared.reset()
        ShareInCoordinator.shared.studioClosed()
    }
}

/// Who asked for the Moment viewer: the new Pulse sets `watching` (a row, a ring, a link); the Pulse tab's root presents it.
@MainActor
@Observable
final class ReinventedViewerPresenter {
    static let shared = ReinventedViewerPresenter()

    var watching: MomentsWatchSession?
    /// Counts the viewer closing.
    private(set) var closings = 0
    /// Counts a person muted, blocked or shown again from a viewer: the list, the map and the strip read again, so
    /// what that person made leaves (or comes back) at once.
    private(set) var authorChanges = 0

    /// A viewer muted or blocked someone, or took a mute back.
    func authorChanged() {
        authorChanges += 1
    }

    func close() {
        // Closing by ✕ calls this, and the cover's binding calls it again as the cover goes: count it once.
        guard watching != nil else { return }
        watching = nil
        closings += 1
        Task { await MomentsTabDot.shared.reread() }
    }
}

/// The Studio's cover and the Moment viewer's, on the Pulse tab's root.
struct ReinventedStudioCover: ViewModifier {
    @State private var presenter = ReinventedStudioPresenter.shared
    @State private var viewer = ReinventedViewerPresenter.shared
    @Environment(\.appSceneID) private var sceneID
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content
            .fullScreenCover(item: AppScenes.shared.oneWindow($presenter.composing, "pulse.studio", in: sceneID)) { request in
                MomentsComposerChoice(request: request) { presenter.close() }
            }
            .alert(
                "You're making a Moment in another window",
                isPresented: AppScenes.shared.oneWindow($presenter.saysWhere, "pulse.studio.where", in: sceneID)
            ) {
                Button("Go to it") { presenter.goThere() }
                Button("Not now", role: .cancel) {}
            } message: {
                Text("Share it or close it there first. Then you can start a new one here.")
            }
            // A second cover on its own (clear) view: two on one view would let only one of them present.
            .background {
                Color.clear
                    .fullScreenCover(item: AppScenes.shared.oneWindow(watching, "pulse.viewer", in: sceneID)) { session in
                        MomentsViewer(
                            session: session,
                            systemScheme: colorScheme,
                            stopsOnDisappear: true,
                            // Muting or blocking from here used to change nothing on the screen behind: the person's posts, Moments
                            // and pins stayed until something else made it read again.
                            onHideAuthor: { _ in ReinventedViewerPresenter.shared.authorChanged() },
                            onShowAuthor: { _ in ReinventedViewerPresenter.shared.authorChanged() },
                            onClose: { viewer.close() }
                        )
                    }
            }
            // A Moment that waited under the Studio in the window over the map, and came here as the screen narrowed.
            .onChange(of: presenter.composing == nil) { _, closed in
                if closed { viewer.watching?.isUnderStudio = false }
            }
    }

    private var watching: Binding<MomentsWatchSession?> {
        Binding(get: { viewer.watching }, set: { if $0 == nil { viewer.close() } })
    }
}

/// What a post card's own actions need behind the new Pulse's list (I-H10), as a profile and Today's Around you give
/// them: the composer for "Repost with your words" (the button set a draft nothing showed, so it did nothing), and the
/// line that says what an action did or why it couldn't ("Saved.", "Couldn't update your reaction."), which was dropped.
struct ReinventedCardSurfaces: ViewModifier {
    let cards: ProfilePostCardsModel
    @State private var toast: String?

    func body(content: Content) -> some View {
        content
            .modifier(ProfilePostQuoteComposer(model: cards))
            .overlay(alignment: .bottom) {
                if let toast {
                    ToastView(message: ToastMessage(text: toast, kind: .neutral))
                        .padding(.bottom, Spacing.s10)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .dismissToast(after: toast, minimum: 2) { self.toast = nil }
                }
            }
            .onAppear { cards.onToast = { message in toast = message } }
    }
}

/// Runs `refresh` when a viewer muted or blocked someone, or took a mute back (`ReinventedViewerPresenter`), and when
/// Pulse is come back to after ten minutes or more away (the app in the background, or another screen over it): picture
/// links last 15 minutes and Moments end, and nothing else read the list, the map and the strip again.
struct ReinventedAuthorChanges: ViewModifier {
    let refresh: @MainActor () async -> Void
    @Environment(\.scenePhase) private var phase
    @State private var leftAt: Date?

    private static let longAway: TimeInterval = 10 * 60

    func body(content: Content) -> some View {
        content
            .onChange(of: ReinventedViewerPresenter.shared.authorChanges) { _, _ in
                Task { await refresh() }
            }
            .onChange(of: phase) { _, now in
                if now == .active { cameBack() } else if leftAt == nil { leftAt = Date() }
            }
            .onDisappear { if leftAt == nil { leftAt = Date() } }
            .onAppear { if phase == .active { cameBack() } }
    }

    private func cameBack() {
        guard let left = leftAt else { return }
        leftAt = nil
        if Date().timeIntervalSince(left) >= Self.longAway { Task { await refresh() } }
    }
}

/// Hands over the Moment a link or another screen named (`MomentsNavigator.pending`), in the window the person is using.
struct ReinventedLinkedMomentWaits: ViewModifier {
    let play: (String) -> Void
    @Environment(\.appSceneID) private var sceneID

    private var waiting: String? {
        AppScenes.shared.waiting(MomentsNavigator.shared.pending, in: sceneID)
    }

    func body(content: Content) -> some View {
        content.onChange(of: waiting, initial: true) { _, _ in
            guard let id = waiting else { return }
            MomentsNavigator.shared.pending = nil
            play(id)
        }
    }
}

/// A Moment opened by its id (a link, Atlas search, a circle's magazine, strands, constellations, the town film).
enum ReinventedLinkedMoment {
    /// The Moment to open, or the words to say when it can't be.
    ///
    /// Ended, but perhaps kept: a kept Moment stays after it fades, while its own read answers "ended" for every ended
    /// Moment, so each of those screens said "This Moment has ended" for one that is still the reader's to see. The
    /// kept read answers it (one kept as a post, or one its author keeps for a circle they share), and it opens as its
    /// kept card.
    @MainActor
    static func read(_ id: String) async -> (moment: MomentDTO?, note: String?) {
        do {
            return try await (MomentsAPI.send(MomentsEndpoints.moment(id: id), as: MomentEnvelope.self).moment, nil)
        } catch {
            let failure = error as? MomentsFailure
            if failure == .ended,
               let kept = try? await MomentsAPI.send(ReinventedEndpoints.kept(id: id), as: KeptMomentEnvelope.self) {
                return (kept.kept.moment, nil)
            }
            let gone = failure == .ended || failure == .notFound
            return (nil, gone ? "This Moment has ended." : failure?.message ?? "Couldn't open that Moment.")
        }
    }
}

/// Whether the server knows the phase 1 routes. A 404 from one marks it behind; today's screens show until it is
/// tried again a minute later.
@Observable
@MainActor
final class ReinventedServer {
    static let shared = ReinventedServer()
    private(set) var behindUntil: Date?

    var behind: Bool {
        guard let until = behindUntil else { return false }
        return until > Date()
    }

    func markBehind() {
        let until = Date().addingTimeInterval(60)
        behindUntil = until
        // `behind` compares with the clock, which nothing watches: when the minute was up no screen drew again, and
        // today's Pulse stayed until something else changed (I-M1). The minute's end is written, so they do.
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(60))
            guard let self, behindUntil == until else { return }
            behindUntil = nil
        }
    }

    func clear() {
        behindUntil = nil
    }
}

extension ReinventedPulseModel {
    /// The signed-in person now (I-M1): read when asked, not kept from when the model was made.
    var viewerId: String? {
        ReinventedPostWindowHost.viewerId
    }
}
