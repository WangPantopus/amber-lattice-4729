//
//  ReinventedListPlace.swift
//  Pantopus
//
//  Where the new Pulse's list stands (founder, 2026-12-21): which rows are on the screen, and whether the list is still.
//  New rows take the old ones' place without moving what is read: when the map moved and its new list still holds the
//  row first on the screen, and when the list opens and everything within reach takes the place of what the map showed.
//  That row stays exactly where it was, so nothing jumps under the reader.
//

import CoreLocation
import SwiftUI
import UIKit

@MainActor
final class ReinventedListPlace {
    /// A line on the screen: the model's rows it shows (two Moments side by side are one line), how far under the list's
    /// top edge it starts (negative when it is scrolled partly past), and how tall it is.
    struct Spot: Equatable {
        let rows: [String]
        let y: CGFloat
        let height: CGFloat
    }

    /// Rows to go to when the next list's first page is here, the first of them it holds: a pin tapped with the sheet
    /// lowered, "Without a place" opened.
    struct Sought {
        let rows: [String]
        /// How many more pages may be read to find one.
        let pages: Int
        /// The map flies on to show the pin as the sheet rises: the list follows it from one area to the next, and each
        /// that lands until then is looked through. No flight: the next list only. Ten seconds later it is forgotten.
        var until = Date()
        /// The list last looked through, and whether one of them had a row.
        var lookedIn: String?
        var found = false
    }

    /// Where the person was as the first page of the rows shown was read: their later pages are measured from there too.
    var point: CLLocationCoordinate2D?
    /// The person's new post, asked for at the top of the list it is in until they pull to refresh or change the list.
    var first: ReinventedOwnFirst?
    /// The next first page starts at its top, whatever it replaces: a new post leads it.
    var startsAtTop = false
    /// The app changes the When itself (posting): the new post still leads.
    var appChangesTime = false
    /// The server no longer knows a next page's place in the list; and when the list was last read again for that.
    var pageRefused = false
    var readAgain = Date.distantPast
    /// How many reads have another area's rows ready and wait for the list to be still (the last one's, and any it cancels).
    var arriving = 0
    /// Whose rows are drawn: which list, and for which part of the map.
    var shown: (list: String, box: ReinventedMapBox?)?
    /// The sheet is open, and what the map showed is still drawn: everything within reach is on its way (`openWhole`).
    var opening = false
    /// The rows drawn are not (all) what the map shows: opening the sheet stopped its read, or it is asked for again.
    var unread = false
    /// Open over Around me: the part of the map under the list, which is the list when everything within reach holds nothing
    /// of the person's own area (2026-12-22). Nil while the sheet is small, or another list is open.
    var part: ReinventedMapBox?
    /// Since it was opened, everything within reach has been on the screen with something of their own area in it: a distance,
    /// a filter or a When picked there gets its own answer, be it nothing.
    var wholeShown = false
    /// The part of the map last asked for because of that: it held nothing either, or didn't come.
    var tried: ReinventedMapBox?
    /// The list is open and about to be read for a part of the map, whatever is within reach (`follow`).
    var heading = false
    /// With other rows, the line that stays where it was, by its row in the new list; nil: the list starts at its top.
    var landing: Spot?
    var sought: Sought?
    var seeking: Task<Void, Never>?
    private var checking: Task<Void, Never>?
    /// The landing whose rows the list last glided in.
    private(set) var glided: Int?

    private weak var list: UIScrollView?
    private var reading: Spot?
    private var watching: NSKeyValueObservation?
    private var movedAt = Date.distantPast
    private var noting: Task<Void, Never>?
    private let marks = NSHashTable<ReinventedLineMark.Mark>.weakObjects()

