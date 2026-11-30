//
//  ReinventedPulseModel.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 1 (PHASE-1 §2, pieces 2 to 5; CONTRACT 6a): the one Pulse tab's list. One request draws
//  the first screen (`GET /api/reinvented/list`): the Moments that fade and the posts that stay, ordered by reach,
//  with the distance bands and the chips this place has. Only while `pulse_reinvented` is on for the person; a refusal
//  (`403 PULSE_REINVENTED_OFF`) re-reads the switch, and an older server (404) puts today's Pulse back until it is
//  asked again a few minutes later (`ReinventedServer`).
//

import CoreLocation
import Foundation
import Observation

@Observable
@MainActor
final class ReinventedPulseModel {
    enum Load: Equatable {
        case loading
        case loaded
        case needsPlace
        case failed(String)
    }

    /// One row of the list: a band's line, a heading (Explore's "Today, elsewhere"), a Moment, or a post; in Explore
    /// each item carries why it is there.
    enum Row: Identifiable {
        case band(ReinventedBandDTO)
        case heading(String)
        case moment(MomentDTO, why: String?, kept: Bool)
        case post(PulsePostCardContent, why: String?)

        var id: String {
            switch self {
            case let .band(band): "band-\(band.band)"
            case let .heading(words): "heading-\(words)"
            case let .moment(moment, _, _): "moment-\(moment.id)"
            case let .post(card, _): "post-\(card.id)"
            }
        }
    }

    private(set) var load: Load = .loading
    private(set) var placeLabel: String?
    private(set) var chips: [String] = ["all"]
    private(set) var end: String?
    /// Explore pauses here ("Keep exploring?") until the person asks for more.
    private(set) var pause: String?
    private(set) var loadingMore = false
    /// Close circle (`close`), Around me (`around`) or Explore (`explore`).
    private(set) var reach = "around"
    private(set) var miles = 25
    private(set) var chip = "all"
    /// One of the person's circles inside Close circle (CONTRACT 8d); nil is all their connections.
    private(set) var circle: ReinventedCirclePick?
    /// The filters on (CONTRACT 10a), sent instead of the chip; nil sends today's request.
    private(set) var filters: [String: String]?
    /// PHASE-6 B: the part of the map not under the top line or the sheet, while the sheet rests at peek or half and the
    /// reach is Around me; the list is then what the map shows there (CONTRACT 11a). Nil: the reach's whole list.
    private(set) var box: ReinventedMapBox?
    /// Without a place (CONTRACT 11b): opened from the row at Around me's end, they follow the placed ones for the visit.
    private(set) var noPlace = false
    /// Around me's first page (2026-11-29): how many of the reader's people's posts and Moments have no place, for that row.
    private(set) var noPlaceCount = 0
    private(set) var noPlaceCountMore = false
    /// How many things the box holds (first page), and whether the map's cap was reached; nil without a box.
    private(set) var count: Int?
    private(set) var countMore = false
    /// The rows are an older area's while the new one's read is out: drawn dimmed until the new rows are here.
    private(set) var stale = false
    /// PHASE-6 H: the last read failed, or gave no answer within 2 seconds: the last rows stay, undimmed, and the sheet's
    /// header offers "Couldn't refresh · Try again". Cleared by the next answer.
    private(set) var couldNotRefresh = false
    /// A read of the list's first page is out (the count is dimmed meanwhile: never an old number shown as new).
    private(set) var counting = false
    /// A pin tapped: the row the list scrolls to.
    var scrollTarget: String?
    /// Counts the first pages of new areas shown (PHASE-6 B, H): the list goes back to its top on each, so a list scrolled
    /// down in the old area never shows an empty stretch past the new one's end.
    private(set) var areasShown = 0
    @ObservationIgnored private var shownArea: String?
    /// A row tapped while the list follows the map (PHASE-6 B, §8 O): the map flies to its pin, and that area's first page
    /// shows the row instead of the list's top, so the next row is still under the finger. Kept until that first page
    /// (the fly's rest may come late, under a full-screen viewer or a pinboard's sheet).
    @ObservationIgnored private var tapped: String?
    let cards: ProfilePostCardsModel

