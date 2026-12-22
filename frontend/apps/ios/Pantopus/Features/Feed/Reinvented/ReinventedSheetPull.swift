//
//  ReinventedSheetPull.swift
//  Pantopus
//
//  Swiping up opens the list (founder, 2026-12-21). On a phone the new Pulse's list rests at half over the map, and only
//  its header moved it: a swipe on the list itself only scrolled the few rows showing, so people never found the open
//  list. Now a drag up that starts on the list raises the sheet with the finger, as the system's own sheets do: the list
//  holds still until the sheet is open, and from there the same drag scrolls it. Turned back in the same drag, the list
//  scrolls back first, then the sheet follows the finger down to where it began, no further. Taps, the sideways strips
//  and pulling down to refresh stay the list's own.
//
//  The list's own pan recognizer still decides what is a tap, a sideways drag or a scroll; this only listens to it. The
//  finger is measured in the window, because the list moves under it while the sheet rises. Off unless the sheet is
//  given it (`ReinventedPulseSheet.opensWithList`): the business map's list, in the same sheet, scrolls as it did.
//

import SwiftUI
import UIKit

/// A drag on the list, for the sheet that holds it. One object for the sheet's life: handing it down never draws the
/// list again.
@MainActor
final class ReinventedSheetPull: NSObject {
    /// How far the sheet can rise from where it rests now; 0 once it is open.
    var room: () -> CGFloat = { 0 }
    /// The finger has raised the sheet this far (0 to `room`).
    var raised: (CGFloat) -> Void = { _ in }
    /// The finger left the list: how far it had raised the sheet, its speed in points a second (down positive), and whether
    /// what the list shows is within its end without the part that is under the screen while the sheet is not open.
    var released: (_ raised: CGFloat, _ speed: CGFloat, _ fits: Bool) -> Void = { _, _, _ in }

    private struct Drag {
        /// How far the sheet could rise as the drag began.
        let room: CGFloat
        /// Where the list stood, or its top when it was pulled past that.
        let stood: CGFloat
        /// What the finger gives back first when the list was pulled past its top.
        let pulled: CGFloat
        var raised: CGFloat = 0
    }

    private var drag: Drag?
    private let watched = NSHashTable<UIScrollView>.weakObjects()

    /// Listens to a list's own pan, once.
    func watch(_ list: UIScrollView) {
        guard !watched.contains(list) else { return }
        watched.add(list)
        list.panGestureRecognizer.addTarget(self, action: #selector(panned(_:)))
    }

    @objc private func panned(_ pan: UIPanGestureRecognizer) {
        guard let list = pan.view as? UIScrollView else { return }
        switch pan.state {
        case .began:
            begin(pan, on: list)
            move(pan, on: list)
        case .changed:
            move(pan, on: list)
        case .ended, .cancelled, .failed:
            end(pan, on: list)
        default:
            break
        }
    }

    private func begin(_ pan: UIPanGestureRecognizer, on list: UIScrollView) {
        let room = room()
        guard room > 1 else {
            drag = nil
            return
        }
        let top = -list.adjustedContentInset.top
        // The list has taken the drag's first step already: where it stood before it.
        let stood = list.contentOffset.y + pan.translation(in: list.window).y
        drag = Drag(room: room, stood: max(stood, top), pulled: max(top - stood, 0))
    }

    private func move(_ pan: UIPanGestureRecognizer, on list: UIScrollView) {
        guard var drag else { return }
        let up = -pan.translation(in: list.window).y - drag.pulled
        let raised = min(max(up, 0), drag.room)
        let had = drag.raised
        if raised != had {
            drag.raised = raised
            self.drag = drag
            self.raised(raised)
        }
        if up > 0 {
            // While the sheet rises the list holds still; past open it goes on from there with the finger.
            put(list, at: drag.stood + max(up - drag.room, 0))
        } else if had > 0 {
            // Back past where it began: the list takes over again from where it stood.
            put(list, at: drag.stood)
        }
    }

    private func end(_ pan: UIPanGestureRecognizer, on list: UIScrollView) {
        guard let drag else { return }
        self.drag = nil
        // Not a finger that went down from where it began: that scrolled the list, or refreshed it.
        let up = -pan.translation(in: list.window).y - drag.pulled
        guard up >= 0 else { return released(0, 0, false) }
        // Let go before the sheet was open: the speed goes to the sheet, none of it to the list.
        if drag.raised < drag.room {
            list.setContentOffset(CGPoint(x: list.contentOffset.x, y: drag.stood), animated: false)
        }
        let end = list.contentSize.height + list.adjustedContentInset.bottom - drag.room - list.bounds.height
        let fits = list.contentOffset.y <= max(end, -list.adjustedContentInset.top) + 0.5
        released(drag.raised, pan.state == .ended ? pan.velocity(in: list.window).y : 0, fits)
    }

    /// The list's own answer to the finger is kept wherever it agrees, and past the list's end (its bounce).
    private func put(_ list: UIScrollView, at y: CGFloat) {
        let end = list.contentSize.height + list.adjustedContentInset.bottom - list.bounds.height
        guard abs(list.contentOffset.y - y) > 0.5, y <= max(end, -list.adjustedContentInset.top) + 0.5 else { return }
        list.contentOffset.y = y
    }
}

private struct ReinventedSheetPullKey: EnvironmentKey {
    static let defaultValue: ReinventedSheetPull? = nil
}

extension EnvironmentValues {
    /// The sheet a drag up on the list raises; nil everywhere but in the new Pulse's sheet.
    var reinventedSheetPull: ReinventedSheetPull? {
        get { self[ReinventedSheetPullKey.self] }
        set { self[ReinventedSheetPullKey.self] = newValue }
    }
}

/// Inside a scroll view: finds it, once it is on screen.
struct ReinventedScrollFinder: UIViewRepresentable {
    let found: @MainActor (UIScrollView) -> Void

    func makeUIView(context _: Context) -> Finder {
        let view = Finder()
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        view.found = found
        return view
    }

    func updateUIView(_ view: Finder, context _: Context) {
        view.found = found
    }

    final class Finder: UIView {
        var found: (@MainActor (UIScrollView) -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            var above = superview
            while let view = above, !(view is UIScrollView) {
                above = view.superview
            }
            if let list = above as? UIScrollView { found?(list) }
        }
    }
}

/// On what a scroll view in the sheet holds: a drag up on it raises the sheet, when that sheet asks for it.
struct ReinventedRaisesSheet: ViewModifier {
    /// The scroll view, for whoever else needs it.
    var found: @MainActor (UIScrollView) -> Void = { _ in }
    @Environment(\.reinventedSheetPull) private var pull

    func body(content: Content) -> some View {
        content.overlay(alignment: .top) {
            ReinventedScrollFinder { list in
                pull?.watch(list)
                found(list)
            }
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
        }
    }
}
