//
//  ReinventedPulseOpening.swift
//  Pantopus
//
//  Opening the new Pulse's list keeps your place (founder, 2026-12-21). At half the list holds what the map shows; open,
//  everything within reach. The first used to vanish, dimmed, a moment after the sheet opened, and the list went back to
//  its top. Now what the map showed stays drawn and scrolls on as it is, while everything within reach is read beside
//  it. The rows change once, when the row first on the screen has been found there and no finger moves the list, and
//  that row stays where it is.
//

import CoreLocation
import Foundation

extension ReinventedPulseModel {
    /// Reads everything within reach, up to four pages for the row first on the screen, then lands it (`landWhole`).
    func openWhole() async {
        let (revision, point) = (cards.actionRevision, DeviceLocationProvider.shared.lastKnown())
        var pages: [ReinventedListResponse] = []
        while true {
            guard let page = await wholePage(after: pages.last?.nextCursor, from: point) else {
                // It didn't come: the map's rows stay, and the header offers to try again.
                if !Task.isCancelled { endRead(failed: true) }
                return
            }
            pages.append(page)
            let readsOn = page.nextCursor != nil && pages.count < 4
            if readsOn, !holdFirstOnScreen(pages) { continue }
            // The first page can be here before the sheet's spring is over.
            if pages.count == 1 { try? await Task.sleep(for: .milliseconds(150)) }
            await place.rest { !hasMore }
            guard !Task.isCancelled else { return }
            // Scrolled on meanwhile: the row that is first now is the one to keep.
            if readsOn, !holdFirstOnScreen(pages) { continue }
            place.point = point
            return landWhole(pages, revision: revision)
        }
    }

    /// The row first on the screen is in these pages (or there is no row to keep).
    private func holdFirstOnScreen(_ pages: [ReinventedListResponse]) -> Bool {
        guard let first = place.onScreen.first else { return true }
        return pages.contains { page in
            page.items.contains { item in first.rows.contains { $0 == "post-\(item.id)" || $0 == "moment-\(item.id)" } }
        }
    }
}

// MARK: - Other rows in the list's place

extension ReinventedPulseModel {
    /// A box to about ten metres, or the reach's whole list: what an area's first page is kept under.
    static func area(_ box: ReinventedMapBox?) -> String {
        box.map { String(format: "%.4f,%.4f,%.4f,%.4f", $0.south, $0.west, $0.north, $0.east) } ?? "reach"
    }

    /// A first page is here. For another part of the map, the rows change once no finger is on them, and the row first on
    /// the screen stays where it is when the new list holds it; any other new list starts at its top.
    func arrive(_ page: ReinventedListResponse, revision: Int) async {
        let same = place.shown?.list == listKey
        let toTop = place.startsAtTop
        place.startsAtTop = false
        if same, place.shown?.box == box, !toTop { return show(page, appending: false, revision: revision) }
        let moved = same && !toTop && place.shown?.box != nil && box != nil
        if moved {
            place.arriving += 1
            await place.rest()
            place.arriving -= 1
        }
        guard !Task.isCancelled else { return }
        land([page], keeping: moved ? Array(place.onScreen.prefix(1)) : [], revision: revision)
    }

    /// A page holds whole posts: it is read off the main thread.
    static func page(from data: Data) async -> ReinventedListResponse? {
        await Task.detached(priority: .userInitiated) { try? JSONDecoder().decode(ReinventedListResponse.self, from: data) }.value
    }

    /// Another list's rows take the place of the ones shown.
    func land(_ pages: [ReinventedListResponse], keeping spots: [ReinventedListPlace.Spot], revision: Int) {
        for (index, page) in pages.enumerated() {
            show(page, appending: index > 0, revision: revision)
        }
        place.landing = spots.lazy.compactMap { spot in
            spot.rows.lazy.compactMap(self.shownRow).first.map { .init(rows: [$0], y: spot.y, height: spot.height) }
        }.first
        place.shown = (listKey, box)
        place.leavesOff()
        landings += 1
        seek()
    }
}

// MARK: - The next page

extension ReinventedPulseModel {
    /// The next page of the list named by `key` didn't come: its row offers to try again, unless the list has moved on.
    /// Refused because the list changed under its pages, it is read from its top again, but never over and over.
    func nextPageFailed(of key: String?) {
        guard key == keepKey else { return }
        let refused = place.pageRefused
        place.pageRefused = false
        guard refused, Date().timeIntervalSince(place.readAgain) > 60 else {
            moreFailed = true
            return
        }
        place.readAgain = Date()
        Task { await refresh() }
    }
}

// MARK: - Going to a row

extension ReinventedPulseModel {
    /// A pin was tapped with the sheet lowered: the list that comes as it rises goes to the pin's row.
    func goTo(rows: [String]) {
        place.sought = (rows, 3)
    }

    /// Goes to the row that waited for this list, if one did.
    func seek() {
        guard let sought = place.sought else { return }
        place.sought = nil
        find(sought.rows, pages: sought.pages)
    }

    /// Goes to the first of these rows that the list holds, reading up to `pages` more pages to find one: by distance, a
    /// pin's row is no longer the first. Not there: the list stays where it is.
    func find(_ rows: [String], pages: Int = 3) {
        place.seeking?.cancel()
        place.seeking = Task { [weak self] in
            var left = pages
            while !Task.isCancelled, let self {
                // Rows on their way are looked through once they are here.
                if counting || loadingMore {
                    try? await Task.sleep(for: .milliseconds(50))
                    continue
                }
                if let row = rows.lazy.compactMap(shownRow).first {
                    // Found at once, or the list left alone while it was looked for: never taken from under a finger, nor
                    // away from where the person scrolled to meanwhile.
                    if left == pages ? !place.isHeld : place.isStill { scrollTarget = row }
                    return
                }
                guard left > 0, hasMore, !moreFailed else { return }
                left -= 1
                await loadMore()
            }
        }
    }

    /// The row that shows `row` in the list now: itself, or for a piece of a Retake, a sky piece or a pinboard, the
    /// group's one row (keyed by whichever piece of it comes first in this area's list).
    func shownRow(_ row: String) -> String? {
        let rows = rows
        if rows.contains(where: { $0.id == row }) { return row }
        guard let item = items.first(where: { row == "moment-\($0.id)" }), case let .moment(tapped) = item.content,
              let group = Self.group(of: tapped) else { return nil }
        return rows.first { if case let .moment(moment, _, _) = $0 { Self.group(of: moment) == group } else { false } }?.id
    }

    /// The one row a Moment shares with others (as `rows` groups them: a Retake first, then a sky piece, then a pinboard).
    private static func group(of moment: MomentDTO) -> String? {
        if let retake = moment.together.retake { return "retake-\(retake.startId)" }
        if let sky = moment.together.convergence { return "sky-\(sky.id)" }
        return moment.together.pinboard.map { "board-\($0.startId)" }
    }
}