    @ObservationIgnored private var items: [ReinventedListItemDTO] = []
    /// Explore: why each item is there, and how many of the first are "Today, elsewhere".
    @ObservationIgnored private var why: [String: String] = [:]
    @ObservationIgnored private var pickedCount = 0
    @ObservationIgnored private var bands: [ReinventedBandDTO] = []
    /// Observed: the "loading more" row asks for the next page by it (`nextPage`), once per page. Ignored, the row kept
    /// the page it was first drawn with, and the list stopped after its second page (the iPad's list window, 11-28).
    private var cursor: String?
    @ObservationIgnored private var reading: Task<Void, Never>?
    @ObservationIgnored private var following: Task<Void, Never>?
    /// The last first page per area, filters and Without a place, for this visit: the last 20 areas (PHASE-6 B, H).
    @ObservationIgnored private var kept: [String: ReinventedListResponse] = [:]
    @ObservationIgnored private var keptOrder: [String] = []
    /// Counts first-page reads, so a 2-second watch knows whether its read is still the one out.
    @ObservationIgnored private var readNumber = 0
    @ObservationIgnored private let api: APIClient
    init(api: APIClient = .shared) {
        self.api = api
        var viewer: String?
        if case let .signedIn(user) = AuthManager.shared.state { viewer = user.id }
        cards = ProfilePostCardsModel(viewerId: viewer, client: api, store: ScreenStore.store(for: api))
    }

    /// The list as drawn: each band's line where the band changes, then its items.
    var rows: [Row] {
        let cardsById = Dictionary(cards.cards.map { ($0.id, $0) }) { first, _ in first }
        var rows: [Row] = []
        var lastBand: String?
        // A Retake is one row (CONTRACT 8e): its first frame in the list opens the whole Retake.
        var retakes = Set<String>()
        var skies = Set<String>()
        var boards = Set<String>()
        var headed = Set<Bool>() // Explore's two headings, each said once
        for (index, item) in items.enumerated() {
            if case let .moment(moment) = item.content, let retake = moment.together.retake,
               !retakes.insert(retake.startId).inserted { continue }
            // A sky piece is one row too (CONTRACT 8h): its first photo in the list opens the piece.
            if case let .moment(moment) = item.content, moment.together.retake == nil, let sky = moment.together.convergence,
               !skies.insert(sky.id).inserted { continue }
            // A pinboard is one row too (CONTRACT 8i): its newest piece in the list opens the board.
            if case let .moment(moment) = item.content, moment.together.retake == nil, moment.together.convergence == nil,
               let board = moment.together.pinboard, !boards.insert(board.startId).inserted { continue }
            // Each heading goes before the first row of its part that is drawn (I-M1): tied to the part's first item, it
            // was dropped when that item was one of the rows left out above.
            if reach == "explore", pickedCount > 0, headed.insert(index < pickedCount).inserted {
                rows.append(.heading(index < pickedCount ? "Today, elsewhere" : "New elsewhere"))
            }
            if let band = item.band, band != lastBand, let line = bands.first(where: { $0.band == band }) {
                rows.append(.band(line))
                lastBand = band
            }
            switch item.content {
            case let .moment(moment): rows.append(.moment(moment, why: why[item.id], kept: item.kept))
            case let .post(post): if let card = cardsById[post.id] { rows.append(.post(card, why: why[item.id])) }
            }
        }
        return rows
    }

    var isEmpty: Bool {
        items.isEmpty
    }

    var hasMore: Bool {
        cursor != nil
    }

    /// The person watching (for "Pass it on", never on their own post).
    var viewer: String? {
        viewerId
    }

    /// A post's travel (CONTRACT 8f): who passed it on or carried it here, an Eyes-on Ask's window.
    func travel(of postId: String) -> ReinventedTravelDTO? {
        items.first { $0.id == postId }?.travel
    }

    /// The Moment's author is the person watching.
    func isMine(_ moment: MomentDTO) -> Bool {
        moment.author.id == viewerId
    }

    // MARK: - Reading

