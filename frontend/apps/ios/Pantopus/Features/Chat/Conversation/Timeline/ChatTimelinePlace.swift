//
//  ChatTimelinePlace.swift
//  Pantopus
//
//  Where the reader is in a conversation: scroll metrics, the place kept while
//  rows change around it, and the probes that read UIKit's scroll view.
//

import SwiftUI
import UIKit

/// Mutable scroll metrics for the conversation timeline, held by
/// reference (via @State) so per-frame writes during scrolling don't
/// invalidate the view tree.
final class ChatScrollMetrics {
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
final class ChatTimelinePlace: NSObject {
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
struct ChatEndScroll {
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
struct ChatRowChange {
    let above: Bool
    let below: Bool
    /// The old rows above with the new ones from that first message on: the
    /// change below only.
    let belowFirst: [ChatTimelineRow]
}

/// Hands the timeline's UIKit scroll view to `ChatTimelinePlace`. It sits in
/// the scroll content, so the scroll view is its nearest ancestor of that kind.
struct ChatScrollViewProbe: UIViewRepresentable {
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
struct ChatTimelineEndProbe: UIViewRepresentable {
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
struct ChatTimelineRowProbe: UIViewRepresentable {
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
