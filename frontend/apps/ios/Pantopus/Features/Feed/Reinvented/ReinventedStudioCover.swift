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

/// Who asked for the Studio: the new Pulse's + opens it (`open`); the Pulse tab's root presents it.
@MainActor
@Observable
final class ReinventedStudioPresenter {
    static let shared = ReinventedStudioPresenter()

    /// Set by `open` and `close` only: whatever opens a Studio is asked first whether one is open (`hasRoom`).
    fileprivate(set) var composing: MomentsComposeRequest?
    /// A Moment was asked for while one is being made in another window: the person is told where it is.
    var saysWhere = false
    /// Counts the Studio closing, so the new Pulse reads its list again.
    private(set) var closings = 0

    /// The Studio's name among what the app's windows share (`AppScenes.oneWindow`).
    fileprivate static let name = "pulse.studio"
    /// The Studio that came up last, and the window it came up in: itself, not its id. A window iPadOS let go of comes back
    /// with the same id and without the Studio. One value, never equal to another: who asked `isOver` asks again each time
    /// a Studio comes up, the same one too.
    private struct UpStudio {
        let request: UUID
        weak var window: UIWindowScene?
    }

    private var up: UpStudio?

    /// The app window the Studio is up in. None is for a moment after it opened. Nor once its window has gone, until the
    /// person is where Pulse is in front: the next window may be noted for it (`AppScenes`) while it shows another tab.
    private var window: UIWindowScene? {
        guard let composing, let up, up.request == composing.id, let window = up.window,
              AppScenes.shared.window(showing: composing, Self.name) === window else { return nil }
        return window
    }

    /// The Studio is in the window the person is using: always, where the app has one window (every iPhone).
    var isHere: Bool {
        guard UIApplication.shared.supportsMultipleScenes else { return composing != nil }
        return window.map { $0 === AppScenes.current } ?? false
    }

    /// Two windows on an iPad share the one Studio, as they share the camera. Always false with one window.
    var isInAnotherWindow: Bool {
        window.map { $0 !== AppScenes.current } ?? false
    }

    /// The Studio is over what the window `sceneID` shows: the one it is up in, or, just opened, the one in use, where it
    /// comes up. Asked in a body, it is asked again as the Studio opens, comes up or closes.
    func isOver(_ sceneID: String?) -> Bool {
        guard composing != nil else { return false }
        guard AppScenes.windowScenes.count > 1 else { return true }
        return (window ?? AppScenes.current)?.session.persistentIdentifier == sceneID
    }

    /// The Moment goes on in another window than `sceneID`, whose Studio went with its screens: the window was closed, or
    /// the Studio was brought away from it. Never with one window.
    func goesOn(_ model: MomentsComposerModel, elsewhereThan sceneID: String?) -> Bool {
        guard composing?.model === model else { return false }
        if let sceneID, AppScenes.scene(withID: sceneID) == nil { return true }
        return !isOver(sceneID)
    }

    /// Whether another Studio can open. One that is open is never replaced or given up for it: it is up in another window,
    /// or its window has gone and it waits for Pulse to be opened. With one window there is room, as before: nothing that
    /// opens a Studio can be reached while one is up.
    var hasRoom: Bool {
        composing == nil || (isHere && AppScenes.windowScenes.count == 1)
    }

    /// `hasRoom`, for a tap that asks for a Studio. Without it the person gets to the open one: is told where it is, or, up
    /// in no window (its own has gone, or something in front kept it from coming up), sees it come up here with the Moment
    /// as it was.
    func hasRoomOrShowsIt() -> Bool {
        if isInAnotherWindow {
            saysWhere = true
        } else if !hasRoom, window == nil {
            bringHere()
        }
        return hasRoom
    }

    /// The open Studio comes up in the window in use, with the Moment as it was; it closes where it was. What only its
    /// screens held goes with them: a sound half recorded, a poll half typed, what was ticked in the library. Asked for
    /// again, it belongs to that window, and its cover is asked for again too.
    func bringHere() {
        saysWhere = false
        composing = composing.map { MomentsComposeRequest(model: $0.model, studio: $0.studio, shared: $0.shared) }
    }