    func refresh() async {
        reading?.cancel()
        let task = Task { await read(cursor: nil) }
        reading = task
        await task.value
    }

    func loadMore() async {
        guard let cursor, !loadingMore, load == .loaded else { return }
        loadingMore = true
        // The next page is read in a task of its own, not the asking row's: the "loading more" row comes and goes as the
        // list scrolls and is laid out again, and a read cancelled with the row's task was asked again and again without
        // ever landing (the iPad's list window, 11-28). `loadingMore` keeps it to one read per page; a page of an area
        // the list has left meanwhile is dropped.
        let area = keepKey
        await Task { await read(cursor: cursor, area: area) }.value
        loadingMore = false
    }

    /// A row was tapped and the map flies to its pin (PHASE-6 B): the new area's first page keeps that row in view.
    func flying(toRow row: String) {
        tapped = row
    }

    /// The map came to rest (or the sheet moved to another rest): the list follows the new area 250 ms later, dropping a
    /// read in flight; the old rows stay, dimmed, until the new ones come. An area seen this visit shows at once.
    func follow(_ next: ReinventedMapBox?) {
        // An area worked out while the screen had no size yet (a division by nothing) is no area: followed, the read was
        // refused as an invalid map area (I-M2).
        if let next, ![next.south, next.west, next.north, next.east].allSatisfy(\.isFinite) { return }
        let next = reach == "around" ? next : nil
        // A read pending for another area is dropped either way (panned away and back: the list stays).
        following?.cancel()
        // The same area to ~10 m (the map nudged by a location update, the sheet back at the same rest): the list stays
        // as it is, with the pages it has already loaded.
        guard Self.area(next) != Self.area(box) else { return }
        following = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            guard let self, !Task.isCancelled else { return }
            box = next
            if let hit = kept[keepKey] {
                // An area seen before: its kept rows at once, refreshed quietly behind them (no dimming).
                reading?.cancel()
                show(hit, appending: false, revision: cards.actionRevision)
            } else {
                stale = !items.isEmpty
            }
            await refresh()
        }
    }

    /// A box to about ten metres, or the reach's whole list.
    private static func area(_ box: ReinventedMapBox?) -> String {
        box.map { String(format: "%.4f,%.4f,%.4f,%.4f", $0.south, $0.west, $0.north, $0.east) } ?? "reach"
    }

    /// Which page the list reads next: a new one asks again (the "loading more" row's read runs once per page).
    var nextPage: String? {
        cursor
    }

    /// What one first page is kept under.
    private var keepKey: String {
        let area = Self.area(box)
        let filtered = (filters ?? [:]).sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: "&")
        // Whose list it is comes first: the reach, how far, and the circle. Without them a Close circle's first page
        // was kept under the same key as Around me's and another circle's (wherever no part of the map is picked), so
        // one's private posts were shown under another's name, and a "load more" begun for one was added to another.
        return "\(reach)|\(miles)|\(circle?.id ?? "")|\(area)|\(chip)|\(filtered)|\(noPlace)"
    }

    /// The kept filters, before the first read.
    func prime(filters: [String: String]?) {
        self.filters = filters
    }

    /// The filters changed (the sheet, the pill's ✕, the When): the list reads again with them.
    func apply(filters: [String: String]?) async {
        guard filters != self.filters else { return }
        self.filters = filters
        await refresh()
    }

    func pick(chip: String) async {
        guard chip != self.chip else { return }
        self.chip = chip
        await refresh()
    }

    func pick(reach: String, miles: Int, circle: ReinventedCirclePick? = nil) async {
        guard reach != self.reach || miles != self.miles || circle != self.circle else { return }
        self.reach = reach
        self.miles = miles
        self.circle = reach == "close" ? circle : nil
        chip = "all"
        // The map's area goes with Around me only (CONTRACT 11a); the view sets it again at the next rest.
        if reach != "around" { box = nil }
        // What the pill now names, never the last reach's rows under it: loading until it comes, or why it didn't.
        items = []
        cursor = nil
        await refresh()
    }

    /// The line under the list after a post moved the list to where the post is (`showPosted`), until it fades.
    private(set) var postedNote: String?

    /// A post was just made: the list it is in opens with it at its top. One sent to connections only is in Close
    /// circle, one sent to people nearby in Around me; on the other list it was missing, as if it hadn't posted. Moved,
    /// a line says where it went; on its own list already, the list reads again so the post shows.
    func showPosted(_ created: PulsePostCreated) async {
        let home = created.toConnections ? "close" : "around"
        guard reach != home else {
            await refresh()
            return
        }
        postedNote = created.toConnections
            ? "Posted to your connections. It's here in Close circle."
            : "Posted for people near you. It's here in Around me."
        await pick(reach: home, miles: miles)
    }

    func clearPostedNote() {
        postedNote = nil
    }

    private func read(cursor: String?, area: String? = nil) async {
        if cursor == nil, items.isEmpty { load = .loading }
        // A tap made while this read is out keeps its value over what the read brings.
        let revision = cards.actionRevision
        let here = DeviceLocationProvider.shared.lastKnown()
        if reach == "explore" { return await readExplore(cursor: cursor, at: here, revision: revision) }
        let endpoint = ReinventedEndpoints.list(
            reach: reach,
            miles: reach == "around" ? miles : nil,
            chip: chip,
            at: here.map { ($0.latitude, $0.longitude) },
            cursor: cursor,
            circle: reach == "close" ? circle?.id : nil,
            filters: filters,
            box: box,
            noPlace: noPlace
        )
        let number = startRead(firstPage: cursor == nil)
        guard let data = await fetch(endpoint) else {
            // Cancelled: a newer read is out and owns the state. Failed: the last rows stay with "Try again".
            if !Task.isCancelled, number == readNumber { endRead(failed: !items.isEmpty) }
            return
        }
        guard !Task.isCancelled, number == readNumber || cursor != nil else { return } // a late answer is thrown away
        if let area, area != keepKey { return }
        guard let page = try? JSONDecoder().decode(ReinventedListResponse.self, from: data) else {
            endRead(failed: !items.isEmpty)
            if items.isEmpty { load = .failed("Couldn't load Pulse. Try again.") }
            return
        }
        if cursor == nil { keep(page) }
        endRead(failed: false)
        show(page, appending: cursor != nil, revision: revision)
    }

    /// One read of a phase 1 route: its body on success. An older server (404) puts today's Pulse back and is asked
    /// again later; a refusal (403) re-reads the switch; anything else says so when there's nothing on screen.
    private func fetch(_ endpoint: Endpoint) async -> Data? {
        let response: APIClient.DataResponse
        do {
            response = try await api.requestDataResponse(endpoint, includingForbidden: true, includingNotFound: true)
        } catch {
            if !Task.isCancelled, items.isEmpty { load = .failed("Couldn't load Pulse. Check your connection and try again.") }
            return nil
        }
        guard !Task.isCancelled else { return nil }
        switch response.response.statusCode {
        case 200..<300:
            ReinventedServer.shared.clear()
            return response.data
        case 404 where circle != nil && Self.code(response.data) == "CIRCLE_NOT_FOUND":
            // A circle the person is no longer in: back to all their connections, not to today's Pulse.
            circle = nil
            Task { await refresh() }
        case 404:
            ReinventedServer.shared.markBehind()
        case 403:
            await PulseReinventedFlags.shared.recheck()
            // A refusal that isn't the switch (it is still on): said, not left as a list that loads for ever (I-M1).
            if PulseReinventedFlags.shared.isOn, items.isEmpty { load = .failed("Couldn't load Pulse. Try again.") }
        default:
            if items.isEmpty { load = .failed("Couldn't load Pulse. Try again.") }
        }
        return nil
    }

    private static func code(_ data: Data) -> String? {
        ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["code"] as? String
    }

    /// Explore (CONTRACT 6f): the picked ten on the first page, then newest with variety, pausing at "Keep exploring?".
    private func readExplore(cursor: String?, at here: CLLocationCoordinate2D?, revision: Int) async {
        let endpoint = ReinventedEndpoints.explore(at: here.map { ($0.latitude, $0.longitude) }, cursor: cursor)
        guard let data = await fetch(endpoint) else { return }
        guard let page = try? JSONDecoder().decode(ReinventedExploreResponse.self, from: data) else {
            // An answer that can't be read: said, not left loading.
            if items.isEmpty { load = .failed("Couldn't load Pulse. Try again.") }
            return
        }
        ReinventedPlacesYouFollow.shared.explored(data, first: cursor == nil) // phase 4: Explore's `followed`
        let appending = cursor != nil
        let fresh = page.picked + page.items
        if !appending {
            why = [:]
            pickedCount = page.picked.count
            bands = []
            chips = ["all"]
        }
        for entry in fresh {
            why[entry.id] = entry.why
        }
        items = (appending ? items : []) + fresh.map(\.item)
        self.cursor = page.nextCursor
        end = page.nextCursor == nil ? "That's everything for now." : nil
        pause = page.pause
        showPosts(revision: revision)
        load = .loaded
    }

    private func show(_ page: ReinventedListResponse, appending: Bool, revision: Int) {
        if appending {
            // A row already in the list is not added again (a post that moved up between two pages comes back on the
            // next one): two rows with one id make the list draw wrongly.
            let have = Set(items.map(\.id))
            items += page.items.filter { !have.contains($0.id) }
        } else {
            items = page.items
        }
        stale = false
        let newArea = !appending && Self.area(box) != shownArea
        if newArea { shownArea = Self.area(box) }
        if !appending {
            bands = page.bands
            if let chips = page.chips { self.chips = chips.isEmpty ? ["all"] : chips }
            // With the map's box the answer names no place: the pill keeps the town's name.
            if box == nil || page.placeLabel != nil { placeLabel = page.placeLabel }
            count = box == nil ? nil : page.count
            countMore = box != nil && page.countMore
            noPlaceCount = reach == "around" ? page.noPlaceCount ?? 0 : 0
            noPlaceCountMore = page.noPlaceCountMore
        }
        cursor = page.nextCursor
        end = page.end
        pause = nil
        showPosts(revision: revision)
        load = page.needsPlace && items.isEmpty ? .needsPlace : .loaded
        guard newArea else { return }
        // The tapped row's new area keeps it in view; any other new area goes back to the top.
        if let row = tapped.flatMap(shownRow) { scrollTarget = row } else { areasShown += 1 }
        tapped = nil
    }

    private func showPosts(revision: Int) {
        let posts: [FeedPostDTO] = items.compactMap {
            if case let .post(post) = $0.content { return post }
            return nil
        }
        cards.show(posts, readRevision: revision)
    }
}

