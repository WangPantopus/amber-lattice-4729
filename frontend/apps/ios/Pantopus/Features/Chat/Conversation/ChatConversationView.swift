//
//  ChatConversationView.swift
//  Pantopus
//
//  Chat conversation screen (T2.2). One skeleton, three counterparty
//  types (person / group / ai), three frames (populated / empty / AI
//  welcome). Optimistic send with retry, debounced markRead, cursor
//  pagination on scroll-up, socket subscriptions in the VM.
//

// swiftlint:disable file_length

import GameController
import PhotosUI
import QuickLook
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// swiftlint:disable multiline_arguments multiple_closures_with_trailing_closure type_body_length

/// Mutable scroll metrics for the conversation timeline, held by
/// reference (via @State) so per-frame writes during scrolling don't
/// invalidate the view tree.
private final class ChatScrollMetrics {
    /// How far the user has scrolled below the first row, in points. Drives
    /// the near-top pagination trigger.
    var distanceFromTop: CGFloat = .greatestFiniteMagnitude
    /// Where the content's bottom edge sits below the viewport's top, as of
    /// the last layout.
    var contentMaxY: CGFloat = 0
    var viewportHeight: CGFloat = 0
    /// The timeline landed on a search match or brief and the reader has not
    /// scrolled since: older pages wait. The first page joining above after a
    /// `ScrollViewProxy` scroll has its offset fix undone (the scroll view
    /// goes back to where that scroll left it), and a match's context is
    /// short, so the reader lands near its top.
    var isLanding = false
}

/// Keeps the rows on screen where they are when rows change above them (an
/// older page joins, the oldest rows leave): on the layout that changes the
/// content's height, the timeline's UIKit scroll view moves its offset by as
/// much, so the frame that shows the new rows shows the old place. A SwiftUI
/// scroll restore lands a frame later, and a finger on the timeline, moving
/// or resting, undoes it; an offset set here holds under a finger and in a
/// fling. It also takes the reader at the latest message to the end of the
/// content (`followEnd`, `holdEnd`), and tells how far that end is
/// (`distanceToEnd`).
@MainActor
private final class ChatTimelinePlace: NSObject {
    /// The timeline's scroll view, once `ChatScrollViewProbe` has found it.
    weak var scrollView: UIScrollView? {
        didSet {
            guard scrollView !== oldValue else { return }
            observation = scrollView?.observe(\.contentSize) { [weak self] view, _ in
                MainActor.assumeIsolated { self?.contentSizeChanged(view) }
            }
            offsetObservation = scrollView?.observe(\.contentOffset) { [weak self] _, _ in
                MainActor.assumeIsolated { self?.moved() }
            }
        }
    }

    /// The timeline came to rest at the end of its content with none of its rows laid out there (`checkForRows`): the
    /// screen puts up a new scroll view, which opens at the latest message.
    var onLostRows: (() -> Void)?

    private var offsetObservation: NSKeyValueObservation?
    /// When the offset or the content's height last changed.
    private var lastMove: CFTimeInterval = 0
    private var rowCheckPending = false
    /// The first of the two looks that found no rows.
    private var rowsMissingSince: CFTimeInterval?
    /// When rows were last found missing, and how many times in a row: a timeline that stays that way is left alone.
    private var lostRows: (at: CFTimeInterval, count: Int) = (0, 0)

    /// The bottom anchor's view while it is laid out (`ChatTimelineEndProbe`):
    /// where the content really ends. The lazy stack sizes the rows it has not
    /// laid out from estimates, and its height can lag the rows it has just
    /// laid out, so the content height can run past the newest rows, or stop
    /// short of them, for a while.
    weak var endView: UIView?

    /// The row a landing goes to, while it is laid out (`ChatTimelineRowProbe`): where the row really is. A
    /// `ScrollViewProxy` scroll goes by the lazy stack's estimated heights instead.
    private weak var rowView: UIView?
    private var rowViewId: String?

    func setRowView(_ view: UIView, rowId: String) {
        rowView = view
        rowViewId = rowId
    }

    private var observation: NSKeyValueObservation?
    /// Where the content's bottom edge sat below the viewport's top before the
    /// rows above changed. The rows below are the same, so it stays there.
    private var bottomEdge: CGFloat?
    /// For a moment after rows joined above, rows near the viewport that took
    /// estimated heights on that layout take their measured ones on the next:
    /// each of those changes moves the offset by as much, from the content
    /// height the last one left.
    private var settling: (until: CFTimeInterval, height: CGFloat)?
    /// The scroll to the end in flight (`followEnd`, `holdEnd`), stepped once a frame.
    private var endScroll: ChatEndScroll?
    private var endScrollLink: CADisplayLink?

    /// A finger is on the timeline.
    var isTracking: Bool {
        scrollView?.isTracking ?? false
    }

    /// The reader is scrolling the timeline: a finger on it, or a fling it started. Layouts move the rows too (a
    /// fold or a turn re-wraps them before the screen is rebuilt); only this moves the reader's place.
    var isScrolledByReader: Bool {
        guard let scrollView else { return false }
        return scrollView.isTracking || scrollView.isDragging || scrollView.isDecelerating
    }

    /// Returns once the timeline is at rest: no finger on it, no fling or
    /// bounce, the content not pulled past its top, and the viewport the same
    /// height for 0.2 s; after a second at most. Cancelling the calling task
    /// doesn't end it early.
    func settled() async {
        let start = CACurrentMediaTime()
        var height = scrollView?.bounds.height ?? 0
        var stableSince = start
        while CACurrentMediaTime() - start < 1 {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { continuation.resume() }
            }
            guard let scrollView else { return }
            let now = CACurrentMediaTime()
            if abs(scrollView.bounds.height - height) > 0.5 {
                height = scrollView.bounds.height
                stableSince = now
            }
            let atRest = !scrollView.isDragging && !scrollView.isDecelerating
                && scrollView.contentOffset.y >= -scrollView.adjustedContentInset.top - 0.5
            if atRest, now - stableSince >= 0.2 { return }
        }
    }

    /// The rows changed: what the next layouts change is that change, not
    /// rows that joined above taking their measured heights.
    func rowsChanged() {
        settling = nil
    }

    /// Rows join below the reader at the latest message, the last row grows,
    /// or the timeline lands on its latest message: once this update has laid
    /// them out, the offset eases from where it is then to the end of the
    /// content, read on every frame, and holds it a moment while the rows
    /// settle. A `ScrollViewProxy` scroll to the bottom anchor resolves the end
    /// from the lazy stack's height, which can lag the rows it has just laid
    /// out. A finger dragging the timeline takes it over.
    func followEnd(animated: Bool) {
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 16_000_000)
            self?.startEndScroll(duration: animated ? 0.2 : 0, hold: 0.3)
        }
    }

    /// The viewport changes height with the reader at the latest message (the
    /// keyboard, a notice or the typing line takes room from below or gives it
    /// back): the offset stays at the end of the content until the height has
    /// stopped changing. On iOS 17 the viewport animates with the keyboard
    /// frame by frame, and a `ScrollViewProxy` scroll resolves the end from the
    /// height before it.
    func holdEnd() {
        startEndScroll(duration: 0, hold: 0.25)
    }

    /// A landing on a row that is laid out (a search match, a brief or nudge, the reader's row after a fold or a
    /// turn): the offset eases to where the row really is, its top at the top of the viewport or its middle in the
    /// viewport's middle, never past the end of the content, and holds there a moment while the rows around it
    /// settle. False when the row is not laid out: it comes in first (`ChatConversationView.land`).
    func holdRow(_ rowId: String, centered: Bool, animated: Bool) -> Bool {
        guard let scrollView, rowViewId == rowId, destination(in: scrollView, rowCentered: centered) != nil else { return false }
        startEndScroll(duration: animated ? 0.2 : 0, hold: 0.3, rowCentered: centered)
        return true
    }

    private func startEndScroll(duration: CFTimeInterval, hold: CFTimeInterval, rowCentered: Bool? = nil) {
        // A tap (one that dismisses the keyboard) holds on; a drag takes over.
        guard let scrollView, !scrollView.isDragging,
              let end = destination(in: scrollView, rowCentered: rowCentered) else { return }
        let now = CACurrentMediaTime()
        endScroll = ChatEndScroll(
            distance: end - scrollView.contentOffset.y,
            end: end,
            rowCentered: rowCentered,
            start: now,
            duration: duration,
            hold: hold,
            until: now + duration + hold,
            deadline: now + duration + 2,
            height: scrollView.bounds.height
        )
        if endScrollLink == nil {
            let link = CADisplayLink(target: self, selector: #selector(step(_:)))
            link.add(to: .main, forMode: .common)
            endScrollLink = link
        }
        stepToEnd()
    }

    @objc private func step(_: CADisplayLink) {
        stepToEnd()
    }

    /// One frame of the scroll to the end. A finger dragging the timeline takes it over.
    private func stepToEnd() {
        let now = CACurrentMediaTime()
        guard let scrollView, let started = endScroll, now < started.until, now < started.deadline,
              !scrollView.isDragging, !scrollView.isDecelerating,
              let end = destination(in: scrollView, rowCentered: started.rowCentered) else {
            endScrollLink?.invalidate()
            endScrollLink = nil
            endScroll = nil
            return
        }
        // While the viewport keeps changing height, the end holds on.
        if abs(scrollView.bounds.height - started.height) > 0.5 {
            endScroll?.height = scrollView.bounds.height
            endScroll?.until = max(started.until, now + started.hold)
        }
        if abs(end - started.end) > 0.5 {
            spreadRest(to: end, in: scrollView)
        }
        guard let endScroll else { return }
        let offset = end - endScroll.distance * endScroll.left
        if abs(scrollView.contentOffset.y - offset) > 0.25 {
            scrollView.contentOffset.y = offset
        }
    }

    /// The end moved during the scroll to it (the newest rows took their
    /// measured heights, or the viewport changed height): what is left to
    /// scroll spreads over the rest of the scroll, so nothing on screen jumps.
    private func spreadRest(to end: CGFloat, in scrollView: UIScrollView) {
        guard let endScroll, endScroll.left > 0.0001 else { return }
        self.endScroll?.distance = (end - scrollView.contentOffset.y) / endScroll.left
        self.endScroll?.end = end
    }

    /// How far the end of the content sits below the bottom of a viewport of
    /// this height at the current offset (negative: blank below the latest
    /// row). Nil while the bottom anchor is not laid out: the reader is far
    /// from the end.
    func distanceToEnd(viewportHeight: CGFloat? = nil) -> CGFloat? {
        guard let scrollView, let contentEnd = contentEnd(in: scrollView) else { return nil }
        return contentEnd + scrollView.adjustedContentInset.bottom - scrollView.contentOffset.y
            - (viewportHeight ?? scrollView.bounds.height)
    }

    private func contentEnd(in scrollView: UIScrollView) -> CGFloat? {
        guard let endView, endView.window != nil else { return nil }
        return endView.convert(endView.bounds, to: scrollView).maxY
    }

    /// Where a scroll in flight is headed: the end of the content, or the offset that puts the landing's row in
    /// place (`holdRow`). Nil for a row that is not laid out.
    private func destination(in scrollView: UIScrollView, rowCentered: Bool?) -> CGFloat? {
        let end = end(of: scrollView)
        guard let rowCentered else { return end }
        guard let rowView, rowView.window != nil else { return nil }
        let frame = rowView.convert(rowView.bounds, to: scrollView)
        let offset = rowCentered ? frame.midY - scrollView.bounds.height / 2 : frame.minY
        return min(max(offset, -scrollView.adjustedContentInset.top), end)
    }

    private func end(of scrollView: UIScrollView) -> CGFloat {
        max(
            -scrollView.adjustedContentInset.top,
            (contentEnd(in: scrollView) ?? scrollView.contentSize.height) + scrollView.adjustedContentInset.bottom
                - scrollView.bounds.height
        )
    }

    /// Rows above the viewport change on this update: its layout keeps the
    /// rows below them in place.
    func keepPlace() {
        guard let scrollView else { return }
        bottomEdge = scrollView.contentSize.height - scrollView.contentOffset.y
        // This update's layout only: one that leaves the height as it was moves nothing.
        Task { [weak self] in
            self?.bottomEdge = nil
        }
    }

    private func contentSizeChanged(_ scrollView: UIScrollView) {
        if bottomEdge != nil {
            keepRowsBelow(scrollView)
        } else if let settling, CACurrentMediaTime() < settling.until {
            let grew = scrollView.contentSize.height - settling.height
            scrollView.contentOffset.y += grew
            self.settling?.height = scrollView.contentSize.height
            ChatPerformance.signposter.emitEvent("PlaceSettle", "grew=\(Int(grew)) tracking=\(scrollView.isTracking)")
        }
        if let endScroll, let end = destination(in: scrollView, rowCentered: endScroll.rowCentered) {
            spreadRest(to: end, in: scrollView)
        }
        keepViewportOnContent(scrollView)
        moved()
    }

    /// The offset or the content's height changed: once they have been still for a moment, a look at whether the
    /// timeline shows its rows. One look is in flight at a time, however many frames a scroll takes.
    private func moved() {
        lastMove = CACurrentMediaTime()
        guard !rowCheckPending else { return }
        rowCheckPending = true
        checkForRows(after: 0.2)
    }

    private func checkForRows(after delay: CFTimeInterval) {
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            self?.checkForRows()
        }
    }

    /// A scroll that lands where the lazy stack only estimated its rows can leave the offset at the end of a content
    /// height many screens too tall, where the stack lays out no row: a blank timeline until the reader drags it
    /// (seen on iOS 27 in a long Pantopus AI thread opened at a notification's message). At the end of the content
    /// the newest rows and the bottom anchor are always laid out, so their absence there, at rest, on two looks a
    /// moment apart, is that state.
    private func checkForRows() {
        guard let scrollView, scrollView.window != nil else {
            rowCheckPending = false
            rowsMissingSince = nil
            return
        }
        let now = CACurrentMediaTime()
        let still = now - lastMove
        guard still >= 0.2 else {
            checkForRows(after: 0.2 - still + 0.01)
            return
        }
        guard showsNoRows(scrollView) else {
            rowCheckPending = false
            rowsMissingSince = nil
            return
        }
        guard rowsMissingSince != nil else {
            rowsMissingSince = now
            checkForRows(after: 0.15)
            return
        }
        rowCheckPending = false
        rowsMissingSince = nil
        // Twice in a few seconds is enough: a new scroll view that loses its rows too would be rebuilt for ever.
        if now - lostRows.at > 5 { lostRows.count = 0 }
        guard lostRows.count < 2 else { return }
        lostRows = (now, lostRows.count + 1)
        let place = "offset=\(Int(scrollView.contentOffset.y)) height=\(Int(scrollView.contentSize.height))"
        ChatPerformance.signposter.emitEvent("LostRows", "\(place)")
        onLostRows?()
    }

    /// At rest at the end of the content, with the bottom anchor not laid out.
    private func showsNoRows(_ scrollView: UIScrollView) -> Bool {
        guard !scrollView.isTracking, !scrollView.isDragging, !scrollView.isDecelerating, endScroll == nil else {
            return false
        }
        let end = max(
            -scrollView.adjustedContentInset.top,
            scrollView.contentSize.height + scrollView.adjustedContentInset.bottom - scrollView.bounds.height
        )
        return scrollView.contentOffset.y >= end - 2 && endView?.window == nil
    }

    /// The content shrank under the viewport: the lazy stack took lower estimates for the rows it has not laid out.
    /// Folding the iPhone Duo closed from upright widens the timeline, the rows re-wrap shorter, and the offset was
    /// left past the end, on blank space where the stack lays out no rows, until the reader scrolled. Back to the end.
    private func keepViewportOnContent(_ scrollView: UIScrollView) {
        guard !scrollView.isTracking, !scrollView.isDecelerating else { return }
        let end = max(
            -scrollView.adjustedContentInset.top,
            scrollView.contentSize.height + scrollView.adjustedContentInset.bottom - scrollView.bounds.height
        )
        guard scrollView.contentOffset.y > end + 1 else { return }
        scrollView.contentOffset.y = end
    }

    private func keepRowsBelow(_ scrollView: UIScrollView) {
        guard let bottomEdge else { return }
        self.bottomEdge = nil
        let grew = scrollView.contentSize.height - bottomEdge - scrollView.contentOffset.y
        scrollView.contentOffset.y += grew
        settling = (CACurrentMediaTime() + 0.4, scrollView.contentSize.height)
        let tracking = scrollView.isTracking
        Task { [weak scrollView] in
            // Where the place is a few frames on: off only by the reader's own motion.
            try? await Task.sleep(nanoseconds: 60_000_000)
            guard let scrollView else { return }
            let shift = scrollView.contentSize.height - scrollView.contentOffset.y - bottomEdge
            ChatPerformance.signposter.emitEvent("PrependPlace", "grew=\(Int(grew)) shift=\(Int(shift)) tracking=\(tracking)")
        }
    }
}

/// A scroll to the end of the timeline (`ChatTimelinePlace.followEnd`, `holdEnd`), or to a row (`holdRow`).
private struct ChatEndScroll {
    /// How far above the end the offset was when it started.
    var distance: CGFloat
    /// The end `distance` was measured to.
    var end: CGFloat
    /// Nil for the end of the timeline. For a row: whether it lands in the middle of the viewport, or at its top.
    let rowCentered: Bool?
    let start: CFTimeInterval
    let duration: CFTimeInterval
    /// How long the end holds after the scroll, and after the viewport last
    /// changed height.
    let hold: CFTimeInterval
    var until: CFTimeInterval
    /// The latest it holds, however long the viewport keeps changing.
    let deadline: CFTimeInterval
    /// The viewport height last seen.
    var height: CGFloat

    /// The share of `distance` still to go: easing out, like the scroll it replaces.
    var left: CGFloat {
        let progress = duration > 0 ? min(1, (CACurrentMediaTime() - start) / duration) : 1
        return (1 - progress) * (1 - progress)
    }
}

/// How the view model's rows changed around the messages the old and the new
/// rows share: above the first of them, and below the last.
private struct ChatRowChange {
    let above: Bool
    let below: Bool
    /// The old rows above with the new ones from that first message on: the
    /// change below only.
    let belowFirst: [ChatTimelineRow]
}

/// Hands the timeline's UIKit scroll view to `ChatTimelinePlace`. It sits in
/// the scroll content, so the scroll view is its nearest ancestor of that kind.
private struct ChatScrollViewProbe: UIViewRepresentable {
    let place: ChatTimelinePlace

    func makeUIView(context _: Context) -> ProbeView {
        let view = ProbeView()
        view.place = place
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ view: ProbeView, context _: Context) {
        view.place = place
    }

    final class ProbeView: UIView {
        weak var place: ChatTimelinePlace?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            // A timeline on its way out (a topic switch puts up the new one
            // first) hands nothing over: its scroll view is about to go.
            guard window != nil else { return }
            var ancestor = superview
            while let view = ancestor, !(view is UIScrollView) {
                ancestor = view.superview
            }
            if let scrollView = ancestor as? UIScrollView {
                place?.scrollView = scrollView
            }
        }
    }
}

/// Hands the bottom anchor's UIKit view to `ChatTimelinePlace`, which reads
/// where the content ends from it.
private struct ChatTimelineEndProbe: UIViewRepresentable {
    let place: ChatTimelinePlace

    func makeUIView(context _: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        place.endView = view
        return view
    }

    func updateUIView(_ view: UIView, context _: Context) {
        place.endView = view
    }
}

/// Hands the UIKit view of the row a landing goes to (`ChatConversationView.land`) to `ChatTimelinePlace`, which reads
/// where the row really is from it.
private struct ChatTimelineRowProbe: UIViewRepresentable {
    let place: ChatTimelinePlace
    let rowId: String

    func makeUIView(context _: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        place.setRowView(view, rowId: rowId)
        return view
    }

    func updateUIView(_ view: UIView, context _: Context) {
        place.setRowView(view, rowId: rowId)
    }
}

/// A photo message's photos for the full-screen viewer, opened at the
/// one tapped.
private struct ChatPhotoViewerItem: Identifiable {
    let id = UUID()
    let urls: [URL]
    let startIndex: Int
}

/// Chat conversation screen.
public struct ChatConversationView: View {
    @State private var viewModel: ChatConversationViewModel
    @State private var attachmentsPresented = false
    @State private var photosPickerSelection: [PhotosPickerItem] = []
    @State private var photosPickerPresented = false
    @State private var chatMediaPickerPresented = false
    @State private var cameraPresented = false
    @State private var documentImporterPresented = false
    @State private var gigPickerPresented = false
    @State private var listingPickerPresented = false
    @State private var upgradePromptPresented = false
    /// A15.4 — "Not now" on the upgrade-fan card hides it for the rest of
    /// this visit. There is no server-side dismissal to persist to yet.
    @State private var upgradeCardDismissed = false
    @State private var emojiPickerPresented = false
    @State private var emojiDragOffset: CGFloat = 0
    @FocusState private var composerFocused: Bool
    @State private var isSelecting = false
    @State private var selectedMessageIds: Set<String> = []
    @State private var bulkDeleteConfirmPresented = false
    /// Message awaiting the single-delete confirm.
    @State private var pendingDeleteId: String?
    /// The assistant's "Delete conversation" awaiting its confirm.
    @State private var aiDeleteConfirmPresented = false
    /// Photos shown in the full-screen viewer.
    @State private var viewerPhotos: ChatPhotoViewerItem?
    /// Gates the scroll-to-top pagination trigger: armed ~0.5s after the
    /// populated frame first lays out, so the initial layout passes
    /// (which briefly report near-top geometry before the bottom anchor
    /// settles) can't fetch an older page unprompted.
    @State private var isLoadOlderArmed = false
    /// True while an older-page fetch is in flight — the near-top
    /// geometry check fires continuously during a scroll, and must not
    /// stack requests.
    @State private var isLoadingOlder = false
    /// Scroll metrics held by reference: they update on every scrolled
    /// frame, and a per-frame @State write would re-render the whole
    /// conversation at scroll rate.
    @State private var scrollMetrics = ChatScrollMetrics()
    /// Whether the viewport is at (or within ~120pt of) the newest
    /// message. Gates stay-pinned-on-new-rows scrolling. Only flips on
    /// actual boundary crossings, so it stays a cheap @State.
    @State private var isAtBottom = false
    @State private var visibleReadMessageIds: Set<String> = []
    /// The thread opened at its latest message once; coming back (a pushed
    /// profile, a tab switch) keeps the reading position (Instant Screens).
    @State private var hasLandedAtLatest = false
    /// Where the last screen for this view model left the reader, away from the latest message: a fold or a turn
    /// rebuilt the conversation, which goes back to that row (`returnToReadingPlace`). Read once, as the screen is
    /// made.
    @State private var returnPlace: ChatReadingPlace?
    /// The composer had the keyboard as the last screen for this view model left (a fold or a turn), so this one gives
    /// it back. Read once, as the screen is made.
    @State private var returnsToComposer = false
    /// For one pass after the view model's rows changed both above and below
    /// the rows on screen, the rows the timeline shows instead: the change
    /// below only (`takeRows`). Empty otherwise.
    @State private var timelineRows: [ChatTimelineRow] = []
    /// The first of the newest rows, which lay out together as one item of the
    /// lazy stack (`timelineStack`, `keepTailSplit`).
    @State private var tailFirstId: String?
    /// The row a search match, a brief or the reader's place lands on (`land`): it hands its
    /// UIKit view to the timeline's place (`ChatTimelineRowProbe`).
    @State private var landingTargetId: String?
    /// Keeps the rows on screen in place when rows change above them, and the
    /// latest message in view while the viewport changes height.
    @State private var timelinePlace = ChatTimelinePlace()
    /// Counts the scroll views this timeline has had: a new one replaces one that came to rest with none of its rows
    /// laid out (`ChatTimelinePlace.onLostRows`).
    @State private var timelineGeneration = 0
    /// Brings a conversation that was at its latest message back to its end after its width changed.
    @State private var widthChange: Task<Void, Never>?
    /// Debug builds note missed frames while the thread is on screen.
    @State private var frameGapMonitor = ChatFrameGapMonitor()
    /// Photos dropped on the conversation are on their way in: Send waits for them.
    @State private var isAddingDrops = false
    @Environment(\.appSceneID) private var sceneID
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// A Nearby Plan's chat (board A4): the plan above the messages.
    @Environment(\.chatPlanContext) private var planContext
    /// Opens a screen in the app from the assistant (closing the Ask sheet first).
    @Environment(\.openPantopusLink) private var openPantopusLink
    /// The tabs, for the Christmas card flow in the Mail tab; nil outside them.
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// A Christmas card can go to this chat's person now.
    @State private var canSendCard = false
    /// Invoices and requests: the send sheet, the toast, the cards' Pay.
    private var money: ChatMoneyPresenter {
        viewModel.money
    }

