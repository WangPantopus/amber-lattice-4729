//
//  ReinventedPostWindow.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 O, the founder's big screens of 2026-11-28): on a screen 700 pt wide or more
//  (every iPad either way up, the open iPhone Duo, an iPhone on its side) a Moment opened from a row, a pin or the strip
//  plays in its own window floating over the map, not in the full-screen viewer. The window holds today's viewer in its
//  card form (`MomentsViewer` with `.card`, unedited: the form the Moments tab shows beside its map on the open Duo, which
//  keeps its dark to itself), the picture at 9:16 as tall as the screen allows less 24 pt above and below, at most
//  860 pt. It opens beside the list window, never across the open Duo's fold; the map stays in view behind it, dimmed
//  10%. Its top bar moves it anywhere (at least 120 pt of it stays on the screen). It closes by the viewer's ✕, Escape,
//  a tap on the map outside it, or a fling down on its top bar; ← and → go to the Moment before and after; a row or a
//  pin tapped meanwhile shows its Moment in the same window. The phone's shape keeps the full-screen viewer. Only drawn
//  while `pulse_reinvented` is on: the screen that draws it is the new Pulse's.
//

import CoreLocation
import SwiftUI

/// What the window over the map shows, while the Pulse screen is wide enough for one: a Moment playing, a post (words, a
/// picture, a plan, a Heads-up) in today's post screen, or someone's kept Moment that has ended, as its row shows it.
@MainActor
@Observable
final class ReinventedPostWindowModel {
    /// 700 pt wide or more: what is opened shows in the window. Set by the window's host from the screen's width.
    fileprivate(set) var wide = false
    /// The window's hosts on screen now: none while another page of the tab covers Pulse, or another tab shows.
    @ObservationIgnored fileprivate var hosts = 0
    private(set) var watching: MomentsWatchSession?
    private(set) var post: String?
    /// The post showing, read here too, so the window knows its pictures before it draws them beside the post.
    private(set) var postModel: PulsePostDetailViewModel?
    private(set) var kept: MomentDTO?
    /// The kept Moment is one's own, opened from this Atlas: it can be deleted for good.
    private(set) var atlas: ReinventedAtlasModel?
    /// A pinboard (its first Moment's id): its pieces play in the window and close back to it.
    private(set) var board: String?
    /// What a Moment playing in the window was opened from inside it (a face in a post, a board's piece): its close
    /// shows that again.
    private var back: (post: PulsePostDetailViewModel?, board: String?)?
    /// Where the person moved the window from where it opens; back home when it closes.
    fileprivate(set) var moved: CGSize = .zero
    /// When something on the map was last tapped open (a pin, a row): a tap on the map that arrives with it is that
    /// tap, not a tap outside the window.
    private var openedAt = Date.distantPast

    /// Plays `session` in the window when the screen is wide; false on the phone's shape (the full-screen viewer). In the
    /// window the run never closes by itself: at its end it rests on the last Moment (section 8 O, LEAD-11 22:09).
    func open(_ session: MomentsWatchSession) -> Bool {
        guard wide else { return false }
        clear()
        session.model.restsAtEnd = true
        watching = session
        return true
    }

    /// A post in today's post screen, in the window when the screen is wide; false on the phone's shape (the stack).
    func open(post id: String) -> Bool {
        guard wide else { return false }
        clear()
        post = id
        postModel = UnsentReplies.shared.page(postId: id, viewerId: ReinventedPostWindowHost.viewerId)
        return true
    }

    /// A kept Moment that has ended, in the window when the screen is wide: someone's (`ReinventedKeptItem`), or one's own
    /// from My Atlas (`ReinventedAtlasItem`).
    func open(kept moment: MomentDTO, in atlas: ReinventedAtlasModel? = nil) -> Bool {
        guard wide else { return false }
        clear()
        kept = moment
        self.atlas = atlas
        return true
    }

    /// A pinboard in the window when the screen is wide (`PinboardPrompt.opens`); false on the phone's shape, and while
    /// another page covers Pulse (a link can come then, and the window is out of sight): its sheet.
    func open(board startId: String) -> Bool {
        guard wide, hosts > 0 else { return false }
        clear()
        board = startId
        return true
    }

    /// A Moment opened from inside the window (a ringed face in its post, a piece of its board) plays in it; closing it
    /// shows the post or the board again.
    func play(_ session: MomentsWatchSession) {
        let from = (post: postModel, board: board)
        guard open(session) else { return }
        if from.post != nil || from.board != nil { back = from }
    }

