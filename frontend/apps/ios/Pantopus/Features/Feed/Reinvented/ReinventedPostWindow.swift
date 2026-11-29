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

import SwiftUI

/// The Moment playing in the window over the map, while the Pulse screen is wide enough for one.
@MainActor
@Observable
final class ReinventedPostWindowModel {
    /// 700 pt wide or more: an opened Moment plays in the window. Set by the window's host from the screen's width.
    fileprivate(set) var wide = false
    private(set) var watching: MomentsWatchSession?
    /// Where the person moved the window from where it opens; back home when it closes.
    fileprivate(set) var moved: CGSize = .zero
    /// When something on the map was last tapped open (a pin, a row): a tap on the map that arrives with it is that
    /// tap, not a tap outside the window.
    private var openedAt = Date.distantPast

    /// Plays `session` in the window when the screen is wide; false on the phone's shape (the full-screen viewer).
    func open(_ session: MomentsWatchSession) -> Bool {
        guard wide else { return false }
        openedAt = Date()
        watching?.model.stop()
        watching = session
        return true
    }

    /// A pin was tapped (it may only light the pin): the same touch reaching the map does not close the window.
    func noteTap() {
        openedAt = Date()
    }

    /// A tap on the map: outside the window, it closes it. A pin's tap reaches the map too, and comes first or second,
    /// so this waits a moment and leaves the window open when a pin was tapped with it.
    func tappedMap() {
        guard watching != nil else { return }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(90))
            guard Date().timeIntervalSince(openedAt) > 0.4 else { return }
            close()
        }
    }

    func close() {
        guard let watching else { return }
        watching.model.stop()
        self.watching = nil
        moved = .zero
        Task { await MomentsTabDot.shared.reread() }
    }

    /// The screen turned narrow with the window open: the full-screen viewer takes the same watching, where it was.
    fileprivate func became(wide: Bool) {
        self.wide = wide
        guard !wide, let watching else { return }
        self.watching = nil
        moved = .zero
        ReinventedViewerPresenter.shared.watching = watching
    }
}

/// The map behind the window, dimmed 10% (it takes no touches: the map keeps every pan, pinch and turn).
struct ReinventedPostWindowDim: View {
    let model: ReinventedPostWindowModel