    /// Quotes: the quote sheet, the whole quote, the final bill.
    private var quoting: ChatQuotePresenter {
        viewModel.quoting
    }

    /// "How was it?" under a paid bill.
    private var reviewing: ChatReviewPresenter {
        viewModel.reviewing
    }

    @Environment(\.openMoneyInvoice) private var openMoneyInvoice
    /// Presentation mode — drives the AI chrome (avatar, welcome card,
    /// reply bubbles). Default `.dm`.
    private let mode: ChatConversationMode
    private let creatorContext: ChatCreatorThreadContext?
    private let onOpenAudienceProfile: @MainActor () -> Void
    private let onUseAIDraft: @MainActor (ChatAIDraftCard) -> Void
    private let onContentLoaded: @MainActor () -> Void
    private let onOpenProfile: @MainActor (String) -> Void
    private let onBack: @MainActor () -> Void

    public init(
        viewModel: ChatConversationViewModel,
        mode: ChatConversationMode = .dm,
        creatorContext: ChatCreatorThreadContext? = nil,
        onOpenAudienceProfile: @escaping @MainActor () -> Void = {},
        onUseAIDraft: @escaping @MainActor (ChatAIDraftCard) -> Void = { _ in },
        onContentLoaded: @escaping @MainActor () -> Void = {},
        onOpenProfile: @escaping @MainActor (String) -> Void = { _ in },
        onBack: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
        _returnPlace = State(initialValue: viewModel.isReadingLatest ? nil : viewModel.readingPlace)
        _returnsToComposer = State(initialValue: viewModel.isComposing)
        self.mode = mode
        self.creatorContext = creatorContext
        self.onOpenAudienceProfile = onOpenAudienceProfile
        self.onUseAIDraft = onUseAIDraft
        self.onContentLoaded = onContentLoaded
        self.onOpenProfile = onOpenProfile
        self.onBack = onBack
    }