    /// The viewer closed itself (its ✕, a swipe down, past the last person): back to what it was opened from, if any.
    func closeMoment() {
        guard let back else { return close() }
        clear()
        post = back.post?.postId
        postModel = back.post
        board = back.board
        Task { await MomentsTabDot.shared.reread() }
    }

    /// Something shows in the window.
    var isOpen: Bool {
        watching != nil || post != nil || kept != nil || board != nil
    }

    /// What shows, as one key: the window animates in and out on it, and the map reads again when it goes.
    var showing: String? {
        if let watching { return "moment-\(watching.id)" }
        if let post { return "post-\(post)" }
        if let board { return "board-\(board)" }
        return kept.map { "kept-\($0.id)" }
    }

    /// The list's row of what shows here, marked beside the window on a big screen: a post's, a kept Moment's, or the
    /// Moment's playing now (one opened from inside a post keeps that post's). None for a pinboard.
    var openRow: String? {
        guard WideLayout.isBigScreen else { return nil }
        if let post = post ?? back?.post?.postId { return "post-\(post)" }
        // By its place in the run, known before it has loaded: the mark goes straight from one Moment to the next.
        return (kept?.id ?? watching?.model.brief?.id ?? watching?.model.moment?.id).map { "moment-\($0)" }
    }

    /// What showed goes; the window stays where it was put.
    private func clear() {
        openedAt = Date()
        watching?.model.stop()
        watching = nil
        post = nil
        postModel = nil
        kept = nil
        atlas = nil
        board = nil
        back = nil
    }

    /// A pin was tapped (it may only light the pin): the same touch reaching the map does not close the window.
    func noteTap() {
        openedAt = Date()
    }

    /// A tap on the map: outside the window, it closes it. A pin's tap reaches the map too, and comes first or second,
    /// so this waits a moment and leaves the window open when a pin was tapped with it.
    func tappedMap() {
        guard isOpen else { return }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(90))
            guard Date().timeIntervalSince(openedAt) > 0.4 else { return }
            close()
        }
    }

    func close() {
        guard isOpen else { return }
        let watched = watching != nil
        clear()
        moved = .zero
        if watched { Task { await MomentsTabDot.shared.reread() } }
    }

    /// The screen turned narrow with the window open: the full-screen viewer takes the same watching, where it was; a
    /// post, a board or a kept Moment goes on in its own page or sheet (`ReinventedPostWindowHost.became`).
    func became(wide: Bool) {
        self.wide = wide
        guard !wide, isOpen else { return }
        let watching = watching
        self.watching = nil
        // With what the Moment was opened from, whose row stayed marked.
        clear()
        moved = .zero
        // It still rests at the last Moment, as it did in the window: one that had rested there closed as the Duo turned.
        if let watching { ReinventedViewerPresenter.shared.watching = watching }
    }
}

/// The window itself, over the Pulse screen (`size`: its safe area). `besides`: the list window's frame, nil when it
/// is away; the window opens beside it when there is room.
struct ReinventedPostWindowHost: View {
    @Bindable var model: ReinventedPostWindowModel
    let wide: Bool
    let size: CGSize
    let besides: CGRect?
    /// Today's post screen's own ways out of the window (a profile, Edit), on the Pulse tab's stack; without it, a
    /// profile goes by its link and Edit by the post's own screen.
    let onRoute: ((PulseRoute) -> Void)?
    let onOpenPost: (String) -> Void
    /// A kept Moment (true: one's own, from My Atlas) in its sheet, as a narrower screen shows it.
    let onKept: (MomentDTO, Bool) -> Void
    /// The map behind: it reads again when the window closes (what was watched is seen now), and flies to a Moment's
    /// pin when its place is tapped in the window.
    let map: ReinventedMapModel
    /// The list: a post's Repost and "Pass it on" under it in the window (`ReinventedPostWindowActions`).
    let pulse: ReinventedPulseModel
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @GestureState private var dragging: CGSize = .zero
    @State private var duo = MomentsDuoScreen()