// MARK: - The list that follows the map (PHASE-6 H)

extension ReinventedPulseModel {
    /// Without a place opened (the row at Around me's end) or closed.
    func show(noPlace: Bool) async {
        guard noPlace != self.noPlace else { return }
        self.noPlace = noPlace
        await refresh()
    }

    /// The row that shows `row` in the list now: itself, or for a piece of a Retake, a sky piece or a pinboard, the
    /// group's one row (keyed by whichever piece of it comes first in this area's list).
    private func shownRow(_ row: String) -> String? {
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

    /// A first page's read starts: the count dims; if no answer comes within 2 seconds the rows stop being dimmed and
    /// "Couldn't refresh · Try again" shows (PHASE-6 H). Answers the read's number.
    func startRead(firstPage: Bool) -> Int {
        guard firstPage else { return readNumber }
        readNumber += 1
        let number = readNumber
        counting = true
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            guard let self, number == readNumber, counting else { return }
            if !items.isEmpty {
                stale = false
                couldNotRefresh = true
            }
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

extension ReinventedPulseModel {
    /// The post whose first photo carries a stamp, playable items or dots, for its grid and viewer; nil for others.
    func cover(of postId: String) -> PostMediaCover? {
        guard let item = items.first(where: { $0.id == postId }), item.placed, case let .post(post) = item.content else { return nil }
        return PostMediaCover(postId: post.id, authorId: post.userId ?? "", placed: true)
    }
}