    public init(
        viewModel: ChatConversationViewModel,
        mode: ChatConversationMode = .dm,
        creatorContext: ChatCreatorThreadContext? = nil,
        onBack: @escaping @MainActor () -> Void
    ) {
        self.init(
            viewModel: viewModel,
            mode: mode,
            creatorContext: creatorContext,
            onOpenAudienceProfile: {},
            onUseAIDraft: { _ in },
            onBack: onBack
        )
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            ChatConversationHeader(
                mode: mode,
                counterparty: viewModel.headerCounterparty,
                avatarURL: viewModel.counterpartyAvatarURL,
                creatorContext: resolvedCreatorContext,
                onBack: onBack,
                onOpenDetails: { viewModel.isShowingDetails = true },
                onNewAIChat: { viewModel.startNewAIConversation() },
                onDeleteAIChat: { aiDeleteConfirmPresented = true },
                isDeletingAIChat: viewModel.isDeletingAIConversation,
                onOpenProfile: headerProfileTap,
                momentsUserId: mode == .dm ? viewModel.profileUserId : nil
            )
            if isSelecting {
                ChatSelectionTopBar(count: selectedMessageIds.count, onCancel: exitSelection)
            }
            gigContextStrip
            if let planContext { PlanChatStrip(context: planContext) }
            // Ask on a screen: what the thread is about.
            if let topic = viewModel.aiTopic { AIAboutStrip(about: topic.about) }
            if mode == .creatorThread {
                ChatCreatorAudienceStrip(context: resolvedCreatorContext) {
                    leaveWithoutKeyboard()
                    onOpenAudienceProfile()
                }
                if let quota = resolvedCreatorContext.quota {
                    ChatCreatorQuotaMeter(quota: quota)
                    if quota.isMaxed {
                        CreatorQuotaExhaustedPill(
                            tierName: resolvedCreatorContext.fanTierName,
                            fanName: firstWord(viewModel.counterparty.displayName),
                            total: quota.total
                        )
                        if let offer = resolvedCreatorContext.upgradeOffer, !upgradeCardDismissed {
                            CreatorUpgradeFanCard(
                                fanName: firstWord(viewModel.counterparty.displayName),
                                currentTierName: resolvedCreatorContext.fanTierName,
                                offer: offer
                            ) {
                                upgradeCardDismissed = true
                            }
                        }
                    }
                }
            }
            if mode == .fanThread, let entitlement = viewModel.fanEntitlement {
                FanMembershipStripe(entitlement: entitlement) {
                    upgradePromptPresented = true
                }
            }
            if !viewModel.topics.isEmpty {
                ChatTopicStrip(
                    topics: viewModel.topics,
                    selectedTopicId: viewModel.selectedTopicId
                ) { topicId in
                    Task { await viewModel.selectTopic(topicId) }
                }
            }
            if viewModel.isViewingSearchContext || viewModel.isViewingEarlierHistory {
                HStack {
                    Text(viewModel.isViewingSearchContext ? "Showing a search match" : "Showing earlier messages")
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer()
                    Button("Return to latest") {
                        hasLandedAtLatest = false
                        Task { await viewModel.returnToLatest() }
                    }
                    .pointerHighlightsWords()
                }
                .font(.footnote)
                .padding(.horizontal, Spacing.s4)
                .frame(minHeight: 44)
                .accessibilityIdentifier("chatReturnToLatest")
            }
            content
            if viewModel.isCounterpartyTyping {
                ChatTypingIndicator(
                    initials: incomingInitials ?? initials(of: viewModel.counterparty.displayName),
                    imageURL: viewModel.counterpartyAvatarURL
                )
            }
            if !viewModel.queuedAttachments.isEmpty {
                AttachmentStripView(attachments: viewModel.queuedAttachments) { id in
                    viewModel.removeQueuedAttachment(id: id)
                }
            }
            if mode == .fanThread, let entitlement = viewModel.fanEntitlement {
                FanQuotaGate(entitlement: entitlement) {
                    upgradePromptPresented = true
                }
            }
            if isSelecting {
                ChatSelectionDeleteBar(selectedCount: selectedMessageIds.count) {
                    bulkDeleteConfirmPresented = true
                }
            } else if let closed = planContext?.closedNote ?? viewModel.roomClosedNote {
                PlanChatClosedLine(text: closed)
            } else {
                actionBanner
                sendLimitBanner
                if viewModel.isBusinessReply {
                    Text("Replying as this business")
                        .font(.footnote)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("chatBusinessReplyIdentity")
                }
                ChatComposerReader(viewModel: viewModel) { text, canSend in
                    ChatComposer(
                        text: text,
                        placeholder: composerPlaceholder,
                        canSend: canSend && !isCreatorQuotaLocked && !isAddingDrops,
                        // The "−1" send-cost badge is a claim about the fan's
                        // quota — only shown once the allowance is known.
                        showsSendCost: mode == .fanThread && viewModel.fanEntitlement != nil && !isFanReplyLocked,
                        isLockedAction: isFanReplyLocked || isCreatorQuotaLocked,
                        isStreaming: viewModel.isAIStreaming,
                        onAttach: {
                            dismissComposerInput()
                            attachmentsPresented = true
                        },
                        isAttachMenuPresented: $attachmentsPresented,
                        attachActions: { attachActions },
                        onEmoji: toggleEmojiPicker,
                        isEmojiPickerPresented: emojiPickerPresented,
                        composerFocused: $composerFocused,
                        onSend: { sendOrPromptForUpgrade() },
                        onStop: { viewModel.cancelAIStream() }
                    )
                }
                if emojiPickerPresented {
                    ChatEmojiPickerSheet(
                        onPick: { viewModel.updateComposerFromField(viewModel.composerText + $0) },
                        onDismiss: dismissComposerInput,
                        dismissGesture: emojiDismissGesture
                    )
                    .frame(height: max(0, 260 - emojiDragOffset), alignment: .top)
                    .clipped()
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                if isCreatorQuotaLocked {
                    CreatorQuotaLockRow(
                        tierName: resolvedCreatorContext.fanTierName,
                        fanName: firstWord(viewModel.counterparty.displayName)
                    )
                }
            }
        }
        .background(Theme.Color.appSurface)
        // Send, attach and the suggestion chips keep typing: the app-wide tap
        // that closes the keyboard (`KeyboardDismissal`) leaves this bar alone.
        .keepsKeyboardOnTap()
        // The emoji panel replaces the keyboard's space instead of stacking above it.
        .ignoresSafeArea(.keyboard, edges: emojiPickerPresented ? .bottom : [])
        .animation(reduceMotion ? nil : .easeOut(duration: 0.22), value: emojiPickerPresented)
        // A `compose` link starts the assistant's composer with the keyboard up.
        .onChange(of: viewModel.composerFocusRequest) { _, _ in composerFocused = true }
        .onChange(of: composerFocused) { _, focused in
            if focused { emojiPickerPresented = false }
            viewModel.isComposing = focused
        }
        .task { await returnToComposer() }
        .onChange(of: isSelecting) { _, selecting in
            if selecting { dismissComposerInput() }
        }
        // A chat that closes while the emoji panel is open puts it away, so it doesn't come back with the composer.
        .onChange(of: planContext?.closedNote ?? viewModel.roomClosedNote) { _, closed in
            if closed != nil { dismissComposerInput() }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        // Action cards' taps and "Not now" (`AIActionCardView`). The handlers
        // hold the view-model weakly: UIKit keeps the composer's text view, and
        // the environment it was handed, after the thread closes (until another
        // field takes the keyboard), so a strong capture kept the view-model
        // and its messages alive.
        .environment(\.chatAIActions, ChatAIActionHandlers(
            run: { [weak viewModel] cardId, itemId, actionId in
                Task { await viewModel?.runAIAction(cardId: cardId, itemId: itemId, actionId: actionId) }
            },
            dismiss: { [weak viewModel] cardId in viewModel?.dismissAIAction(cardId: cardId) }
        ))
        .task { await viewModel.load() }
        .onChange(of: hasLoadedContent, initial: true) { _, loaded in
            if loaded { onContentLoaded() }
        }
        .onAppear {
            frameGapMonitor.start()
            viewModel.presentationDidAppear()
            viewModel.isInWindow(sceneID)
        }
        .onDisappear {
            frameGapMonitor.stop()
            viewModel.presentationDidDisappear()
        }
        .onChange(of: scenePhase) { _, phase in
            viewModel.setVisibleReadBoundaries(phase == .active ? visibleReadMessageIds : [])
            if phase != .active { viewModel.preserveComposerDraft() }
            if phase == .active {
                ChatPerformance.signposter.emitEvent("Foreground")
                Task { await viewModel.refresh() }
            }
        }
        .fullScreenCover(isPresented: $cameraPresented) {
            SystemCameraPicker(isPresented: $cameraPresented) { image in
                handleCapturedPhoto(image)
            }
            .ignoresSafeArea()
        }
        .sheet(isPresented: $gigPickerPresented) {
            ChatShareGigPickerSheet(viewModel: viewModel) { gigPickerPresented = false }
        }
        .sheet(isPresented: $listingPickerPresented) {
            ChatShareListingPickerSheet(viewModel: viewModel) { listingPickerPresented = false }
        }
        .sheet(isPresented: $chatMediaPickerPresented) {
            PulseMediaPicker(limit: max(1, 5 - viewModel.queuedAttachments.count)) { media, error in
                for item in media {
                    viewModel.queueAttachment(
                        kind: (item.mimeType ?? "").hasPrefix("image/") ? .image : .document,
                        filename: item.filename ?? "photo.jpg",
                        mimeType: item.mimeType ?? "image/jpeg",
                        data: item.data,
                        liveVideo: item.liveVideo
                    )
                }
                if let error { viewModel.actionFailure = error }
                chatMediaPickerPresented = false
            }
            .interactiveDismissDisabled()
            // Pictures to choose from: page-sized on an iPad, so more of them show.
            .presentationSizingPageOnIPad()
        }
        .photosPicker(
            isPresented: $photosPickerPresented,
            selection: $photosPickerSelection,
            maxSelectionCount: 5,
            // The assistant reads photos only. `.compatible` hands over a JPEG for an
            // iPhone's HEIC photo, which neither the assistant nor Android and web can open.
            matching: mode == .aiAssistant ? PHPickerFilter.images : PHPickerFilter.any(of: [.images, .videos]),
            preferredItemEncoding: .compatible
        )
        .onChange(of: photosPickerSelection) { _, items in
            handlePickedPhotos(items)
        }
        .fileImporter(
            isPresented: $documentImporterPresented,
            // The assistant reads PDFs (photos come through Photos and Camera).
            allowedContentTypes: mode == .aiAssistant ? [.pdf] : [.item],
            allowsMultipleSelection: true
        ) { result in
            handlePickedDocuments(result)
        }
        .sheet(isPresented: $upgradePromptPresented) {
            if let entitlement = viewModel.fanEntitlement {
                FanTierUpgradePromptSheet(entitlement: entitlement)
                    .presentationDetentsFittingContentOnIPad([.medium])
            }
        }
        .modifier(ChatWindowInput(viewModel: viewModel, escape: escape, takesPhotos: takesPhotos, isAddingDrops: $isAddingDrops))
        // Over the conversation, not across it and the details beside it.
        .refreshFailureToast($viewModel.actionFailure)
        // Where the conversation has room for both (as much as a page opened beside a list needs for its panel) the
        // details open as a panel beside it, which stays readable and in use. On a big screen with less, they open at
        // the header's info button, as tall as their rows; on every phone they are the same sheet as before.
        .panelBesideOrSheet(
            isPresented: $viewModel.isShowingDetails,
            idealWidth: 360,
            popoverBelow: ListBesideDetailWidth.minimumDetailWithPanel
        ) { inPanel in
            ChatConversationDetailsSheet(
                viewModel: viewModel,
                onBlocked: {
                    // Blocked — close the drawer and pop the thread. Beside the conversation the details leave Back in
                    // use, so the person may have left the thread before the answer came: then nothing more is popped.
                    viewModel.isShowingDetails = false
                    if viewModel.isOnScreen { onBack() }
                },
                onSendCard: sendCardAction
            )
            .modifier(DetailsSheetSizing(inPanel: inPanel))
        }
        // A one-to-one chat with a person: may a Christmas card go to them (TABCARD)?
        .task(id: "\(cardRecipientId ?? "")|\(HolidayCardDoors.shared.isOpen)") {
            guard let id = cardRecipientId else {
                canSendCard = false
                return
            }
            canSendCard = await HolidayCardDoors.shared.canSend(to: id)
        }
        .alert(bulkDeleteTitle, isPresented: $bulkDeleteConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) {
                let ids = Array(selectedMessageIds)
                Task {
                    await viewModel.bulkDelete(ids: ids)
                    exitSelection()
                }
            }
        } message: {
            Text("Deleted messages are removed for everyone in this conversation.")
        }
        .alert(
            pendingDeleteId?.hasPrefix("client_") == true ? "Discard unsent message?" : "Delete message?",
            isPresented: Binding(
                get: { pendingDeleteId != nil },
                set: { if !$0 { pendingDeleteId = nil } }
            ),
            presenting: pendingDeleteId
        ) { messageId in
            Button("Cancel", role: .cancel) {}
            Button(messageId.hasPrefix("client_") ? "Discard" : "Delete", role: .destructive) {
                Task { await viewModel.delete(messageId: messageId) }
            }
        } message: { messageId in
            Text(messageId.hasPrefix("client_")
                ? "This stops retries. If it has already been sent, it will remain in the conversation."
                : "Deleted messages are removed for everyone in this conversation.")
        }
        .alert("Delete this conversation?", isPresented: $aiDeleteConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) {
                Task { await viewModel.deleteAIConversations() }
            }
        } message: {
            Text(
                "Pantopus AI won\u{2019}t remember it. Any earlier chats with Pantopus AI are deleted too.\n\n"
                    + "What Pantopus remembers stays until you delete it in Settings."
            )
        }
        .fullScreenCover(item: $viewerPhotos) { photos in
            MediaViewerView(
                items: photos.urls.enumerated().map { index, url in
                    PostMediaItem(id: "chat-photo-\(index)", kind: .image, url: url)
                },
                startIndex: photos.startIndex
            )
        }
        .quickLookPreview($viewModel.previewFileURL)
        .onReceive(NotificationCenter.default.publisher(for: ChatLocalStore.historyRetired)) { _ in
            viewerPhotos = nil
            viewModel.previewFileURL = nil
        }
        .modifier(ChatMoneySheets(presenter: money, chat: viewModel, onLeave: leaveWithoutKeyboard))
        .modifier(ChatReviewSheets(presenter: reviewing, target: viewModel.reviewTarget))
        .modifier(ChatQuoteSheets(presenter: quoting, chat: viewModel, openInvoice: openMoneyCard, onLeave: leaveWithoutKeyboard))
        .accessibilityIdentifier("chatConversation")
    }

    /// A card's Pay (or the card itself, for the payer): the existing invoice pay screen.
    private func openMoneyCard(_ invoiceId: String) {
        leaveWithoutKeyboard()
        if let openMoneyInvoice {
            openMoneyInvoice(invoiceId)
        } else {
            money.invoice = InvoiceSheetItem(id: invoiceId)
        }
    }

    /// Outside `body` because, inline in that long modifier chain, this title
    /// makes Xcode 26.5 give up type-checking the chain and fail the build.
    private var bulkDeleteTitle: LocalizedStringKey {
        "Delete \(selectedMessageIds.count) message\(selectedMessageIds.count == 1 ? "" : "s")?"
    }

    private func exitSelection() {
        isSelecting = false
        selectedMessageIds = []
    }

    /// A15 `.ctx-strip` — pinned gig context under the header of a
    /// gig-room thread. Tapping opens the gig detail through the same
    /// deep-link path the in-thread gig offer cards use.
    @ViewBuilder private var gigContextStrip: some View {
        if let context = viewModel.gigContext {
            Button {
                openGigDetail(gigId: context.gigId)
            } label: {
                HStack(spacing: 10) {
                    Icon(.hammer, size: 15, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                        .frame(width: 28, height: 28)
                        .background(Theme.Color.primarySolid)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(context.title)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        if let meta = context.meta {
                            Text(meta)
                                .font(.system(size: 10.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: Spacing.s0)
                    Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(Theme.Color.primary50)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.primary200, lineWidth: 1)
                )
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerCardHover(cornerRadius: Radii.lg)
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s2)
            .accessibilityLabel("Gig: \(context.title)")
            .accessibilityIdentifier("chatGigContextStrip")
        }
    }

    /// Dismissible banner shown when a send was rejected by the gig
    /// room's pre-bid message cap (429 `PRE_BID_LIMIT`) or refused, or the
    /// assistant's upload wouldn't take a file.
    @ViewBuilder private var sendLimitBanner: some View {
        if let notice = viewModel.sendLimitNotice {
            HStack(spacing: Spacing.s2) {
                Icon(.alertTriangle, size: 14, strokeWidth: 2.4, color: Theme.Color.warning)
                Text(notice)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
                Button { viewModel.dismissSendLimitNotice() } label: {
                    Icon(.x, size: 13, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("Dismiss notice")
            }
            .padding(.leading, Spacing.s3)
            .frame(minHeight: 44)
            // Into the reading column's margins too, as the message box under it.
            .background { Theme.Color.warningBg.ignoresSafeArea(edges: .horizontal).startsAtPanelEdge() }
            .overlay(alignment: .top) {
                Rectangle().fill(Theme.Color.warningLight).frame(height: 1).startsAtPanelEdge()
            }
            .accessibilityIdentifier("chatSendLimitNotice")
        }
    }

    private var resolvedCreatorContext: ChatCreatorThreadContext {
        creatorContext ?? .defaults()
    }

    /// The person of a one-to-one chat, never a group, plan, business or
    /// assistant chat: who "Send a Christmas card" would go to.
    private var cardRecipientId: String? {
        guard mode == .dm, planContext == nil, !viewModel.isBusinessReply else { return nil }
        return viewModel.profileUserId
    }

    /// The details' "Send a Christmas card": the card flow in the Mail tab with
    /// this person chosen, as "Send one back" opens it; nil while it can't go.
    private var sendCardAction: (@MainActor () -> Void)? {
        guard canSendCard, let id = cardRecipientId, let rootTabs else { return nil }
        let name = viewModel.counterparty.displayName
        return {
            leaveWithoutKeyboard()
            rootTabs.openChristmasCard(toUserId: id, toName: name)
        }
    }

    /// A person DM's header opens that person's profile, as web's does.
    private var headerProfileTap: (@MainActor () -> Void)? {
        guard mode == .dm, let userId = viewModel.profileUserId else { return nil }
        let open = onOpenProfile
        return {
            leaveWithoutKeyboard()
            open(userId)
        }
    }

    private var composerPlaceholder: String {
        if mode == .aiAssistant { return "Ask Pantopus AI…" }
        if isCreatorQuotaLocked, let quota = resolvedCreatorContext.quota {
            return "Out of replies until \(quota.resetCopy.replacingOccurrences(of: "Resets ", with: ""))"
        }
        if mode == .fanThread, let entitlement = viewModel.fanEntitlement {
            let first = firstWord(viewModel.counterparty.displayName)
            if let required = entitlement.requiredReplyTier {
                return "Upgrade to \(required) to reply…"
            }
            return "Message \(first)… (uses 1 of \(entitlement.messageLimit))"
        }
        switch viewModel.counterparty {
        case let .person(name, _, _, _, _): return "Message \(firstWord(name))…"
        case let .group(name, _): return "Message \(firstWord(name))…"
        case .ai: return "Ask Pantopus AI…"
        }
    }

    /// Only locked once the backend has actually reported the fan's
    /// allowance. An unknown entitlement leaves the composer open rather
    /// than guessing a cap.
    private var isFanReplyLocked: Bool {
        guard mode == .fanThread, let entitlement = viewModel.fanEntitlement else { return false }
        return !entitlement.canReply
    }

    private var isCreatorQuotaLocked: Bool {
        mode == .creatorThread && (resolvedCreatorContext.quota?.isMaxed ?? false)
    }

    /// What Esc puts away here, one thing at a time: the emoji, the messages picked, the reply or the edit (its words stay
    /// in the box), then the details beside the conversation (not while a block is on its way: only they say when it
    /// failed) or the Ask panel or sheet this is.
    private var escape: ChatEscape? {
        if emojiPickerPresented { return ChatEscape(title: "Close", whileTyping: true, perform: dismissComposerInput) }
        if isSelecting { return ChatEscape(title: "Cancel", whileTyping: true, perform: exitSelection) }
        if viewModel.replyingTo != nil || viewModel.editingMessageId != nil {
            return ChatEscape(title: "Cancel", whileTyping: true) { viewModel.cancelMessageAction() }
        }
        if viewModel.isShowingDetails, !viewModel.isBlocking {
            return ChatEscape(title: "Close") { viewModel.isShowingDetails = false }
        }
        if viewModel.aiTopic != nil { return ChatEscape(title: "Close", perform: onBack) }
        return nil
    }

    /// The composer is up and open, so a photo dropped on the conversation can go with the next message.
    private var takesPhotos: Bool {
        !isSelecting && planContext?.closedNote == nil && viewModel.roomClosedNote == nil
            && !isFanReplyLocked && !isCreatorQuotaLocked
    }

    @ViewBuilder private var actionBanner: some View {
        if let reply = viewModel.replyingTo {
            ChatComposerContextBanner(
                title: "Replying to \(reply.senderName)",
                subtitle: reply.text,
                style: .reply
            ) { viewModel.cancelMessageAction() }
        } else if viewModel.editingMessageId != nil {
            ChatComposerContextBanner(
                title: "Editing message",
                subtitle: "Make your changes, then send.",
                style: .edit
            ) { viewModel.cancelMessageAction() }
        }
    }

    private func sendOrPromptForUpgrade() {
        if isFanReplyLocked {
            upgradePromptPresented = true
            return
        }
        Task { await viewModel.send() }
    }

    private func firstWord(_ raw: String) -> String {
        raw.split(separator: " ").first.map(String.init) ?? raw
    }

    /// Camera capture → JPEG (~0.8) → the same queued-attachment path the
    /// photo picker feeds, so send/upload behavior is identical.
    private func handleCapturedPhoto(_ image: UIImage) {
        guard let data = image.jpegData(compressionQuality: 0.8) else { return }
        viewModel.queueAttachment(
            kind: .image,
            filename: "camera-\(UUID().uuidString).jpg",
            mimeType: "image/jpeg",
            data: data
        )
    }

    private func handlePickedPhotos(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        Task {
            for item in items.prefix(5) {
                guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
                // Name the file by what was handed over (a JPEG in place of a HEIC, say).
                let sniffed = ChatImageSniffer.type(of: data)
                let mimeType = sniffed?.mimeType ?? item.supportedContentTypes.first?.preferredMIMEType ?? "image/jpeg"
                let ext = sniffed?.fileExtension ?? item.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg"
                await MainActor.run {
                    viewModel.queueAttachment(
                        kind: mimeType.hasPrefix("image/") ? .image : .document,
                        filename: "chat-\(UUID().uuidString).\(ext)",
                        mimeType: mimeType,
                        data: data
                    )
                }
            }
            await MainActor.run { photosPickerSelection = [] }
        }
    }

    private func handlePickedDocuments(_ result: Result<[URL], any Error>) {
        guard case let .success(urls) = result else { return }
        let generation = AuthManager.shared.requestSessionGeneration
        let isAssistant = mode == .aiAssistant
        Task {
            for url in urls.prefix(5) {
                do {
                    let document = try await Task.detached(priority: .userInitiated) {
                        try ChatMediaURL.readDocument(url, isAssistant: isAssistant)
                    }.value
                    guard !Task.isCancelled, AuthManager.shared.requestSessionGeneration == generation else { return }
                    if isAssistant {
                        viewModel.queueAIDocument(filename: document.filename, data: document.data)
                    } else {
                        viewModel.queueAttachment(
                            kind: document.mimeType.hasPrefix("image/") ? .image : .document,
                            filename: document.filename,
                            mimeType: document.mimeType,
                            data: document.data
                        )
                    }
                } catch {
                    guard AuthManager.shared.requestSessionGeneration == generation else { return }
                    viewModel.actionFailure = (error as? ChatLocalStorageError)?.localizedDescription
                        ?? "Couldn't open this file. Try choosing it again."
                }
            }
        }
    }

    private func openGigDetail(gigId: String) {
        guard let url = URL(string: "pantopus://gigs/\(gigId)") else { return }
        leaveWithoutKeyboard()
        DeepLinkRouter.shared.handle(url: url)
    }

    private func openListingDetail(listingId: String) {
        guard let url = URL(string: "pantopus://listings/\(listingId)") else { return }
        leaveWithoutKeyboard()
        DeepLinkRouter.shared.handle(url: url)
    }

    private func openLocationInMaps(_ card: ChatLocationCard) {
        guard let url = URL(string: "http://maps.apple.com/?ll=\(card.latitude),\(card.longitude)") else { return }
        openURL(url)
    }

    private var incomingInitials: String? {
        guard mode == .dm else { return nil }
        switch viewModel.counterparty {
        case let .person(_, initials, _, _, _): return initials
        case let .group(name, _): return initials(of: name)
        case .ai: return nil
        }
    }

    /// The thread between the header and the composer. With the keyboard up,
    /// dragging the thread down pulls the keyboard away with the finger (as in
    /// Messages) and a tap on the thread puts it away, so the whole
    /// conversation shows again. Buttons and links in the thread keep their
    /// own taps: a tap there does what it did before, keyboard and all.
    private var content: some View {
        Group {
            switch viewModel.state {
            case .loading: loadingFrame
            case .empty: emptyFrame
            case let .loaded(rows): populatedFrame(rows)
            case let .error(message): errorFrame(message)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .contentShape(Rectangle())
        .onTapGesture(perform: dismissComposerInput)
        .simultaneousGesture(emojiDismissGesture)
        // The thread handles the keyboard itself (above), so the app-wide
        // closing tap leaves its buttons as they were.
        .keepsKeyboardOnTap()
    }

    private func toggleEmojiPicker() {
        if emojiPickerPresented {
            emojiPickerPresented = false
            composerFocused = true
        } else {
            composerFocused = false
            emojiDragOffset = 0
            emojiPickerPresented = true
        }
    }

    private func dismissComposerInput() {
        composerFocused = false
        emojiPickerPresented = false
        emojiDragOffset = 0
    }

    /// Leaving the thread for another screen (a profile, a draft, a gig or a listing) puts the keyboard away first.
    /// Raised again as the thread slides back in after Back, it hid the composer behind it; and coming back isn't a
    /// fold or a turn, so the composer doesn't take it back either (`returnToComposer`).
    private func leaveWithoutKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        viewModel.isComposing = false
    }

    /// A fold or a turn rebuilt the screen while the composer had the keyboard: it gets it back, once the composer is
    /// in the window.
    private func returnToComposer() async {
        guard returnsToComposer else { return }
        returnsToComposer = false
        for delayMs: UInt64 in [80, 250] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled, !composerFocused else { break }
            composerFocused = true
        }
        // The Duo opened or folded with the keyboard up: a screen made meanwhile may never hear of it and leave its composer
        // underneath. Put away and called again, the keyboard is known to it.
        guard WideLayout.mayBeBigScreen else { return }
        try? await Task.sleep(for: .milliseconds(700))
        guard !Task.isCancelled, composerFocused, FirstResponder.isUnderKeyboard else { return }
        composerFocused = false
        try? await Task.sleep(for: .milliseconds(150))
        composerFocused = true
    }

    private var emojiDismissGesture: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { value in
                guard emojiPickerPresented, value.translation.height > abs(value.translation.width) else { return }
                emojiDragOffset = max(0, value.translation.height)
            }
            .onEnded { value in
                guard emojiPickerPresented else {
                    // Empty conversations have no scroll view to dismiss the keyboard.
                    if value.translation.height > 50, value.translation.height > abs(value.translation.width) {
                        composerFocused = false
                    }
                    return
                }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.22)) {
                    if value.translation.height > abs(value.translation.width),
                       value.translation.height > 50 || value.predictedEndTranslation.height > 100 {
                        dismissComposerInput()
                    }
                    emojiDragOffset = 0
                }
            }
    }

    // MARK: - Frames

    private var loadingFrame: some View {
        // Alternating left/right pseudo-bubble shimmers approximate the
        // populated chat geometry so the loading state doesn't reflow when
        // messages arrive.
        VStack(spacing: Spacing.s3) {
            ForEach(0..<6, id: \.self) { index in
                HStack {
                    if index.isMultiple(of: 2) { Spacer(minLength: Spacing.s8) }
                    Shimmer(
                        width: index.isMultiple(of: 2) ? 220 : 180,
                        height: index.isMultiple(of: 3) ? 60 : 40,
                        cornerRadius: Radii.xl
                    )
                    if !index.isMultiple(of: 2) { Spacer(minLength: Spacing.s8) }
                }
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading conversation")
        .accessibilityIdentifier("chatConversationLoading")
    }

    @ViewBuilder private var emptyFrame: some View {
        if mode == .aiAssistant {
            aiWelcomeFrame
        } else if mode == .fanThread {
            fanEmptyFrame
        } else {
            switch viewModel.counterparty {
            case .ai:
                aiWelcomeFrame
            case let .person(name, initials, locality, verified, _):
                personEmptyFrame(
                    name: name,
                    initials: initials,
                    locality: locality,
                    verified: verified,
                    imageURL: viewModel.counterpartyAvatarURL
                )
            case let .group(name, _):
                personEmptyFrame(name: name, initials: initials(of: name), locality: nil, verified: false)
            }
        }
    }

    /// A15 / A15.2 `.empty` — 88pt avatar, "Say hi", trust pill, then
    /// full-width suggestion cards that fill the composer when tapped.
    /// The A15.2 person preview card (rating · jobs done · reply time ·
    /// mutual neighbors) is design-only for now — it needs profile-stats
    /// data the thread doesn't load today.
    private func personEmptyFrame(
        name: String,
        initials: String,
        locality: String?,
        verified: Bool,
        imageURL: URL? = nil
    ) -> some View {
        VStack(spacing: Spacing.s0) {
            Spacer()
            ChatPersonAvatar(initials: initials, verified: verified, online: false, size: 88, imageURL: imageURL)
            Text("Say hi")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .padding(.top, 16)
            Text(
                locality.map { "This is the start of your conversation with \(firstWord(name)) from \($0)." }
                    ?? "This is the start of your conversation with \(firstWord(name))."
            )
            .font(.system(size: 13))
            .lineSpacing(5)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .padding(.top, 6)
            emptyTrustPill
                .padding(.top, 10)
            suggestionCards
                .padding(.top, 18)
            Spacer()
        }
        .padding(.horizontal, 28)
        // Half folded, beside the fold rather than across it.
        .centeredClearOfFold()
        .accessibilityIdentifier("chatConversationEmpty")
    }

    /// A15.5 empty fan thread. The design's "Auto-welcome · free" card is
    /// intentionally absent: personas have no welcome-message field on the
    /// wire (`backend/routes/personaDms.js` / `serializeMembershipForFan`),
    /// and the design's literal fixture ("Welcome to the Diary, Maria." —
    /// "— Wynn") would ship one creator's name to every fan.
    private var fanEmptyFrame: some View {
        ScrollView {
            VStack(spacing: 18) {
                VStack(spacing: Spacing.s3) {
                    Text("Start a conversation")
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(fanEmptyBody)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 280)
                    if let entitlement = viewModel.fanEntitlement {
                        FanQuotaHero(entitlement: entitlement)
                    }
                    FanOpeners { label in
                        viewModel.composerText = label
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(.top, Spacing.s2)
            }
            .padding(.horizontal, 14)
            .padding(.top, 14)
            .padding(.bottom, Spacing.s4)
        }
        .accessibilityIdentifier("chatConversationFanEmpty")
    }

    private var fanEmptyBody: String {
        let name = firstWord(viewModel.counterparty.displayName)
        guard let tier = viewModel.fanEntitlement?.currentTier else {
            return "You can message \(name) directly."
        }
        return "You can message \(name) directly. Each send uses one of your monthly \(tier) replies."
    }

    /// A15 `.empty .sug` — full-width white suggestion cards. Tapping one
    /// fills the composer (the prior quick-chip behavior, restyled).
    private var suggestionCards: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(viewModel.emptyChips) { chip in
                Button {
                    viewModel.composerText = chip.label
                } label: {
                    HStack(spacing: Spacing.s2) {
                        Text(chip.label)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: Spacing.s2)
                        Icon(.arrowUpRight, size: 14, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: 14)
                .accessibilityIdentifier("chatQuickChip_\(chip.id)")
            }
        }
    }

    /// A15 `.empty .trust` pill. It doesn't claim either side is verified:
    /// the thread doesn't know the viewer's own verification.
    private var emptyTrustPill: some View {
        HStack(spacing: 5) {
            Icon(.shieldCheck, size: 11, strokeWidth: 2.5, color: Theme.Color.success)
            Text("Private conversation")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .background(Theme.Color.appSurface)
        .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
        .clipShape(Capsule())
    }
}

// MARK: - AI welcome

extension ChatConversationView {
    /// A15.3 `.empty` — the headline (what the assistant is for), trust pill, then the
    /// 2×2 categorized prompt grid. Tapping a card sends its question.
    private var aiWelcomeFrame: some View {
        ScrollView {
            VStack(spacing: Spacing.s0) {
                ChatAIAvatar(size: 88)
                Text("Ask about your home and what\u{2019}s nearby")
                    .multilineTextAlignment(.center)
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .padding(.top, 16)
                // Launch cuts #3 / #4 / #10: it names only what can be looked into and drafted.
                Text(Self.aiWelcomeLine)
                    .font(.system(size: 13))
                    .lineSpacing(5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, 6)
                aiPrivacyRow
                    .padding(.top, 10)
                if viewModel.aiTopic != nil {
                    aiStarterPrompts
                        .padding(.top, 18)
                } else {
                    aiPromptGrid
                        .padding(.top, 18)
                }
            }
            .padding(.horizontal, 28)
            .padding(.top, Spacing.s10)
            .padding(.bottom, Spacing.s4)
            .frame(maxWidth: .infinity)
        }
        .accessibilityIdentifier("chatConversationAI")
    }

    /// A15.3 `.prompt-grid` — 2×2 categorized prompt cards; tapping one
    /// sends its question as the thread's first message.
    private var aiPromptGrid: some View {
        // Launch cut #3 (Marketplace): a Home prompt takes the Marketplace card's place.
        let cards = Self.launchPromptCards
        // Two to a row, each as tall as the taller one, whatever their questions' lengths.
        return Grid(horizontalSpacing: Spacing.s2, verticalSpacing: Spacing.s2) {
            ForEach(Array(stride(from: 0, to: cards.count, by: 2)), id: \.self) { start in
                GridRow {
                    ForEach(cards[start..<min(start + 2, cards.count)]) { card in
                        aiPromptCardButton(card)
                    }
                }
            }
        }
    }

    private func aiPromptCardButton(_ card: AIPromptCard) -> some View {
        Button {
            Task {
                await viewModel.sendCapabilityPrompt(
                    ChatPromptChip(id: card.id, label: card.question, icon: card.icon)
                )
            }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                Icon(card.icon, size: 14, color: Theme.Color.appTextInverse)
                    .frame(width: 26, height: 26)
                    .background(card.tint)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                Text(card.category.uppercased())
                    .font(.system(size: 9.5, weight: .bold))
                    .tracking(0.6)
                    .foregroundStyle(Theme.Color.appTextMuted)
                Text(card.question)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(10)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: 14)
        .accessibilityLabel(card.question)
        .accessibilityIdentifier("chatAIPromptCard_\(card.id)")
    }

    /// Ask on a screen: that screen's starter prompts, in the suggestion
    /// cards' style. One ending in "…" goes into the composer to finish.
    private var aiStarterPrompts: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(viewModel.aiPrompts) { chip in
                Button {
                    Task { await viewModel.sendCapabilityPrompt(chip) }
                } label: {
                    HStack(spacing: Spacing.s2) {
                        Icon(.sparkles, size: 13, color: Theme.Color.magic)
                        Text(chip.label)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: Spacing.s2)
                        Icon(.arrowUpRight, size: 14, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: 14)
                .accessibilityIdentifier("chatAIStarter_\(chip.id)")
            }
        }
    }

    /// A15.3 prompt-grid fixtures. Category tints approximate the design's
    /// `--cat-handyman` / `--color-primary` / `--color-identity-home` /
    /// `--cat-goods` swatches with the closest theme tokens.
    private static let aiPromptCards: [AIPromptCard] = [
        AIPromptCard(
            id: "tasks", category: "Tasks", icon: .hammer,
            tint: Theme.Color.warning,
            question: "What's a fair price to mount a 55\" TV?"
        ),
        AIPromptCard(
            id: "pulse", category: "Pulse", icon: .pencil,
            tint: Theme.Color.primary600,
            question: "Draft a post asking for a dog-sitter this weekend."
        ),
        AIPromptCard(
            id: "mailbox", category: "Mail", icon: .mailbox,
            tint: Theme.Color.home,
            // It looks in their Mail (after the app's identity check).
            question: "What\u{2019}s due in my mail?"
        ),
        AIPromptCard(
            id: "marketplace", category: "Marketplace", icon: .shoppingBag,
            tint: Theme.Color.success,
            question: "Price my mid-century sofa for a quick sale."
        )
    ]

    /// What the assistant looks into and drafts, under the empty thread's
    /// headline. Mail is named only while the Mailbox is on (launch cut #10).
    private static var aiWelcomeLine: String {
        let looks = LaunchFeatures.mailbox ? "your mail, your wallet and the days ahead" : "your wallet and the days ahead"
        return "I can look in \(looks), and draft \(aiDraftables) for you."
    }

    /// First-launch scope: what the assistant can draft (launch cut #4 hides
    /// open tasks and #3 listings; the backend drops those draft tools too).
    private static var aiDraftables: String {
        switch (LaunchFeatures.openGigs, LaunchFeatures.marketplace) {
        case (true, true): "tasks, listings, and posts"
        case (true, false): "tasks and posts"
        case (false, true): "listings and posts"
        case (false, false): "posts"
        }
    }

    /// Launch cuts #3 (Marketplace) and #4 (Open Gigs): those prompts give way to
    /// Home and Nearby ones (the seasonal checklist stays), keeping the 2×2 grid whole.
    private static var launchPromptCards: [AIPromptCard] {
        aiPromptCards.map { card in
            if card.id == "marketplace", !LaunchFeatures.marketplace {
                return AIPromptCard(
                    id: "home", category: "Home", icon: .home,
                    tint: Theme.Color.success,
                    question: "What should I check around my home before winter?"
                )
            }
            if card.id == "tasks", !LaunchFeatures.openGigs {
                return AIPromptCard(
                    id: "nearby", category: "Nearby", icon: .mapPin,
                    tint: Theme.Color.warning,
                    question: "What's happening near my home?"
                )
            }
            return card
        }
    }

    /// A15.3 `.ai-welcome` — capability card pinned at the top of a
    /// populated AI thread. The design's info-bg→white gradient is
    /// approximated with a flat `primary50` fill + `primary200` border.
    private var aiWelcomeCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                ChatAIAvatar(size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Hi — I'm Pantopus AI")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    // Launch cuts #3 / #4: it names only what can still be drafted.
                    Text("I can draft \(Self.aiDraftables), and use your saved places to help.")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s0)
            }
            LazyVGrid(
                columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)],
                spacing: 6
            ) {
                ForEach(viewModel.aiPrompts) { chip in
                    AICapabilityChip(chip: chip) {
                        Task { await viewModel.sendCapabilityPrompt(chip) }
                    }
                }
            }
        }
        .padding(14)
        .background(Theme.Color.primary50)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.primary200, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityIdentifier("chatAIWelcomeCard")
    }

    /// A15.3 `.ai-trust .row` — privacy pill under the empty headline.
    private var aiPrivacyRow: some View {
        HStack(spacing: 5) {
            Icon(.shieldCheck, size: 11, strokeWidth: 2.5, color: Theme.Color.success)
            Text("Private to your account · never shown to other people")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .background(Theme.Color.appSurface)
        .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
        .clipShape(Capsule())
    }

    // MARK: - Populated + error

    /// Stable id for the timeline's bottom sentinel — the target of every
    /// land-at-latest / stay-pinned scroll.
    private static let bottomAnchorId = "chat_bottom_anchor"
    /// Named coordinate space of the conversation ScrollView — the frame
    /// of the content in this space drives the near-top pagination
    /// trigger and the at-bottom tracking.
    private var hasLoadedContent: Bool {
        switch viewModel.state {
        case .loaded, .empty: true
        case .loading, .error: false
        }
    }

    private static let scrollSpaceName = "chatConversationScroll"

    private func populatedFrame(_ rows: [ChatTimelineRow]) -> some View {
        // Resolve the accepted room tails once per rendered snapshot, not per row.
        let readBoundaryIds = viewModel.latestAcceptedMessageIds
        // For one pass after rows changed on both sides of the reader, the rows
        // below the change first (`takeRows`).
        let shown = timelineRows.isEmpty ? rows : timelineRows
        let tailStart = Self.tailStart(in: shown, firstId: tailFirstId)
        // Gig context strip is loaded by `ChatConversationViewModel.loadGigContextIfNeeded`.
        return GeometryReader { geo in
            ScrollViewReader { proxy in
                ScrollView {
                    timelineStack(shown, tailStart: tailStart, geo: geo, readBoundaryIds: readBoundaryIds)
                        .padding(.horizontal, 12)
                        .padding(.top, Spacing.s3)
                        .background(alignment: .topLeading) {
                            ChatScrollViewProbe(place: timelinePlace)
                                .frame(width: 0, height: 0)
                        }
                        .background(
                            // Scroll tracking: the pagination trigger and the
                            // at-bottom state read the content frame.
                            GeometryReader { contentGeo in
                                let frame = contentGeo.frame(in: .named(Self.scrollSpaceName))
                                Color.clear
                                    .onAppear {
                                        handleScrollGeometry(frame: frame, viewportHeight: geo.size.height)
                                    }
                                    .onChange(of: frame) { _, newFrame in
                                        handleScrollGeometry(frame: newFrame, viewportHeight: geo.size.height)
                                    }
                            }
                        )
                }
                .coordinateSpace(name: Self.scrollSpaceName)
                .onAppear {
                    ChatPerformance.mark("ThreadRows", rows: rows.count)
                }
                // Threads open at the latest message (rows project
                // oldest-first), and the bottom stays anchored when new
                // rows land while the user is already at the bottom.
                .defaultScrollAnchor(.bottom)
                // Dragged down in a short thread, the keyboard pulls the
                // content as it goes and starts a refresh, and SwiftUI cancels
                // the refresh as the keyboard resizes the timeline. Ended in
                // mid-flight, the control leaves its spinner animating, hidden
                // (iOS 26). The refresh runs on, and the control ends once the
                // timeline is at rest.
                .refreshable {
                    await Task { await viewModel.refresh(retryRoomSubscriptions: true) }.value
                    await timelinePlace.settled()
                }
                .accessibilityIdentifier("chatConversationContent")
                .task {
                    guard !isLoadOlderArmed else { return }
                    try? await Task.sleep(nanoseconds: 500_000_000)
                    isLoadOlderArmed = true
                    // A thread too short to scroll never changes its
                    // scroll geometry, so the near-top check never
                    // re-fires — kick one fetch so backward pagination
                    // still works there.
                    if scrollMetrics.distanceFromTop < 200 {
                        loadOlderPreservingPosition()
                    }
                }
                .task { await landAtLatestMessage(proxy, rows: rows) }
                .onChange(of: rows, initial: true) { oldRows, newRows in
                    timelinePlace.rowsChanged()
                    takeRows(from: oldRows, to: newRows)
                    keepTailSplit(newRows)
                }
                // The second pass of a change on both sides: the rows above.
                .onChange(of: timelineRows.isEmpty) { _, isEmpty in
                    if isEmpty { timelinePlace.keepPlace() }
                }
                .onChange(of: rows.last) { oldLast, newLast in
                    pinToBottomIfNeeded(oldLast: oldLast, newLast: newLast, proxy: proxy)
                }
                // A notice, the typing line or the keyboard takes room from
                // below: the latest message stays in view when it was. When
                // the room comes back, the viewport never stays past the end
                // of the content, blank: a fresh scroll view stops at the end
                // by itself, but once rows have joined above it keeps its
                // offset as it grows.
                .onChange(of: geo.size.height) { oldHeight, newHeight in
                    // Where the content ended below the viewport before this
                    // change, from the bottom anchor: on iOS 17 the at-bottom
                    // state has been read with the new height by now.
                    let toEnd = timelinePlace.distanceToEnd(viewportHeight: oldHeight)
                        ?? scrollMetrics.contentMaxY - oldHeight
                    // Given room back at the latest message, iOS 26 has moved
                    // to the end by now, and puts the old offset back after
                    // this layout (the lazy stack keeps its rows on screen in
                    // place): the end holds all the same.
                    let pastEnd = oldHeight + toEnd < newHeight - 1
                        || timelinePlace.distanceToEnd().map { $0 < 1 } == true
                    // A search match or brief on its way lands where it is: the
                    // notice that opens with it takes room too, and a scroll to
                    // the end under the landing left the first pages joining
                    // above it thousands of points off on iOS 26.
                    guard newHeight < oldHeight ? toEnd < 120 : pastEnd, !isLoadingOlder,
                          !viewModel.hasPendingSearchTarget else { return }
                    proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
                    timelinePlace.holdEnd()
                }
                .onChange(of: geo.size.width) { oldWidth, newWidth in
                    if abs(oldWidth - newWidth) > 0.5 { keepReadingPlace(rows: rows, proxy: proxy) }
                }
                // `initial`: a target published before this frame appeared
                // (a slow first layout) still scrolls.
                .onChange(of: viewModel.pendingScrollTargetId, initial: true) { _, target in
                    guard let target else { return }
                    scrollToPendingTarget(target, proxy: proxy)
                }
                // After the passes above, so that a new scroll view runs them again: it lands at the latest message.
                .id(timelineGeneration)
                // Only while the timeline is on screen: the closure holds this view's state, which holds the place.
                .onAppear { timelinePlace.onLostRows = showRowsAgain }
                .onDisappear { timelinePlace.onLostRows = nil }
            }
        }
    }

    /// The timeline came to rest with none of its rows laid out, which only a drag would end
    /// (`ChatTimelinePlace.checkForRows`): a new scroll view, which opens at the latest message as a thread does.
    private func showRowsAgain() {
        landingTargetId = nil
        scrollMetrics.isLanding = false
        timelineRows = []
        hasLandedAtLatest = false
        timelineGeneration += 1
    }

    /// React to the content frame moving inside the scroll viewport:
    /// update the at-bottom flag and fetch the next older page when the
    /// user nears the top of the loaded history.
    private func handleScrollGeometry(frame: CGRect, viewportHeight: CGFloat) {
        // The end of the latest row where the bottom anchor is laid out: the
        // lazy stack's own height counts rows not laid out at estimates.
        let toEnd = timelinePlace.distanceToEnd() ?? frame.maxY - viewportHeight
        scrollMetrics.viewportHeight = viewportHeight
        scrollMetrics.distanceFromTop = -frame.minY
        scrollMetrics.contentMaxY = viewportHeight + toEnd
        let nearBottom = toEnd < 120
        if isAtBottom != nearBottom {
            isAtBottom = nearBottom
        }
        if timelinePlace.isScrolledByReader, viewModel.isReadingLatest != nearBottom {
            viewModel.isReadingLatest = nearBottom
        }
        if scrollMetrics.isLanding, timelinePlace.isTracking {
            scrollMetrics.isLanding = false
        }
        guard isLoadOlderArmed, !isLoadingOlder,
              scrollMetrics.distanceFromTop < viewportHeight * Self.screensBeforeOlderPage else { return }
        loadOlderPreservingPosition()
    }

    // MARK: - Rows joining

    /// The next older page is fetched this many screens before the top of the
    /// loaded history, so that it has usually joined by the time the reader
    /// gets there and a fling up runs on through it.
    private static let screensBeforeOlderPage: CGFloat = 2

    /// At least this many of the newest rows lay out together, as one item of
    /// the lazy stack: more than a screen of them, so the timeline at its
    /// latest message shows rows that have laid out.
    private static let laidOutTailRows = 30

    /// Where the newest rows laid out together start: at `firstId` while the
    /// rows keep it, and never fewer than `laidOutTailRows` of them. A landing
    /// on one of them leaves them together (`land`).
    private static func tailStart(in rows: [ChatTimelineRow], firstId: String?) -> Int {
        let newest = max(0, rows.count - laidOutTailRows)
        if let firstId, let index = rows.firstIndex(where: { $0.id == firstId }) {
            return min(index, newest)
        }
        return newest
    }

    /// The newest rows laid out together start at the same row while rows join
    /// below them, so no row leaves them under the reader: as a row of its own,
    /// the lazy stack would size it from an estimate, and the rows on screen
    /// would move by the difference. A new window (its first row gone) starts
    /// them afresh, and so do newest rows grown many while the reader is at the
    /// latest message, where the end holds.
    private func keepTailSplit(_ rows: [ChatTimelineRow]) {
        if let tailFirstId, let index = rows.firstIndex(where: { $0.id == tailFirstId }),
           !(isAtBottom && rows.count - index > Self.laidOutTailRows * 5) {
            return
        }
        let newest = max(0, rows.count - Self.laidOutTailRows)
        tailFirstId = rows.indices.contains(newest) ? rows[newest].id : nil
    }

    /// The timeline's rows, oldest first, and the bottom anchor.
    private func timelineStack(
        _ shown: [ChatTimelineRow],
        tailStart: Int,
        geo: GeometryProxy,
        readBoundaryIds: Set<String>
    ) -> some View {
        // Lazy: only the rows near the viewport lay out, so a long thread
        // scrolls, and an older page joins, without a pass over every loaded
        // row. Rows far from the viewport sit at estimated heights until they
        // come near, so the landings scroll again once their rows have laid
        // out (`landAtLatestMessage`, `scrollToPendingTarget`), rows joining
        // above keep the reader's place, and the end is read from the bottom
        // anchor (`ChatTimelinePlace`). Nothing sits below the lazy stack: with
        // content below it, a lazy stack above the viewport drew its last row
        // at the top of the viewport when the keyboard changed the viewport's
        // height, and grew by as much.
        LazyVStack(spacing: Spacing.s0) {
            // A15.5's "Auto-welcome · free" card is omitted: no persona
            // welcome-message exists on the wire, and the design's copy is
            // fixture identity.
            if mode == .aiAssistant {
                // A15.3 — the welcome card stays pinned at the top of the
                // populated AI thread.
                aiWelcomeCard
                    .padding(.bottom, 10)
            }
            ForEach(shown[..<tailStart]) { row in
                timelineEntry(row, geo: geo, readBoundaryIds: readBoundaryIds)
            }
            // The newest rows and the bottom anchor, one item of the lazy
            // stack, lay out together: opened at its end, a lazy stack whose
            // newest rows are taller than its estimate laid out no rows there
            // on iOS 17, and the timeline stayed blank until the reader
            // scrolled.
            VStack(spacing: Spacing.s0) {
                ForEach(shown[tailStart...]) { row in
                    timelineEntry(row, geo: geo, readBoundaryIds: readBoundaryIds)
                }
                Color.clear
                    .frame(height: 4)
                    .background { ChatTimelineEndProbe(place: timelinePlace) }
                    .id(Self.bottomAnchorId)
            }
        }
    }

    /// One timeline row and its read-boundary tracking.
    private func timelineEntry(_ row: ChatTimelineRow, geo: GeometryProxy, readBoundaryIds: Set<String>) -> some View {
        // Row width is measured once at the list level (viewport minus the
        // 12pt side paddings) — a per-row GeometryReader made every bubble
        // lay out twice and snap from the fallback width while scrolling.
        timelineRowView(row, rowWidth: max(0, geo.size.width - 24))
            .background { readBoundaryTracker(row: row, acceptedIds: readBoundaryIds, viewportHeight: geo.size.height) }
            .background {
                if row.id == landingTargetId { ChatTimelineRowProbe(place: timelinePlace, rowId: row.id) }
            }
            // The row the reader scrolls to the top of the viewport is where they are, for a screen a fold or a turn
            // puts up next (`readingPlace`). Only a row crossing the top changes it, not every scrolled frame.
            .onGeometryChange(for: Bool.self) { proxy in
                let frame = proxy.frame(in: .named(Self.scrollSpaceName))
                return frame.minY <= 0 && frame.maxY > 0
            } action: { isAtTop in
                if isAtTop, timelinePlace.isScrolledByReader {
                    viewModel.readingPlace = ChatReadingPlace(rowId: row.id, isCentered: false)
                }
            }
    }

    private static func isBubble(_ row: ChatTimelineRow) -> Bool {
        if case .bubble = row { return true }
        return false
    }

    /// The view model's rows changed. Rows that change above the rows on
    /// screen (an older page joins, the oldest rows leave) move the offset
    /// with them on the same layout, so nothing on screen moves. Rows that
    /// change on both sides at once (an older page past the retained window
    /// drops the newest rows, or new rows push out the oldest) take two
    /// passes: the rows below first, then the rows above, so that the pass
    /// that moves the offset changes nothing below the reader.
    private func takeRows(from old: [ChatTimelineRow], to new: [ChatTimelineRow]) {
        guard let change = Self.rowChange(from: old, to: new), change.above else { return }
        guard change.below else {
            timelinePlace.keepPlace()
            return
        }
        timelineRows = change.belowFirst
        // The rows above on the next pass, after this one has laid out.
        Task { timelineRows = [] }
    }

    /// How the rows changed around the messages both lists keep. Nil when they
    /// share no message (a new window: the latest messages, a search match, a
    /// topic).
    private static func rowChange(from old: [ChatTimelineRow], to new: [ChatTimelineRow]) -> ChatRowChange? {
        var newIndex: [String: Int] = [:]
        for (index, row) in new.enumerated() where isBubble(row) {
            newIndex[row.id] = index
        }
        guard let firstOld = old.firstIndex(where: { newIndex[$0.id] != nil }),
              let lastOld = old.lastIndex(where: { newIndex[$0.id] != nil }),
              let firstNew = newIndex[old[firstOld].id], let lastNew = newIndex[old[lastOld].id],
              firstNew <= lastNew else { return nil }
        return ChatRowChange(
            above: !old[..<firstOld].map(\.id).elementsEqual(new[..<firstNew].map(\.id)),
            below: !old[(lastOld + 1)...].map(\.id).elementsEqual(new[(lastNew + 1)...].map(\.id)),
            belowFirst: Array(old[..<firstOld] + new[firstNew...])
        )
    }

    /// The rendered rows just changed: go to the bottom once they have laid
    /// out. Scrolling in the same pass resolves the bottom in the old layout
    /// and can leave the viewport short of the new end.
    private func scrollToBottomAfterLayout(_ proxy: ScrollViewProxy) async {
        for delayMs: UInt64 in [16, 120] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
        }
        // The lazy stack's height can still lag its newest rows: the end itself.
        timelinePlace.followEnd(animated: false)
    }

    /// A search match, a brief, or the latest message after a jump back.
    private func scrollToPendingTarget(_ target: String, proxy: ScrollViewProxy) {
        if target == Self.bottomAnchorId {
            // Back at the latest message: the bottom, once its rows have laid out.
            landingTargetId = nil
            viewModel.isReadingLatest = true
            Task {
                await scrollToBottomAfterLayout(proxy)
                viewModel.consumePendingScroll()
            }
            return
        }
        // A brief or nudge opens at its start, its cards below it;
        // a searched message sits in the middle.
        let anchor: UnitPoint = mode == .aiAssistant ? .top : .center
        // Where the reader is now, for a screen a fold or a turn puts up next.
        viewModel.readingPlace = ChatReadingPlace(rowId: target, isCentered: anchor == .center)
        viewModel.isReadingLatest = false
        landingTargetId = target
        scrollMetrics.isLanding = true
        Task {
            await land(on: target, centered: anchor == .center, animated: !reduceMotion, proxy: proxy)
            viewModel.consumePendingScroll()
        }
    }

    /// Lands the timeline on a row: a search match, a brief or nudge, or the reader's row after a fold or a turn.
    /// A row that is laid out (one of the newest rows, or one near the viewport) is scrolled to where it really is
    /// and held there while the rows around it settle (`ChatTimelinePlace.holdRow`). A row far from the viewport
    /// comes in first, on a `ScrollViewProxy` scroll: that one goes by the lazy stack's estimated heights, so it only
    /// brings the row and its neighbors in, and the next pass puts the row exactly in place.
    ///
    /// The rows stay grouped as they are. Taking the row out of the newest rows laid out together, for the proxy to
    /// find it on iOS 17, turned every one of them into a row of the lazy stack at an estimated height: in a long
    /// Pantopus AI thread opened at a notification's message (tall replies), the stack's height came out many
    /// screens too tall, the scroll went to its end, and the timeline stayed blank until the reader dragged it.
    private func land(on rowId: String, centered: Bool, animated: Bool, proxy: ScrollViewProxy) async {
        for delayMs: UInt64 in [16, 32, 80, 250] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            if timelinePlace.holdRow(rowId, centered: centered, animated: animated) { return }
            proxy.scrollTo(rowId, anchor: centered ? .center : .top)
        }
    }

    @ViewBuilder
    private func readBoundaryTracker(row: ChatTimelineRow, acceptedIds: Set<String>, viewportHeight: CGFloat) -> some View {
        let messageId: String? = switch row {
        case let .bubble(bubble): bubble.id
        case let .broadcastReference(reference): reference.id
        case let .systemLine(line): line.id
        case let .moneyCard(card): card.id
        case let .quoteCard(card): card.id
        case .dayDivider, .topicDivider: nil
        }
        if let messageId, acceptedIds.contains(messageId) {
            GeometryReader { geometry in
                let frame = geometry.frame(in: .named(Self.scrollSpaceName))
                Color.clear
                    .onAppear { updateReadBoundary(messageId, frame: frame, viewportHeight: viewportHeight) }
                    .onChange(of: frame) { _, frame in
                        updateReadBoundary(messageId, frame: frame, viewportHeight: viewportHeight)
                    }
                    .onChange(of: viewportHeight) { _, height in
                        updateReadBoundary(messageId, frame: frame, viewportHeight: height)
                    }
                    .onDisappear {
                        visibleReadMessageIds.remove(messageId)
                        viewModel.setVisibleReadBoundaries(scenePhase == .active ? visibleReadMessageIds : [])
                    }
            }
        }
    }

    private func updateReadBoundary(_ messageId: String, frame: CGRect, viewportHeight: CGFloat) {
        guard viewModel.latestAcceptedMessageIds.contains(messageId) else { return }
        // The message's trailing edge must be on-screen. A tall message can
        // still be read at its end; typing and padding below it do not count.
        let visible = frame.maxY > 0 && frame.maxY <= viewportHeight + 4 && frame.minY < viewportHeight
        // Every scrolled frame lands here; only a change in what is visible
        // is news for this view's state and the view model.
        guard visible != visibleReadMessageIds.contains(messageId) else { return }
        if visible { visibleReadMessageIds.insert(messageId) } else { visibleReadMessageIds.remove(messageId) }
        viewModel.setVisibleReadBoundaries(scenePhase == .active ? visibleReadMessageIds : [])
    }

    /// Force the thread to open at the latest message. The bottom anchor
    /// positions the first frame, but row content that resolves a beat
    /// later (remote images, link previews) can still nudge the layout —
    /// re-pin across a few passes.
    private func landAtLatestMessage(_ proxy: ScrollViewProxy, rows: [ChatTimelineRow]) async {
        // A fold or a turn rebuilt the screen with the reader away from the
        // latest message (at a search match or in earlier messages too): back
        // to their row instead.
        if let place = returnPlace {
            returnPlace = nil
            if !viewModel.hasPendingSearchTarget, rows.contains(where: { $0.id == place.rowId }) {
                await returnToReadingPlace(place, proxy: proxy)
                hasLandedAtLatest = true
                return
            }
        }
        // Opened from Chat Search → the pendingScrollTargetId path
        // positions on the matched message instead.
        guard !viewModel.hasPendingSearchTarget, !viewModel.isViewingEarlierHistory, !hasLandedAtLatest else { return }
        proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
        for delayMs: UInt64 in [80, 250, 600] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
        }
        timelinePlace.followEnd(animated: false)
        hasLandedAtLatest = true
        viewModel.isReadingLatest = true
    }

    /// Puts the reader's row back where it was: at the top of the viewport, or
    /// in its middle for a search match (`land`). Older pages wait (`isLanding`)
    /// until the reader scrolls, as after a search match.
    private func returnToReadingPlace(_ place: ChatReadingPlace, proxy: ScrollViewProxy) async {
        landingTargetId = place.rowId
        scrollMetrics.isLanding = true
        await land(on: place.rowId, centered: place.isCentered, animated: false, proxy: proxy)
    }

    /// The timeline changed width (a fold or a turn of the iPhone Duo, the split
    /// view settling its columns): the rows re-wrap while the offset stays, so a
    /// reader away from the latest message would drift. Back to their row.
    private func keepReadingPlace(rows: [ChatTimelineRow], proxy: ScrollViewProxy) {
        guard !viewModel.hasPendingSearchTarget else { return }
        if viewModel.isReadingLatest {
            // At the latest message: its end again, once the rows have wrapped anew. The scroll for the new height runs
            // in the same pass and stopped short of it, with the newest message partly under the message box.
            guard !viewModel.isViewingEarlierHistory else { return }
            widthChange?.cancel()
            widthChange = Task { await scrollToBottomAfterLayout(proxy) }
            return
        }
        guard let place = viewModel.readingPlace, rows.contains(where: { $0.id == place.rowId }) else { return }
        Task { await returnToReadingPlace(place, proxy: proxy) }
    }

    /// Keep the viewport pinned to the newest message: always follow the
    /// user's own outgoing send; otherwise only when they're already
    /// reading the latest messages (never yank them out of history).
    private func pinToBottomIfNeeded(oldLast: ChatTimelineRow?, newLast: ChatTimelineRow?, proxy: ScrollViewProxy) {
        guard let newLast, !viewModel.isViewingEarlierHistory else { return }
        let isNewRow = oldLast?.id != newLast.id
        let isOwnSend: Bool = {
            guard isNewRow else { return false }
            switch newLast {
            case let .bubble(bubble): return bubble.side == .outgoing
            case let .quoteCard(quote): return quote.side == .outgoing
            default: return false
            }
        }()
        guard isAtBottom || isOwnSend else { return }
        viewModel.isReadingLatest = true
        // Reading far back, an animated scroll would lay out every row on the
        // way: go straight to the bottom, and again once its rows have laid out.
        if scrollMetrics.contentMaxY - scrollMetrics.viewportHeight > scrollMetrics.viewportHeight * 2 {
            proxy.scrollTo(Self.bottomAnchorId, anchor: .bottom)
            Task { await scrollToBottomAfterLayout(proxy) }
            return
        }
        // Same row growing in place (streamed AI reply): track the bottom
        // without animating every delta.
        timelinePlace.followEnd(animated: isNewRow && !reduceMotion)
    }

    /// Fetch the next older page. It joins above the rows on screen in one
    /// layout, and the reader's place stays (`takeRows`).
    private func loadOlderPreservingPosition() {
        guard !isLoadingOlder, !scrollMetrics.isLanding, viewModel.canLoadOlder else { return }
        isLoadingOlder = true
        Task {
            await viewModel.loadOlder()
            isLoadingOlder = false
        }
    }

    @ViewBuilder
    private func timelineRowView(_ row: ChatTimelineRow, rowWidth: CGFloat) -> some View {
        switch row {
        case let .dayDivider(divider):
            ChatDayDividerRow(label: divider.label)
        case let .topicDivider(divider):
            ChatTopicDividerRow(label: divider.label)
        case let .broadcastReference(reference):
            ChatBroadcastReferenceCard(reference: reference)
        case let .bubble(bubble):
            bubbleRowView(bubble, rowWidth: rowWidth)
                .onAppear { viewModel.noteRowAppeared(bubble.id) }
        case let .systemLine(line):
            ChatSystemLineRow(text: line.label)
        case let .moneyCard(card):
            ChatMoneyCardView(
                row: card,
                onOpen: { openMoneyCard($0) },
                onAction: { action, invoiceId in
                    Task { await viewModel.moneyCardAction(action, invoiceId: invoiceId) }
                },
                onListBusiness: {
                    leaveWithoutKeyboard()
                    DeepLinkRouter.shared.handle(path: "/businesses/new")
                }
            )
            if let ask = reviewing.ask(aboutBill: card.card.invoiceId) {
                ChatReviewStars(ask: ask) { reviewing.write(ask, stars: $0) }
            }
        case let .quoteCard(quote):
            ChatQuoteCardView(
                row: quote,
                onOpen: { quoting.open(quote.card) },
                onAction: { quoting.act($0, on: quote.card, chat: viewModel, openInvoice: openMoneyCard) }
            )
            // A quote can be reviewable on the business's page without its card asking.
            if quote.card.actions.review { reviewStars(about: quote.card.id) }
        }
    }

    @ViewBuilder
    private func reviewStars(about id: String) -> some View {
        if let ask = reviewing.ask(about: id) {
            ChatReviewStars(ask: ask) { reviewing.write(ask, stars: $0) }
        }
    }

    /// Wraps the bubble in selection chrome while bulk-select is
    /// active: a leading check toggle on the user's own persisted
    /// messages, with row taps toggling membership.
    @ViewBuilder
    private func bubbleRowView(_ bubble: ChatBubbleContent, rowWidth: CGFloat) -> some View {
        // Excludes in-flight (`client_`) rows and AI-thread local rows
        // (`ai_user_` / `ai_assistant_`) — neither is persisted, so the
        // bulk-delete loop could never delete them server-side.
        let selectable = viewModel.canManageMessage(bubble.id)
            && !bubble.id.hasPrefix("client_") && !bubble.id.hasPrefix("ai_")
        if isSelecting {
            let isSelected = selectedMessageIds.contains(bubble.id)
            HStack(alignment: .center, spacing: Spacing.s2) {
                Icon(
                    isSelected ? .checkCircle : .circle,
                    size: 20,
                    strokeWidth: 2,
                    color: isSelected ? Theme.Color.primaryInk : Theme.Color.appTextMuted
                )
                .frame(width: 28, height: 28)
                .opacity(selectable ? 1 : 0)
                // 36 = the 28pt check column + the 8pt HStack spacing.
                chatBubbleRow(bubble, rowWidth: max(0, rowWidth - 36))
                    .allowsHitTesting(false)
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.md, when: selectable)
            .onTapGesture {
                guard selectable else { return }
                if isSelected {
                    selectedMessageIds.remove(bubble.id)
                } else {
                    selectedMessageIds.insert(bubble.id)
                }
            }
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("chatSelectableRow_\(bubble.id)")
        } else {
            chatBubbleRow(bubble, rowWidth: rowWidth)
        }
    }

    private func chatBubbleRow(_ bubble: ChatBubbleContent, rowWidth: CGFloat) -> some View {
        ChatBubbleRow(
            content: bubble,
            rowWidth: rowWidth,
            incomingInitials: incomingInitials,
            aiStatus: viewModel.aiStatus,
            // While messages are being picked, a tap picks the message instead.
            onOpenSender: isSelecting ? nil : bubble.senderUserId.map { userId in { @MainActor in onOpenProfile(userId) } },
            onVerifyIdentity: { Task { await viewModel.verifyIdentityAndAskAgain(messageId: bubble.id) } },
            canManage: viewModel.canManageMessage(bubble.id),
            canDiscard: viewModel.canDiscardMessage(bubble.id),
            onLockedAction: { upgradePromptPresented = true },
            onReply: { viewModel.beginReply(to: bubble.id) },
            onEdit: { viewModel.beginEdit(messageId: bubble.id) },
            // Deleting removes the message for everyone, so confirm it as
            // bulk delete does.
            onDelete: { pendingDeleteId = bubble.id },
            onBeginSelect: {
                isSelecting = true
                selectedMessageIds = [bubble.id]
            },
            onReact: { reaction in Task { await viewModel.react(messageId: bubble.id, reaction: reaction) } },
            onUseAIDraft: { draft in
                // A pickup-days card saves here; once saved it opens Today, where the days show.
                if let pickup = draft.pickup {
                    if pickup.save == .saved, let today = URL(string: "pantopus://today") {
                        openPantopusLink(today)
                    } else {
                        Task { await viewModel.savePickupSchedule(draft) }
                    }
                    return
                }
                leaveWithoutKeyboard()
                onUseAIDraft(draft)
            },
            onOpenGig: openGigDetail,
            onOpenListing: openListingDetail,
            onOpenLocation: openLocationInMaps,
            onOpenPhotos: { urls, index in viewerPhotos = ChatPhotoViewerItem(urls: urls, startIndex: index) },
            onOpenAttachment: { fileURL, filename, mimeType in
                Task { await viewModel.openAttachment(fileURL: fileURL, filename: filename, mimeType: mimeType) }
            }
        ) {
            if bubble.id.hasPrefix("client_") {
                Task { await viewModel.retry(clientId: bubble.id) }
            }
        }
        .equatable()
    }

    private func errorFrame(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load this conversation")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button { Task { await viewModel.refresh(retryRoomSubscriptions: true) } } label: {
                Text("Try again")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, 22)
                    .frame(height: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.pill)
            Spacer()
        }
        .padding(.horizontal, Spacing.s6)
        // Half folded, Try again beside the fold rather than on it.
        .centeredClearOfFold()
        .accessibilityIdentifier("chatConversationError")
    }

    /// RN attach-grid parity: Camera / Photos / Document / Location / Task /
    /// Marketplace, in the + button's menu (`ChatComposer`). Camera hides
    /// itself where no capture device exists (simulator).
    @ViewBuilder private var attachActions: some View {
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
            Button("Camera") { cameraPresented = true }
        }
        Button("Photos and videos") {
            if mode == .aiAssistant { photosPickerPresented = true } else { chatMediaPickerPresented = true }
        }
        Button("Document") { documentImporterPresented = true }
        Button("Location") { Task { await viewModel.sendCurrentLocation() } }
        // A business's chat with a customer: an invoice to them (money loop).
        if let businessId = viewModel.actingBusinessId, let customer = viewModel.businessCustomer {
            if quoting.offersInvoice {
                Button("Send invoice") { money.startInvoice(businessId: businessId, customer: customer) }
                    .accessibilityIdentifier("chatAttach.sendInvoice")
            }
            if quoting.offersQuote {
                Button("Send quote") { quoting.startQuote(businessId: businessId, customer: customer) }
                    .accessibilityIdentifier("chatAttach.sendQuote")
            }
        }
        // A one-to-one chat between two people: ask for money, or pay, for a named thing.
        if mode == .dm, planContext == nil, let people = viewModel.moneyPeople {
            if people.offersRequest {
                Button("Request money") { money.startPersonMoney(.request, chat: viewModel) }
                    .accessibilityIdentifier("chatAttach.requestMoney")
            }
            if people.offersPay {
                Button("Pay") { money.startPersonMoney(.pay, chat: viewModel) }
                    .accessibilityIdentifier("chatAttach.pay")
            }
        }
        // Launch cuts #4 (Open gigs) / #3 (Marketplace): no task or listing shares.
        if LaunchFeatures.openGigs {
            Button("Task") { gigPickerPresented = true }
        }
        if LaunchFeatures.marketplace {
            Button("Marketplace") { listingPickerPresented = true }
        }
        Button("Cancel", role: .cancel) {}
    }

    private func initials(of name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        return parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
    }
}