    /// The top bar: drawn 28 pt tall; its touch area reaches 16 pt above the window, so it is 44 pt to the finger.
    static let bar: CGFloat = 28
    static let barReach: CGFloat = 16
    /// Above and below the window, and the most it is ever tall (PHASE-6 §8 O).
    static let margin: CGFloat = 24
    static let tallest: CGFloat = 860
    /// The viewer's card keeps a band of 68 pt under the picture for the reply box (`MomentsViewer+Card`).
    static let replyBand: CGFloat = 68
    /// A drag on the top bar shorter than this, ending fast and downwards, closes the window; a longer one moves it.
    static let flick: CGFloat = 160
    /// The gap it keeps from the list window, the screen's edges and the fold.
    static let gap: CGFloat = 12
    /// The rail of round buttons at the map's right edge: the window opens clear of it.
    static let rail: CGFloat = 56
    /// The column of words, signals and replies (`ReinventedPostWindowColumn`).
    static let column: CGFloat = 360
    /// A post with words only, a plan, a Heads-up: a window this wide (PHASE-6 §8 O).
    static let postWidth: CGFloat = 520
    /// The narrowest phone today's viewer is drawn for: its card in the window is at least this wide.
    static let phone: CGFloat = 375

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear.allowsHitTesting(false)
            if model.isOpen {
                let frame = place(moved: model.moved + dragging)
                Group {
                    if let session = model.watching {
                        window(session, size: frame.size)
                    } else {
                        pageWindow(size: frame.size)
                    }
                }
                .offset(x: frame.minX, y: frame.minY)
                .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.96)))
            }
        }
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        .animation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 0.86), value: model.showing)
        .readsMomentsDuoScreen($duo)
        .onChange(of: wide, initial: true) { _, wide in became(wide: wide) }
        .onAppear { model.hosts += 1 }
        .onDisappear { model.hosts -= 1 }
        .onChange(of: model.showing) { old, new in
            if old != nil, new == nil { map.reread() }
        }
    }

    // MARK: - The window

    private func window(_ session: MomentsWatchSession, size frame: CGSize) -> some View {
        let laid = layout
        // One layout in both cases: turned, the Moment goes on with what is open over it and the words typed under it.
        let parts = laid.beside ? AnyLayout(HStackLayout(spacing: Spacing.s0)) : AnyLayout(VStackLayout(spacing: Spacing.s0))
        return VStack(spacing: Spacing.s0) {
            topBar(width: frame.width)
            parts {
                viewer(session, card: laid.card)
                    .environment(\.momentWordsBeside, laid.card.width < Self.column)
                    .frame(width: laid.beside ? laid.card.width : frame.width)
                // Upright, or on one screen of the open Duo, the column stands under the picture, in the same window.
                MomentBesideColumn(session: session)
                    .frame(width: laid.beside ? Self.column : frame.width, height: laid.beside ? laid.card.height : laid.column)
            }
        }
        .modifier(chrome(size: frame))
    }

    /// A post in today's post screen (unedited), a pinboard or a kept Moment (`shownSize`).
    private func pageWindow(size frame: CGSize) -> some View {
        VStack(spacing: Spacing.s0) {
            topBar(width: frame.width)
            Group {
                if let post = model.post, let detail = model.postModel {
                    // With pictures or a video: they show at 9:16 and the post beside or under them (LEAD-11's GO).
                    postWindow(
                        media: detail.windowMedia,
                        layersOf: detail.windowAuthorId.map { (post: post, author: $0) },
                        frame: frame
                    ) {
                        VStack(spacing: Spacing.s0) {
                            PulsePostDetailView(
                                postId: post,
                                currentUserId: Self.viewerId,
                                viewModel: detail,
                                onBack: { model.close() },
                                onOpenProfile: { id in leave { profile(id) } },
                                onEdit: { id in leave { edit(id) } },
                                onOpenBusiness: { key in leave { DeepLinkRouter.shared.handle(path: "/business/\(key)") } },
                                onOpenPost: { id in _ = model.open(post: id) }
                            )
                            // Another post opened in the window is a screen of its own, read from its start.
                            .id(post)
                            // A ringed face in it plays its Moments here, not over the whole screen.
                            .reinventedPostWindowRings(model)
                            ReinventedPostWindowActions(postId: post, pulse: pulse)
                        }
                    }
                } else if let board = model.board {
                    MomentPinboardView(id: board, window: model) { opened in leave { PinboardPrompt.shared.addPiece(to: opened) } }
                        .id(board)
                } else if let kept = model.kept {
                    keptCard(kept).id(kept.id)
                }
            }
            .frame(width: frame.width, height: frame.height - Self.bar)
            .background(Theme.Color.appBg)
        }
        .modifier(chrome(size: frame))
        // Escape (an iPad with a keyboard) closes a post's window; a playing Moment's keys are the viewer's (`MomentsViewerKeys`).
        .closesOnEscape { model.close() }
    }

    /// The window's shape, shadow, top bar handle and name.
    private func chrome(size frame: CGSize) -> some ViewModifier {
        ReinventedPostWindowChrome(size: frame, handle: barHandle(width: frame.width))
    }

    /// A way out of the window into the Pulse tab's stack: the window closes first, so coming back shows the map.
    private func leave(_ then: @escaping () -> Void) {
        model.close()
        then()
    }

    private func profile(_ id: String) {
        if let onRoute { onRoute(.publicProfile(userId: id)) } else { DeepLinkRouter.shared.handle(path: "/u/\(id)") }
    }

    private func edit(_ id: String) {
        if let onRoute { onRoute(.editPost(postId: id)) } else { onOpenPost(id) }
    }

    /// The place under the name: today's viewer closes (its own way) and the map comes in on the spot: the Moment's pin
    /// when it stands alone, else the ring's own place.
    private func showPlace(_ ring: MomentRingDTO) {
        if let id = ring.moments.first?.id, let pin = map.pin(ofMoment: id) {
            map.light(pin)
        } else {
            map.fly(to: CLLocationCoordinate2D(latitude: ring.latitude, longitude: ring.longitude))
        }
    }

    /// The signed-in person, for today's post screen (its own actions read it).
    static var viewerId: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    private func viewer(_ session: MomentsWatchSession, card: CGSize) -> some View {
        ReinventedPostWindowViewer(session: session, scheme: colorScheme, onShowPlace: showPlace) { model.closeMoment() }
            .equatable()
            .environment(\.momentAnswersBeside, true)
            .frame(width: card.width, height: card.height)
    }

    /// The grabber on the window's dark top bar.
    private func topBar(width: CGFloat) -> some View {
        Capsule()
            .fill(Color.white.opacity(0.45))
            .frame(width: 36, height: 5)
            .frame(width: width, height: Self.bar)
            .background(Color.black)
            .accessibilityHidden(true)
    }

    /// The top bar's touch area (44 pt tall, reaching above the window): a drag moves the window, a fling down closes
    /// it. It moves only by this bar: what is inside the window keeps its own touches.
    private func barHandle(width: CGFloat) -> some View {
        Color.clear
            .frame(width: width, height: Self.bar + Self.barReach)
            .contentShape(Rectangle())
            .offset(y: -Self.barReach)
            .gesture(
                DragGesture(minimumDistance: 4, coordinateSpace: .global)
                    .updating($dragging) { value, state, _ in state = value.translation }
                    .onEnded(dropped)
            )
            .accessibilityElement()
            .accessibilityLabel("Move the window")
            .accessibilityHint("Drag to move it; fling down to close it")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction(named: "Close") { model.close() }
            .accessibilityIdentifier("reinventedPulse.window.bar")
    }

    private func dropped(_ value: DragGesture.Value) {
        let down = value.predictedEndTranslation.height - value.translation.height
        let sideways = abs(value.predictedEndTranslation.width - value.translation.width)
        // A flick down (short, fast, and more down than sideways) puts the window away; a long drag only moves it, however
        // fast the finger still goes as it lifts.
        let flick = value.translation.height > 0 && hypot(value.translation.width, value.translation.height) < Self.flick
        if flick, down > 220, down > sideways * 1.5 {
            model.close()
            return
        }
        let rested = place(moved: model.moved + value.translation)
        var plain = Transaction()
        plain.disablesAnimations = true
        withTransaction(plain) { model.moved = rested.origin - home(rested.size).origin }
    }

    // MARK: - Where it goes

    /// How the window is laid out: its size, the viewer's card in it, and the column beside the card or under it.
    struct Layout {
        var size: CGSize
        var card: CGSize
        var beside: Bool
        /// Under the card: the column's height.
        var column: CGFloat
    }

    /// The viewer's card at 9:16 above its reply band, as tall as the screen allows, and a phone wide at least (a short
    /// room: an iPad mini on its side); the column of 360 pt beside it where the room is wider than tall and has the
    /// width, else under it (an iPad upright, one screen of the Duo).
    var layout: Layout {
        let room = halves.window
        let height = max(min(room.height - 2 * Self.margin, Self.tallest), 320)
        let card = height - Self.bar
        let width = max((card - Self.replyBand) * 9 / 16, Self.phone)
        if room.width >= room.height, width + Self.column + 2 * Self.gap <= room.width - Self.rail {
            let size = CGSize(width: width + Self.column, height: height)
            return Layout(size: size, card: CGSize(width: width, height: card), beside: true, column: 0)
        }
        // Today's header and its chips are drawn for a phone 375 pt wide: the window grows taller than 860 pt where the
        // room has it, for a card that wide over a column of 260 pt (200 at least); the picture stays under 860 pt.
        let phoneCard = Self.phone * 16 / 9 + Self.replyBand
        let tall = max(min(room.height - 2 * Self.margin, Self.bar + phoneCard + 260), height)
        let column = max(min(max(tall * 0.36, 260), tall - Self.bar - phoneCard), 200)
        let under = tall - Self.bar - column
        let underWidth = max((under - Self.replyBand) * 9 / 16, 180)
        let windowWidth = min(max(underWidth, Self.column), room.width - 2 * Self.gap)
        return Layout(
            size: CGSize(width: windowWidth, height: tall),
            card: CGSize(width: min(underWidth, windowWidth), height: under),
            beside: false,
            column: column
        )
    }

    /// The open Duo's fold in this view's own points (the screen's, less the safe area's corner), nil on other screens.
    var fold: CGRect? {
        guard duo.pose.isOpen, let fold = duo.fold else { return nil }
        return fold.offsetBy(dx: -duo.insets.leading, dy: -duo.insets.top)
    }

    /// Where the window may open: on the open Duo the screen half away from the list (held wide the right one; held tall
    /// the upper one), else the whole screen. The right one is clear of the rail at its right edge only where that leaves
    /// the window its 360 pt: at 291 a post's title and the word of its kind were cut.
    var halves: (window: CGRect, whole: CGRect) {
        let whole = CGRect(origin: .zero, size: size)
        guard let fold else { return (whole, whole) }
        if fold.height > fold.width {
            let half = max(size.width - fold.maxX, 0), clear = half - Self.rail
            let width = clear - 2 * Self.gap >= Self.column ? clear : half
            return (CGRect(x: fold.maxX, y: 0, width: width, height: size.height), whole)
        }
        return (CGRect(x: 0, y: 0, width: size.width, height: max(fold.minY, 0)), whole)
    }

    /// Where it opens: beside the list window, in the middle of the map's open part to the list's right (clear of the
    /// rail) when it fits there, else in the middle of the room it may open in.
    private func home(_ window: CGSize) -> CGRect {
        let room = halves.window
        var x = room.midX - window.width / 2
        if fold == nil, let list = besides, !list.isEmpty {
            let open = CGRect(x: list.maxX, y: 0, width: max(room.maxX - Self.rail - list.maxX, 0), height: room.height)
            if open.width >= window.width + 2 * Self.gap {
                x = open.midX - window.width / 2
            } else if room.maxX - list.maxX >= window.width + 2 * Self.gap {
                x = room.maxX - Self.gap - window.width
            }
        }
        let y = room.minY + max((room.height - window.height) / 2, Self.gap)
        return CGRect(origin: CGPoint(x: x, y: y), size: window)
    }

    /// The window where the person moved it, kept wholly on the screen (as the list window is: its reply box never goes
    /// under the tab bar or off an edge);
    /// on the open Duo a window dropped across the fold settles on the nearer screen.
    private func place(moved: CGSize) -> CGRect {
        let window = shownSize
        let start = home(window).origin
        var x = start.x + moved.width
        var y = start.y + moved.height
        x = min(max(x, 0), max(size.width - window.width, 0))
        y = min(max(y, 0), max(size.height - window.height, 0))
        var frame = CGRect(origin: CGPoint(x: x, y: y), size: window)
        if let fold, frame.intersects(fold) {
            if fold.height > fold.width {
                frame.origin.x = frame.midX < fold.midX ? fold.minX - Self.gap - window.width : fold.maxX + Self.gap
            } else {
                frame.origin.y = frame.midY < fold.midY ? max(fold.minY - Self.gap - window.height, 0) : fold.maxY + Self.gap
            }
        }
        return frame
    }
}