    var body: some View {
        if model.watching != nil {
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
        gesture(TapGesture().onEnded { model.tappedMap() }, including: model.watching != nil ? .all : .subviews)
    }
}

/// The window itself, over the Pulse screen (`size`: its safe area). `besides`: the list window's frame, nil when it
/// is away; the window opens beside it when there is room.
struct ReinventedPostWindowHost: View {
    @Bindable var model: ReinventedPostWindowModel
    let wide: Bool
    let size: CGSize
    let besides: CGRect?
    /// The window closed: what was watched is seen now, so the map reads again.
    let onClosed: () -> Void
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

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear.allowsHitTesting(false)
            if let session = model.watching {
                let frame = place(moved: model.moved + dragging)
                window(session, size: frame.size)
                    .offset(x: frame.minX, y: frame.minY)
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.96)))
            }
        }
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        .animation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 0.86), value: model.watching?.id)
        .readsMomentsDuoScreen($duo)
        .onChange(of: wide, initial: true) { _, wide in model.became(wide: wide) }
        .onChange(of: model.watching?.id) { old, new in
            if old != nil, new == nil { onClosed() }
        }
    }

    // MARK: - The window

    private func window(_ session: MomentsWatchSession, size frame: CGSize) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous)
        let laid = layout
        return VStack(spacing: Spacing.s0) {
            topBar(width: frame.width)
            if laid.beside {
                HStack(spacing: Spacing.s0) {
                    viewer(session, card: laid.card)
                    ReinventedPostWindowColumn(session: session)
                        .frame(width: Self.column, height: laid.card.height)
                }
            } else {
                // Upright, or on one screen of the open Duo: the column under the picture, in the same window.
                viewer(session, card: laid.card)
                    .frame(width: frame.width)
                ReinventedPostWindowColumn(session: session)
                    .frame(width: frame.width, height: laid.column)
            }
        }
        .frame(width: frame.width, height: frame.height)
        .background(shape.fill(Color.black))
        .clipShape(shape)
        .shadow(color: .black.opacity(0.32), radius: 22, x: 0, y: 12)
        .shadow(color: .black.opacity(0.16), radius: 4, x: 0, y: 2)
        .overlay(alignment: .top) { barHandle(width: frame.width) }
        .background { keys(session) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedPulse.window")
    }

    private func viewer(_ session: MomentsWatchSession, card: CGSize) -> some View {
        ReinventedPostWindowViewer(session: session, scheme: colorScheme) { model.close() }
            .equatable()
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

    /// Escape closes; ← and → go to the Moment before and after (an iPad with a keyboard).
    private func keys(_ session: MomentsWatchSession) -> some View {
        ZStack {
            Button("Close") { model.close() }
                .keyboardShortcut(.escape, modifiers: [])
            Button("Previous") { session.model.previous() }
                .keyboardShortcut(.leftArrow, modifiers: [])
            Button("Next") { session.model.next() }
                .keyboardShortcut(.rightArrow, modifiers: [])
        }
        .opacity(0)
        .frame(width: 1, height: 1)
        .accessibilityHidden(true)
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
    private struct Layout {
        var size: CGSize
        var card: CGSize
        var beside: Bool
        /// Under the card: the column's height.
        var column: CGFloat
    }

    /// The viewer's card at 9:16 above its reply band, as tall as the screen allows; the column of 360 pt beside it
    /// where the room is wider than tall and has the width, else under it (an iPad upright, one screen of the Duo).
    private var layout: Layout {
        let room = halves.window
        let height = max(min(room.height - 2 * Self.margin, Self.tallest), 320)
        let card = height - Self.bar
        let width = max((card - Self.replyBand) * 9 / 16, 200)
        if room.width >= room.height, width + Self.column + 2 * Self.gap <= room.width - Self.rail {
            let size = CGSize(width: width + Self.column, height: height)
            return Layout(size: size, card: CGSize(width: width, height: card), beside: true, column: 0)
        }
        let column = max(height * 0.36, 260)
        let under = card - column
        let underWidth = max((under - Self.replyBand) * 9 / 16, 180)
        let windowWidth = min(max(underWidth, Self.column), room.width - 2 * Self.gap)
        return Layout(
            size: CGSize(width: windowWidth, height: height),
            card: CGSize(width: min(underWidth, windowWidth), height: under),
            beside: false,
            column: column
        )
    }

    /// The open Duo's fold in this view's own points (the screen's, less the safe area's corner), nil on other screens.
    private var fold: CGRect? {
        guard duo.pose.isOpen, let fold = duo.fold else { return nil }
        return fold.offsetBy(dx: -duo.insets.leading, dy: -duo.insets.top)
    }

    /// Where the window may open: on the open Duo the screen half away from the list (held wide the right one, clear of
    /// the rail at its right edge; held tall the upper one), else the whole screen.
    private var halves: (window: CGRect, whole: CGRect) {
        let whole = CGRect(origin: .zero, size: size)
        guard let fold else { return (whole, whole) }
        if fold.height > fold.width {
            let width = max(size.width - fold.maxX - Self.rail, 0)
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
        let window = layout.size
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

/// Today's viewer in its card form, inside the window. Equatable by the watching it plays, so moving the window never
/// builds the viewer again (PHASE-6 D: nothing rebuilds under a moving finger).
private struct ReinventedPostWindowViewer: View, Equatable {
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

private extension CGSize {
    static func + (lhs: CGSize, rhs: CGSize) -> CGSize {
        CGSize(width: lhs.width + rhs.width, height: lhs.height + rhs.height)
    }
}

private extension CGPoint {
    static func - (lhs: CGPoint, rhs: CGPoint) -> CGSize {
        CGSize(width: lhs.x - rhs.x, height: lhs.y - rhs.y)
    }
}