/// One A15.3 prompt-grid card: a tinted icon square, an uppercase
/// category label, and the question that gets sent on tap.
private struct AIPromptCard: Identifiable {
    let id: String
    let category: String
    let icon: PantopusIcon
    let tint: Color
    let question: String
}

// MARK: - Fan thread chrome

private struct FanMembershipStripe: View {
    let entitlement: ChatFanEntitlement
    let onManage: @MainActor () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s1) {
                Icon(.crown, size: 10, strokeWidth: 2.6, color: Theme.Color.warning)
                Text(entitlement.currentTier.uppercased())
                    .font(.system(size: 9.5, weight: .bold))
                    .tracking(0.4)
                    .foregroundStyle(Theme.Color.warning)
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, Spacing.s1)
            .background(Theme.Color.warningBg)
            .clipShape(Capsule())

            HStack(spacing: Spacing.s1) {
                Icon(.calendar, size: 11, color: Theme.Color.appTextMuted)
                Text("renews ")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(entitlement.renewsOn)
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
            }
            Spacer(minLength: Spacing.s0)
            Button(action: onManage) {
                HStack(spacing: 3) {
                    Text("Manage")
                    Icon(.chevronRight, size: 11, strokeWidth: 2.5, color: Theme.Color.primaryInk)
                }
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("chatFanManageMembership")
        }
        .padding(.leading, 14)
        .padding(.trailing, Spacing.s2)
        .frame(height: 44)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        .accessibilityIdentifier("chatFanMembershipStripe")
    }
}