    /// The Studio's cover is up.
    fileprivate func cameUp(_ request: MomentsComposeRequest) {
        up = UpStudio(request: request.id, window: AppScenes.shared.window(showing: request, Self.name))
    }

    /// Opens the Studio, for `context` if there is one. False when one is open already (`hasRoom`), unless this one is
    /// `replacing` it: a photo shared from another app to the window it is in, as on a phone.
    @discardableResult
    func open(_ request: MomentsComposeRequest, for context: TogetherStudio.Context? = nil, replacing: Bool = false) -> Bool {
        guard replacing || hasRoomOrShowsIt() else { return false }
        if let context {
            TogetherStudio.shared.reset()
            TogetherStudio.shared.context = context
        }
        composing = request
        return true
    }

    /// Brings the window with the open Studio forward.
    func goThere() {
        guard let window else { return }
        let options = UIWindowScene.ActivationRequestOptions()
        options.requestingScene = AppScenes.current
        UIApplication.shared.activateSceneSession(for: UISceneSessionActivationRequest(session: window.session, options: options))
    }

    func close() {
        composing?.model.countStudioClosed()
        composing = nil
        saysWhere = false
        closings += 1
        // What phase 3 chose in the Studio, or opened it for, goes with it.
        TogetherStudio.shared.reset()
        ShareInCoordinator.shared.studioClosed()
    }

    /// Closes it with the Moment being made, whose files go too.
    func abandon() {
        composing?.model.abandon()
        close()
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
    /// Counts a person muted, blocked or shown again, in a viewer or on any other page: the list, the map and the strip
    /// read again, so what that person made leaves (or comes back) at once.
    private(set) var authorChanges = 0
    /// Counts a post hidden from its card, or shown again: the map reads its pins again, and the list stays put.
    private(set) var hides = 0

    func postHidden() {
        hides += 1
    }

    /// Someone was muted or blocked, or a mute or a block was taken back.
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
            .fullScreenCover(
                item: AppScenes.shared.oneWindow($presenter.composing, ReinventedStudioPresenter.name, in: sceneID)
            ) { request in
                MomentsComposerChoice(request: request) { presenter.close() }
                    .onAppear { presenter.cameUp(request) }
            }
            .alert(
                "You're making a Moment in another window",
                isPresented: AppScenes.shared.oneWindow($presenter.saysWhere, "pulse.studio.where", in: sceneID)
            ) {
                Button("Bring it here") {
                    // This window, also when it was asked by voice while another is the one in use.
                    AppScenes.shared.use(sceneID.flatMap(AppScenes.scene(withID:)))
                    presenter.bringHere()
                }
                Button("Go to it") { presenter.goThere() }
                Button("Not now", role: .cancel) {}
            } message: {
                Text(ShareInCoordinator.shared.keepsShare
                    ? "Share it or close it first. Then what you shared opens."
                    : "Share it or close it first. Then you can start a new one.")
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
                            // Only its own: one opened in another window took its place while this one slides away.
                            onClose: { if viewer.watching?.id == session.id { viewer.close() } }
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
/// them: the line that says what an action did or why it couldn't ("Saved.", "Couldn't update your reaction."), which was
/// dropped. The composer for "Repost with your words" is the page's (`ReinventedPulseOver`).
struct ReinventedCardSurfaces: ViewModifier {
    let cards: ProfilePostCardsModel
    @State private var toast: String?
    /// The post just hidden, while the line says so: Undo is for it.
    @State private var hiddenId: String?

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottom) {
                if let toast {
                    ToastView(message: ToastMessage(text: toast, kind: .neutral), action: undo)
                        .padding(.bottom, Spacing.s10)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        // Undo stays long enough to reach it.
                        .dismissToast(after: toast, minimum: hiddenId == nil ? 2 : 5) { self.toast = nil }
                }
            }
            .onAppear {
                cards.onToast = { message in (toast, hiddenId) = (message, nil) }
                cards.takeOut?.said = { postId in (toast, hiddenId) = ("Post hidden.", postId) }
            }
    }

    private var undo: ToastAction? {
        hiddenId.map { postId in
            ToastAction(title: "Undo") {
                (toast, hiddenId) = (nil, nil)
                Task { await cards.undoHide(postId: postId) }
            }
        }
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