    /// True where the new list is to go to the line the last one was read at (`landing`): closing or opening the Duo, or an
    /// iPad's window passing from one page to two, draws the list anew in the other sheet.
    func found(_ list: UIScrollView) -> Bool {
        let last = self.list
        self.list = list
        guard WideLayout.mayBeBigScreen else { return false }
        let line = reading
        watching = list.observe(\.contentOffset) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.notesReading() }
        }
        guard let last, last !== list, let line else { return false }
        landing = Spot(rows: line.rows, y: min(line.y, Spacing.s16), height: line.height)
        return true
    }

    /// The first whole line on the screen, noted once the list rests; nil at its top. Not asked of a list that is going: it
    /// is laid out once more in passing, and says another line.
    private func notesReading() {
        movedAt = Date()
        guard noting == nil else { return }
        noting = Task { [weak self] in
            while let self, Date().timeIntervalSince(movedAt) < 0.2 || !isStill {
                try? await Task.sleep(for: .milliseconds(100))
            }
            guard let self else { return }
            noting = nil
            let lines = onScreen
            reading = isAtTop ? nil : lines.first { $0.y >= 0 } ?? lines.first
        }
    }

    /// Another list altogether: nothing is looked for in it.
    func seeksNothing() {
        seeking?.cancel()
        sought = nil
        reading = nil
    }

    fileprivate func drawn(_ mark: ReinventedLineMark.Mark) {
        marks.add(mark)
    }

    /// The lines on the screen, from the top.
    var onScreen: [Spot] {
        guard let list else { return [] }
        let top = list.contentOffset.y + list.adjustedContentInset.top
        return marks.allObjects
            .filter { $0.isDescendant(of: list) }
            .map { mark in
                let frame = mark.convert(mark.bounds, to: list)
                return Spot(rows: mark.rows, y: frame.minY - top, height: frame.height)
            }
            .filter { $0.y + $0.height > 1 && $0.y < list.bounds.height }
            .sorted { $0.y < $1.y }
    }

    /// Where in a line, and in the list, `scrollTo` lines the two up so that the line starts at `spot.y`: one step, with
    /// no frame drawn anywhere else.
    func anchor(keeping spot: Spot) -> UnitPoint {
        guard list != nil else { return .top }
        let room = open - spot.height
        // A line exactly as tall as the list has no such point: a hair's breadth off is one.
        return UnitPoint(x: 0, y: spot.y / (abs(room) < 0.5 ? 0.5 : room))
    }

    /// Right after `scrollTo` took a line there: rows above that were never drawn are only guessed at, and now and then the
    /// line came to stand a row's height off. Off by the same twice, it is moved once to where it belongs.
    func check(_ spot: Spot) {
        checking?.cancel()
        checking = Task { await putRight(spot) }
    }

    /// The list goes somewhere else now; gliding to a row, among the rows of that landing.
    func leavesOff(gliding landing: Int? = nil) {
        checking?.cancel()
        glided = landing ?? glided
    }

    private func putRight(_ spot: Spot) async {
        var last: CGFloat = 0
        for _ in 0..<8 {
            try? await Task.sleep(for: .milliseconds(17))
            guard !Task.isCancelled, isStill, let list, let row = spot.rows.first,
                  let mark = marks.allObjects.first(where: { $0.rows.contains(row) && $0.isDescendant(of: list) }) else { return }
            let top = list.contentOffset.y + list.adjustedContentInset.top
            let off = mark.convert(mark.bounds, to: list).minY - top - spot.y
            if abs(off) > 0.5, abs(off - last) < 0.5 {
                let end = list.contentSize.height + list.adjustedContentInset.bottom - list.bounds.height
                list.contentOffset.y = max(min(list.contentOffset.y + off, end), -list.adjustedContentInset.top)
                return
            }
            last = off
        }
    }

    /// No finger on the list, and it has stopped.
    var isStill: Bool {
        guard let list else { return true }
        return !list.isTracking && !list.isDragging && !list.isDecelerating
    }

    /// How much of the list shows.
    private var open: CGFloat {
        list.map { $0.bounds.height - $0.adjustedContentInset.top - $0.adjustedContentInset.bottom } ?? 0
    }

    /// A row is wholly in view, or as much of it as there is room for.
    func showsWhole(_ row: String) -> Bool {
        guard let spot = onScreen.first(where: { $0.rows.contains(row) }) else { return false }
        return spot.y >= -1 && spot.y + min(spot.height, open) <= open + 1
    }

    /// The line of the last landing stands where it was to go, give or take a text line.
    var isAtLanding: Bool {
        guard let landing, let row = landing.rows.first,
              let spot = onScreen.first(where: { $0.rows.contains(row) }) else { return false }
        return abs(spot.y - landing.y) < 24
    }

    /// At its top, or pulled down past it (its first line starts a little under the edge).
    var isAtTop: Bool {
        guard let list else { return true }
        return list.contentOffset.y + list.adjustedContentInset.top <= Spacing.s3 + 1
    }

    /// A finger is on the list.
    var isHeld: Bool {
        list.map { $0.isTracking || $0.isDragging } ?? false
    }

    /// Scrolled to its very end.
    private var isAtEnd: Bool {
        guard let list else { return false }
        return list.contentOffset.y + list.bounds.height + 1 >= list.contentSize.height + list.adjustedContentInset.bottom
    }

    /// Until the list is still, or it is at its end and `over` says no more of it will come.
    func rest(orWhen over: () -> Bool = { false }) async {
        while !isStill, !Task.isCancelled, !(isAtEnd && over()) {
            try? await Task.sleep(for: .milliseconds(40))
        }
    }
}

extension ReinventedPulseModel {
    /// To the line read before the list was drawn anew (`ReinventedListPlace.found`). Rows never drawn are only guessed at, so
    /// it is gone to again until it stands there, or a finger is on the list.
    func goBackToLine() async {
        let line = place.landing
        for _ in 0..<6 {
            guard place.landing == line, place.isStill else { return }
            landings += 1
            try? await Task.sleep(for: .milliseconds(180))
            if place.isAtLanding { return }
        }
    }
}

/// Behind one line of the list, as large as it: an empty view that says where the line is when it is asked, and the model's
/// rows it shows. Nothing is measured while the list scrolls.
struct ReinventedLineMark: UIViewRepresentable {
    let rows: [String]
    let place: ReinventedListPlace

    final class Mark: UIView {
        var rows: [String] = []
    }

    func makeUIView(context _: Context) -> Mark {
        let mark = Mark()
        mark.isUserInteractionEnabled = false
        mark.isAccessibilityElement = false
        mark.rows = rows
        place.drawn(mark)
        return mark
    }

    func updateUIView(_ mark: Mark, context _: Context) {
        mark.rows = rows
    }
}

/// Typing in the search at the top, or on a page over Pulse, moves nothing here, as on the business map. Each time the
/// keyboard went away the page grew back, and a list whose upper rows had never been drawn lost its place by thousands of
/// points (iOS 27). Not over My Atlas, whose own search is in the sheet, nor side by side, where a post's window is typed in.
struct ReinventedKeyboardAside: ViewModifier {
    let on: Bool
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        // Not while nobody types: folded shut in the middle of a word, the Duo kept the keyboard's room after the keyboard had
        // gone, and the list window stood as short as over it once it was opened again.
        let nobodyTypes = WideLayout.mayBeBigScreen && !TextEditingState.shared.isEditing(in: sceneID)
        content.ignoresSafeArea(on || nobodyTypes ? .keyboard : [], edges: .bottom)
    }
}