private struct FanQuotaGate: View {
    let entitlement: ChatFanEntitlement
    let onUpgrade: @MainActor () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s1) {
                Icon(.messageSquare, size: 11, strokeWidth: 2.4, color: gateColor)
                Text("\(entitlement.messagesLeft)")
                    .font(.system(size: 11, weight: .heavy))
                Text("of \(entitlement.messageLimit) left")
                    .font(.system(size: 10.5, weight: .bold))
            }
            .foregroundStyle(gateColor)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(entitlement.canReply ? Theme.Color.infoBg : Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                    .stroke(entitlement.canReply ? Theme.Color.infoLight : Theme.Color.warningLight, lineWidth: 1)
            )
            .clipShape(Capsule())

            Text(entitlement.requiredReplyTier.map { "\($0) required" } ?? entitlement.resetCopy)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(1)
            Spacer(minLength: Spacing.s0)
            Button(action: onUpgrade) {
                HStack(spacing: 3) {
                    Text("Upgrade")
                    Icon(.arrowUpRight, size: 11, strokeWidth: 2.5, color: Theme.Color.primaryInk)
                }
                .font(.system(size: 10.5, weight: .bold))
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("chatFanQuotaUpgrade")
        }
        .padding(.leading, 14)
        .padding(.trailing, Spacing.s2)
        .frame(height: 50)
        .background(entitlement.canReply ? Theme.Color.appSurface : Theme.Color.warningBg)
        .overlay(alignment: .top) {
            Rectangle().fill(entitlement.canReply ? Theme.Color.appBorder : Theme.Color.warningLight).frame(height: 1)
        }
        .accessibilityIdentifier("chatFanQuotaGate")
    }

    private var gateColor: Color {
        entitlement.canReply ? Theme.Color.primary700 : Theme.Color.warning
    }
}

private struct FanQuotaHero: View {
    let entitlement: ChatFanEntitlement

    var body: some View {
        HStack(spacing: 6) {
            Icon(.messageSquare, size: 13, strokeWidth: 2.5, color: Theme.Color.primaryInkStrong)
            Text("\(entitlement.messageLimit) messages")
                .font(.system(size: 12, weight: .heavy))
                .foregroundStyle(Theme.Color.primaryInkStrong)
            Text("this period")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.primaryInkStrong)
            Text("·")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Theme.Color.primary300)
            Text(entitlement.resetCopy)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.primaryInk)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 6)
        .background(Theme.Color.infoBg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                .stroke(Theme.Color.infoLight, lineWidth: 1)
        )
        .clipShape(Capsule())
        .accessibilityIdentifier("chatFanQuotaHero")
    }
}

private struct FanOpeners: View {
    let onSelect: @MainActor (String) -> Void

    /// Persona-neutral openers. The design's copy is sourdough-specific
    /// fixture text; there is no per-persona suggested-prompt payload on
    /// the wire, so these stay generic rather than pretending to know what
    /// this creator is about.
    private let openers: [FanOpener] = [
        FanOpener(
            id: "question",
            icon: .helpCircle,
            label: "Ask a question",
            title: "I have a question about"
        ),
        FanOpener(
            id: "photo",
            icon: .image,
            label: "Share something",
            title: "Sending a photo for your feedback"
        ),
        FanOpener(
            id: "hello",
            icon: .messageSquare,
            label: "Say hi",
            title: "Just joined — happy to be here!"
        )
    ]

    var body: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(openers, id: \.id) { opener in
                Button {
                    onSelect(opener.title)
                } label: {
                    HStack(spacing: 10) {
                        Icon(opener.icon, size: 14, color: Theme.Color.business)
                            .frame(width: 30, height: 30)
                            .background(Theme.Color.businessBg)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(opener.label.uppercased())
                                .font(.system(size: 9.5, weight: .bold))
                                .tracking(0.6)
                                .foregroundStyle(Theme.Color.appTextMuted)
                            Text(opener.title)
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                        }
                        Spacer(minLength: Spacing.s0)
                        Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 50)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                }
                .buttonStyle(.plain)
                .pointerCardHover(cornerRadius: Radii.lg)
                .accessibilityIdentifier("chatFanOpener_\(opener.id)")
            }
        }
        .accessibilityIdentifier("chatFanOpeners")
    }
}

private struct FanOpener: Identifiable {
    let id: String
    let icon: PantopusIcon
    let label: String
    let title: String
}

struct FanTierUpgradePromptSheet: View {
    let entitlement: ChatFanEntitlement

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HStack(spacing: Spacing.s3) {
                Icon(.lock, size: 20, color: Theme.Color.primaryInk)
                    .frame(width: 44, height: 44)
                    .background(Theme.Color.primary50)
                    .clipShape(Circle())
                VStack(alignment: .leading, spacing: 3) {
                    Text("Upgrade to \(entitlement.requiredReplyTier ?? "Silver")")
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("Your \(entitlement.currentTier) support does not unlock this reply yet.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }

            VStack(alignment: .leading, spacing: 10) {
                FanUpgradeBenefit(icon: .messageSquare, title: "Read tier-locked replies")
                FanUpgradeBenefit(icon: .arrowUpRight, title: "Reply without the current tier gate")
                FanUpgradeBenefit(icon: .crown, title: "Keep supporting this creator")
            }

            Button {} label: {
                Text("Upgrade membership")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(Theme.Color.primarySolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("chatFanUpgradeConfirm")
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s6)
        .background(Theme.Color.appSurface)
        .dismissesOnEscape()
        .accessibilityIdentifier("chatFanUpgradePromptSheet")
    }
}

private struct FanUpgradeBenefit: View {
    let icon: PantopusIcon
    let title: String

    var body: some View {
        HStack(spacing: 10) {
            Icon(icon, size: 14, color: Theme.Color.primaryInk)
                .frame(width: 28, height: 28)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextStrong)
        }
    }
}

// MARK: - Header

private struct ChatConversationHeader: View {
    /// A Nearby Plan's chat counts "people" (board A4).
    @Environment(\.chatPlanContext) private var planContext
    /// Beside the chat list on a wide screen the list is the way back, so Back stays out.
    @Environment(\.chatConversationShowsBack) private var isTheWayBack
    /// A panel beside a screen came from the window's edge and has nowhere to go back to: it closes with an X at its
    /// end, as the details beside a conversation do.
    @Environment(\.isInPanel) private var isInPanel
    let mode: ChatConversationMode
    let counterparty: ChatCounterparty
    /// The other person's photo in a person DM.
    var avatarURL: URL?
    let creatorContext: ChatCreatorThreadContext
    let onBack: @MainActor () -> Void
    /// Opens the conversation-details drawer (topics + safety actions).
    var onOpenDetails: @MainActor () -> Void = {}
    /// The assistant's "New chat" (AI thread only).
    var onNewAIChat: @MainActor () -> Void = {}
    /// The assistant's More menu: "Delete conversation" (AI thread only).
    var onDeleteAIChat: @MainActor () -> Void = {}
    /// True while that delete runs.
    var isDeletingAIChat = false
    /// Opens the other person's profile from their avatar and name (person DMs only).
    var onOpenProfile: (@MainActor () -> Void)?
    /// The other person of a person DM: their avatar wears the Moments ring while they have Moments to watch.
    var momentsUserId: String?

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            if showsBack {
                Button(action: onBack) {
                    Icon(.chevronLeft, size: 20, color: Theme.Color.appText)
                        .frame(width: 32, height: 32)
                        .hitArea(horizontal: 6, vertical: 6)
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("Back")
            }
            identity
            Spacer(minLength: Spacing.s0)
            trailingActions
            if isInPanel {
                Button(action: onBack) {
                    Icon(.x, size: 18, color: Theme.Color.appTextStrong)
                        .frame(width: 34, height: 34)
                        .hitArea(horizontal: 5, vertical: 5)
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("Close")
                .accessibilityIdentifier("chatPanelClose")
            }
        }
        .padding(.leading, showsBack ? 10 : Spacing.s4)
        .padding(.trailing, 10)
        .padding(.vertical, 6)
        .frame(height: mode == .creatorThread ? 64 : 56)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).startsAtPanelEdge()
        }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the actions in its top-right.
        .topBarSpansWindow()
        .accessibilityIdentifier("chatConversationHeader")
    }

    private var showsBack: Bool {
        isTheWayBack && !isInPanel
    }

    /// Avatar, name and presence; a button to the profile when there is one.
    @ViewBuilder private var identity: some View {
        if let onOpenProfile {
            Button(action: onOpenProfile) { identityContent }
                .buttonStyle(.plain)
                .pointerHighlightsWords()
                .accessibilityHint("Opens their profile")
        } else {
            identityContent
        }
    }

    private var identityContent: some View {
        HStack(alignment: .center, spacing: 10) {
            avatar
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    // A15 `.chat-id .name` — 14pt / 700.
                    Text(counterparty.displayName)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                        .titlesPanel()
                    if mode == .aiAssistant { aiBadge }
                    if mode == .fanThread { personaPill }
                    if mode == .creatorThread {
                        CreatorTierChip(
                            name: creatorContext.fanTierName,
                            rank: creatorContext.fanTierRank
                        )
                    }
                }
                if let presence {
                    HStack(spacing: 5) {
                        if presenceOnline {
                            Circle().fill(Theme.Color.successSolid).frame(width: 6, height: 6)
                        }
                        if mode == .aiAssistant, WideLayout.isBigScreen {
                            // Beside its screen the thread is as narrow as a phone's: whole words, not a cut line.
                            ViewThatFits(in: .horizontal) {
                                presenceLine(presence)
                                presenceLine("Replies in seconds")
                            }
                        } else {
                            presenceLine(presence)
                        }
                    }
                }
            }
        }
    }

    /// A15 `.chat-id .sub` — 11pt regular.
    private func presenceLine(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 11))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .lineLimit(1)
    }

    @ViewBuilder private var avatar: some View {
        if mode == .aiAssistant {
            ChatAIAvatar(size: 36)
        } else if mode == .fanThread {
            ChatFanPersonaAvatar(initials: fanInitials, size: 36)
        } else if mode == .creatorThread {
            switch counterparty {
            case let .person(_, initials, _, verified, online):
                ChatPersonAvatar(
                    initials: initials,
                    verified: verified,
                    online: online,
                    size: 36,
                    ringColor: creatorTierColor(rank: creatorContext.fanTierRank),
                    imageURL: avatarURL
                )
            case let .group(name, _):
                ChatPersonAvatar(
                    initials: groupInitials(name),
                    verified: false,
                    online: false,
                    size: 36,
                    ringColor: creatorTierColor(rank: creatorContext.fanTierRank)
                )
            case .ai:
                ChatAIAvatar(size: 36)
            }
        } else {
            switch counterparty {
            case let .person(_, initials, _, verified, online):
                // Its two rings reach up to 58 pt around a photo of 36, and the bar is 56: the open Duo held sideways has
                // no status bar above it, so they stood at the glass. On a big screen the photo is a little smaller and
                // the Moments ring finer, clear of both edges; the name stays level with the list's title.
                let isBig = WideLayout.isBigScreen
                ChatPersonAvatar(initials: initials, verified: verified, online: online, size: isBig ? 32 : 36, imageURL: avatarURL)
                    .momentsRing(of: momentsUserId, lineWidth: isBig ? 1.5 : 2, gap: isBig ? 1.5 : 2)
            case let .group(name, _):
                ChatPersonAvatar(initials: groupInitials(name), verified: false, online: false, size: 36)
            case .ai:
                ChatAIAvatar(size: 36)
            }
        }
    }

    @ViewBuilder private var trailingActions: some View {
        if mode == .fanThread {
            HStack(spacing: Spacing.s0) {
                Icon(.externalLink, size: 18, color: Theme.Color.appText).frame(width: 34, height: 34)
                Icon(.moreHorizontal, size: 18, color: Theme.Color.appText).frame(width: 34, height: 34)
            }
            .accessibilityHidden(true)
        } else if mode == .creatorThread {
            HStack(spacing: Spacing.s0) {
                Icon(.user, size: 18, color: Theme.Color.appText).frame(width: 34, height: 34)
                Icon(.moreHorizontal, size: 18, color: Theme.Color.appText).frame(width: 34, height: 34)
            }
            .accessibilityHidden(true)
        } else {
            switch counterparty {
            case .person:
                // A15 / A15.2 header action: info. The design's phone button
                // stays out until calling exists, so the header offers no
                // control that does nothing.
                Button(action: onOpenDetails) {
                    Icon(.info, size: 20, color: Theme.Color.appTextStrong)
                        .frame(width: 34, height: 34)
                        .hitArea(horizontal: 5, vertical: 5)
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .opensPanelHere()
                .accessibilityLabel("Conversation details")
            case .ai:
                // A15.3 header actions: square-pen "New chat" then
                // more-horizontal, whose menu deletes the conversation.
                HStack(spacing: 2) {
                    Button {
                        onNewAIChat()
                    } label: {
                        Icon(.squarePen, size: 18, color: Theme.Color.appTextStrong)
                            .frame(width: 34, height: 34)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .pointerHighlight(cornerRadius: Radii.pill)
                    .accessibilityLabel("New chat")
                    .accessibilityIdentifier("chatAINewChat")
                    Menu {
                        Button(role: .destructive) {
                            onDeleteAIChat()
                        } label: {
                            Label("Delete conversation", systemImage: "trash")
                        }
                        .accessibilityIdentifier("chatAIDeleteConversation")
                    } label: {
                        Icon(.moreHorizontal, size: 18, color: Theme.Color.appTextStrong)
                            .frame(width: 34, height: 34)
                            .contentShape(Rectangle())
                            .pointerHighlight(cornerRadius: Radii.pill)
                    }
                    .disabled(isDeletingAIChat)
                    .accessibilityLabel("More options")
                    .accessibilityIdentifier("chatAIMore")
                }
            case .group:
                // Group actions live in the inbox; no inactive overflow control in the header.
                EmptyView()
            }
        }
    }

    /// A15.3 `.ai-badge` — "AI" mini-badge in the name row (sparkles
    /// glyph, primary50 on primary700).
    private var aiBadge: some View {
        HStack(spacing: 3) {
            Icon(.sparkles, size: 8, strokeWidth: 3, color: Theme.Color.primaryInkStrong)
            Text("AI")
                .font(.system(size: 9, weight: .bold))
                .tracking(0.4)
                .foregroundStyle(Theme.Color.primaryInkStrong)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 1)
        .background(Theme.Color.primary50)
        .clipShape(Capsule())
    }

    private var personaPill: some View {
        HStack(spacing: 3) {
            Icon(.briefcase, size: 9, strokeWidth: 2.6, color: Theme.Color.business)
            Text("Persona")
                .font(.system(size: 9, weight: .bold))
                .tracking(0.4)
                .foregroundStyle(Theme.Color.business)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(Theme.Color.businessBg)
        .clipShape(Capsule())
    }

    private var presence: String? {
        if mode == .fanThread {
            switch counterparty {
            case let .person(_, _, locality, _, _):
                return locality.map { "\($0) · creator" } ?? "Creator"
            default:
                return "Creator"
            }
        }
        if mode == .creatorThread {
            return creatorContext.fanSubtitle
        }
        switch counterparty {
        case let .person(_, _, locality, verified, online):
            // "Verified neighbor" only when the person's verified badge
            // says so; otherwise the locality alone, or no subtitle.
            let status: String? = online ? "Active now" : (verified ? "Verified home" : nil)
            let parts = [status, locality].compactMap { $0 }
            return parts.isEmpty ? nil : parts.joined(separator: " · ")
        case let .group(_, memberCount):
            return memberCount.map { planContext == nil ? "\($0) members" : "\($0) \($0 == 1 ? "person" : "people")" }
        case .ai:
            return "Replies in seconds · powered by Pantopus AI"
        }
    }

    private var presenceOnline: Bool {
        if mode == .fanThread { return true }
        if mode == .creatorThread {
            return creatorContext.fanTierRank > 1
        }
        if case let .person(_, _, _, _, online) = counterparty { return online }
        return false
    }

    private var fanInitials: String {
        switch counterparty {
        case let .person(_, initials, _, _, _): initials
        case let .group(name, _): groupInitials(name)
        case .ai: "AI"
        }
    }

    private func groupInitials(_ name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        return parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
    }
}

// MARK: - Creator chrome

private struct ChatCreatorAudienceStrip: View {
    let context: ChatCreatorThreadContext
    let onOpenAudienceProfile: @MainActor () -> Void

    var body: some View {
        Button(action: onOpenAudienceProfile) {
            HStack(spacing: 10) {
                Icon(.users, size: 15, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                    .frame(width: 28, height: 28)
                    .background(Theme.Color.businessSolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 1) {
                    Text(context.personaName.map { "Creator inbox · \($0)" } ?? "Creator inbox")
                        .font(.system(size: 11.5, weight: .bold))
                        .tracking(0.4)
                        .foregroundStyle(Theme.Color.business)
                        .textCase(.uppercase)
                        .lineLimit(1)
                    // Reach / engagement line only when the caller has real
                    // analytics — there is no per-thread analytics payload.
                    if let summary = context.audienceSummary {
                        Text(summary)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 16, strokeWidth: 2.4, color: Theme.Color.business)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.businessBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.business.opacity(0.18), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.lg)
        .padding(.horizontal, Spacing.s3)
        .padding(.top, 10)
        .accessibilityLabel("Open audience profile")
        .accessibilityIdentifier("chatCreatorAudienceStrip")
    }
}

private struct ChatCreatorQuotaMeter: View {
    let quota: ChatCreatorQuota

    private var progress: CGFloat {
        guard quota.total > 0 else { return 0 }
        return min(max(CGFloat(quota.used) / CGFloat(quota.total), 0), 1)
    }

    private var fillColor: Color {
        quota.isMaxed ? Theme.Color.error : Theme.Color.primary600
    }

    private var countColor: Color {
        quota.isMaxed ? Theme.Color.error : Theme.Color.appText
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                HStack(spacing: 5) {
                    Icon(.messageSquare, size: 11, strokeWidth: 2.5, color: Theme.Color.business)
                    Text("Replies this week")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer()
                Text("\(quota.used) of \(quota.total) replies this week")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(countColor)
            }
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                        .fill(Theme.Color.appSurfaceSunken)
                    RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                        .fill(fillColor)
                        .frame(width: proxy.size.width * progress)
                }
            }
            .frame(height: 4)
            HStack(spacing: Spacing.s1) {
                Icon(.refreshCw, size: 10, strokeWidth: 2.4, color: Theme.Color.appTextMuted)
                Text(quota.resetCopy)
                    .font(.system(size: 10))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityIdentifier(quota.isMaxed ? "chatCreatorQuotaMeterMaxed" : "chatCreatorQuotaMeter")
    }
}

private struct CreatorQuotaExhaustedPill: View {
    let tierName: String
    let fanName: String
    let total: Int

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertTriangle, size: 12, strokeWidth: 2.4, color: Theme.Color.warning)
            Text("You've used your \(total) weekly \(tierName) replies with \(fanName)")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.warningLight).frame(height: 1)
        }
        .accessibilityIdentifier("chatCreatorQuotaExhaustedPill")
    }
}

