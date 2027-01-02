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
//  Opening never empties the list (2026-12-22): a swipe up took a newcomer's posts away, and a quiet town's. Whatever led
//  to the open list, with nothing of the person's own area within reach it is what the map shows, if that is anything.
//

import CoreLocation
import Foundation

extension ReinventedPulseModel {
    /// Reads everything within reach, up to four pages for the row first on the screen, then lands it (`landWhole`).
    func openWhole() async {
        let (revision, point) = (cards.actionRevision, DeviceLocationProvider.shared.lastKnown())
        var pages: [ReinventedListResponse] = []
        place.tried = nil
        while true {
            guard let page = await pageAside(of: nil, after: pages.last?.nextCursor, from: point) else {
                // It didn't come: the map's rows stay, and the header offers to try again.
                if !Task.isCancelled { endRead(failed: true) }
                return
            }
            if pages.isEmpty, !page.holdsOwnArea { return await staysOnMap(or: page, from: point, revision: revision) }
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

    /// The row first on the screen can stay where it is with these pages (or there is no row to keep).
    private func holdFirstOnScreen(_ pages: [ReinventedListResponse]) -> Bool {
        place.startsAtTop || holdInPlace(pages, Array(place.onScreen.prefix(1)))
    }

    /// One of these lines' rows is in these pages, with a screenful after it: at their very end the list was too short to
    /// scroll that far, and the row slid down the screen.
    private func holdInPlace(_ pages: [ReinventedListResponse], _ spots: [ReinventedListPlace.Spot]) -> Bool {
        let items = pages.flatMap(\.items)
        return spots.isEmpty || items.firstIndex { Self.shows($0, on: spots) }.map { items.count - $0 > 6 } ?? false
    }

    /// One of these lines' rows is in these pages (or there are none).
    private func hold(_ pages: [ReinventedListResponse], _ spots: [ReinventedListPlace.Spot]) -> Bool {
        spots.isEmpty || pages.contains { page in page.items.contains { Self.shows($0, on: spots) } }
    }

    /// Whether these lines can still come after these pages: the list goes by distance band, the nearest first.
    private func mayFollow(_ pages: [ReinventedListResponse], _ spots: [ReinventedListPlace.Spot]) -> Bool {
        let order = pages.first?.bands.map(\.band) ?? []
        guard let band = items.first(where: { Self.shows($0, on: spots) })?.band, let here = order.firstIndex(of: band),
              let end = pages.last?.items.last?.band, let last = order.firstIndex(of: end) else { return true }
        return here >= last
    }

    private static func shows(_ item: ReinventedListItemDTO, on spots: [ReinventedListPlace.Spot]) -> Bool {
        spots.contains { $0.rows.contains("post-\(item.id)") || $0.rows.contains("moment-\(item.id)") }
    }
}

// MARK: - Nothing of their own area within reach (2026-12-22)

/// What came of reading the part of the map under an open list.
enum ReinventedPartRead {
    /// It is the list now, or is about to be.
    case shown
    /// It holds nothing, or wasn't asked for.
    case empty
    /// It didn't come.
    case unread
}

extension ReinventedPulseModel {
    /// The first page of everything within reach is here. The list open, with nothing of the person's own area in it: the part
    /// of the map under the list takes its place, if it holds anything.
    func partInstead(
        of page: ReinventedListResponse, from point: CLLocationCoordinate2D?, revision: Int
    ) async -> ReinventedPartRead {
        guard box == nil, !place.wholeShown, !page.holdsOwnArea, place.part != nil || place.heading else { return .empty }
        let part = await goToPart(from: point, revision: revision)
        guard part != .shown, place.heading, !Task.isCancelled else { return part }
        // About to be read for another part of the map: the words that nothing is near would only flash by.
        endRead(failed: false)
        return .shown
    }

    /// The part of the map under the open list becomes the list, if it holds anything. What is drawn stays until it is here.
    func goToPart(from point: CLLocationCoordinate2D?, revision: Int) async -> ReinventedPartRead {
        while let target = place.part ?? (place.opening ? box : nil) {
            guard let page = await pageAside(of: target, after: nil, from: point) else {
                if !Task.isCancelled { place.tried = target }
                return .unread
            }
            // The map has come to rest elsewhere meanwhile.
            if let part = place.part, !part.isAbout(target) { continue }
            guard page.holdsRows else {
                place.tried = target
                return .empty
            }
            // (No longer opening: should the map land elsewhere while a finger holds the list, `follow` hears it.)
            (box, place.unread, place.opening, place.wholeShown) = (target, true, false, false)
            endRead(failed: false)
            keep(page)
            place.point = point
            await arrive(page, revision: revision)
            if !Task.isCancelled { place.unread = false }
            return .shown
        }
        return .empty
    }

    /// Opened, with nothing of the person's own area in `whole`: the rows the map showed stay as they are. The map has come
    /// to rest elsewhere since, or its rows were still on their way: those come. None there either: `whole` says so.
    private func staysOnMap(or whole: ReinventedListResponse, from point: CLLocationCoordinate2D?, revision: Int) async {
        if !place.unread, !isLocallyEmpty, let box, place.part.map(box.isAbout) ?? true {
            (place.opening, place.startsAtTop, place.wholeShown) = (false, false, false)
            return endRead(failed: false)
        }
        let part = await goToPart(from: point, revision: revision)
        guard part != .shown, !Task.isCancelled else { return }
        if part == .unread { return endRead(failed: true) }
        await place.rest()
        guard !Task.isCancelled else { return }
        // The map has come to rest elsewhere while a finger held the list.
        if let now = place.part, let tried = place.tried, !now.isAbout(tried) {
            return await staysOnMap(or: whole, from: point, revision: revision)
        }
        place.point = point
        landWhole([whole], revision: revision)
    }

    /// The open list is everything within reach already. With nothing of the person's own area in it, it is asked for again and
    /// may give way to the part of the map under it (`read`): the map has come to rest since, or another list was open. Not
    /// twice for the same part, unless where the person is has become known.
    func wholeIsDrawn(toTop: Bool) {
        guard let part = place.part, !counting else { return }
        if case .failed = load { return }
        if holdsOwnArea { place.wholeShown = true }
        let placed = place.point == nil && DeviceLocationProvider.shared.lastKnown() != nil
        guard !place.wholeShown, placed || place.tried.map(part.isAbout) != true else { return }
        if toTop { place.startsAtTop = true }
        Task { await refresh() }
    }

    /// Read again (Try again, a pull, other filters, another distance) while the open list is what the map shows: everything
    /// within reach is asked for once more.
    func openAgain(toTop: Bool) async {
        following?.cancel()
        // Another reach was picked meanwhile, and no row is left on the screen: its own first page.
        if items.isEmpty {
            (place.opening, box) = (false, nil)
            return await refresh()
        }
        reading?.cancel()
        (place.opening, place.unread, place.heading) = (true, true, false)
        if toTop || place.shown?.list != listKey { place.startsAtTop = true }
        _ = startRead(firstPage: true)
        following = Task { await openWhole() }
        await following?.value
    }

    /// Everything within reach takes the place of what the map showed, around the first row on the screen it holds.
    private func landWhole(_ pages: [ReinventedListResponse], revision: Int) {
        (place.opening, place.unread, box) = (false, false, nil)
        endRead(failed: false)
        if let first = pages.first { keep(first) }
        land(pages, keeping: place.startsAtTop ? [] : place.onScreen, revision: revision)
    }
}

// MARK: - Other rows in the list's place

extension ReinventedPulseModel {
    /// A box to about ten metres, or the reach's whole list: what an area's first page is kept under.
    static func area(_ box: ReinventedMapBox?) -> String {
        box.map { String(format: "%.4f,%.4f,%.4f,%.4f", $0.south, $0.west, $0.north, $0.east) } ?? "reach"
    }

    /// A first page is here. Of another part of the map: the row first on the screen stays where it is when the new list
    /// holds it, up to three pages on. Of the same list, read again further down it: so does any row on the screen. The rows
    /// change once no finger is on them. Any other new list starts at its top.
    func arrive(_ page: ReinventedListResponse, revision: Int) async {
        let same = place.shown?.list == listKey
        let again = same && place.shown?.box == box
        let toTop = place.startsAtTop
        place.startsAtTop = false
        if again, !toTop, place.isAtTop { return showAgain(page, revision: revision) }
        guard !toTop, again || same && place.shown?.box != nil && box != nil else { return land([page], keeping: [], revision: revision) }
        place.arriving += 1
        defer { place.arriving -= 1 }
        var pages = [page]
        while true {
            let spots = again ? place.onScreen : Array(place.onScreen.prefix(1))
            // (At its top, a row that is not on the first page is not in the new list at all: the newest comes first.)
            if pages.count < 4, !place.isAtTop, !holdInPlace(pages, spots), hold(pages, spots) || mayFollow(pages, spots),
               let cursor = pages.last?.nextCursor, let next = await pageAside(of: box, after: cursor, from: place.point) {
                pages.append(next)
                continue
            }
            await place.rest()
            guard !Task.isCancelled else { return }
            // Scrolled on meanwhile: another row is the one to keep.
            if spots.first?.rows != place.onScreen.first?.rows { continue }
            let held = hold(pages, spots)
            if again, !held { return showAgain(page, revision: revision) }
            return land(held ? pages : [page], keeping: spots, revision: revision)
        }
    }

    /// The same list from its first page, and on to the row of a pin tapped meanwhile.
    private func showAgain(_ page: ReinventedListResponse, revision: Int) {
        show(page, appending: false, revision: revision)
        seek()
    }

    /// The code a refusal gives.
    static func code(_ data: Data) -> String? {
        ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["code"] as? String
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
        place.startsAtTop = false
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
    /// A pin was tapped with the sheet lowered: the list that comes as it rises goes to the pin's row. `flies`: the map
    /// flies to show the pin too, and the list it stops at is the one that counts.
    func goTo(rows: [String], flies: Bool) {
        place.sought = .init(rows: rows, pages: 3, until: Date().addingTimeInterval(flies ? 4 : 0))
    }

    /// Goes to the row that waited for this list, if one did.
    func seek() {
        guard let sought = place.sought, sought.lookedIn != keepKey else { return }
        if sought.until > Date() {
            place.sought?.lookedIn = keepKey
        } else {
            place.sought = nil
            // The list went to the row while the map flew, or the tap is long past: the list isn't taken there now.
            if sought.found || Date().timeIntervalSince(sought.until) > 10 { return }
        }
        look(for: sought.rows, pages: sought.pages)
    }

    /// Goes to the first of these rows that the list holds, reading up to three more pages to find one: by distance, a
    /// pin's row is no longer the first. Not there: the list stays where it is.
    func find(_ rows: [String]) {
        place.sought = nil
        look(for: rows, pages: 3)
    }

    private func look(for rows: [String], pages: Int) {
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
                    place.sought?.found = true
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

    /// Without a place opened (the row at Around me's end) or closed.
    func show(noPlace: Bool) async {
        guard noPlace != self.noPlace else { return }
        self.noPlace = noPlace
        // Opened from the row at the list's end: the new list keeps its "Without a place" band (the server's `no_place`) in
        // view when its first page holds it. Sent to its top like any other new list, what the tap opened was out of sight.
        if noPlace { place.sought = .init(rows: ["band-no_place"], pages: 0) }
        await refresh()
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

    /// A list's first page is here: the list, unless it is open and what the map shows takes its place (`partInstead`).
    func begin(with page: ReinventedListResponse, from point: CLLocationCoordinate2D?, revision: Int, number: Int) async {
        name(page)
        let part = await partInstead(of: page, from: point, revision: revision)
        guard part != .shown, !Task.isCancelled, number == readNumber else { return }
        endRead(failed: part == .unread)
        keep(page)
        place.point = point
        await arrive(page, revision: revision)
    }

    /// With the map's box the answer names no place: the pill keeps the town's name.
    func name(_ page: ReinventedListResponse) {
        if box == nil || page.placeLabel != nil { placeLabel = page.placeLabel }
    }

    func showPosts(revision: Int) {
        let posts: [FeedPostDTO] = items.compactMap {
            if case let .post(post) = $0.content { return post }
            return nil
        }
        cards.show(posts, readRevision: revision)
    }

    var hasMore: Bool {
        cursor != nil
    }

    /// A first page's read starts: the count dims; if no answer comes within 2 seconds the rows stop being dimmed and
    /// "Couldn't refresh · Try again" shows (PHASE-6 H). Answers the read's number.
    func startRead(firstPage: Bool) -> Int {
        guard firstPage else { return readNumber }
        place.tried = nil
        readNumber += 1
        let number = readNumber
        counting = true
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            guard let self, number == readNumber, counting else { return }
            if !items.isEmpty {
                stale = false
                couldNotRefresh = true
                return
            }
            // Nothing on screen and still no answer after 10 seconds (the request itself may try for a minute): said,
            // with Try again, while the read stays out; its answer still lands if it comes.
            try? await Task.sleep(for: .seconds(8))
            guard number == readNumber, counting, items.isEmpty, load == .loading else { return }
            load = .failed("Couldn't load Pulse. Check your connection and try again.")
        }
        return number
    }

    func endRead(failed: Bool) {
        counting = false
        stale = false
        couldNotRefresh = failed
    }

    /// The last 20 areas' first pages, newest last.
    func keep(_ page: ReinventedListResponse) {
        let key = keepKey
        kept[key] = page
        keptOrder.removeAll { $0 == key }
        keptOrder.append(key)
        while keptOrder.count > 20 {
            kept[keptOrder.removeFirst()] = nil
        }
    }
}