/// A15.4 `.upgrade-card` — head, optional creator-authored body, perk
/// rows, and the "Not now" / "Send offer" pair. Every string comes from
/// `ChatCreatorUpgradeOffer` (real tier data); nothing is synthesised
/// here, and the whole card is omitted upstream when the offer is nil.
private struct CreatorUpgradeFanCard: View {
    let fanName: String
    let currentTierName: String
    let offer: ChatCreatorUpgradeOffer
    let onDismiss: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            head
            if let summary = offer.summary {
                Text(summary)
                    .pantopusTextStyle(.caption)
                    .lineSpacing(5)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !offer.perks.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    ForEach(offer.perks, id: \.self) { perk in
                        HStack(spacing: 6) {
                            Icon(.check, size: 12, strokeWidth: 2.5, color: Theme.Color.success)
                            Text(perk)
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.Color.appTextStrong)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .padding(.vertical, 2)
                .accessibilityIdentifier("chatCreatorUpgradeFanPerks")
            }
            actions
            if !offer.canSendOffer {
                Text("Sending upgrade offers isn't available yet.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .accessibilityIdentifier("chatCreatorUpgradeFanCardUnavailable")
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.warningLight, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s3)
        .accessibilityIdentifier("chatCreatorUpgradeFanCard")
    }

    private var head: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.crown, size: 15, strokeWidth: 2.4, color: Theme.Color.warning)
                .frame(width: 30, height: 30)
                .background(Theme.Color.warningLight)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                Text("Invite \(fanName) to \(offer.tierName)")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let subtitle {
                    Text(subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: Spacing.s0)
        }
    }

    /// Price plus the fan's current tier — both known values, no perk claim.
    private var subtitle: String? {
        guard let price = offer.priceLabel else { return nil }
        return "\(price) · currently on \(currentTierName)"
    }

    private var actions: some View {
        HStack(spacing: 6) {
            Button(action: onDismiss) {
                Text("Not now")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .frame(maxWidth: .infinity)
                    .frame(height: 44)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.md)
            .accessibilityIdentifier("chatCreatorUpgradeFanDismiss")
            // Enabled only once a creator→fan upgrade-offer endpoint
            // exists; there is none on the wire today.
            Button {} label: {
                HStack(spacing: 5) {
                    Icon(.send, size: 13, strokeWidth: 2.5, color: Theme.Color.appTextInverse)
                    Text("Send offer")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 44)
                .background(offer.canSendOffer ? Theme.Color.warningSolid : Theme.Color.appTextMuted)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .opacity(offer.canSendOffer ? 1 : 0.6)
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.md)
            .disabled(!offer.canSendOffer)
            .accessibilityIdentifier("chatCreatorUpgradeFanSend")
        }
    }
}

/// A15.4 `.lock-row` — sits under the composer while the creator's weekly
/// reply allowance for this fan is spent.
private struct CreatorQuotaLockRow: View {
    let tierName: String
    let fanName: String

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.alertTriangle, size: 11, strokeWidth: 2.4, color: Theme.Color.warning)
            Text("\(tierName) cap reached. Upgrade \(fanName) or wait for the reset.")
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.bottom, Spacing.s2)
        .accessibilityIdentifier("chatCreatorQuotaLockRow")
    }
}

private struct CreatorTierChip: View {
    let name: String
    let rank: Int

    var body: some View {
        HStack(spacing: 3) {
            if rank >= 4 {
                Icon(.crown, size: 9, strokeWidth: 2.4, color: creatorTierColor(rank: rank))
            } else if rank >= 2 {
                Icon(.shield, size: 9, strokeWidth: 2.4, color: creatorTierColor(rank: rank))
            }
            Text(name.uppercased())
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(creatorTierColor(rank: rank))
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(creatorTierBgColor(rank: rank))
        .clipShape(Capsule())
        .accessibilityIdentifier("chatCreatorTierChip")
    }
}

private func creatorTierColor(rank: Int) -> Color {
    switch rank {
    case 1:
        Theme.Color.appTextSecondary
    case 2:
        Theme.Color.warning
    case 3:
        Theme.Color.appTextStrong
    case 4:
        Theme.Color.warning
    default:
        Theme.Color.appTextSecondary
    }
}

private func creatorTierBgColor(rank: Int) -> Color {
    switch rank {
    case 1:
        Theme.Color.appSurfaceSunken
    case 2:
        Theme.Color.warningBg
    case 3:
        Theme.Color.appSurfaceSunken
    case 4:
        Theme.Color.warningLight
    default:
        Theme.Color.appSurfaceSunken
    }
}

private struct ChatFanPersonaAvatar: View {
    let initials: String
    let size: CGFloat

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Circle()
                .fill(Theme.Color.businessSolid)
                .frame(width: size, height: size)
            Circle()
                .strokeBorder(Theme.Color.appSurface, lineWidth: 2)
                .overlay(
                    Circle()
                        .strokeBorder(Theme.Color.businessBg, lineWidth: 3)
                        .padding(2)
                )
                .frame(width: size, height: size)
            Text(initials)
                .font(.system(size: size * 0.38, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .frame(width: size, height: size)
            Circle()
                .fill(Theme.Color.successSolid)
                .frame(width: 10, height: 10)
                .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
        }
        .frame(width: size + 4, height: size + 4)
        .accessibilityHidden(true)
    }
}

// MARK: - Avatars

private struct ChatPersonAvatar: View {
    let initials: String
    let verified: Bool
    let online: Bool
    let size: CGFloat
    var ringColor: Color?
    /// The person's photo, over the initials that show while it loads and when there's none.
    var imageURL: URL?

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            ZStack {
                Circle().fill(Theme.Color.primarySolid)
                Text(initials)
                    .font(.system(size: size * 0.4, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                AvatarPhoto(url: imageURL)
            }
            .frame(width: size, height: size)
            .overlay {
                if let ringColor {
                    Circle()
                        .stroke(Theme.Color.appSurface, lineWidth: 4)
                    Circle()
                        .stroke(ringColor, lineWidth: 2)
                        .padding(1)
                }
            }
            if verified {
                // A15 `.vb` — verified badge is SUCCESS green (Theme.Color.success),
                // 14pt on the 36 header avatar, capped at 24pt on the
                // 88 empty-state avatar.
                Icon(.check, size: min(12, max(6, size * 0.22)), strokeWidth: 3.5, color: Theme.Color.appTextInverse)
                    .frame(width: min(24, max(12, size * 0.4)), height: min(24, max(12, size * 0.4)))
                    .background(Theme.Color.successSolid)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
                    .offset(x: 1, y: 1)
            }
            if online {
                Circle()
                    .fill(Theme.Color.successSolid)
                    .frame(width: 9, height: 9)
                    .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
                    .offset(x: -2, y: -size + 3)
            }
        }
        .frame(width: size + 4, height: size + 4)
    }
}

// MARK: - Day divider + bubble rows

private struct ChatDayDividerRow: View {
    let label: String

    var body: some View {
        // A15 `.day` — 10.5pt / 700 uppercase label flanked by 1px
        // `appBorder` lines.
        HStack(spacing: Spacing.s2) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            Text(label.uppercased())
                .font(.system(size: 10.5, weight: .bold))
                .tracking(0.6)
                .foregroundStyle(Theme.Color.appTextMuted)
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .padding(.vertical, 6)
    }
}

/// A server-written line (a plan's "Alex is on the way"): a small centered
/// pill on the sunken surface, no sender (board A4).
private struct ChatSystemLineRow: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 12))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 5)
            .background(Capsule().fill(Theme.Color.appSurfaceSunken))
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.s1)
            .accessibilityIdentifier("chatSystemLine")
    }
}

/// Topic-divider row — marks where the "All" view crosses into a
/// different conversation topic (task / listing / general).
private struct ChatTopicDividerRow: View {
    let label: String

    var body: some View {
        HStack(spacing: 10) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            HStack(spacing: Spacing.s1) {
                Icon(.tag, size: 10, strokeWidth: 2.4, color: Theme.Color.appTextSecondary)
                Text(label)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 3)
            .background(Theme.Color.appSurfaceMuted)
            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
            .clipShape(Capsule())
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Topic \(label)")
        .accessibilityIdentifier("chatTopicDivider")
    }
}

// MARK: - Bulk-selection chrome

private struct ChatSelectionTopBar: View {
    let count: Int
    let onCancel: @MainActor () -> Void

    var body: some View {
        HStack {
            Text("\(count) selected")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Spacer(minLength: Spacing.s0)
            Button(action: onCancel) {
                Text("Cancel")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("chatSelectionCancel")
        }
        .padding(.horizontal, Spacing.s4)
        .frame(height: 44)
        .background(Theme.Color.appSurfaceMuted)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width, Cancel in its top-right corner.
        .topBarSpansWindow()
        .accessibilityIdentifier("chatSelectionTopBar")
    }
}

private struct ChatSelectionDeleteBar: View {
    let selectedCount: Int
    let onDelete: @MainActor () -> Void

    var body: some View {
        Button(action: onDelete) {
            HStack(spacing: Spacing.s2) {
                Icon(
                    .trash2,
                    size: 15,
                    strokeWidth: 2.4,
                    color: selectedCount == 0 ? Theme.Color.appTextMuted : Theme.Color.appTextInverse
                )
                Text("Delete")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(selectedCount == 0 ? Theme.Color.appTextMuted : Theme.Color.appTextInverse)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 48)
            .background(selectedCount == 0 ? Theme.Color.appSurfaceSunken : Theme.Color.errorSolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: Radii.lg)
        .disabled(selectedCount == 0)
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s6)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityLabel("Delete \(selectedCount) selected messages")
        .accessibilityIdentifier("chatSelectionDelete")
    }
}

private struct ChatBroadcastReferenceCard: View {
    let reference: ChatBroadcastReference

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(.radioTower, size: 15, strokeWidth: 2.5, color: Theme.Color.business)
                .frame(width: 30, height: 30)
                .background(Theme.Color.businessBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Broadcast referenced")
                    .font(.system(size: 10, weight: .bold))
                    .tracking(0.4)
                    .foregroundStyle(Theme.Color.business)
                    .textCase(.uppercase)
                Text(reference.title)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Text(reference.subtitle)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
                Text(reference.metric)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.business.opacity(0.18), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chatBroadcastReference_\(reference.id)")
    }
}

/// A15.2 `.link-bubble` preview card — white surface, 1px hairline,
/// 12pt radius, site overline + title + description. Text only: the
/// page's own image would load from a host the sender picked, showing it
/// the recipient's IP address. Tap opens the URL in the system browser.
private struct ChatLinkPreviewCard: View {
    let metadata: LinkPreviewMetadata
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button { openURL(metadata.url) } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(metadata.site)
                    .font(.system(size: 9.5, weight: .bold))
                    .tracking(0.4)
                    .textCase(.uppercase)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .lineLimit(1)
                if let title = metadata.title {
                    Text(title)
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .lineLimit(2)
                }
                if let description = metadata.description {
                    Text(description)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                        .lineLimit(2)
                }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.lg)
        .accessibilityLabel("Link preview: \(metadata.title ?? metadata.description ?? metadata.site)")
        .accessibilityIdentifier("chatLinkPreview_\(metadata.url.absoluteString)")
    }
}

// swiftlint:disable:next type_body_length
private struct ChatBubbleRow: View {
    // A15 `.bubble { max-width: 78% }` (fractional, not fixed) —
    // `rowWidth` is the available row width, measured once at the list
    // level and passed in. Until it resolves, fall back to a sensible
    // fixed cap. AI replies stretch to 82% per `.bubble.ai`.
    private static let fallbackBubbleMaxWidth: CGFloat = 260
    private static let bubbleHorizontalPadding: CGFloat = 12
    /// In a wide window a bubble stops here, and an answer of Pantopus AI at the reading width: lines stay easy to
    /// read. No phone is wide enough to reach either.
    private static let widestBubble: CGFloat = 560
    private static let widestAIReply: CGFloat = 672
    private var bubbleMaxWidth: CGFloat {
        guard rowWidth > 0 else { return Self.fallbackBubbleMaxWidth }
        return isAIReplyBody ? min(rowWidth * 0.82, Self.widestAIReply) : min(rowWidth * 0.78, Self.widestBubble)
    }

    private var bubbleTextMaxWidth: CGFloat {
        bubbleMaxWidth - (Self.bubbleHorizontalPadding * 2)
    }

    private var isAIReplyBody: Bool {
        if case .aiReply = content.body { return true }
        return false
    }

    let content: ChatBubbleContent
    let rowWidth: CGFloat
    let incomingInitials: String?
    /// What the assistant is doing while a reply is pending ("Drafting your post…").
    var aiStatus: String?
    /// Opens the profile of the person who sent a room's message, from their name and photo.
    var onOpenSender: (@MainActor () -> Void)?
    /// "Verify it's me" under an assistant reply: the identity check, then the question again.
    var onVerifyIdentity: (@MainActor () -> Void)?
    let canManage: Bool
    let canDiscard: Bool
    let onLockedAction: @MainActor () -> Void
    let onReply: @MainActor () -> Void
    let onEdit: @MainActor () -> Void
    let onDelete: @MainActor () -> Void
    /// Enters bulk-selection mode seeded with this message (own
    /// persisted messages only).
    let onBeginSelect: @MainActor () -> Void
    let onReact: @MainActor (String) -> Void
    let onUseAIDraft: @MainActor (ChatAIDraftCard) -> Void
    let onOpenGig: @MainActor (String) -> Void
    let onOpenListing: @MainActor (String) -> Void
    let onOpenLocation: @MainActor (ChatLocationCard) -> Void
    /// Opens the full-screen viewer over a photo message's photos at an
    /// index.
    let onOpenPhotos: @MainActor ([URL], Int) -> Void
    /// Downloads and previews a file: its stored URL, filename and MIME
    /// type.
    let onOpenAttachment: @MainActor (String?, String, String?) -> Void
    let onRetry: @MainActor () -> Void

    var body: some View {
        // A15 `.msg-row { align-items: flex-end }` — mini avatar and
        // bubble align at the bottom edge.
        HStack(alignment: .bottom, spacing: Spacing.s2) {
            if content.side == .outgoing {
                Spacer(minLength: 44)
                bubbleStack
            } else {
                if let initials = senderInitials ?? incomingInitials, showsIncomingAvatarSlot {
                    // A tap, not a button: the row stays one VoiceOver element, with the profile as a named action.
                    if let onOpenSender, !content.isContinuation {
                        ChatMiniAvatar(initials: initials, imageURL: content.senderAvatarURL)
                            .pointerLift(cornerRadius: Radii.pill)
                            .hitArea(horizontal: 4, vertical: 11)
                            .onTapGesture(perform: onOpenSender)
                            .accessibilityIdentifier("chatSenderAvatar_\(content.id)")
                            .momentsRing(of: content.senderUserId, lineWidth: 1.5, gap: 1.5, spoken: false)
                    } else {
                        ChatMiniAvatar(initials: initials, hidden: content.isContinuation, imageURL: content.senderAvatarURL)
                    }
                }
                bubbleStack
                Spacer(minLength: 44)
            }
        }
        .frame(maxWidth: .infinity, alignment: alignmentToFrameAlignment)
        // A15 group rhythm — 2pt above a continuation bubble, 4pt above
        // a new same/other-sender group (`.scroll gap: 4` + `.same -2`).
        .padding(.top, content.isContinuation ? 2 : 4)
        .contextMenu {
            Button { onReply() } label: {
                Text("Reply")
            }
            if let copyText {
                Button { UIPasteboard.general.string = copyText } label: {
                    Text("Copy")
                }
            }
            ForEach(["👍", "❤️", "😂", "🔥"], id: \.self) { reaction in
                Button { onReact(reaction) } label: {
                    Text(reaction)
                }
            }
            // `client_` rows aren't persisted yet; `ai_`-prefixed rows
            // (AI-thread local messages) are never persisted server-side,
            // so Edit/Delete would PUT/DELETE an id that can't exist.
            if canManage && !content.id.hasPrefix("client_") && !content.id.hasPrefix("ai_") {
                Button { onBeginSelect() } label: {
                    Text("Select")
                }
                Button { onEdit() } label: {
                    Text("Edit")
                }
                Button(role: .destructive) { onDelete() } label: {
                    Text("Delete")
                }
            }
            if canDiscard {
                Button(role: .destructive) { onDelete() } label: { Text("Discard") }
            }
        }
        // A reply with action cards or link buttons keeps each button its own element.
        .accessibilityElement(children: hasAIControls ? .contain : .combine)
        .accessibilityActions {
            if let onOpenSender {
                Button(openSenderLabel, action: onOpenSender)
            }
        }
    }

    private var hasAIControls: Bool {
        guard case let .aiReply(_, _, drafts) = content.body else { return false }
        return !content.aiLinks.isEmpty || drafts.contains { $0.action != nil }
    }

    /// Plain text carried by the bubble — the context menu's Copy
    /// payload. `nil` for media-only bodies (photo / location / offer
    /// cards), which hides the Copy item.
    private var copyText: String? {
        switch content.body {
        case let .text(text):
            text.isEmpty ? nil : text
        case let .textWithImages(text, _, _):
            text.isEmpty ? nil : text
        case let .aiReply(text, _, _):
            text.isEmpty ? nil : text
        case let .image(_, caption, _):
            caption
        case let .attachment(_, _, _, _, caption):
            caption
        case .systemLink, .locationCard, .gigOfferCard, .listingOfferCard:
            nil
        }
    }

    /// A room's incoming message carries its sender's initials, not the room's.
    private var senderInitials: String? {
        guard let name = content.senderName else { return nil }
        let letters = name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }
        return letters.isEmpty ? nil : letters.joined().uppercased()
    }

    private var openSenderLabel: String {
        "Open \(content.senderName ?? "the sender")'s profile"
    }

    private var bubbleStack: some View {
        VStack(alignment: alignment, spacing: Spacing.s0) {
            if content.side == .incoming, !content.isContinuation, let name = content.senderName {
                let label = Text(name)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
                if let onOpenSender {
                    label
                        .pointerHighlightsWords()
                        .hitArea(vertical: 8)
                        .onTapGesture(perform: onOpenSender)
                        .padding(.bottom, 2)
                        .accessibilityIdentifier("chatSenderName_\(content.id)")
                } else {
                    label.padding(.bottom, 2)
                }
            }
            if let quote = content.momentQuote {
                ChatMomentQuoteView(quote: quote, side: content.side)
                    .padding(.bottom, Spacing.s1)
            }
            bubbleBody
                // A15 `.reaction` — pills float over the bubble's bottom
                // edge: leading corner for outgoing, trailing for
                // incoming, hanging 10pt below.
                .overlay(alignment: content.side == .outgoing ? .bottomLeading : .bottomTrailing) {
                    if !content.reactions.isEmpty {
                        reactionRow(content.reactions)
                            .offset(x: content.side == .outgoing ? 8 : -8, y: 10)
                    }
                }
                .padding(.bottom, content.reactions.isEmpty ? 0 : 10)
            // A15.2 `.link-bubble` — preview card for the first http(s)
            // URL in a plain text body, below the bubble in the same
            // column. Rendered only once metadata resolved (no
            // skeleton; nothing on failure — the inline link stays
            // tappable either way).
            if let url = linkPreviewURL, let metadata = LinkPreviewStore.shared.metadata(for: url) {
                ChatLinkPreviewCard(metadata: metadata)
                    .padding(.top, Spacing.s1)
            }
            if let tier = content.sentSupportTier, content.side == .outgoing {
                paidSupportFooter(tier: tier)
            }
            if let stamp = content.stamp {
                stampView(stamp)
            }
        }
        // Cap the column at the bubble max width instead of fixing it to
        // its ideal width — `fixedSize(horizontal: true)` forced every
        // Text onto one line, truncating long messages with "…" instead
        // of wrapping them.
        .frame(maxWidth: bubbleMaxWidth, alignment: alignmentToFrameAlignment)
        .task(id: linkPreviewURL?.absoluteString) {
            if let url = linkPreviewURL {
                await LinkPreviewStore.shared.fetchIfNeeded(url)
            }
        }
    }

    /// First http(s) URL in a plain `.text` / `.textWithImages` body —
    /// detection lives in the view layer (A15.2), never the projection.
    /// AI replies and rich cards are excluded by the switch.
    private var linkPreviewURL: URL? {
        switch content.body {
        case let .text(text):
            ChatLinkDetection.firstURL(in: text)
        case let .textWithImages(text, _, _):
            ChatLinkDetection.firstURL(in: text)
        default:
            nil
        }
    }

    @ViewBuilder private var bubbleBody: some View {
        if ChatAttachmentList.needsTypedViewer(content.attachments), content.lockedTier == nil || content.side == .outgoing {
            bubbleContainer {
                VStack(alignment: .leading, spacing: 8) {
                    ChatAttachmentList(files: content.attachments, onOpenFile: onOpenAttachment)
                    if let caption = attachmentCaption { textBody(caption) }
                }
            }
        } else {
            legacyBubbleBody
        }
    }

    private var attachmentCaption: String? {
        switch content.body {
        case let .image(_, caption, _), let .attachment(_, _, _, _, caption): caption
        default: nil
        }
    }

    @ViewBuilder private var legacyBubbleBody: some View {
        switch content.body {
        case let .text(text):
            if Self.isEmojiOnly(text) {
                emojiBody(text)
            } else {
                bubbleContainer { textBody(text) }
            }
        case let .textWithImages(text, imageURLs, files):
            bubbleContainer { textWithImagesBody(text: text, imageURLs: imageURLs, files: files) }
        case let .image(url, caption, moreURLs):
            photoMessage(url: url, caption: caption, moreURLs: moreURLs)
        case let .attachment(filename, sizeLabel, fileURL, mimeType, caption):
            bubbleContainer {
                attachmentBody(
                    filename: filename,
                    sizeLabel: sizeLabel,
                    caption: caption,
                    onOpen: attachmentOpenAction(fileURL: fileURL, filename: filename, mimeType: mimeType)
                )
            }
        case let .systemLink(label, sub, accent):
            systemLinkPill(label: label, sub: sub, accent: accent)
        case let .locationCard(card):
            ChatLocationCardView(card: card, isOutgoing: content.side == .outgoing) { onOpenLocation(card) }
        case let .gigOfferCard(card):
            ChatGigOfferCardView(
                card: card,
                isOutgoing: content.side == .outgoing
            ) { if !card.gigId.isEmpty { onOpenGig(card.gigId) } }
        case let .listingOfferCard(card):
            ChatListingOfferCardView(
                card: card,
                isOutgoing: content.side == .outgoing
            ) { if !card.listingId.isEmpty { onOpenListing(card.listingId) } }
        case let .aiReply(text, estimate, drafts):
            aiReplyBubble(text: text, estimate: estimate, drafts: drafts)
        }
    }

    private func bubbleContainer(@ViewBuilder _ inner: () -> some View) -> some View {
        let isOut = content.side == .outgoing
        // A15 `.bubble` — padding 8/12/9, radius 18 with 6pt sender
        // corners, and the shared `--shadow-sm` lift.
        return inner()
            .padding(.horizontal, Self.bubbleHorizontalPadding)
            .padding(.top, 8)
            .padding(.bottom, 9)
            .foregroundStyle(isOut ? Theme.Color.appTextInverse : Theme.Color.appText)
            .background(
                isOut ? Theme.Color.primary600 : Theme.Color.appSurface,
                in: bubbleShape
            )
            // Incoming bubbles are white with a 1px hairline border;
            // outgoing are solid blue with no border.
            .overlay {
                if !isOut {
                    bubbleShape.stroke(Theme.Color.appBorder, lineWidth: 1)
                }
            }
            .overlay(alignment: .bottom) {
                if let tier = content.lockedTier, content.side == .incoming {
                    lockedPaywallOverlay(tier: tier)
                }
            }
            .clipShape(bubbleShape)
            .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
    }

    @ViewBuilder private var replyPreview: some View {
        if let reply = content.replyPreview {
            VStack(alignment: .leading, spacing: 2) {
                Text(reply.senderName)
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(content.side == .outgoing ? Theme.Color.appTextInverse.opacity(0.9) : Theme.Color.primaryInk)
                Text(reply.text)
                    .font(.system(size: 11))
                    .lineLimit(2)
                    .foregroundStyle(content.side == .outgoing ? Theme.Color.appTextInverse.opacity(0.72) : Theme.Color.appTextSecondary)
            }
            .padding(.leading, 7)
            .padding(.vertical, 4)
            .overlay(alignment: .leading) {
                RoundedRectangle(cornerRadius: Radii.xs)
                    .fill(content.side == .outgoing ? Theme.Color.appTextInverse.opacity(0.45) : Theme.Color.primary600)
                    .frame(width: 3)
            }
            .frame(maxWidth: bubbleTextMaxWidth, alignment: .leading)
            .padding(.bottom, 5)
        }
    }

    private func emojiBody(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 48))
            .lineSpacing(8)
            .accessibilityLabel(text)
    }

    private func textBody(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            replyPreview
            // No explicit width frame — the Text wraps at the width the
            // bubble column proposes (≤ 78% of the row) and hugs its
            // wrapped size so short messages keep small bubbles.
            // A15 `.bubble` type: 13.5pt / 18 line-height.
            Text(linkStyled(text))
                .font(.system(size: 13.5))
                .multilineTextAlignment(.leading)
                .lineSpacing(4.5)
        }
    }

    /// A15.2 — http(s) URLs in the body become tappable links (opening
    /// in the system browser via the `.link` attribute), underlined and
    /// tinted to stay readable on both bubble colours: inverse-ish on
    /// the outgoing blue, `primary600` on the incoming white.
    private func linkStyled(_ text: String) -> AttributedString {
        let matches = ChatLinkDetection.linkMatches(in: text)
        guard !matches.isEmpty else { return AttributedString(text) }
        let linkColor = content.side == .outgoing ? Theme.Color.appTextInverse : Theme.Color.primary600
        var result = AttributedString()
        var cursor = text.startIndex
        for match in matches where match.range.lowerBound >= cursor {
            result += AttributedString(String(text[cursor..<match.range.lowerBound]))
            var link = AttributedString(String(text[match.range]))
            link.link = match.url
            link.underlineStyle = .single
            link.foregroundColor = linkColor
            result += link
            cursor = match.range.upperBound
        }
        result += AttributedString(String(text[cursor...]))
        return result
    }

    /// Emoji-only detection via explicit code-point ranges (mirrors
    /// Android's `isEmojiOnly`). `scalar.properties.isEmoji` is wrong
    /// here — UTS #51 marks ASCII digits, `#`, `*`, `©`, `®`, `™` as
    /// Emoji=Yes, so "123" / "#1" / "911" rendered as giant bare emoji.
    /// At least one qualifying emoji scalar is required; variation
    /// selectors, ZWJ, and skin tones count only as glue.
    private static func isEmojiOnly(_ text: String) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 30 else { return false }
        var sawEmoji = false
        for scalar in trimmed.unicodeScalars {
            if isQualifyingEmojiScalar(scalar.value) {
                sawEmoji = true
            } else if !isEmojiGlueScalar(scalar.value) {
                return false
            }
        }
        return sawEmoji
    }

    /// Scalars that qualify a message as emoji on their own.
    private static func isQualifyingEmojiScalar(_ value: UInt32) -> Bool {
        switch value {
        case 0x1F300...0x1FAFF, // misc symbols & pictographs … symbols extended-A
             0x1F1E6...0x1F1FF, // regional indicators (flags)
             0x2600...0x27BF, // misc symbols + dingbats
             0x2300...0x23FF, // misc technical (⌚ ⏰ …)
             0x2B50, 0x2B55, // star, hollow circle
             0x2190...0x21FF: // arrows
            true
        default:
            false
        }
    }

    /// Modifier scalars allowed between emoji (never qualifying alone).
    private static func isEmojiGlueScalar(_ value: UInt32) -> Bool {
        value == 0xFE0F // variation selector-16
            || value == 0x200D // zero-width joiner
            || (0x1F3FB...0x1F3FF).contains(value) // skin tones
    }

    private func textWithImagesBody(text: String, imageURLs: [URL], files: [ChatSentFile]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !text.isEmpty {
                textBody(text)
            }
            if !imageURLs.isEmpty {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 72), spacing: 6)], spacing: 6) {
                    ForEach(imageURLs, id: \.absoluteString) { url in
                        CachedAsyncImage(url: url) { phase in
                            switch phase {
                            case let .success(image): image.resizable().scaledToFill()
                            case .failure: PhotoBubblePlaceholder()
                            case .empty: PhotoBubblePlaceholder()
                            @unknown default: PhotoBubblePlaceholder()
                            }
                        }
                        .frame(width: 72, height: 72)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    }
                }
                .frame(maxWidth: bubbleTextMaxWidth, alignment: .leading)
            }
            // The PDFs sent to the assistant, one chip each.
            ForEach(Array(files.enumerated()), id: \.offset) { _, file in
                attachmentFileRow(filename: file.name, sizeLabel: file.sizeLabel)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("chatAISentFile")
            }
        }
    }

    private var isLockedIncoming: Bool {
        content.lockedTier != nil && content.side == .incoming
    }

    /// A file's tap action, or nil when it can't be opened: no stored URL,
    /// or locked behind a fan tier.
    private func attachmentOpenAction(fileURL: String?, filename: String, mimeType: String?) -> (@MainActor () -> Void)? {
        guard fileURL != nil, !isLockedIncoming else { return nil }
        return { onOpenAttachment(fileURL, filename, mimeType) }
    }

    /// Photo message: the first photo ("+N" when it carries more; a tap
    /// opens them all full screen) and its caption in a bubble below.
    private func photoMessage(url: URL?, caption: String?, moreURLs: [URL]) -> some View {
        VStack(alignment: alignment, spacing: 2) {
            // A photo still sending opens once it is sent.
            if let url, !isLockedIncoming, url.scheme != ChatPhotoPreviews.scheme {
                Button { onOpenPhotos([url] + moreURLs, 0) } label: {
                    photoBubble(url, moreCount: moreURLs.count)
                }
                .buttonStyle(.plain)
                .pointerCardHover(cornerRadius: 18)
                .accessibilityHint("Opens the photo full screen")
            } else {
                photoBubble(url, moreCount: moreURLs.count)
            }
            if let caption, !isLockedIncoming {
                bubbleContainer { captionText(caption) }
            }
        }
    }

    private func photoBubble(_ url: URL?, moreCount: Int) -> some View {
        ZStack(alignment: .bottom) {
            imageBody(url)
                .frame(width: 200, height: 130)
                .background(Theme.Color.appSurfaceSunken)
                .overlay(alignment: .bottomTrailing) {
                    if moreCount > 0 {
                        Text("+\(moreCount)")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(Color.white)
                            .padding(.horizontal, Spacing.s2)
                            .padding(.vertical, 2)
                            .background(Color.black.opacity(0.55), in: Capsule())
                            .padding(Spacing.s2)
                    }
                }
            if let tier = content.lockedTier, content.side == .incoming {
                lockedPaywallOverlay(tier: tier)
            }
        }
        .clipShape(bubbleShape)
        .overlay(
            bubbleShape.stroke(
                content.side == .incoming ? Theme.Color.appBorder : Color.clear,
                lineWidth: content.side == .incoming ? 1 : 0
            )
        )
        .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
        .accessibilityLabel(moreCount > 0 ? "Photo attachment and \(moreCount) more" : "Photo attachment")
        .accessibilityIdentifier("chatPhotoBubble_\(content.id)")
    }

    /// A photo's or file's caption: the bubble text style, without the
    /// reply quote.
    private func captionText(_ text: String) -> some View {
        Text(linkStyled(text))
            .font(.system(size: 13.5))
            .multilineTextAlignment(.leading)
            .lineSpacing(4.5)
    }

    @ViewBuilder
    private func imageBody(_ url: URL?) -> some View {
        if let url, url.scheme == ChatPhotoPreviews.scheme {
            // Sending: the picture just picked, from memory.
            previewOrPlaceholder(url)
        } else if let url {
            CachedAsyncImage(url: ChatMediaURL.thumbnail(url)) { phase in
                switch phase {
                case let .success(image): image.resizable().scaledToFill()
                // A photo just sent keeps its picked preview until its copy loads.
                default: previewOrPlaceholder(url)
                }
            }
        } else {
            PhotoBubblePlaceholder()
        }
    }

    @ViewBuilder
    private func previewOrPlaceholder(_ url: URL) -> some View {
        if let preview = ChatPhotoPreviews.shared.image(for: url) {
            Image(uiImage: preview).resizable().scaledToFill()
        } else {
            PhotoBubblePlaceholder()
        }
    }

    /// A file: its row (a tap downloads and previews it when `onOpen` is
    /// set) and its caption.
    private func attachmentBody(
        filename: String,
        sizeLabel: String?,
        caption: String?,
        onOpen: (@MainActor () -> Void)?
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let onOpen {
                Button(action: onOpen) {
                    attachmentFileRow(filename: filename, sizeLabel: sizeLabel)
                }
                .buttonStyle(.plain)
                .pointerHighlightsWords()
                .accessibilityHint("Opens the file")
                .accessibilityIdentifier("chatAttachmentOpen_\(content.id)")
            } else {
                attachmentFileRow(filename: filename, sizeLabel: sizeLabel)
            }
            if let caption {
                captionText(caption)
            }
        }
    }

    private func attachmentFileRow(filename: String, sizeLabel: String?) -> some View {
        HStack(spacing: Spacing.s2) {
            // primaryInk is the outgoing bubble's own colour: on your own file the icon vanished.
            Icon(.file, size: 18, color: content.side == .outgoing ? Theme.Color.appTextInverse : Theme.Color.primaryInk)
            VStack(alignment: .leading, spacing: 1) {
                Text(filename)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(content.side == .outgoing ? Theme.Color.appTextInverse : Theme.Color.appText)
                    .lineLimit(2)
                if let sizeLabel {
                    Text(sizeLabel)
                        .font(.system(size: 11))
                        .foregroundStyle(content.side == .outgoing ? Theme.Color.appTextInverse.opacity(0.7) : Theme.Color.appTextSecondary)
                }
            }
            .frame(maxWidth: bubbleTextMaxWidth, alignment: .leading)
        }
    }

    private func systemLinkPill(label: String, sub: String, accent: ChatBubbleContent.SystemLinkAccent) -> some View {
        let fg = accentForeground(accent)
        let bg = accentBackground(accent)
        return HStack(spacing: Spacing.s2) {
            Icon(.info, size: 12, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                .frame(width: 24, height: 24)
                .background(fg)
                .clipShape(Circle())
            HStack(spacing: 5) {
                Text(label)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(sub)
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(fg)
                    .lineLimit(1)
            }
            Icon(.chevronRight, size: 13, strokeWidth: 2.4, color: fg)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(bg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                .stroke(fg.opacity(0.2), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
        .frame(maxWidth: bubbleMaxWidth)
    }

    private func lockedPaywallOverlay(tier: String) -> some View {
        VStack {
            Spacer(minLength: Spacing.s3)
            Button(action: onLockedAction) {
                HStack(spacing: 6) {
                    Icon(.lock, size: 12, strokeWidth: 2.6, color: Theme.Color.primaryInk)
                    Text("Upgrade to read")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.Color.primaryInk)
                    Text(tier)
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .padding(.horizontal, 10)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface)
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.pill)
            .accessibilityLabel("Upgrade to \(tier) to read")
            .accessibilityIdentifier("chatLockedUpgrade_\(content.id)")
        }
        .frame(maxWidth: bubbleMaxWidth)
        .background(
            LinearGradient(
                colors: [
                    Theme.Color.appSurface.opacity(0.15),
                    Theme.Color.appSurface.opacity(0.96)
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        )
        .accessibilityIdentifier("chatPaywallOverlay_\(content.id)")
    }

    private func paidSupportFooter(tier: String) -> some View {
        HStack(spacing: 5) {
            Icon(.crown, size: 10, strokeWidth: 2.4, color: Theme.Color.warning)
            Text("Sent with \(tier) support")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Theme.Color.warning)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, Spacing.s1)
        .background(Theme.Color.warningBg)
        .clipShape(Capsule())
        .padding(.top, Spacing.s1)
        .accessibilityIdentifier("chatPaidSupportFooter_\(content.id)")
    }

    /// A15 `.reaction` — white capsule pills with a 1px border that
    /// anchor to the bubble's bottom corner (positioned by the caller's
    /// overlay + offset). Tap toggles the reaction.
    private func reactionRow(_ reactions: [ChatBubbleReaction]) -> some View {
        HStack(spacing: 4) {
            ForEach(reactions) { reaction in
                Button { onReact(reaction.reaction) } label: {
                    HStack(spacing: 3) {
                        Text(reaction.reaction)
                            .font(.system(size: 11))
                        Text("\(reaction.count)")
                            .font(.system(size: 9.5, weight: .bold))
                            .foregroundStyle(
                                reaction.reactedByMe ? Theme.Color.primaryInk : Theme.Color.appTextSecondary
                            )
                    }
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1)
                    .background(Theme.Color.appSurface, in: Capsule())
                    .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                    .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: Radii.pill)
            }
        }
        .accessibilityIdentifier("chatReactions_\(content.id)")
    }

    // MARK: - AI reply

    /// A15.3 `.bubble.in.ai` — white bordered bubble at 82% max width
    /// with the "Pantopus AI" tag pill. While the reply is streaming and
    /// no text has arrived yet, renders the "Thinking…" row instead.
    private func aiReplyBubble(text: String, estimate: ChatEstimate?, drafts: [ChatAIDraftCard]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            aiTag
            if text.isEmpty, estimate == nil, drafts.isEmpty {
                ChatAIThinkingRow(status: aiStatus)
            } else {
                Text(text)
                    .font(.system(size: 13.5))
                    .lineSpacing(4.5)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: bubbleTextMaxWidth, alignment: .leading)
                    .foregroundStyle(Theme.Color.appText)
            }
            if let estimate {
                AIEstimateCard(estimate: estimate)
            }
            ForEach(drafts) { draft in
                if let action = draft.action {
                    AIActionCardView(cardId: draft.id, card: action)
                } else {
                    AIDraftCard(draft: draft, onUse: onUseAIDraft)
                }
            }
            if !content.aiLinks.isEmpty {
                AILinkButtons(links: content.aiLinks, onVerifyIdentity: onVerifyIdentity)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: bubbleMaxWidth, alignment: .leading)
        .background(Theme.Color.appSurface, in: aiBubbleShape)
        .overlay(aiBubbleShape.stroke(Theme.Color.appBorder, lineWidth: 1))
        .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
    }

    /// A15.3 `.ai-tag` — "Pantopus AI" pill: sparkles glyph + 9.5pt bold
    /// uppercase, primary600 on primary50.
    private var aiTag: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.sparkles, size: 9, strokeWidth: 3, color: Theme.Color.primaryInk)
            Text("PANTOPUS AI")
                .font(.system(size: 9.5, weight: .bold))
                .tracking(0.5)
                .foregroundStyle(Theme.Color.primaryInk)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 1)
        .background(Theme.Color.primary50)
        .clipShape(Capsule())
    }

    private struct AIDraftCard: View {
        let draft: ChatAIDraftCard
        let onUse: @MainActor (ChatAIDraftCard) -> Void

        var body: some View {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack(spacing: Spacing.s2) {
                    Icon(icon, size: 14, strokeWidth: 2.4, color: accent)
                        .frame(width: 26, height: 26)
                        .background(background)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    Text(label.uppercased())
                        .font(.system(size: 10, weight: .bold))
                        .tracking(0.5)
                        .foregroundStyle(accent)
                    Spacer(minLength: Spacing.s0)
                    if draft.valid, !isClosed {
                        Text("Draft ready")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Theme.Color.success)
                    }
                }
                // A Christmas card shows its picture, with the words printed under it.
                if case let .christmasCard(card) = draft.opens {
                    HolidayCardFront(design: card.design, caption: card.caption, paper: nil, year: card.year, thumb: true)
                        .frame(width: 132)
                }
                Text(draft.title)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(titleLines)
                    .fixedSize(horizontal: false, vertical: draft.opens != nil || WideLayout.isBigScreen)
                if let summary = draft.summary, summary != draft.title {
                    // In the scrolling thread SwiftUI otherwise settles on one line.
                    Text(summary)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(summaryLines)
                        .fixedSize(horizontal: false, vertical: true)
                }
                ForEach(draft.details, id: \.self) { line in
                    Text(line)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if case let .failed(message) = draft.pickup?.save {
                    Text(message)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityIdentifier("chatAIPickupError")
                }
                if let price = draft.priceLabel {
                    Text(price)
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(accent)
                }
                if isClosed {
                    Text("Christmas cards are done for this year.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("chatAIDraftClosed")
                } else if hasComposer {
                    Button { onUse(draft) } label: {
                        HStack(spacing: 5) {
                            Text(actionTitle)
                            Icon(.arrowRight, size: 11, strokeWidth: 2.5, color: accent)
                        }
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(accent)
                        .frame(minHeight: 34)
                    }
                    .buttonStyle(.plain)
                    .pointerHighlightsWords()
                    .disabled(draft.pickup?.save == .saving)
                    .accessibilityIdentifier("chatAIDraftUse_\(draft.type)")
                }
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(accent.opacity(0.22), lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("chatAIDraft_\(draft.type)")
        }

        /// An old thread's Christmas card: sending is over for the year, so it opens nothing.
        private var isClosed: Bool {
            if case .christmasCard = draft.opens { HolidayCardDoors.shared.christmasOver } else { false }
        }

        /// Launch cuts #4 (Open gigs) / #3 (Marketplace), and Moments off for the person: a task, a listing or a Moment
        /// stays readable but can't open the hidden composers.
        private var hasComposer: Bool {
            switch draft.type {
            case "mail_summary": false
            case "gig": LaunchFeatures.openGigs
            case "listing": LaunchFeatures.marketplace
            case "moment": MomentsFlags.shared.moments
            default: true
            }
        }

        /// A Moment's words are the card itself (up to 200 characters): all of them show. So do every draft's on a big
        /// screen, which has the room: they are what the person is about to use.
        private var titleLines: Int? {
            if case .moment = draft.opens { nil } else { WideLayout.isBigScreen ? nil : 2 }
        }

        /// A card's note (up to 300 characters) shows whole; a letter shows how it starts.
        private var summaryLines: Int? {
            switch draft.opens {
            case .christmasCard: nil
            case .letter: 6
            default: draft.pickup == nil && !WideLayout.isBigScreen ? 3 : nil
            }
        }

        private var label: String {
            switch draft.type {
            case "gig": "Task Draft"
            case "listing": "Listing Draft"
            case "post": "Post Draft"
            case "support_train": "Support Train"
            case "pickup_schedule": "Pickup days"
            case "mail_summary": "Mail Summary"
            case "moment": "Moment"
            case "letter": "Letter"
            case "christmas_card": "Christmas card"
            default: "Draft"
            }
        }

        private var actionTitle: String {
            switch draft.type {
            case "gig": "Use in task composer"
            case "listing": "Use in listing composer"
            case "post": "Use in Pulse composer"
            case "support_train": "Set up the Support Train"
            case "moment": "Open in Moments"
            case "letter": "Open in Mail"
            case "christmas_card": "Open the card"
            case "pickup_schedule":
                switch draft.pickup?.save {
                case .saving: "Saving…"
                case .saved: "Saved. See them on Today"
                case .failed: "Try again"
                case nil: "Save to my home"
                }
            default: "Use draft"
            }
        }

        private var icon: PantopusIcon {
            switch draft.type {
            case "gig": .hammer
            case "listing": .tag
            case "post": .pencil
            case "support_train": .utensils
            case "pickup_schedule": .calendar
            case "mail_summary": .mailbox
            case "moment": .camera
            case "letter": .mail
            case "christmas_card": .gift
            default: .sparkles
            }
        }

        private var accent: Color {
            switch draft.type {
            case "listing", "pickup_schedule": Theme.Color.success
            case "mail_summary": Theme.Color.warning
            default: Theme.Color.magic
            }
        }

        private var background: Color {
            switch draft.type {
            case "listing", "pickup_schedule": Theme.Color.successBg
            case "mail_summary": Theme.Color.warningBg
            default: Theme.Color.magicBg
            }
        }
    }

    private var aiBubbleShape: some Shape {
        UnevenRoundedRectangle(
            topLeadingRadius: content.isContinuation ? 6 : 18,
            bottomLeadingRadius: content.hasTail ? 6 : 18,
            bottomTrailingRadius: 18,
            topTrailingRadius: 18
        )
    }

    private func stampView(_ raw: String) -> some View {
        HStack(spacing: Spacing.s1) {
            if content.side == .outgoing, content.deliveryState == .read {
                ChatReadReceipt(timestamp: raw)
            } else {
                Text(stampString(raw))
                    .font(.system(size: 10, weight: .regular))
                    .foregroundStyle(Theme.Color.appTextMuted)
                if content.side == .outgoing {
                    switch content.deliveryState {
                    case .read:
                        EmptyView()
                    case .sent, .delivered:
                        Icon(.check, size: 10, strokeWidth: 2.0, color: Theme.Color.appTextMuted)
                            .accessibilityLabel(content.deliveryState == .delivered ? "Delivered" : "Sent")
                    case .sending:
                        ProgressView().scaleEffect(0.6).tint(Theme.Color.appTextMuted)
                    case .failed:
                        Button(action: onRetry) {
                            HStack(spacing: 3) {
                                Icon(.alertCircle, size: 11, color: Theme.Color.error)
                                Text("Retry")
                                    .font(.system(size: 10, weight: .semibold))
                                    .underline()
                                    .foregroundStyle(Theme.Color.error)
                            }
                        }
                        .buttonStyle(.plain)
                        .pointerHighlightsWords()
                        .accessibilityIdentifier("chatRetry_\(content.id)")
                    case .refused:
                        Icon(.alertCircle, size: 11, color: Theme.Color.error)
                            .accessibilityIdentifier("chatNotSent_\(content.id)")
                    case .none:
                        EmptyView()
                    }
                }
            }
        }
        .padding(.top, 2)
        .padding(.bottom, Spacing.s3)
    }

    private func stampString(_ raw: String) -> String {
        switch content.deliveryState {
        case .read: "Read \(raw)"
        // A single check confirms the server accepted the message.
        case .sent, .delivered: raw
        case .sending: "Sending..."
        case .failed: "Failed to send"
        case .refused: "Not sent"
        case .none: raw
        }
    }

    private var alignment: HorizontalAlignment {
        content.side == .outgoing ? .trailing : .leading
    }

    private var alignmentToFrameAlignment: Alignment {
        content.side == .outgoing ? .trailing : .leading
    }

    private var bubbleShape: some Shape {
        // A15 `.bubble` — radius 18 with a 6pt tail on the sender's
        // bottom corner of the last message in a run, plus a 6pt top
        // corner on the sender's side for continuation bubbles
        // (`.bubble.in.cont` / `.bubble.out.cont`).
        UnevenRoundedRectangle(
            topLeadingRadius: content.side == .incoming && content.isContinuation ? 6 : 18,
            bottomLeadingRadius: content.side == .incoming && content.hasTail ? 6 : 18,
            bottomTrailingRadius: content.side == .outgoing && content.hasTail ? 6 : 18,
            topTrailingRadius: content.side == .outgoing && content.isContinuation ? 6 : 18
        )
    }

    private var showsIncomingAvatarSlot: Bool {
        guard content.side == .incoming else { return false }
        switch content.body {
        case .systemLink, .locationCard, .gigOfferCard, .listingOfferCard:
            return false
        default:
            return true
        }
    }

    private func accentForeground(_ accent: ChatBubbleContent.SystemLinkAccent) -> Color {
        switch accent {
        case .primary: Theme.Color.primary600
        case .success: Theme.Color.success
        case .warning: Theme.Color.warning
        case .error: Theme.Color.error
        }
    }

    private func accentBackground(_ accent: ChatBubbleContent.SystemLinkAccent) -> Color {
        switch accent {
        case .primary: Theme.Color.primary50
        case .success: Theme.Color.successBg
        case .warning: Theme.Color.warningBg
        case .error: Theme.Color.errorBg
        }
    }
}

extension ChatBubbleRow: Equatable {
    /// A bubble re-renders only when what it shows changes. Its action
    /// closures are rebuilt on every pass and act on this message, which
    /// `content` already identifies, so they are left out of the comparison.
    /// Without this, every update to the thread re-rendered every bubble.
    nonisolated static func == (lhs: ChatBubbleRow, rhs: ChatBubbleRow) -> Bool {
        lhs.content == rhs.content && lhs.rowWidth == rhs.rowWidth && lhs.incomingInitials == rhs.incomingInitials
            && lhs.aiStatus == rhs.aiStatus && lhs.canManage == rhs.canManage && lhs.canDiscard == rhs.canDiscard
    }
}

private struct ChatMiniAvatar: View {
    let initials: String
    var hidden = false
    /// The sender's photo, over their initials.
    var imageURL: URL?

    var body: some View {
        // A15 `.mini-av` — 22pt circle, 9pt/700 initials. `hidden`
        // keeps the layout slot for continuation bubbles.
        ZStack {
            Circle().fill(Theme.Color.primarySolid)
            Text(initials)
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
            if !hidden { AvatarPhoto(url: imageURL) }
        }
        .frame(width: 22, height: 22)
        .opacity(hidden ? 0 : 1)
        .accessibilityHidden(true)
    }
}

private struct PhotoBubblePlaceholder: View {
    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Theme.Color.appSurfaceSunken
            HStack(spacing: 10) {
                ForEach(0..<6, id: \.self) { index in
                    RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                        .fill(Theme.Color.appSurface.opacity(index.isMultiple(of: 2) ? 0.38 : 0.22))
                        .frame(width: 18)
                        .rotationEffect(.degrees(24))
                        .offset(y: CGFloat(index % 3) * 7)
                }
            }
            .padding(.leading, Spacing.s2)
            .accessibilityHidden(true)
            Text("Photo")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .background(Theme.Color.appSurface.opacity(0.72), in: Capsule())
                .padding(.leading, 10)
                .padding(.bottom, Spacing.s2)
        }
    }
}

private struct ChatReadReceipt: View {
    let timestamp: String

    var body: some View {
        // A15 `.ts.out` — "Read <time>" with a 12pt primary500
        // check-check (two overlapped checks emulate Lucide's glyph).
        HStack(spacing: Spacing.s1) {
            Text("Read \(timestamp)")
                .font(.system(size: 10, weight: .regular))
                .foregroundStyle(Theme.Color.appTextMuted)
            HStack(spacing: -7) {
                Icon(.check, size: 12, strokeWidth: 2.5, color: Theme.Color.primary500)
                Icon(.check, size: 12, strokeWidth: 2.5, color: Theme.Color.primary500)
            }
            .accessibilityHidden(true)
        }
        .accessibilityLabel("Read \(timestamp)")
        .accessibilityIdentifier("chatReadReceipt")
    }
}

/// A15.3 "Thinking" state — shown inside the AI reply bubble while the
/// stream is in flight and no text has arrived yet. A pulsing sparkles
/// glyph plus muted copy (the design's shimmer gradient, simplified).
private struct ChatAIThinkingRow: View {
    /// What the assistant is doing ("Drafting your post…"); "Thinking…" until it says.
    var status: String?
    @State private var pulsing = false

    var body: some View {
        HStack(spacing: 6) {
            Icon(.sparkles, size: 14, color: Theme.Color.primaryInk)
                .opacity(pulsing ? 1 : 0.55)
                .scaleEffect(pulsing ? 1.12 : 1)
                .animation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true), value: pulsing)
            Text(status ?? "Thinking…")
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(Theme.Color.appTextMuted)
        }
        .onAppear { pulsing = true }
        .accessibilityLabel(status ?? "Pantopus AI is thinking")
        .accessibilityIdentifier("chatAIThinking")
    }
}

// MARK: - Typing indicator

private struct ChatTypingIndicator: View {
    let initials: String
    var imageURL: URL?
    @State private var isAnimating = false

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            ChatMiniAvatar(initials: initials, imageURL: imageURL)
            HStack(spacing: 3) {
                ForEach(0..<3, id: \.self) { i in
                    Circle()
                        .fill(Theme.Color.appTextSecondary)
                        .opacity(isAnimating ? 1.0 : 0.3)
                        .frame(width: 6, height: 6)
                        .animation(
                            .easeInOut(duration: 0.6)
                                .repeatForever(autoreverses: true)
                                .delay(Double(i) * 0.18),
                            value: isAnimating
                        )
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurfaceSunken)
            .overlay(
                UnevenRoundedRectangle(
                    topLeadingRadius: Radii.xl,
                    bottomLeadingRadius: Radii.xs,
                    bottomTrailingRadius: Radii.xl,
                    topTrailingRadius: Radii.xl
                )
                .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(
                UnevenRoundedRectangle(
                    topLeadingRadius: Radii.xl,
                    bottomLeadingRadius: Radii.xs,
                    bottomTrailingRadius: Radii.xl,
                    topTrailingRadius: Radii.xl
                )
            )
            Spacer()
        }
        .padding(.horizontal, 12)
        .padding(.top, Spacing.s2)
        .padding(.bottom, 6)
        .onAppear {
            isAnimating = true
        }
        .accessibilityLabel("Typing")
        .accessibilityIdentifier("chatTypingIndicator")
    }
}

// MARK: - Attachment strip

private struct AttachmentStripView: View {
    let attachments: [ChatQueuedAttachment]
    let onRemove: @MainActor (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(attachments) { attachment in
                    AttachmentTile(attachment: attachment, onRemove: onRemove)
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.top, 10)
            .padding(.bottom, 6)
        }
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).startsAtPanelEdge()
        }
        .accessibilityIdentifier("chatAttachmentStrip")
    }
}

private struct AttachmentTile: View {
    let attachment: ChatQueuedAttachment
    let onRemove: @MainActor (String) -> Void

    var body: some View {
        ZStack(alignment: .topTrailing) {
            tileBody
                .frame(width: 64, height: 64)
                .background(Theme.Color.appSurfaceSunken)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                // The photo placeholder is wider than the tile; clipped, it still took the touches over the tile
                // before it, whose Remove button then did nothing. Only the last tile's worked.
                .contentShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            Button { onRemove(attachment.id) } label: {
                ZStack {
                    Circle()
                        .fill(Theme.Color.appText.opacity(0.78))
                        // Dark under white words in dark mode too (appText is near white there).
                        .environment(\.colorScheme, .light)
                        .frame(width: 18, height: 18)
                    Icon(.x, size: 11, strokeWidth: 3, color: Theme.Color.appTextInverse)
                }
                .pointerLift(cornerRadius: Radii.pill)
                .frame(width: 44, height: 44, alignment: .topTrailing)
                .padding(.top, 3)
                .padding(.trailing, 3)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove \(attachment.filename)")
            .accessibilityIdentifier("chatAttachmentRemove_\(attachment.id)")
        }
        .frame(width: 64, height: 64)
        .overlay(alignment: .bottomLeading) {
            if attachment
                .liveVideo != nil { Text("LIVE").font(.caption2).padding(2).background(.black.opacity(0.6)).foregroundStyle(.white) }
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private var tileBody: some View {
        switch attachment.kind {
        case .image:
            PhotoBubblePlaceholder()
                .accessibilityLabel("Queued image \(attachment.filename)")
        case .document:
            VStack(spacing: 3) {
                Icon(.fileText, size: 22, color: Theme.Color.primaryInk)
                Text(attachment.filename)
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineLimit(1)
                    .padding(.horizontal, Spacing.s1)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.Color.appSurface)
            .accessibilityLabel("Queued document \(attachment.filename)")
        }
    }
}

// MARK: - Composer

/// Reads the composer's text where it is typed, so a keystroke re-renders the
/// composer instead of the whole conversation, timeline included.
private struct ChatComposerReader<Content: View>: View {
    let viewModel: ChatConversationViewModel
    @ViewBuilder let content: (Binding<String>, Bool) -> Content

    var body: some View {
        content(
            Binding(get: { viewModel.composerText }, set: { viewModel.updateComposerFromField($0) }),
            viewModel.canSend
        )
    }
}

private struct ChatComposer<AttachActions: View>: View {
    @Binding var text: String
    let placeholder: String
    let canSend: Bool
    let showsSendCost: Bool
    let isLockedAction: Bool
    /// A15.3 — while the AI reply stream is in flight the send disc
    /// becomes a stop button wired to `onStop`.
    var isStreaming = false
    let onAttach: @MainActor () -> Void
    /// The attach choices, shown from the + button: on iOS 26 and later a
    /// popover, which points at the view it's shown from.
    @Binding var isAttachMenuPresented: Bool
    @ViewBuilder let attachActions: () -> AttachActions
    let onEmoji: @MainActor () -> Void
    var isEmojiPickerPresented = false
    var composerFocused: FocusState<Bool>.Binding
    let onSend: @MainActor () -> Void
    var onStop: @MainActor () -> Void = {}
    /// The keyboard's Send, held only weakly by the field's `.onSubmit`.
    @State private var returnKey = ChatComposerReturnKey()
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        // A15 `.composer` — [+ disc] → [input pill with trailing smile]
        // → [send/stop disc].
        HStack(alignment: .bottom, spacing: Spacing.s2) {
            Button(action: onAttach) {
                Icon(.plus, size: 19, strokeWidth: 2, color: Theme.Color.appTextStrong)
                    .frame(width: 36, height: 36)
                    .background(Theme.Color.appSurfaceSunken, in: Circle())
                    .pointerLift(cornerRadius: Radii.pill)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Attach")
            .accessibilityIdentifier("chatComposerAttach")
            .confirmationDialog("Attach", isPresented: $isAttachMenuPresented, titleVisibility: .visible, actions: attachActions)

            // Input pill — smile lives INSIDE the pill on the right.
            HStack(alignment: .bottom, spacing: Spacing.s2) {
                TextField(placeholder, text: $text, axis: .vertical)
                    .focused(composerFocused)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1...4)
                    .submitLabel(.send)
                    .onSubmit { [weak returnKey] in returnKey?.submit() }
                    .onChange(of: canSend, initial: true) { _, isEnabled in
                        returnKey.send = isEnabled ? onSend : {}
                    }
                    .onAppear { [composerFocused] in
                        returnKey.keepTyping = { composerFocused.wrappedValue = true }
                    }
                    // A multi-line field exposes no name of its own; VoiceOver
                    // read just "text field".
                    .accessibilityLabel("Message")
                Button(action: onEmoji) {
                    Icon(isEmojiPickerPresented ? .keyboard : .smile, size: 17, color: Theme.Color.appTextMuted)
                        .frame(width: 24, height: 20)
                        .pointerHighlightsIcon(reach: 6)
                        .hitArea(horizontal: 10, vertical: 12)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(isEmojiPickerPresented ? "Keyboard" : "Emoji")
                .accessibilityIdentifier("chatComposerEmoji")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(minHeight: 36)
            .typesInFieldOnTap(composerFocused)
            .background(Theme.Color.appSurfaceSunken)
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))

            if isStreaming {
                stopButton
            } else {
                sendButton
            }
        }
        .padding(.horizontal, 10)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s4)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).startsAtPanelEdge()
        }
        .sendsOnCommandReturn(enabled: canSend && !isStreaming && takesCommandReturn, perform: onSend)
    }

    /// Not while another box is typed in: beside a post, the reply's is up with the Ask panel's, and either may have words.
    private var takesCommandReturn: Bool {
        composerFocused.wrappedValue || !TextEditingState.shared.isEditing(in: sceneID)
    }

    private var sendButton: some View {
        Button(action: onSend) {
            ZStack(alignment: .topTrailing) {
                Icon(
                    isLockedAction ? .lock : .arrowUp,
                    size: 18,
                    strokeWidth: 2.5,
                    color: canSend ? Theme.Color.appTextInverse : Theme.Color.appTextMuted
                )
                .frame(width: 36, height: 36)
                .background(sendBackground, in: Circle())
                // A15 `--shadow-primary` on the active send disc.
                .shadow(
                    color: canSend && !isLockedAction ? Theme.Color.primary600.opacity(0.18) : .clear,
                    radius: 8,
                    y: 3
                )
                .pointerLift(cornerRadius: Radii.pill)
                .frame(width: 44, height: 44)
                if showsSendCost && canSend {
                    Text("-1")
                        .font(.system(size: 9, weight: .heavy))
                        .foregroundStyle(Theme.Color.primaryInkStrong)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1)
                        .background(Theme.Color.appSurface)
                        .overlay(Capsule().stroke(Theme.Color.primary600, lineWidth: 1))
                        .clipShape(Capsule())
                        .offset(x: 7, y: -6)
                }
            }
            // The 44 pt frame only counts as tappable with a content shape (the disc alone is 36 pt).
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .accessibilityLabel("Send")
        .accessibilityIdentifier("chatComposerSend")
    }

    /// A15.3 `.composer .stop` — white disc, 1.5px error ring, filled
    /// error square. Cancels the in-flight AI stream.
    private var stopButton: some View {
        Button(action: onStop) {
            ZStack {
                Circle()
                    .fill(Theme.Color.appSurface)
                    .frame(width: 36, height: 36)
                Circle()
                    .stroke(Theme.Color.error, lineWidth: 1.5)
                    .frame(width: 36, height: 36)
                RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                    .fill(Theme.Color.errorSolid)
                    .frame(width: 11, height: 11)
            }
            .pointerLift(cornerRadius: Radii.pill)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Stop generating")
        .accessibilityIdentifier("chatComposerStop")
    }

    private var sendBackground: Color {
        guard canSend else { return Theme.Color.appSurfaceSunken }
        return isLockedAction ? Theme.Color.warningSolid : Theme.Color.primarySolid
    }
}

/// What the keyboard's Send does in the composer. SwiftUI keeps `.onSubmit`'s
/// action in the field's environment, which UIKit keeps after the thread
/// closes (see `chatAIActions`), so the action holds this box weakly instead
/// of the composer's closures and, through them, the view-model.
@MainActor
private final class ChatComposerReturnKey {
    var send: @MainActor () -> Void = {}
    /// Puts the cursor back in the message box.
    var keepTyping: @MainActor () -> Void = {}

    /// Return sends. The field then lets the cursor go; on an iPad, or with a hardware keyboard attached, the box takes
    /// it back right after so the next message types at once, as in Messages. An iPhone's on-screen keyboard closes
    /// after Send, as it always has.
    func submit() {
        send()
        guard WideLayout.isPad || GCKeyboard.coalesced != nil else { return }
        // After the field has let the cursor go (and focus reads false), or setting it again changes nothing.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in self?.keepTyping() }
    }
}

private struct ChatComposerContextBanner: View {
    enum Style {
        case reply, edit
    }

    let title: String
    let subtitle: String
    let style: Style
    let onCancel: @MainActor () -> Void

    private var accent: Color {
        style == .reply ? Theme.Color.primary600 : Theme.Color.success
    }

    private var barBackground: Color {
        style == .reply ? Theme.Color.primary50 : Theme.Color.successBg
    }

    var body: some View {
        HStack(spacing: Spacing.s2) {
            // RN reply/edit bars: tinted bar with a 3pt accent stripe.
            RoundedRectangle(cornerRadius: 2)
                .fill(accent)
                .frame(width: 3, height: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(accent)
                    .lineLimit(1)
                Text(subtitle)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            Spacer(minLength: Spacing.s0)
            Button(action: onCancel) {
                Icon(.x, size: 14, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlight(cornerRadius: Radii.pill)
            .accessibilityLabel("Cancel message action")
        }
        .padding(.leading, Spacing.s3)
        .padding(.trailing, Spacing.s1)
        .frame(height: 50)
        // Into the reading column's margins too, as the message box under it.
        .background { barBackground.ignoresSafeArea(edges: .horizontal).startsAtPanelEdge() }
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).startsAtPanelEdge()
        }
        .accessibilityIdentifier("chatComposerContext")
    }
}

private struct ChatTopicStrip: View {
    let topics: [ChatConversationTopic]
    let selectedTopicId: String?
    let onSelect: @MainActor (String?) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                topicButton(id: nil, title: "All", icon: .messageCircle)
                ForEach(topics) { topic in
                    topicButton(id: topic.id, title: topic.title, icon: icon(for: topic.topicType))
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
        }
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityIdentifier("chatTopicStrip")
    }

    private func topicButton(id: String?, title: String, icon: PantopusIcon) -> some View {
        let selected = selectedTopicId == id || (id == nil && selectedTopicId == nil)
        return Button { onSelect(id) } label: {
            HStack(spacing: 4) {
                Icon(icon, size: 12, strokeWidth: 2.4, color: selected ? Theme.Color.primary600 : Theme.Color.appTextSecondary)
                Text(title)
                    .font(.system(size: 12, weight: selected ? .semibold : .regular))
                    .foregroundStyle(selected ? Theme.Color.primaryInk : Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
            .frame(height: 30)
            .background(selected ? Theme.Color.primary50 : Theme.Color.appSurfaceSunken)
            // RN: only the active chip carries a border (primary200).
            .overlay {
                if selected {
                    Capsule().stroke(Theme.Color.primary200, lineWidth: 1)
                }
            }
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: Radii.pill)
    }

    private func icon(for type: String) -> PantopusIcon {
        switch type {
        case "task": .briefcase
        case "listing": .tag
        case "home": .home
        case "business": .building2
        default: .messageCircle
        }
    }
}

/// The format a picked photo's bytes are actually in, so its upload is named
/// and typed by what was handed over, not by what the library first offered.
enum ChatImageSniffer {
    static func type(of data: Data) -> (mimeType: String, fileExtension: String)? {
        let head = [UInt8](data.prefix(12))
        if head.count >= 3, head[0] == 0xFF, head[1] == 0xD8, head[2] == 0xFF { return ("image/jpeg", "jpg") }
        if head.count >= 4, head[0] == 0x89, head[1] == 0x50, head[2] == 0x4E, head[3] == 0x47 { return ("image/png", "png") }
        if head.count >= 12, head[8] == 0x57, head[9] == 0x45, head[10] == 0x42, head[11] == 0x50 { return ("image/webp", "webp") }
        return nil
    }
}

/// What Esc does in a conversation now.
private struct ChatEscape {
    let title: String
    /// Also while words are typed. Else the first Esc leaves the text box.
    var whileTyping = false
    let perform: @MainActor () -> Void
}

/// What a conversation gets from the window it is in: which window that is, Esc from its keyboard, and the photos
/// dropped on it from another app or window of an iPad, which go with the next message as ones from the + menu do.
private struct ChatWindowInput: ViewModifier {
    let viewModel: ChatConversationViewModel
    let escape: ChatEscape?
    let takesPhotos: Bool
    @Binding var isAddingDrops: Bool
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content
            // Five to a message.
            .addsDroppedPhotos(
                limit: max(0, 5 - viewModel.queuedAttachments.count),
                enabled: takesPhotos,
                isAdding: $isAddingDrops,
                add: add
            )
            .closesOnEscape(escape?.title ?? "Done", enabled: escape != nil || TextEditingState.shared.isEditing(in: sceneID)) {
                if let escape, escape.whileTyping || !TextEditingState.shared.isEditing(in: sceneID) {
                    escape.perform()
                } else {
                    Keyboard.close()
                }
            }
            // The window wasn't known yet when the conversation came up.
            .onChange(of: sceneID) { _, id in viewModel.isInWindow(id) }
    }

    private func add(_ photos: [PulseComposePhoto], someFailed: Bool) {
        for photo in photos {
            viewModel.queueAttachment(
                kind: .image,
                filename: photo.filename ?? "photo.jpg",
                mimeType: photo.mimeType ?? "image/jpeg",
                data: photo.data
            )
        }
        if someFailed { viewModel.actionFailure = "Couldn't load some photos. Choose photos under 10 MB, then try again." }
    }
}

/// The details' sheet keeps its sizes as before (a card sized to it on an iPad, half or full height on a phone); the
/// panel beside the conversation needs none.
private struct DetailsSheetSizing: ViewModifier {
    let inPanel: Bool

    func body(content: Content) -> some View {
        if inPanel {
            content
        } else {
            content.presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        }
    }
}
